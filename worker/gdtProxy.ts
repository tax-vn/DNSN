import { WorkerEnv } from './types';

const GDT_BASE = 'https://hoadondientu.gdt.gov.vn/api';
const GDT_TIMEOUT_MS = 20000;
const PDF_TIMEOUT_MS = 16000;

const ALLOWED_PDF_DOMAINS = [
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

const GDT_ROUTES = new Set([
  '/health',
  '/captcha',
  '/authenticate',
  '/invoices',
  '/invoice-detail',
  '/export-xml',
  '/export-excel',
  '/notice-04',
  '/provider-pdf',
]);

function isAllowedPdfUrl(raw: string): URL | null {
  try {
    const u = new URL(String(raw || '').trim());
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    const h = u.hostname.toLowerCase().replace(/\.$/, '');
    if (!h || h === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(':')) return null;
    if (!ALLOWED_PDF_DOMAINS.some((d) => h === d || h.endsWith(`.${d}`))) return null;
    return u;
  } catch {
    return null;
  }
}

function gdtHeaders(auth: string, extra: Record<string, string> = {}): Record<string, string> {
  const h: Record<string, string> = {
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'vi',
    Origin: 'https://hoadondientu.gdt.gov.vn',
    Referer: 'https://hoadondientu.gdt.gov.vn/',
    'request-id': crypto.randomUUID(),
    Action: '',
    'End-Point': '/',
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    ...extra,
  };
  if (auth && auth.startsWith('Bearer ')) {
    h.Authorization = auth;
  }
  return h;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function resolveGdtRoute(pathname: string): string | null {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (GDT_ROUTES.has(clean)) return clean;
  if (clean.startsWith('/api/gdt/')) {
    const sub = clean.slice('/api/gdt'.length);
    if (GDT_ROUTES.has(sub)) return sub;
  }
  return null;
}

function buildGdtCorsHeaders(request: Request): Record<string, string> {
  const origin = (request.headers.get('Origin') || '').trim();
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Key, Cache-Control, Pragma',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}

export async function handleGdtProxyRequest(
  request: Request,
  _env: WorkerEnv
): Promise<Response | null> {
  const url = new URL(request.url);
  const p = resolveGdtRoute(url.pathname);
  if (!p) return null;

  const cors = buildGdtCorsHeaders(request);
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: cors });
  }

  const auth = request.headers.get('Authorization') || '';

  try {
    if (p === '/health') {
      return new Response(
        JSON.stringify({ ok: true, mode: 'CUSTOM_PROXY', version: 7, target: GDT_BASE, ai3Tier: true }),
        { headers: { 'Content-Type': 'application/json', ...cors } }
      );
    }

    if (p === '/captcha' && request.method === 'GET') {
      const r = await fetchWithTimeout(`${GDT_BASE}/captcha`, { headers: gdtHeaders('') }, GDT_TIMEOUT_MS);
      return new Response(await r.text(), {
        status: r.status,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          ...cors,
        },
      });
    }

    if (p === '/authenticate' && request.method === 'POST') {
      const body = await request.text();
      const r = await fetchWithTimeout(
        `${GDT_BASE}/security-taxpayer/authenticate`,
        {
          method: 'POST',
          headers: gdtHeaders('', { 'Content-Type': 'application/json' }),
          body,
        },
        GDT_TIMEOUT_MS
      );
      return new Response(await r.text(), {
        status: r.status,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors },
      });
    }

    if (p === '/invoices' && request.method === 'GET') {
      const type = url.searchParams.get('type') === 'sold' ? 'sold' : 'purchase';
      const fromDate = url.searchParams.get('fromDate') || '';
      const toDate = url.searchParams.get('toDate') || '';
      const state = url.searchParams.get('state') || '';
      const size = url.searchParams.get('size') || '50';
      const sco = url.searchParams.get('sco') === '1' || url.searchParams.get('sco') === 'true';
      const prefix = sco ? '/sco-query/invoices/' : '/query/invoices/';
      const qs = `sort=tdlap:desc&size=${encodeURIComponent(size)}${
        state ? `&state=${encodeURIComponent(state)}` : ''
      }&search=tdlap=ge=${fromDate}T00:00:00;tdlap=le=${toDate}T23:59:59`;
      const r = await fetchWithTimeout(
        `${GDT_BASE}${prefix}${type}?${qs}`,
        { headers: gdtHeaders(auth) },
        GDT_TIMEOUT_MS
      );
      return new Response(await r.text(), {
        status: r.status,
        headers: { 'Content-Type': 'application/json', ...cors },
      });
    }

    if (p === '/invoice-detail' && request.method === 'GET') {
      const sco = url.searchParams.get('sco') === '1' || url.searchParams.get('sco') === 'true';
      const prefix = sco ? '/sco-query/invoices/detail?' : '/query/invoices/detail?';
      const qs = new URLSearchParams({
        nbmst: url.searchParams.get('nbmst') || '',
        khhdon: url.searchParams.get('khhdon') || '',
        shdon: url.searchParams.get('shdon') || '',
        khmshdon: url.searchParams.get('khmshdon') || '',
      });
      const r = await fetchWithTimeout(
        `${GDT_BASE}${prefix}${qs.toString()}`,
        { headers: gdtHeaders(auth) },
        GDT_TIMEOUT_MS
      );
      return new Response(await r.text(), {
        status: r.status,
        headers: { 'Content-Type': 'application/json', ...cors },
      });
    }

    if (p === '/export-xml' && request.method === 'GET') {
      const sco = url.searchParams.get('sco') === '1' || url.searchParams.get('sco') === 'true';
      const prefix = sco ? '/sco-query/invoices/export-xml?' : '/query/invoices/export-xml?';
      const qs = new URLSearchParams({
        nbmst: url.searchParams.get('nbmst') || '',
        khhdon: url.searchParams.get('khhdon') || '',
        shdon: url.searchParams.get('shdon') || '',
        khmshdon: url.searchParams.get('khmshdon') || '',
      });
      const r = await fetchWithTimeout(
        `${GDT_BASE}${prefix}${qs.toString()}`,
        { headers: gdtHeaders(auth, { Accept: 'application/zip, application/xml, */*' }) },
        GDT_TIMEOUT_MS
      );
      return new Response(await r.arrayBuffer(), {
        status: r.status,
        headers: {
          'Content-Type': r.headers.get('content-type') || 'application/octet-stream',
          ...cors,
        },
      });
    }

    if (p === '/export-excel' && request.method === 'GET') {
      const type = url.searchParams.get('type') === 'sold' ? 'sold' : 'purchase';
      const fromDate = url.searchParams.get('fromDate') || '';
      const toDate = url.searchParams.get('toDate') || '';
      const sco = url.searchParams.get('sco') === '1' || url.searchParams.get('sco') === 'true';
      const prefix = sco ? '/sco-query/invoices/' : '/query/invoices/';
      const qs = `sort=tdlap:desc&search=tdlap=ge=${fromDate}T00:00:00;tdlap=le=${toDate}T23:59:59`;
      const r = await fetchWithTimeout(
        `${GDT_BASE}${prefix}export-excel-${type}?${qs}`,
        {
          headers: gdtHeaders(auth, {
            Accept: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/octet-stream, */*',
          }),
        },
        GDT_TIMEOUT_MS
      );
      return new Response(await r.arrayBuffer(), {
        status: r.status,
        headers: {
          'Content-Type':
            r.headers.get('content-type') ||
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          ...cors,
        },
      });
    }

    if (p === '/notice-04' && request.method === 'GET') {
      const sco = url.searchParams.get('sco') === '1' || url.searchParams.get('sco') === 'true';
      const nbmst = url.searchParams.get('nbmst') || '';
      const khhdon = url.searchParams.get('khhdon') || '';
      const shdon = url.searchParams.get('shdon') || '';
      const khmshdon = url.searchParams.get('khmshdon') || '';
      const qs = new URLSearchParams({ nbmst, khhdon, shdon, khmshdon });
      const detailPath = (sco ? '/sco-query/invoices/detail?' : '/query/invoices/detail?') + qs.toString();
      const relPath =
        (sco ? '/sco-query/invoices/related-invoices?' : '/query/invoices/related-invoices?') + qs.toString();
      const noticePath =
        (sco ? '/sco-query/notices' : '/query/notices') +
        `?sort=ntbao:desc&size=20&search=${encodeURIComponent(`mst==${nbmst}`)}`;
      const [dRes, rRes, nRes] = await Promise.all([
        fetchWithTimeout(`${GDT_BASE}${detailPath}`, { headers: gdtHeaders(auth) }, GDT_TIMEOUT_MS),
        fetchWithTimeout(`${GDT_BASE}${relPath}`, { headers: gdtHeaders(auth) }, GDT_TIMEOUT_MS).catch(() => null),
        fetchWithTimeout(`${GDT_BASE}${noticePath}`, { headers: gdtHeaders(auth) }, GDT_TIMEOUT_MS).catch(() => null),
      ]);
      if (dRes.status === 401 || rRes?.status === 401 || nRes?.status === 401) {
        return new Response(JSON.stringify({ error: 'Phiên đăng nhập Tổng cục Thuế đã hết hạn.' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json', ...cors },
        });
      }
      const detail = dRes.ok ? await dRes.json().catch(() => null) : null;
      const related = rRes && rRes.ok ? await rRes.json().catch(() => null) : null;
      const noticesRaw = nRes && nRes.ok ? ((await nRes.json().catch(() => null)) as Record<string, unknown> | null) : null;
      const noticeRows: Record<string, unknown>[] = Array.isArray(noticesRaw)
        ? (noticesRaw as Record<string, unknown>[])
        : Array.isArray(noticesRaw?.datas)
        ? (noticesRaw.datas as Record<string, unknown>[])
        : [];
      const normNo = shdon.replace(/^0+/, '') || shdon;
      const normSer = khhdon.toUpperCase();
      const matched = noticeRows.find((n) => {
        const items = Array.isArray(n.hdss)
          ? (n.hdss as Record<string, unknown>[])
          : Array.isArray(n.dshdon)
          ? (n.dshdon as Record<string, unknown>[])
          : Array.isArray(n.cttbss)
          ? (n.cttbss as Record<string, unknown>[])
          : [n];
        return items.some((it) => {
          const sNo = String(it.shdon || '').trim();
          const sSer = String(it.khhdon || '').trim().toUpperCase();
          return (sNo.replace(/^0+/, '') || sNo) === normNo && (!sSer || sSer === normSer || normSer.endsWith(sSer));
        });
      });
      let noticeXml: string | null = null;
      if (matched?.id) {
        try {
          const xPath =
            (sco ? '/sco-query/notices/export-xml?id=' : '/query/notices/export-xml?id=') +
            encodeURIComponent(String(matched.id));
          const xRes = await fetchWithTimeout(
            `${GDT_BASE}${xPath}`,
            { headers: gdtHeaders(auth, { Accept: 'application/xml, text/xml, */*' }) },
            GDT_TIMEOUT_MS
          );
          if (xRes.ok) {
            const xTxt = await xRes.text();
            if (xTxt.trim().startsWith('<')) noticeXml = xTxt;
          }
        } catch {
          // Optional XML export
        }
      }
      return new Response(
        JSON.stringify({ ok: true, detail, related, notices: matched ? [matched] : [], noticeXml }),
        { headers: { 'Content-Type': 'application/json', ...cors } }
      );
    }

    if (p === '/provider-pdf' && request.method === 'GET') {
      let target = isAllowedPdfUrl(url.searchParams.get('url') || '');
      if (!target) {
        return new Response(JSON.stringify({ error: 'Tên miền nhà cung cấp không hợp lệ.', requiresPortal: true }), {
          status: 400,
          headers: { 'Content-Type': 'application/json', ...cors },
        });
      }
      let upstream: Response | null = null;
      for (let hop = 0; hop < 4; hop += 1) {
        upstream = await fetchWithTimeout(
          target.toString(),
          {
            method: 'GET',
            redirect: 'manual',
            headers: { Accept: 'application/pdf, */*', Referer: `${target.origin}/` },
          },
          PDF_TIMEOUT_MS
        );
        if (upstream.status >= 300 && upstream.status < 400) {
          const loc = upstream.headers.get('location');
          if (!loc) break;
          target = isAllowedPdfUrl(new URL(loc, target).toString());
          if (!target) {
            return new Response(JSON.stringify({ error: 'Chuyển hướng không hợp lệ.', requiresPortal: true }), {
              status: 422,
              headers: { 'Content-Type': 'application/json', ...cors },
            });
          }
          continue;
        }
        break;
      }
      if (!upstream || !upstream.ok) {
        return new Response(
          JSON.stringify({
            error: 'Nhà cung cấp yêu cầu Captcha hoặc không hỗ trợ tải PDF trực tiếp.',
            requiresPortal: true,
          }),
          { status: 422, headers: { 'Content-Type': 'application/json', ...cors } }
        );
      }
      const ab = await upstream.arrayBuffer();
      const bytes = new Uint8Array(ab);
      if (
        bytes.length < 5 ||
        bytes[0] !== 0x25 ||
        bytes[1] !== 0x50 ||
        bytes[2] !== 0x44 ||
        bytes[3] !== 0x46 ||
        bytes[4] !== 0x2d
      ) {
        return new Response(JSON.stringify({ error: 'Phản hồi không phải tệp PDF gốc.', requiresPortal: true }), {
          status: 422,
          headers: { 'Content-Type': 'application/json', ...cors },
        });
      }
      return new Response(ab, {
        status: 200,
        headers: { 'Content-Type': 'application/pdf', 'X-Content-Type-Options': 'nosniff', ...cors },
      });
    }

    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json', ...cors },
    });
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    return new Response(
      JSON.stringify({
        error: isTimeout
          ? 'Cổng hoadondientu.gdt.gov.vn phản hồi quá chậm (quá 20 giây).'
          : `Lỗi kết nối cổng Thuế: ${err instanceof Error ? err.message : 'Lỗi mạng'}`,
      }),
      { status: isTimeout ? 504 : 502, headers: { 'Content-Type': 'application/json', ...cors } }
    );
  }
}
