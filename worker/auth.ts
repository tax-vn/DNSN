import { VerifiedCaller, WorkerEnv } from './types';

export const PRIMARY_ADMIN_EMAIL = 'thongbao.khaithue@gmail.com';
const DEFAULT_FIREBASE_PROJECT_ID = 'gen-lang-client-0331175774';
const DEFAULT_FIREBASE_DATABASE_ID = 'ai-studio-qunldoanhnghipsi-142da569-f498-4090-8602-06e696ed680b';
const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const AUTH_FETCH_TIMEOUT_MS = 12000;
const ALLOWED_USER_CACHE_TTL_MS = 60_000;
const ALLOWED_USER_MISSING_TTL_MS = 30_000;
const MAX_ALLOWED_USER_CACHE_SIZE = 500;

interface JwkKey extends JsonWebKey {
  kid?: string;
  alg?: string;
  kty?: string;
  use?: string;
}

interface CachedJwks {
  keys: JwkKey[];
  expiresAt: number;
}

interface AllowedUserAccess {
  active: boolean;
  role: 'admin' | 'member';
  aiEnabled: boolean;
}

interface CachedAllowedUserAccess extends AllowedUserAccess {
  expiresAt: number;
}

let cachedJwks: CachedJwks | null = null;
const allowedUserAccessCache = new Map<string, CachedAllowedUserAccess>();

export function parseAdminEmails(env: WorkerEnv): string[] {
  const raw = (env.ADMIN_EMAILS || '').trim();
  const list = (raw || PRIMARY_ADMIN_EMAIL)
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  const deduped = Array.from(new Set(list));
  if (deduped.length === 0) {
    return [PRIMARY_ADMIN_EMAIL];
  }
  return deduped;
}

export function isAiAdminOnlyEnabled(env: WorkerEnv): boolean {
  return String(env.AI_ADMIN_ONLY || 'false').trim().toLowerCase() === 'true';
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const bytesA = encoder.encode(a);
  const bytesB = encoder.encode(b);
  const maxLen = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < maxLen; i += 1) {
    const ba = i < bytesA.length ? bytesA[i] : 0;
    const bb = i < bytesB.length ? bytesB[i] : 0;
    diff |= ba ^ bb;
  }
  return diff === 0;
}

function base64UrlToUint8Array(input: string): Uint8Array<ArrayBuffer> {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padding = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  const binary = atob(normalized + padding);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeBase64UrlJson<T>(segment: string): T | null {
  try {
    const bytes = base64UrlToUint8Array(segment);
    const text = new TextDecoder().decode(bytes);
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = AUTH_FETCH_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function parseMaxAgeSeconds(cacheControl: string | null): number {
  if (!cacheControl) return 1800;
  const match = cacheControl.match(/max-age=(\d+)/i);
  if (!match) return 1800;
  const sec = Number(match[1]);
  if (!Number.isFinite(sec) || sec <= 0) return 1800;
  return Math.min(Math.max(sec, 60), 3600);
}

async function getFirebaseJwks(forceRefresh = false): Promise<JwkKey[]> {
  const now = Date.now();
  if (!forceRefresh && cachedJwks && cachedJwks.expiresAt > now) {
    return cachedJwks.keys;
  }
  const res = await fetchWithTimeout(FIREBASE_JWKS_URL, { method: 'GET' });
  if (!res.ok) {
    throw new Error(`Không thể tải khóa xác thực Google JWKS (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as { keys?: JwkKey[] };
  if (!Array.isArray(data?.keys) || data.keys.length === 0) {
    throw new Error('Dữ liệu khóa xác thực Google JWKS không hợp lệ.');
  }
  const ttlSec = parseMaxAgeSeconds(res.headers.get('cache-control'));
  cachedJwks = {
    keys: data.keys,
    expiresAt: now + ttlSec * 1000,
  };
  return data.keys;
}

async function verifyTokenViaIdentityToolkit(
  idToken: string,
  webApiKey: string
): Promise<{ email: string; emailVerified: boolean } | null> {
  const url = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(webApiKey)}`;
  const res = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken }),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as {
    users?: Array<{ email?: string; emailVerified?: boolean; disabled?: boolean }>;
  };
  const user = json?.users?.[0];
  if (!user || user.disabled || !user.email) return null;
  return {
    email: user.email.trim().toLowerCase(),
    emailVerified: Boolean(user.emailVerified),
  };
}

interface JwtHeader {
  alg?: string;
  kid?: string;
  typ?: string;
}

interface FirebaseJwtPayload {
  aud?: string;
  iss?: string;
  sub?: string;
  exp?: number;
  iat?: number;
  email?: string;
  email_verified?: boolean;
}

export async function verifyFirebaseIdToken(
  idToken: string,
  env: WorkerEnv
): Promise<{ ok: true; email: string } | { ok: false; error: string }> {
  const trimmed = idToken.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 3 || trimmed.length > 8192) {
    return { ok: false, error: 'Định dạng Firebase ID Token không hợp lệ.' };
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson<JwtHeader>(headerB64);
  const payload = decodeBase64UrlJson<FirebaseJwtPayload>(payloadB64);
  if (!header || !payload) {
    return { ok: false, error: 'Không thể giải mã Firebase ID Token.' };
  }

  if (header.alg !== 'RS256' || !header.kid) {
    return { ok: false, error: 'Thuật toán chữ ký token không hợp lệ.' };
  }

  const projectId = (env.FIREBASE_PROJECT_ID || DEFAULT_FIREBASE_PROJECT_ID).trim();
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  const nowSec = Math.floor(Date.now() / 1000);

  if (payload.aud !== projectId || payload.iss !== expectedIssuer) {
    return { ok: false, error: 'Token không khớp dự án Firebase của ứng dụng.' };
  }
  if (!payload.sub || typeof payload.sub !== 'string') {
    return { ok: false, error: 'Token thiếu định danh người dùng.' };
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    return { ok: false, error: 'Phiên đăng nhập Firebase đã hết hạn. Vui lòng đăng nhập lại.' };
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    return { ok: false, error: 'Thời gian phát hành token không hợp lệ.' };
  }

  try {
    let keys = await getFirebaseJwks(false);
    let matchedKey = keys.find((k) => k.kid === header.kid);
    if (!matchedKey) {
      keys = await getFirebaseJwks(true);
      matchedKey = keys.find((k) => k.kid === header.kid);
    }
    if (!matchedKey) {
      return { ok: false, error: 'Không tìm thấy khóa công khai xác thực token.' };
    }

    const cryptoKey = await crypto.subtle.importKey(
      'jwk',
      matchedKey,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );

    const signingInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const signatureBytes = base64UrlToUint8Array(signatureB64);
    const verified = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      cryptoKey,
      signatureBytes,
      signingInput
    );

    if (!verified) {
      return { ok: false, error: 'Chữ ký Firebase ID Token không hợp lệ.' };
    }

    const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
    if (!email || payload.email_verified !== true) {
      return { ok: false, error: 'Tài khoản chưa xác minh email hợp lệ.' };
    }

    return { ok: true, email };
  } catch {
    const webApiKey = (env.FIREBASE_WEB_API_KEY || '').trim();
    if (webApiKey) {
      try {
        const lookedUp = await verifyTokenViaIdentityToolkit(trimmed, webApiKey);
        if (lookedUp && lookedUp.email && lookedUp.emailVerified) {
          return { ok: true, email: lookedUp.email };
        }
      } catch {
        // Fall through to standard error
      }
    }
    return { ok: false, error: 'Không thể xác thực Firebase ID Token vào lúc này.' };
  }
}

async function lookupAllowedUserAccess(
  emailLower: string,
  idToken: string,
  env: WorkerEnv
): Promise<AllowedUserAccess> {
  const now = Date.now();
  const cached = allowedUserAccessCache.get(emailLower);
  if (cached && cached.expiresAt > now) {
    return { active: cached.active, role: cached.role, aiEnabled: cached.aiEnabled };
  }

  const projectId = (env.FIREBASE_PROJECT_ID || DEFAULT_FIREBASE_PROJECT_ID).trim();
  const databaseId = (env.FIREBASE_DATABASE_ID || DEFAULT_FIREBASE_DATABASE_ID).trim() || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents/allowedUsers/${encodeURIComponent(emailLower)}`;

  try {
    const res = await fetchWithTimeout(
      url,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${idToken}`,
          Accept: 'application/json',
        },
      },
      8000
    );

    if (res.status === 404) {
      const denied: AllowedUserAccess = { active: false, role: 'member', aiEnabled: false };
      if (allowedUserAccessCache.size >= MAX_ALLOWED_USER_CACHE_SIZE) {
        allowedUserAccessCache.clear();
      }
      allowedUserAccessCache.set(emailLower, { ...denied, expiresAt: now + ALLOWED_USER_MISSING_TTL_MS });
      return denied;
    }

    if (!res.ok) {
      // Fail closed without caching transient upstream errors
      return { active: false, role: 'member', aiEnabled: false };
    }

    const doc = (await res.json()) as {
      fields?: {
        active?: { booleanValue?: boolean };
        role?: { stringValue?: string };
        aiEnabled?: { booleanValue?: boolean };
      };
    };

    const active = doc?.fields?.active?.booleanValue === true;
    const role: 'admin' | 'member' = doc?.fields?.role?.stringValue === 'admin' ? 'admin' : 'member';
    const aiEnabled = role === 'admin' ? true : doc?.fields?.aiEnabled?.booleanValue === true;
    const access: AllowedUserAccess = { active, role, aiEnabled };

    if (allowedUserAccessCache.size >= MAX_ALLOWED_USER_CACHE_SIZE) {
      allowedUserAccessCache.clear();
    }
    allowedUserAccessCache.set(emailLower, { ...access, expiresAt: now + ALLOWED_USER_CACHE_TTL_MS });
    return access;
  } catch {
    return { active: false, role: 'member', aiEnabled: false };
  }
}

export async function verifyRequestCaller(request: Request, env: WorkerEnv): Promise<VerifiedCaller> {
  const adminEmails = parseAdminEmails(env);

  // 1. Optional X-Admin-Key verification (constant-time) when ADMIN_API_SECRET is configured
  const configuredSecret = (env.ADMIN_API_SECRET || '').trim();
  const headerSecret = (request.headers.get('X-Admin-Key') || '').trim();
  if (configuredSecret.length >= 16 && headerSecret.length > 0) {
    if (timingSafeEqualStrings(headerSecret, configuredSecret)) {
      return {
        authenticated: true,
        isAdmin: true,
        aiAllowed: true,
        email: adminEmails[0] || PRIMARY_ADMIN_EMAIL,
        authMethod: 'admin-key',
      };
    }
    return {
      authenticated: false,
      isAdmin: false,
      aiAllowed: false,
      email: null,
      authMethod: 'none',
      error: 'Khóa quản trị X-Admin-Key không hợp lệ.',
    };
  }

  // 2. Firebase Authorization: Bearer <idToken>
  const authHeader = (request.headers.get('Authorization') || '').trim();
  if (!authHeader) {
    return {
      authenticated: false,
      isAdmin: false,
      aiAllowed: false,
      email: null,
      authMethod: 'none',
    };
  }

  if (!authHeader.startsWith('Bearer ')) {
    return {
      authenticated: false,
      isAdmin: false,
      aiAllowed: false,
      email: null,
      authMethod: 'none',
      error: 'Header Authorization phải dùng định dạng Bearer token.',
    };
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return {
      authenticated: false,
      isAdmin: false,
      aiAllowed: false,
      email: null,
      authMethod: 'none',
      error: 'Thiếu Firebase ID Token.',
    };
  }

  const verified = await verifyFirebaseIdToken(token, env);
  if (!verified.ok) {
    return {
      authenticated: false,
      isAdmin: false,
      aiAllowed: false,
      email: null,
      authMethod: 'none',
      error: verified.error,
    };
  }

  if (adminEmails.includes(verified.email)) {
    return {
      authenticated: true,
      isAdmin: true,
      aiAllowed: true,
      email: verified.email,
      authMethod: 'firebase',
    };
  }

  const access = await lookupAllowedUserAccess(verified.email, token, env);
  const isDelegatedAdmin = access.active && access.role === 'admin';
  const aiAllowed = isDelegatedAdmin || (access.active && access.aiEnabled);

  return {
    authenticated: true,
    isAdmin: isDelegatedAdmin,
    aiAllowed,
    email: verified.email,
    authMethod: 'firebase',
  };
}

export async function verifyAdminRequest(request: Request, env: WorkerEnv): Promise<VerifiedCaller> {
  return verifyRequestCaller(request, env);
}

function isOriginAllowed(origin: string, requestUrl: string, env: WorkerEnv): boolean {
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    return false;
  }

  try {
    const reqOrigin = new URL(requestUrl).origin;
    if (parsedOrigin.origin === reqOrigin) return true;
  } catch {
    // Ignore malformed requestUrl
  }

  const explicitOrigins: string[] = [];
  if (env.APP_URL) explicitOrigins.push(env.APP_URL.trim());
  if (env.ALLOWED_ORIGINS) {
    for (const item of env.ALLOWED_ORIGINS.split(',')) {
      const cleaned = item.trim();
      if (cleaned) explicitOrigins.push(cleaned);
    }
  }

  for (const allowed of explicitOrigins) {
    if (allowed === '*') return true;
    try {
      if (new URL(allowed).origin === parsedOrigin.origin) return true;
    } catch {
      if (allowed === parsedOrigin.origin) return true;
    }
  }

  const host = parsedOrigin.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1') {
    return true;
  }

  if (
    parsedOrigin.protocol === 'https:' &&
    (host.endsWith('.workers.dev') ||
      host.endsWith('.pages.dev') ||
      host.endsWith('.run.app') ||
      host.endsWith('.github.io') ||
      host.endsWith('.usercontent.goog') ||
      host.endsWith('.googleusercontent.com') ||
      host.endsWith('.web.app') ||
      host.endsWith('.firebaseapp.com') ||
      host.endsWith('.vercel.app') ||
      host.endsWith('.netlify.app'))
  ) {
    return true;
  }

  return false;
}

export function buildCorsHeaders(request: Request, env: WorkerEnv): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Key, Cache-Control, Pragma',
    'Access-Control-Expose-Headers': 'X-AI-Provider',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };

  const origin = (request.headers.get('Origin') || '').trim();
  if (origin && isOriginAllowed(origin, request.url, env)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }

  return headers;
}
