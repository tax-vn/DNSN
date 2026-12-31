import crypto from 'crypto';
import express, { Request, Response } from 'express';
import fs from 'fs';
import http from 'http';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';
import { handleAiApiRequest } from './worker/index';
import type { WorkerEnv } from './worker/types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveServerPort(): number {
  const portArgIdx = process.argv.indexOf('--port');
  if (portArgIdx !== -1 && process.argv[portArgIdx + 1]) {
    const parsed = Number(process.argv[portArgIdx + 1]);
    if (Number.isInteger(parsed) && parsed > 0 && parsed < 65536) {
      return parsed;
    }
  }
  const envPort = Number(process.env.PORT || 3000);
  return Number.isInteger(envPort) && envPort > 0 && envPort < 65536 ? envPort : 3000;
}

const PORT = resolveServerPort();
const GDT_BASE = 'https://hoadondientu.gdt.gov.vn/api';
const GDT_TIMEOUT_MS = 25000;
const PROVIDER_PDF_TIMEOUT_MS = 18000;
const MAX_PROVIDER_PDF_BYTES = 15 * 1024 * 1024; // 15 MB

const DATE_DMY_RE = /^\d{2}\/\d{2}\/\d{4}$/;
const SAFE_CODE_RE = /^[A-Za-z0-9._\-\/]{1,40}$/;

// Strict allowlist of official Vietnamese e-invoice provider domains for server-side PDF proxying (SSRF protection)
const ALLOWED_PROVIDER_PDF_DOMAINS = [
  'meinvoice.vn',
  'misa.vn',
  'ehoadon.vn',
  'bkav.com.vn',
  'sinvoice.viettel.vn',
  'vinvoice.viettel.vn',
  'vnpt-invoice.com.vn',
  'easyinvoice.vn',
  'easyinvoice.com.vn',
  'einvoice.vn',
  'einvoice.com.vn',
  'minvoice.vn',
  'minvoice.com.vn',
  'fpt.com.vn',
  'cyberbill.vn',
  'mobifoneinvoice.vn',
  'matbao.in',
  'matbao.net',
  'hoadon.vn',
  'hoadondientu.vn',
  'efy.com.vn',
  'ihoadon.vn',
  'ts24.com.vn',
  'smartvas.vn',
  'vietinvoice.vn',
  'hilo.com.vn',
  'newinvoice.vn',
  'fast.com.vn',
  'bravo.com.vn',
  'vin-hoadon.com',
  'vinhoadon.com',
  'xcyber.vn',
  'cyberlotus.com',
  'acman.vn',
  'softdreams.vn',
  'thaison.vn',
];

function isAllowedProviderPdfUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
      return null;
    }
    if (net.isIP(host) !== 0) {
      return null;
    }
    const allowed = ALLOWED_PROVIDER_PDF_DOMAINS.some(
      (domain) => host === domain || host.endsWith(`.${domain}`)
    );
    if (!allowed) return null;
    return parsed;
  } catch {
    return null;
  }
}

function isPdfBuffer(buf: Buffer): boolean {
  return buf.length >= 5 && buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46 && buf[4] === 0x2d;
}

function buildGdtHeaders(authHeader?: string, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'vi',
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    Origin: 'https://hoadondientu.gdt.gov.vn',
    Referer: 'https://hoadondientu.gdt.gov.vn/',
    'request-id': crypto.randomUUID(),
    Action: '',
    'End-Point': '/',
    ...extra,
  };
  if (authHeader && authHeader.startsWith('Bearer ')) {
    headers.Authorization = authHeader;
  }
  return headers;
}

async function fetchGdt(
  endpointPath: string,
  init: { method?: 'GET' | 'POST'; headers?: Record<string, string>; body?: string } = {}
): Promise<globalThis.Response> {
  if (!endpointPath.startsWith('/')) {
    throw new Error('Invalid GDT endpoint path');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GDT_TIMEOUT_MS);
  try {
    return await fetch(`${GDT_BASE}${endpointPath}`, {
      method: init.method ?? 'GET',
      headers: init.headers,
      body: init.body,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function extractBearer(req: Request): string | null {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ') && auth.length > 10 && auth.length < 4096) {
    return auth;
  }
  return null;
}

function handleUpstreamError(res: Response, err: unknown) {
  const e = err as Error & { name?: string };
  if (e?.name === 'AbortError') {
    res.status(504).json({
      error: 'Cổng hoadondientu.gdt.gov.vn phản hồi quá chậm (quá 25 giây). Vui lòng thử lại.',
    });
    return;
  }
  res.status(502).json({
    error: `Không thể kết nối tới cổng Tổng cục Thuế (${e?.message || 'Lỗi mạng'}).`,
  });
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '8mb' }));

  const buildLocalWorkerEnv = (): WorkerEnv => ({
    ADMIN_EMAILS: process.env.ADMIN_EMAILS || process.env.VITE_ADMIN_EMAILS || 'thongbao.khaithue@gmail.com',
    AI_ADMIN_ONLY: process.env.AI_ADMIN_ONLY || 'false',
    ADMIN_API_SECRET: process.env.ADMIN_API_SECRET,
    FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || 'gen-lang-client-0331175774',
    FIREBASE_DATABASE_ID:
      process.env.FIREBASE_DATABASE_ID ||
      process.env.VITE_FIREBASE_DATABASE_ID ||
      'ai-studio-qunldoanhnghipsi-142da569-f498-4090-8602-06e696ed680b',
    FIREBASE_WEB_API_KEY: process.env.FIREBASE_WEB_API_KEY || process.env.VITE_FIREBASE_API_KEY,
    ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS,
    APP_URL: process.env.APP_URL,
    CF_AI_MODELS: process.env.CF_AI_MODELS,
    CF_AI_VISION_MODELS: process.env.CF_AI_VISION_MODELS,
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    GROQ_API_KEYS: process.env.GROQ_API_KEYS,
    GROQ_MODELS: process.env.GROQ_MODELS,
    GROQ_VISION_MODELS: process.env.GROQ_VISION_MODELS,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    GEMINI_API_KEYS: process.env.GEMINI_API_KEYS,
    GEMINI_MODELS: process.env.GEMINI_MODELS,
  });

  // 0. 3-Tier AI Pipeline routes (mirrors Cloudflare Worker /api/ai-health, /api/ai-test, /api/ai/generate, /api/ai)
  const bridgeWorkerAiRoute = async (req: Request, res: Response) => {
    try {
      const protocol = req.protocol || 'http';
      const host = req.get('host') || `localhost:${PORT}`;
      const fullUrl = `${protocol}://${host}${req.originalUrl}`;
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === 'string') headers.set(k, v);
        else if (Array.isArray(v) && v.length > 0) headers.set(k, v.join(', '));
      }
      const hasBody = req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS';
      const webReq = new globalThis.Request(fullUrl, {
        method: req.method,
        headers,
        body: hasBody ? JSON.stringify(req.body ?? {}) : undefined,
      });
      const workerRes = await handleAiApiRequest(webReq, buildLocalWorkerEnv());
      if (!workerRes) {
        res.status(404).json({ ok: false, error: 'Không tìm thấy endpoint AI.' });
        return;
      }
      res.status(workerRes.status);
      workerRes.headers.forEach((value, key) => {
        res.setHeader(key, value);
      });
      const text = await workerRes.text();
      res.send(text);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: `Lỗi xử lý tầng AI cục bộ: ${err instanceof Error ? err.message : 'Không xác định'}`,
      });
    }
  };

  app.all(['/api/ai-health', '/api/ai-test', '/api/ai/generate', '/api/ai'], (req, res) => {
    void bridgeWorkerAiRoute(req, res);
  });

  // 1. Health check for frontend proxy auto-detection
  app.get('/api/gdt/health', (_req, res) => {
    res.json({
      ok: true,
      mode: 'BUILTIN_PROXY',
      version: 7,
      target: 'https://hoadondientu.gdt.gov.vn/api',
    });
  });

  // 2. Fetch live captcha from GDT
  app.get('/api/gdt/captcha', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    try {
      const upstream = await fetchGdt('/captcha', {
        method: 'GET',
        headers: buildGdtHeaders(),
      });
      const text = await upstream.text();
      res.status(upstream.status).type('application/json').send(text);
    } catch (err) {
      handleUpstreamError(res, err);
    }
  });

  // 3. Authenticate taxpayer account (never logs password/token)
  app.post('/api/gdt/authenticate', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    try {
      const { username, password, ckey, cvalue } = (req.body ?? {}) as Record<string, unknown>;
      if (
        typeof username !== 'string' ||
        typeof password !== 'string' ||
        typeof ckey !== 'string' ||
        typeof cvalue !== 'string' ||
        !username.trim() ||
        !password ||
        !ckey.trim() ||
        !cvalue.trim()
      ) {
        res.status(400).json({ error: 'Vui lòng nhập đầy đủ MST, mật khẩu và mã Captcha.' });
        return;
      }

      const upstream = await fetchGdt('/security-taxpayer/authenticate', {
        method: 'POST',
        headers: buildGdtHeaders(undefined, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          username: username.trim(),
          password,
          ckey: ckey.trim(),
          cvalue: cvalue.trim().toUpperCase(),
        }),
      });

      const text = await upstream.text();
      res.status(upstream.status).type('application/json').send(text);
    } catch (err) {
      handleUpstreamError(res, err);
    }
  });

  // 4. Query purchase or sold invoices (standard or POS sco-query)
  app.get('/api/gdt/invoices', async (req, res) => {
    const auth = extractBearer(req);
    if (!auth) {
      res.status(401).json({ error: 'Thiếu mã phiên đăng nhập Tổng cục Thuế.' });
      return;
    }

    const type = req.query.type === 'sold' ? 'sold' : req.query.type === 'purchase' ? 'purchase' : null;
    const fromDate = typeof req.query.fromDate === 'string' ? req.query.fromDate.trim() : '';
    const toDate = typeof req.query.toDate === 'string' ? req.query.toDate.trim() : '';
    const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
    const sco = req.query.sco === '1' || req.query.sco === 'true';
    const sizeNum = Math.min(Math.max(Number(req.query.size) || 50, 1), 50);

    if (!type || !DATE_DMY_RE.test(fromDate) || !DATE_DMY_RE.test(toDate)) {
      res.status(400).json({ error: 'Tham số truy vấn loại hóa đơn hoặc ngày (dd/mm/yyyy) không hợp lệ.' });
      return;
    }

    const prefix = sco ? '/sco-query/invoices' : '/query/invoices';
    const queryStr = `sort=tdlap:desc&size=${sizeNum}${
      state ? `&state=${encodeURIComponent(state)}` : ''
    }&search=tdlap=ge=${fromDate}T00:00:00;tdlap=le=${toDate}T23:59:59`;

    try {
      const upstream = await fetchGdt(`${prefix}/${type}?${queryStr}`, {
        method: 'GET',
        headers: buildGdtHeaders(auth),
      });
      const text = await upstream.text();
      res.status(upstream.status).type('application/json').send(text);
    } catch (err) {
      handleUpstreamError(res, err);
    }
  });

  // 5. Fetch single invoice detail (with line items hdhhdvu, msttcgp, ttkhac, notice fields)
  app.get('/api/gdt/invoice-detail', async (req, res) => {
    const auth = extractBearer(req);
    if (!auth) {
      res.status(401).json({ error: 'Thiếu mã phiên đăng nhập Tổng cục Thuế.' });
      return;
    }

    const nbmst = typeof req.query.nbmst === 'string' ? req.query.nbmst.trim() : '';
    const khhdon = typeof req.query.khhdon === 'string' ? req.query.khhdon.trim() : '';
    const shdon = typeof req.query.shdon === 'string' ? req.query.shdon.trim() : '';
    const khmshdon = typeof req.query.khmshdon === 'string' ? req.query.khmshdon.trim() : '';
    const sco = req.query.sco === '1' || req.query.sco === 'true';

    if (
      !SAFE_CODE_RE.test(nbmst) ||
      !SAFE_CODE_RE.test(khhdon) ||
      !SAFE_CODE_RE.test(shdon) ||
      !SAFE_CODE_RE.test(khmshdon)
    ) {
      res.status(400).json({ error: 'Thông tin định danh hóa đơn không hợp lệ.' });
      return;
    }

    const prefix = sco ? '/sco-query/invoices/detail' : '/query/invoices/detail';
    const params = new URLSearchParams({ nbmst, khhdon, shdon, khmshdon });

    try {
      const upstream = await fetchGdt(`${prefix}?${params.toString()}`, {
        method: 'GET',
        headers: buildGdtHeaders(auth),
      });
      const text = await upstream.text();
      res.status(upstream.status).type('application/json').send(text);
    } catch (err) {
      handleUpstreamError(res, err);
    }
  });

  // 6. Export raw XML / ZIP archive from GDT
  app.get('/api/gdt/export-xml', async (req, res) => {
    const auth = extractBearer(req);
    if (!auth) {
      res.status(401).json({ error: 'Thiếu mã phiên đăng nhập Tổng cục Thuế.' });
      return;
    }

    const nbmst = typeof req.query.nbmst === 'string' ? req.query.nbmst.trim() : '';
    const khhdon = typeof req.query.khhdon === 'string' ? req.query.khhdon.trim() : '';
    const shdon = typeof req.query.shdon === 'string' ? req.query.shdon.trim() : '';
    const khmshdon = typeof req.query.khmshdon === 'string' ? req.query.khmshdon.trim() : '';
    const sco = req.query.sco === '1' || req.query.sco === 'true';

    if (
      !SAFE_CODE_RE.test(nbmst) ||
      !SAFE_CODE_RE.test(khhdon) ||
      !SAFE_CODE_RE.test(shdon) ||
      !SAFE_CODE_RE.test(khmshdon)
    ) {
      res.status(400).json({ error: 'Thông tin định danh hóa đơn để tải XML không hợp lệ.' });
      return;
    }

    const prefix = sco ? '/sco-query/invoices/export-xml' : '/query/invoices/export-xml';
    const params = new URLSearchParams({ nbmst, khhdon, shdon, khmshdon });

    try {
      const upstream = await fetchGdt(`${prefix}?${params.toString()}`, {
        method: 'GET',
        headers: buildGdtHeaders(auth, { Accept: 'application/zip, application/xml, */*' }),
      });

      const arrayBuf = await upstream.arrayBuffer();
      const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
      res.status(upstream.status).type(contentType).send(Buffer.from(arrayBuf));
    } catch (err) {
      handleUpstreamError(res, err);
    }
  });

  // 6b. Export original Excel (.xlsx) from GDT portal (export-excel-purchase / export-excel-sold)
  app.get('/api/gdt/export-excel', async (req, res) => {
    const auth = extractBearer(req);
    if (!auth) {
      res.status(401).json({ error: 'Thiếu mã phiên đăng nhập Tổng cục Thuế.' });
      return;
    }

    const type = req.query.type === 'sold' ? 'sold' : req.query.type === 'purchase' ? 'purchase' : null;
    const fromDate = typeof req.query.fromDate === 'string' ? req.query.fromDate.trim() : '';
    const toDate = typeof req.query.toDate === 'string' ? req.query.toDate.trim() : '';
    const sco = req.query.sco === '1' || req.query.sco === 'true';

    if (!type || !DATE_DMY_RE.test(fromDate) || !DATE_DMY_RE.test(toDate)) {
      res.status(400).json({ error: 'Tham số tải bảng kê Excel gốc (loại hóa đơn / ngày) không hợp lệ.' });
      return;
    }

    const prefix = sco ? '/sco-query/invoices' : '/query/invoices';
    const queryStr = `sort=tdlap:desc&search=tdlap=ge=${fromDate}T00:00:00;tdlap=le=${toDate}T23:59:59`;

    try {
      const upstream = await fetchGdt(`${prefix}/export-excel-${type}?${queryStr}`, {
        method: 'GET',
        headers: buildGdtHeaders(auth, {
          Accept: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/octet-stream, */*',
        }),
      });

      const arrayBuf = await upstream.arrayBuffer();
      const contentType =
        upstream.headers.get('content-type') ||
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      res.status(upstream.status).type(contentType).send(Buffer.from(arrayBuf));
    } catch (err) {
      handleUpstreamError(res, err);
    }
  });

  // 7. Query real Form 04/SS-HĐĐT error notices & related replacement/adjustment invoices from GDT
  app.get('/api/gdt/notice-04', async (req, res) => {
    const auth = extractBearer(req);
    if (!auth) {
      res.status(401).json({ error: 'Thiếu mã phiên đăng nhập Tổng cục Thuế.' });
      return;
    }

    const nbmst = typeof req.query.nbmst === 'string' ? req.query.nbmst.trim() : '';
    const khhdon = typeof req.query.khhdon === 'string' ? req.query.khhdon.trim() : '';
    const shdon = typeof req.query.shdon === 'string' ? req.query.shdon.trim() : '';
    const khmshdon = typeof req.query.khmshdon === 'string' ? req.query.khmshdon.trim() : '';
    const sco = req.query.sco === '1' || req.query.sco === 'true';

    if (
      !SAFE_CODE_RE.test(nbmst) ||
      !SAFE_CODE_RE.test(khhdon) ||
      !SAFE_CODE_RE.test(shdon) ||
      !SAFE_CODE_RE.test(khmshdon)
    ) {
      res.status(400).json({ error: 'Thông tin định danh hóa đơn để tra cứu Mẫu 04/SS không hợp lệ.' });
      return;
    }

    const params = new URLSearchParams({ nbmst, khhdon, shdon, khmshdon });
    const detailPath = `${sco ? '/sco-query/invoices/detail' : '/query/invoices/detail'}?${params.toString()}`;
    const relatedPath = `${sco ? '/sco-query/invoices/related-invoices' : '/query/invoices/related-invoices'}?${params.toString()}`;
    const noticeSearch = `mst==${nbmst}`;
    const noticesPath = `${sco ? '/sco-query/notices' : '/query/notices'}?sort=ntbao:desc&size=20&search=${encodeURIComponent(noticeSearch)}`;

    try {
      const [detailRes, relatedRes, noticesRes] = await Promise.all([
        fetchGdt(detailPath, { method: 'GET', headers: buildGdtHeaders(auth) }),
        fetchGdt(relatedPath, { method: 'GET', headers: buildGdtHeaders(auth) }).catch(() => null),
        fetchGdt(noticesPath, { method: 'GET', headers: buildGdtHeaders(auth) }).catch(() => null),
      ]);

      if (detailRes.status === 401 || relatedRes?.status === 401 || noticesRes?.status === 401) {
        res.status(401).json({ error: 'Phiên đăng nhập Tổng cục Thuế đã hết hạn.' });
        return;
      }

      const detailJson = detailRes.ok ? await detailRes.json().catch(() => null) : null;
      const relatedJson = relatedRes && relatedRes.ok ? await relatedRes.json().catch(() => null) : null;
      const noticesJson = noticesRes && noticesRes.ok ? await noticesRes.json().catch(() => null) : null;

      // If GDT returned a real notice matching this invoice and it has an id, attempt to fetch genuine notice XML
      let noticeXml: string | null = null;
      const noticeRows: Record<string, unknown>[] = Array.isArray(noticesJson)
        ? (noticesJson as Record<string, unknown>[])
        : Array.isArray((noticesJson as { datas?: unknown[] } | null)?.datas)
        ? ((noticesJson as { datas: Record<string, unknown>[] }).datas)
        : [];

      const normShdon = shdon.replace(/^0+/, '') || shdon;
      const normKhhdon = khhdon.toUpperCase();
      const matchedNotice = noticeRows.find((n) => {
        const items = Array.isArray(n.hdss)
          ? (n.hdss as Record<string, unknown>[])
          : Array.isArray(n.dshdon)
          ? (n.dshdon as Record<string, unknown>[])
          : Array.isArray(n.cttbss)
          ? (n.cttbss as Record<string, unknown>[])
          : [n];
        return items.some((it) => {
          const sNo = String(it.shdon ?? '').trim();
          const sSer = String(it.khhdon ?? '').trim().toUpperCase();
          const sNoNorm = sNo.replace(/^0+/, '') || sNo;
          return sNoNorm === normShdon && (!sSer || sSer === normKhhdon || normKhhdon.endsWith(sSer));
        });
      });

      const noticeId = matchedNotice?.id ? String(matchedNotice.id).trim() : '';
      if (noticeId && /^[A-Za-z0-9._\-]{1,80}$/.test(noticeId)) {
        try {
          const exportPath = `${sco ? '/sco-query/notices/export-xml' : '/query/notices/export-xml'}?id=${encodeURIComponent(noticeId)}`;
          const xmlRes = await fetchGdt(exportPath, {
            method: 'GET',
            headers: buildGdtHeaders(auth, { Accept: 'application/xml, text/xml, application/zip, */*' }),
          });
          if (xmlRes.ok) {
            const rawText = await xmlRes.text();
            if (rawText.trim().startsWith('<')) {
              noticeXml = rawText;
            }
          }
        } catch {
          // Optional genuine notice XML export — never fabricate fallback XML
        }
      }

      res.json({
        ok: true,
        detail: detailJson,
        related: relatedJson,
        notices: matchedNotice ? [matchedNotice] : [],
        noticeXml,
      });
    } catch (err) {
      handleUpstreamError(res, err);
    }
  });

  // 8. Fetch supplier's PDF representation via strict allowlisted HTTPS provider domains (SSRF-safe)
  app.get('/api/gdt/provider-pdf', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    let currentUrl = isAllowedProviderPdfUrl(rawUrl);
    if (!currentUrl) {
      res.status(400).json({
        error: 'Đường dẫn tải PDF không thuộc danh sách tên miền nhà cung cấp hóa đơn điện tử hợp lệ.',
        requiresPortal: true,
      });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROVIDER_PDF_TIMEOUT_MS);

    try {
      let upstream: globalThis.Response | null = null;
      for (let hops = 0; hops < 4; hops++) {
        upstream = await fetch(currentUrl.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            Accept: 'application/pdf, application/octet-stream, */*',
            'Accept-Language': 'vi-VN,vi;q=0.9',
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            Referer: `${currentUrl.origin}/`,
          },
        });

        if (upstream.status >= 300 && upstream.status < 400) {
          const location = upstream.headers.get('location');
          if (!location) break;
          let resolvedNext: URL;
          try {
            resolvedNext = new URL(location, currentUrl);
          } catch {
            res.status(422).json({ error: 'Chuyển hướng từ nhà cung cấp không hợp lệ.', requiresPortal: true });
            return;
          }
          const validatedNext = isAllowedProviderPdfUrl(resolvedNext.toString());
          if (!validatedNext) {
            res.status(422).json({
              error: 'Tên miền chuyển hướng không nằm trong danh sách nhà cung cấp hóa đơn hợp lệ.',
              requiresPortal: true,
            });
            return;
          }
          currentUrl = validatedNext;
          continue;
        }
        break;
      }

      if (!upstream || !upstream.ok) {
        res.status(422).json({
          error: `Cổng nhà cung cấp phản hồi HTTP ${upstream?.status ?? 502} (có thể yêu cầu nhập Captcha trực tiếp).`,
          requiresPortal: true,
        });
        return;
      }

      const contentLen = Number(upstream.headers.get('content-length') || '0');
      if (contentLen > MAX_PROVIDER_PDF_BYTES) {
        res.status(413).json({ error: 'Tệp PDF vượt quá giới hạn kích thước 15 MB.', requiresPortal: true });
        return;
      }

      const buf = Buffer.from(await upstream.arrayBuffer());
      if (buf.length > MAX_PROVIDER_PDF_BYTES) {
        res.status(413).json({ error: 'Tệp PDF vượt quá giới hạn kích thước 15 MB.', requiresPortal: true });
        return;
      }

      if (!isPdfBuffer(buf)) {
        res.status(422).json({
          error: 'Cổng nhà cung cấp yêu cầu xác nhận Captcha hoặc trả về trang tra cứu thay vì file PDF trực tiếp.',
          requiresPortal: true,
        });
        return;
      }

      res
        .status(200)
        .setHeader('Content-Type', 'application/pdf')
        .setHeader('X-Content-Type-Options', 'nosniff')
        .setHeader('X-PDF-Source', 'PROVIDER_DIRECT')
        .send(buf);
    } catch (err) {
      const e = err as Error & { name?: string };
      if (e?.name === 'AbortError') {
        res.status(504).json({
          error: 'Cổng nhà cung cấp hóa đơn phản hồi quá chậm khi tải PDF.',
          requiresPortal: true,
        });
        return;
      }
      res.status(422).json({
        error: 'Không thể tải trực tiếp file PDF gốc từ cổng nhà cung cấp hóa đơn điện tử (có thể yêu cầu xác nhận Captcha trên cổng NCC).',
        requiresPortal: true,
      });
    } finally {
      clearTimeout(timer);
    }
  });

  const httpServer = http.createServer(app);
  httpServer.on('clientError', (_err, socket) => {
    if (socket.writable && !socket.destroyed) {
      socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    } else {
      socket.destroy();
    }
  });

  // Frontend serving: Vite middlewares in dev, static dist in production
  const isProd = process.env.NODE_ENV === 'production';
  let viteServer: { close: () => Promise<void> } | null = null;
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: {
          server: httpServer,
        },
      },
      appType: 'spa',
    });
    viteServer = vite;
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  let bindRetries = 0;
  const MAX_BIND_RETRIES = 6;
  const startListening = () => {
    httpServer.listen(PORT, '0.0.0.0', () => {
      console.log(`Server running on http://0.0.0.0:${PORT}`);
    });
  };

  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE' && bindRetries < MAX_BIND_RETRIES) {
      bindRetries += 1;
      console.warn(
        `[server] Port ${PORT} busy during restart, retrying (${bindRetries}/${MAX_BIND_RETRIES})...`
      );
      setTimeout(startListening, 400);
      return;
    }
    console.error('[server] HTTP server error:', err);
    process.exit(1);
  });

  let shuttingDown = false;
  const gracefulShutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[server] Received ${signal}, shutting down cleanly...`);
    const forceExitTimer = setTimeout(() => process.exit(0), 2500);
    forceExitTimer.unref();
    void (async () => {
      try {
        if (viteServer) {
          await viteServer.close();
        }
      } catch {
        // Ignore close errors during shutdown
      }
      httpServer.close(() => {
        process.exit(0);
      });
    })();
  };

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    console.error('[server] Unhandled promise rejection:', reason);
  });
  process.on('uncaughtException', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EPIPE' || err.code === 'ECONNRESET' || err.code === 'ERR_STREAM_PREMATURE_CLOSE') {
      return;
    }
    console.error('[server] Uncaught exception:', err);
  });

  startListening();
}

startServer().catch((err) => {
  console.error('[server] Failed to start server:', err);
  process.exit(1);
});
