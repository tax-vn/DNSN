import express, { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const GDT_BASE = 'https://hoadondientu.gdt.gov.vn/api';
const GDT_TIMEOUT_MS = 25000;

const DATE_DMY_RE = /^\d{2}\/\d{2}\/\d{4}$/;
const SAFE_CODE_RE = /^[A-Za-z0-9._\-\/]{1,40}$/;

function buildGdtHeaders(authHeader?: string, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7',
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    Origin: 'https://hoadondientu.gdt.gov.vn',
    Referer: 'https://hoadondientu.gdt.gov.vn/',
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
  app.use(express.json({ limit: '1mb' }));

  // 1. Health check for frontend proxy auto-detection
  app.get('/api/gdt/health', (_req, res) => {
    res.json({
      ok: true,
      mode: 'BUILTIN_PROXY',
      version: 2,
      target: 'https://hoadondientu.gdt.gov.vn/api',
    });
  });

  // 2. Fetch live captcha from GDT
  app.get('/api/gdt/captcha', async (_req, res) => {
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
          cvalue: cvalue.trim(),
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
    const search = `tdlap=ge=${fromDate}T00:00:00;tdlap=le=${toDate}T23:59:59`;
    const params = new URLSearchParams({
      sort: 'tdlap:desc,khmshdon:asc,shdon:desc',
      size: String(sizeNum),
      search,
    });
    if (state) {
      params.set('state', state);
    }

    try {
      const upstream = await fetchGdt(`${prefix}/${type}?${params.toString()}`, {
        method: 'GET',
        headers: buildGdtHeaders(auth),
      });
      const text = await upstream.text();
      res.status(upstream.status).type('application/json').send(text);
    } catch (err) {
      handleUpstreamError(res, err);
    }
  });

  // 5. Fetch single invoice detail (with line items hdhhdvu)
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

  // Frontend serving: Vite middlewares in dev, static dist in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
