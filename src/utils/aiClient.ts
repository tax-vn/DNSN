import { auth, EXTRA_ADMIN_EMAILS, PRIMARY_ADMIN_EMAIL } from '../firebase/config';
import type {
  AiAttemptLog,
  AiCleanMode,
  AiHealthSnapshot,
  AiTierName,
  ForceTierOption,
} from '../../worker/types';

export type { AiAttemptLog, AiCleanMode, AiHealthSnapshot, AiTierName, ForceTierOption };

const AI_CACHE_STORAGE_KEY = 'qldn_ai_3tier_cache_v1';
const AI_CACHE_TTL_KEY = 'qldn_ai_3tier_cache_ttl_hours_v1';
const AI_WORKER_URL_KEY = 'qldn_ai_worker_base_url_v1';
const DEFAULT_TTL_HOURS = 72; // 3 days (within 24h - 7 days)
const MIN_TTL_HOURS = 24;
const MAX_TTL_HOURS = 168; // 7 days
const MAX_CACHE_ENTRIES = 80;
const CLIENT_TIMEOUT_MS = 38000;

let activeAiUserEmail: string | null = null;
let activeAiPermissionHint = false;
const inFlightAiRequests = new Map<string, Promise<AiInvokeResult>>();

export function setAiClientScope(email: string | null, aiAllowed: boolean): void {
  activeAiUserEmail = email ? email.trim().toLowerCase() : null;
  activeAiPermissionHint = Boolean(aiAllowed);
}

export function getAiClientPermissionHint(): { email: string | null; aiAllowed: boolean } {
  return {
    email: activeAiUserEmail,
    aiAllowed: activeAiPermissionHint,
  };
}

export function normalizeWorkerBaseUrl(raw?: string | null): string {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
      return '';
    }
    return parsed.origin;
  } catch {
    return '';
  }
}

export function getSavedAiWorkerUrl(): string {
  try {
    return normalizeWorkerBaseUrl(window.localStorage.getItem(AI_WORKER_URL_KEY));
  } catch {
    return '';
  }
}

export function setSavedAiWorkerUrl(rawUrl: string): string {
  const normalized = normalizeWorkerBaseUrl(rawUrl);
  try {
    if (normalized) {
      window.localStorage.setItem(AI_WORKER_URL_KEY, normalized);
    } else {
      window.localStorage.removeItem(AI_WORKER_URL_KEY);
    }
  } catch {
    // Ignore storage errors
  }
  return normalized;
}

export function resolveAiApiUrl(path: string, overrideBaseUrl?: string | null): string {
  const explicit = normalizeWorkerBaseUrl(overrideBaseUrl);
  if (explicit) return `${explicit}${path}`;
  const saved = getSavedAiWorkerUrl();
  if (saved) return `${saved}${path}`;
  return path;
}

interface AiCacheEntry {
  key: string;
  createdAt: number;
  expiresAt: number;
  providerUsed: string;
  tier: AiTierName;
  model: string;
  text: string;
  json?: unknown;
}

export interface AiCacheStats {
  count: number;
  estimatedBytes: number;
  ttlHours: number;
}

export interface AiHealthClientResult {
  ok: boolean;
  data?: AiHealthSnapshot;
  status?: number;
  isStaticPreviewUnavailable?: boolean;
  error?: string;
}

export interface AiTestClientResult {
  ok: boolean;
  providerUsed?: string;
  headerProvider?: string;
  tier?: AiTierName;
  model?: string;
  latencyMs?: number;
  output?: string;
  json?: unknown;
  attempts?: AiAttemptLog[];
  status?: number;
  isStaticPreviewUnavailable?: boolean;
  error?: string;
}

export interface AiInvokePayload {
  prompt: string;
  systemPrompt?: string;
  expectJson?: boolean;
  imageBase64?: string;
  imageMimeType?: string;
  cleanMode?: AiCleanMode;
  temperature?: number;
  maxTokens?: number;
  forceTier?: ForceTierOption;
  bypassCache?: boolean;
  cacheTtlHours?: number;
  workerBaseUrl?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface AiInvokeResult {
  ok: boolean;
  fromCache?: boolean;
  providerUsed?: string;
  tier?: AiTierName;
  model?: string;
  text?: string;
  json?: unknown;
  latencyMs?: number;
  attempts?: AiAttemptLog[];
  status?: number;
  isStaticPreviewUnavailable?: boolean;
  error?: string;
}

export function getAiAdminEmails(): string[] {
  return Array.from(
    new Set(
      [PRIMARY_ADMIN_EMAIL, ...EXTRA_ADMIN_EMAILS]
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean)
    )
  );
}

export function isAiAdminEmail(email?: string | null): boolean {
  const normalized = (email || '').trim().toLowerCase();
  if (!normalized) return false;
  return getAiAdminEmails().includes(normalized);
}

export async function getFirebaseBearerToken(): Promise<string | null> {
  try {
    const currentUser = auth?.currentUser;
    if (!currentUser) return null;
    return await currentUser.getIdToken();
  } catch {
    return null;
  }
}

/**
 * Deterministic 64-bit string hash (dual FNV-1a 32-bit) for fast browser localStorage keys.
 */
function hashInputKey(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + ((i & 0xff) << 1);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `ai_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function buildPayloadCacheKey(payload: AiInvokePayload): string {
  const img = payload.imageBase64 || '';
  const imgFingerprint = img
    ? `${img.length}:${img.slice(0, 128)}:${img.slice(-128)}`
    : '';
  const canonical = JSON.stringify({
    u: activeAiUserEmail || 'guest',
    p: payload.prompt.trim(),
    s: (payload.systemPrompt || '').trim(),
    j: Boolean(payload.expectJson),
    c: payload.cleanMode || 'default',
    m: payload.imageMimeType || '',
    i: imgFingerprint,
  });
  return hashInputKey(canonical);
}

export function getAiCacheTtlHours(): number {
  try {
    const raw = Number(window.localStorage.getItem(AI_CACHE_TTL_KEY));
    if (Number.isFinite(raw) && raw >= MIN_TTL_HOURS && raw <= MAX_TTL_HOURS) {
      return Math.round(raw);
    }
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_TTL_HOURS;
}

export function setAiCacheTtlHours(hours: number): number {
  const clamped = Math.min(Math.max(Math.round(hours), MIN_TTL_HOURS), MAX_TTL_HOURS);
  try {
    window.localStorage.setItem(AI_CACHE_TTL_KEY, String(clamped));
  } catch {
    // Ignore storage errors
  }
  return clamped;
}

function readCacheStore(): Record<string, AiCacheEntry> {
  try {
    const raw = window.localStorage.getItem(AI_CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, AiCacheEntry>;
    if (!parsed || typeof parsed !== 'object') return {};
    const now = Date.now();
    const cleaned: Record<string, AiCacheEntry> = {};
    let changed = false;
    for (const [k, entry] of Object.entries(parsed)) {
      if (entry && typeof entry.expiresAt === 'number' && entry.expiresAt > now) {
        cleaned[k] = entry;
      } else {
        changed = true;
      }
    }
    if (changed) {
      window.localStorage.setItem(AI_CACHE_STORAGE_KEY, JSON.stringify(cleaned));
    }
    return cleaned;
  } catch {
    return {};
  }
}

function writeCacheStore(store: Record<string, AiCacheEntry>): void {
  try {
    const entries = Object.values(store).sort((a, b) => b.createdAt - a.createdAt);
    const trimmed = entries.slice(0, MAX_CACHE_ENTRIES);
    const next: Record<string, AiCacheEntry> = {};
    for (const item of trimmed) {
      next[item.key] = item;
    }
    window.localStorage.setItem(AI_CACHE_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota exceeded
  }
}

export function getAiCacheStats(): AiCacheStats {
  const store = readCacheStore();
  const serialized = JSON.stringify(store);
  return {
    count: Object.keys(store).length,
    estimatedBytes: serialized.length * 2,
    ttlHours: getAiCacheTtlHours(),
  };
}

export function clearAiCache(): void {
  inFlightAiRequests.clear();
  try {
    window.localStorage.removeItem(AI_CACHE_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

interface SafeJsonResponse<T> {
  ok: boolean;
  status: number;
  data?: T;
  headerProvider?: string;
  isStaticPreviewUnavailable?: boolean;
  error?: string;
}

async function safeFetchAiJson<T>(
  url: string,
  init: RequestInit,
  options?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<SafeJsonResponse<T>> {
  const externalSignal = options?.signal;
  if (externalSignal?.aborted) {
    return {
      ok: false,
      status: 0,
      error: 'Đã hủy yêu cầu AI theo yêu cầu người dùng.',
    };
  }

  const controller = new AbortController();
  let timedOut = false;
  const effectiveTimeoutMs =
    typeof options?.timeoutMs === 'number' && options.timeoutMs > 0
      ? options.timeoutMs
      : CLIENT_TIMEOUT_MS;
  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, effectiveTimeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const token = await getFirebaseBearerToken();
    if (externalSignal?.aborted) {
      return {
        ok: false,
        status: 0,
        error: 'Đã hủy yêu cầu AI theo yêu cầu người dùng.',
      };
    }
    const headers = new Headers(init.headers || {});
    if (!headers.has('Accept')) {
      headers.set('Accept', 'application/json');
    }
    if (token && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${token}`);
    }

    const res = await fetch(url, {
      ...init,
      headers,
      signal: controller.signal,
    });

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const headerProvider = res.headers.get('X-AI-Provider') || undefined;
    const rawText = await res.text();

    // Detect static-only preview where /api/* returns index.html or 404 HTML
    const looksLikeHtml =
      contentType.includes('text/html') ||
      rawText.trimStart().startsWith('<!DOCTYPE') ||
      rawText.trimStart().startsWith('<html');

    if (res.status === 404 && looksLikeHtml) {
      return {
        ok: false,
        status: 404,
        isStaticPreviewUnavailable: true,
        error:
          'Môi trường Preview tĩnh hiện chưa gắn Cloudflare Worker API (/api/ai-health trả về 404). Khi triển khai với wrangler.jsonc hoặc chạy kèm máy chủ API, hệ thống AI 3 tầng sẽ tự động hoạt động.',
      };
    }

    if (looksLikeHtml) {
      return {
        ok: false,
        status: res.status,
        isStaticPreviewUnavailable: true,
        error:
          'Endpoint API AI đang trả về trang HTML thay vì JSON (chưa có Cloudflare Worker định tuyến /api/*). Vui lòng kiểm tra cấu hình run_worker_first trong wrangler.jsonc.',
      };
    }

    let parsed: T | undefined;
    try {
      parsed = rawText ? (JSON.parse(rawText) as T) : undefined;
    } catch {
      return {
        ok: false,
        status: res.status,
        error: `Phản hồi từ máy chủ AI không đúng định dạng JSON (HTTP ${res.status}).`,
      };
    }

    if (!res.ok) {
      const errObj = parsed as { error?: string } | undefined;
      return {
        ok: false,
        status: res.status,
        data: parsed,
        headerProvider,
        error: errObj?.error || `Máy chủ AI trả về lỗi HTTP ${res.status}.`,
      };
    }

    return {
      ok: true,
      status: res.status,
      data: parsed,
      headerProvider,
    };
  } catch (err) {
    if (externalSignal?.aborted) {
      return {
        ok: false,
        status: 0,
        error: 'Đã hủy yêu cầu AI theo yêu cầu người dùng.',
      };
    }
    const isAbort = timedOut || (err instanceof Error && err.name === 'AbortError');
    return {
      ok: false,
      status: isAbort ? 504 : 0,
      error: isAbort
        ? 'Yêu cầu tới hệ thống AI quá thời gian chờ. Vui lòng thử lại.'
        : `Không thể kết nối tới API AI (${err instanceof Error ? err.message : 'Lỗi mạng'}).`,
    };
  } finally {
    window.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function fetchAiHealth(workerBaseUrl?: string | null): Promise<AiHealthClientResult> {
  const res = await safeFetchAiJson<AiHealthSnapshot>(resolveAiApiUrl('/api/ai-health', workerBaseUrl), {
    method: 'GET',
  });
  if (!res.ok || !res.data) {
    return {
      ok: false,
      status: res.status,
      isStaticPreviewUnavailable: res.isStaticPreviewUnavailable,
      error: res.error || 'Không thể kiểm tra trạng thái 3 tầng AI.',
    };
  }
  return {
    ok: true,
    status: res.status,
    data: res.data,
  };
}

interface RawAiTestResponse {
  ok: boolean;
  providerUsed?: string;
  tier?: AiTierName;
  model?: string;
  latencyMs?: number;
  output?: string;
  json?: unknown;
  attempts?: AiAttemptLog[];
  error?: string;
}

export async function runAiAdminTest(
  forceTier: ForceTierOption,
  prompt?: string,
  expectJson?: boolean,
  workerBaseUrl?: string | null
): Promise<AiTestClientResult> {
  const res = await safeFetchAiJson<RawAiTestResponse>(resolveAiApiUrl('/api/ai-test', workerBaseUrl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      forceTier,
      ...(prompt?.trim() ? { prompt: prompt.trim() } : {}),
      ...(expectJson !== undefined ? { expectJson } : {}),
    }),
  });

  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      isStaticPreviewUnavailable: res.isStaticPreviewUnavailable,
      error: res.error || res.data?.error || 'Kiểm thử AI thất bại.',
      latencyMs: res.data?.latencyMs,
      attempts: res.data?.attempts,
    };
  }

  return {
    ok: true,
    status: res.status,
    providerUsed: res.data?.providerUsed || res.headerProvider,
    headerProvider: res.headerProvider,
    tier: res.data?.tier,
    model: res.data?.model,
    latencyMs: res.data?.latencyMs,
    output: res.data?.output,
    json: res.data?.json,
    attempts: res.data?.attempts,
  };
}

interface RawAiGenerateResponse {
  ok: boolean;
  providerUsed?: string;
  tier?: AiTierName;
  model?: string;
  text?: string;
  json?: unknown;
  latencyMs?: number;
  attempts?: AiAttemptLog[];
  error?: string;
}

export async function invokeAi3Tier(payload: AiInvokePayload): Promise<AiInvokeResult> {
  const useCache = !payload.bypassCache && (!payload.forceTier || payload.forceTier === 'auto');
  const cacheKey = buildPayloadCacheKey(payload);
  const inFlightKey = `${cacheKey}:${payload.forceTier || 'auto'}:${payload.bypassCache ? '1' : '0'}`;

  if (useCache) {
    const store = readCacheStore();
    const cached = store[cacheKey];
    if (cached && cached.expiresAt > Date.now()) {
      return {
        ok: true,
        fromCache: true,
        providerUsed: cached.providerUsed,
        tier: cached.tier,
        model: cached.model,
        text: cached.text,
        json: cached.json,
        latencyMs: 0,
      };
    }
  }

  const existingInFlight = inFlightAiRequests.get(inFlightKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const requestPromise: Promise<AiInvokeResult> = (async () => {
    const res = await safeFetchAiJson<RawAiGenerateResponse>(
      resolveAiApiUrl('/api/ai/generate', payload.workerBaseUrl),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: payload.prompt,
          systemPrompt: payload.systemPrompt,
          expectJson: payload.expectJson,
          imageBase64: payload.imageBase64,
          imageMimeType: payload.imageMimeType,
          cleanMode: payload.cleanMode,
          temperature: payload.temperature,
          maxTokens: payload.maxTokens,
          forceTier: payload.forceTier,
        }),
      },
      {
        timeoutMs: payload.timeoutMs,
        signal: payload.signal,
      }
    );

    if (!res.ok || !res.data?.ok) {
      return {
        ok: false,
        status: res.status,
        isStaticPreviewUnavailable: res.isStaticPreviewUnavailable,
        error: res.error || res.data?.error || 'Không thể xử lý yêu cầu AI.',
        latencyMs: res.data?.latencyMs,
        attempts: res.data?.attempts,
      };
    }

    const providerUsed = res.headerProvider || res.data.providerUsed || `${res.data.tier}:${res.data.model}`;

    if (useCache && res.data.tier && res.data.model && typeof res.data.text === 'string') {
      const ttlHours = payload.cacheTtlHours
        ? Math.min(Math.max(payload.cacheTtlHours, MIN_TTL_HOURS), MAX_TTL_HOURS)
        : getAiCacheTtlHours();
      const store = readCacheStore();
      store[cacheKey] = {
        key: cacheKey,
        createdAt: Date.now(),
        expiresAt: Date.now() + ttlHours * 3600 * 1000,
        providerUsed,
        tier: res.data.tier,
        model: res.data.model,
        text: res.data.text,
        json: res.data.json,
      };
      writeCacheStore(store);
    }

    return {
      ok: true,
      fromCache: false,
      providerUsed,
      tier: res.data.tier,
      model: res.data.model,
      text: res.data.text,
      json: res.data.json,
      latencyMs: res.data.latencyMs,
      attempts: res.data.attempts,
    };
  })();

  inFlightAiRequests.set(inFlightKey, requestPromise);
  try {
    return await requestPromise;
  } finally {
    inFlightAiRequests.delete(inFlightKey);
  }
}
