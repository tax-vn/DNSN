import JSZip from 'jszip';
import {
  GdtProxyConfig,
  InvoiceType,
  TaxInvoiceGdtStatus,
  TaxInvoiceLineItem,
  TaxInvoiceNotice04Info,
  TaxInvoiceProviderInfo,
  TaxInvoiceRecord,
  TaxInvoiceTaxRateSummary,
} from '../types/inventory';
import { add, D, parseLocaleDecimal, roundVND, toStr } from './decimal';
import {
  buildNotice04FromGdtResponse,
  extractProviderInfoFromFields,
  KeyValuePair,
  mergeProviderInfo,
} from './invoiceProviderAndNotice';
import {
  createId,
  makeInvoiceUniqueKey,
  normalizeMatchKey,
  normalizeSpaces,
  parseVietnamInvoiceDate,
} from './normalize';

export interface GdtCaptchaResponse {
  key: string;
  imageDataUrl: string;
  rawSvg?: string;
  fetchedAt?: number;
}

export interface GdtDateChunk {
  fromIso: string; // YYYY-MM-DD
  toIso: string; // YYYY-MM-DD
  fromDmy: string; // DD/MM/YYYY
  toDmy: string; // DD/MM/YYYY
}

export interface GdtFetchProgress {
  phase: 'LIST' | 'DETAILS' | 'DONE';
  chunkIndex: number;
  totalChunks: number;
  currentRangeLabel: string;
  fetchedInvoices: number;
  detailCurrent: number;
  detailTotal: number;
  statusNote?: string;
}

export const CLOUDFLARE_WORKER_SCRIPT = `// Cloudflare Worker v7 trung chuyển riêng cho Quản Lý Doanh Nghiệp (hoadondientu.gdt.gov.vn/api)
// Hỗ trợ: Đăng nhập, tải Hóa đơn, XML gốc, Excel gốc GDT, tra cứu Mẫu 04/SS-HĐĐT thật và tải trực tiếp PDF từ nhà cung cấp HĐĐT.
// Hướng dẫn: Mở Worker tại dash.cloudflare.com -> Dán đè mã v7 này -> Deploy -> Dán URL vào app.
const GDT_BASE = 'https://hoadondientu.gdt.gov.vn/api';
const ALLOWED_PDF_DOMAINS = [
  'meinvoice.vn','misa.vn','ehoadon.vn','bkav.com.vn','sinvoice.viettel.vn','vinvoice.viettel.vn',
  'vnpt-invoice.com.vn','easyinvoice.vn','easyinvoice.com.vn','einvoice.vn','einvoice.com.vn',
  'minvoice.vn','minvoice.com.vn','fpt.com.vn','cyberbill.vn','mobifoneinvoice.vn','matbao.in',
  'matbao.net','hoadon.vn','hoadondientu.vn','efy.com.vn','ihoadon.vn','ts24.com.vn','smartvas.vn',
  'vietinvoice.vn','hilo.com.vn','newinvoice.vn','fast.com.vn','bravo.com.vn','vin-hoadon.com',
  'vinhoadon.com','xcyber.vn','cyberlotus.com','acman.vn','softdreams.vn','thaison.vn'
];

function isAllowedPdfUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    const h = u.hostname.toLowerCase().replace(/\\.$/, '');
    if (!h || h === 'localhost' || /^\\d+\\.\\d+\\.\\d+\\.\\d+$/.test(h) || h.includes(':')) return null;
    if (!ALLOWED_PDF_DOMAINS.some((d) => h === d || h.endsWith('.' + d))) return null;
    return u;
  } catch {
    return null;
  }
}

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

function gdtHeaders(auth, extra = {}) {
  const h = {
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'vi',
    Origin: 'https://hoadondientu.gdt.gov.vn',
    Referer: 'https://hoadondientu.gdt.gov.vn/',
    'request-id': crypto.randomUUID(),
    Action: '',
    'End-Point': '/',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    ...extra,
  };
  if (auth && auth.startsWith('Bearer ')) h.Authorization = auth;
  return h;
}

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin') || '*';
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    const url = new URL(request.url);
    const p = url.pathname.replace(/\\/+$/, '') || '/';
    const auth = request.headers.get('Authorization') || '';

    try {
      if (p === '/health' || p === '/') {
        return new Response(JSON.stringify({ ok: true, mode: 'CUSTOM_PROXY', version: 7, target: GDT_BASE }), {
          headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
        });
      }

      if (p === '/captcha' && request.method === 'GET') {
        const r = await fetch(GDT_BASE + '/captcha', { headers: gdtHeaders() });
        return new Response(await r.text(), {
          status: r.status,
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store, no-cache, must-revalidate',
            ...corsHeaders(origin),
          },
        });
      }

      if (p === '/authenticate' && request.method === 'POST') {
        const body = await request.text();
        const r = await fetch(GDT_BASE + '/security-taxpayer/authenticate', {
          method: 'POST',
          headers: gdtHeaders('', { 'Content-Type': 'application/json' }),
          body,
        });
        return new Response(await r.text(), {
          status: r.status,
          headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
        });
      }

      if (p === '/invoices' && request.method === 'GET') {
        const type = url.searchParams.get('type') === 'sold' ? 'sold' : 'purchase';
        const fromDate = url.searchParams.get('fromDate') || '';
        const toDate = url.searchParams.get('toDate') || '';
        const state = url.searchParams.get('state') || '';
        const size = url.searchParams.get('size') || '50';
        const sco = url.searchParams.get('sco') === '1';
        const prefix = sco ? '/sco-query/invoices/' : '/query/invoices/';
        const qs = \`sort=tdlap:desc&size=\${encodeURIComponent(size)}\${state ? '&state=' + encodeURIComponent(state) : ''}&search=tdlap=ge=\${fromDate}T00:00:00;tdlap=le=\${toDate}T23:59:59\`;
        const r = await fetch(GDT_BASE + prefix + type + '?' + qs, {
          headers: gdtHeaders(auth),
        });
        return new Response(await r.text(), {
          status: r.status,
          headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
        });
      }

      if (p === '/invoice-detail' && request.method === 'GET') {
        const sco = url.searchParams.get('sco') === '1';
        const prefix = sco ? '/sco-query/invoices/detail?' : '/query/invoices/detail?';
        const qs = new URLSearchParams({
          nbmst: url.searchParams.get('nbmst') || '',
          khhdon: url.searchParams.get('khhdon') || '',
          shdon: url.searchParams.get('shdon') || '',
          khmshdon: url.searchParams.get('khmshdon') || '',
        });
        const r = await fetch(GDT_BASE + prefix + qs.toString(), { headers: gdtHeaders(auth) });
        return new Response(await r.text(), {
          status: r.status,
          headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
        });
      }

      if (p === '/export-xml' && request.method === 'GET') {
        const sco = url.searchParams.get('sco') === '1';
        const prefix = sco ? '/sco-query/invoices/export-xml?' : '/query/invoices/export-xml?';
        const qs = new URLSearchParams({
          nbmst: url.searchParams.get('nbmst') || '',
          khhdon: url.searchParams.get('khhdon') || '',
          shdon: url.searchParams.get('shdon') || '',
          khmshdon: url.searchParams.get('khmshdon') || '',
        });
        const r = await fetch(GDT_BASE + prefix + qs.toString(), {
          headers: gdtHeaders(auth, { Accept: 'application/zip, application/xml, */*' }),
        });
        return new Response(await r.arrayBuffer(), {
          status: r.status,
          headers: {
            'Content-Type': r.headers.get('content-type') || 'application/octet-stream',
            ...corsHeaders(origin),
          },
        });
      }

      if (p === '/export-excel' && request.method === 'GET') {
        const type = url.searchParams.get('type') === 'sold' ? 'sold' : 'purchase';
        const fromDate = url.searchParams.get('fromDate') || '';
        const toDate = url.searchParams.get('toDate') || '';
        const sco = url.searchParams.get('sco') === '1';
        const prefix = sco ? '/sco-query/invoices/' : '/query/invoices/';
        const qs = \`sort=tdlap:desc&search=tdlap=ge=\${fromDate}T00:00:00;tdlap=le=\${toDate}T23:59:59\`;
        const r = await fetch(GDT_BASE + prefix + 'export-excel-' + type + '?' + qs, {
          headers: gdtHeaders(auth, { Accept: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/octet-stream, */*' }),
        });
        return new Response(await r.arrayBuffer(), {
          status: r.status,
          headers: {
            'Content-Type': r.headers.get('content-type') || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            ...corsHeaders(origin),
          },
        });
      }

      if (p === '/notice-04' && request.method === 'GET') {
        const sco = url.searchParams.get('sco') === '1';
        const nbmst = url.searchParams.get('nbmst') || '';
        const khhdon = url.searchParams.get('khhdon') || '';
        const shdon = url.searchParams.get('shdon') || '';
        const khmshdon = url.searchParams.get('khmshdon') || '';
        const qs = new URLSearchParams({ nbmst, khhdon, shdon, khmshdon });
        const detailPath = (sco ? '/sco-query/invoices/detail?' : '/query/invoices/detail?') + qs.toString();
        const relPath = (sco ? '/sco-query/invoices/related-invoices?' : '/query/invoices/related-invoices?') + qs.toString();
        const noticePath = (sco ? '/sco-query/notices' : '/query/notices') + '?sort=ntbao:desc&size=20&search=' + encodeURIComponent('mst==' + nbmst);
        const [dRes, rRes, nRes] = await Promise.all([
          fetch(GDT_BASE + detailPath, { headers: gdtHeaders(auth) }),
          fetch(GDT_BASE + relPath, { headers: gdtHeaders(auth) }).catch(() => null),
          fetch(GDT_BASE + noticePath, { headers: gdtHeaders(auth) }).catch(() => null),
        ]);
        if (dRes.status === 401 || rRes?.status === 401 || nRes?.status === 401) {
          return new Response(JSON.stringify({ error: 'Phiên đăng nhập Tổng cục Thuế đã hết hạn.' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
          });
        }
        const detail = dRes.ok ? await dRes.json().catch(() => null) : null;
        const related = rRes && rRes.ok ? await rRes.json().catch(() => null) : null;
        const noticesRaw = nRes && nRes.ok ? await nRes.json().catch(() => null) : null;
        const noticeRows = Array.isArray(noticesRaw) ? noticesRaw : (Array.isArray(noticesRaw?.datas) ? noticesRaw.datas : []);
        const normNo = shdon.replace(/^0+/, '') || shdon;
        const normSer = khhdon.toUpperCase();
        const matched = noticeRows.find((n) => {
          const items = Array.isArray(n.hdss) ? n.hdss : (Array.isArray(n.dshdon) ? n.dshdon : (Array.isArray(n.cttbss) ? n.cttbss : [n]));
          return items.some((it) => {
            const sNo = String(it.shdon || '').trim();
            const sSer = String(it.khhdon || '').trim().toUpperCase();
            return (sNo.replace(/^0+/, '') || sNo) === normNo && (!sSer || sSer === normSer || normSer.endsWith(sSer));
          });
        });
        let noticeXml = null;
        if (matched?.id) {
          try {
            const xPath = (sco ? '/sco-query/notices/export-xml?id=' : '/query/notices/export-xml?id=') + encodeURIComponent(String(matched.id));
            const xRes = await fetch(GDT_BASE + xPath, { headers: gdtHeaders(auth, { Accept: 'application/xml, text/xml, */*' }) });
            if (xRes.ok) {
              const xTxt = await xRes.text();
              if (xTxt.trim().startsWith('<')) noticeXml = xTxt;
            }
          } catch {}
        }
        return new Response(JSON.stringify({ ok: true, detail, related, notices: matched ? [matched] : [], noticeXml }), {
          headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
        });
      }

      if (p === '/provider-pdf' && request.method === 'GET') {
        let target = isAllowedPdfUrl(url.searchParams.get('url') || '');
        if (!target) {
          return new Response(JSON.stringify({ error: 'Tên miền nhà cung cấp không hợp lệ.', requiresPortal: true }), {
            status: 400,
            headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
          });
        }
        let upstream = null;
        for (let hop = 0; hop < 4; hop++) {
          upstream = await fetch(target.toString(), {
            method: 'GET',
            redirect: 'manual',
            headers: { Accept: 'application/pdf, */*', Referer: target.origin + '/' },
          });
          if (upstream.status >= 300 && upstream.status < 400) {
            const loc = upstream.headers.get('location');
            if (!loc) break;
            target = isAllowedPdfUrl(new URL(loc, target).toString());
            if (!target) {
              return new Response(JSON.stringify({ error: 'Chuyển hướng không hợp lệ.', requiresPortal: true }), {
                status: 422,
                headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
              });
            }
            continue;
          }
          break;
        }
        if (!upstream || !upstream.ok) {
          return new Response(JSON.stringify({ error: 'Nhà cung cấp yêu cầu Captcha hoặc không hỗ trợ tải PDF trực tiếp.', requiresPortal: true }), {
            status: 422,
            headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
          });
        }
        const ab = await upstream.arrayBuffer();
        const bytes = new Uint8Array(ab);
        if (bytes.length < 5 || bytes[0] !== 0x25 || bytes[1] !== 0x50 || bytes[2] !== 0x44 || bytes[3] !== 0x46 || bytes[4] !== 0x2d) {
          return new Response(JSON.stringify({ error: 'Phản hồi không phải tệp PDF gốc.', requiresPortal: true }), {
            status: 422,
            headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
          });
        }
        return new Response(ab, {
          status: 200,
          headers: { 'Content-Type': 'application/pdf', ...corsHeaders(origin) },
        });
      }

      return new Response(JSON.stringify({ error: 'Not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
      });
    } catch (err) {
      return new Response(JSON.stringify({ error: String(err) }), {
        status: 502,
        headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
      });
    }
  },
};`;

export function validateCustomProxyUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('Vui lòng nhập URL Cloudflare Worker hoặc Proxy riêng.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('URL Proxy không đúng định dạng (ví dụ: https://gdt-proxy.tenban.workers.dev).');
  }
  const isHttps = parsed.protocol === 'https:';
  const isLocalHttp =
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
  if (!isHttps && !isLocalHttp) {
    throw new Error('Proxy phải dùng giao thức https:// (hoặc http://localhost khi chạy trên máy tính).');
  }
  return trimmed.replace(/\/(?:api\/gdt|health)$/i, '');
}

function getProxyBaseUrl(config: GdtProxyConfig): string {
  if (config.mode === 'CUSTOM_PROXY') {
    return validateCustomProxyUrl(config.customProxyUrl);
  }
  return '/api/gdt';
}

export function isoToDmy(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-');
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

/**
 * Automatically split any date range into strict single-calendar-month chunks
 * (e.g. 01/01–31/01, 01/02–28/02, 01/03–31/03, 01/04–30/04, ...)
 * so every query strictly satisfies hoadondientu.gdt.gov.vn's "không được lớn hơn 1 tháng" limit,
 * including February (28/29 days) and 30-day months.
 */
export function splitDateRangeIntoChunks(fromIso: string, toIso: string): GdtDateChunk[] {
  const fParts = fromIso.slice(0, 10).split('-').map(Number);
  const tParts = toIso.slice(0, 10).split('-').map(Number);
  if (fParts.length !== 3 || tParts.length !== 3 || fParts.some(Number.isNaN) || tParts.some(Number.isNaN)) {
    return [];
  }

  const start = new Date(fParts[0], fParts[1] - 1, fParts[2]);
  const end = new Date(tParts[0], tParts[1] - 1, tParts[2]);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) {
    return [];
  }

  const fmtIso = (dt: Date) => {
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  };

  const chunks: GdtDateChunk[] = [];
  let cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());

  while (cursor <= end) {
    // Last day of the cursor's calendar month (automatically handles 28/29/30/31-day months)
    const monthEnd = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0);
    const effectiveEnd =
      monthEnd > end ? new Date(end.getFullYear(), end.getMonth(), end.getDate()) : monthEnd;

    const fIso = fmtIso(cursor);
    const tIso = fmtIso(effectiveEnd);
    chunks.push({
      fromIso: fIso,
      toIso: tIso,
      fromDmy: isoToDmy(fIso),
      toDmy: isoToDmy(tIso),
    });

    // Advance to the next calendar day (which is the 1st of the next month unless effectiveEnd === end)
    cursor = new Date(effectiveEnd.getFullYear(), effectiveEnd.getMonth(), effectiveEnd.getDate() + 1);
  }

  return chunks;
}

export function mapGdtStatusCode(tthai?: number): TaxInvoiceGdtStatus {
  switch (Number(tthai)) {
    case 1:
      return 'NEW';
    case 2:
      return 'REPLACEMENT';
    case 3:
      return 'ADJUSTMENT';
    case 4:
      return 'REPLACED';
    case 5:
      return 'ADJUSTED';
    case 6:
      return 'CANCELLED';
    default:
      return 'UNKNOWN';
  }
}

export function getGdtStatusLabel(status: TaxInvoiceGdtStatus): string {
  switch (status) {
    case 'NEW':
      return 'Hóa đơn mới';
    case 'REPLACEMENT':
      return 'Hóa đơn thay thế';
    case 'ADJUSTMENT':
      return 'Hóa đơn điều chỉnh';
    case 'REPLACED':
      return 'Đã bị thay thế';
    case 'ADJUSTED':
      return 'Đã bị điều chỉnh';
    case 'CANCELLED':
      return 'Đã bị hủy';
    default:
      return 'Chưa xác định';
  }
}

function mapTchatCodeToText(tchat?: number): string {
  switch (Number(tchat)) {
    case 1:
      return 'Hàng hóa, dịch vụ';
    case 2:
      return 'Khuyến mãi';
    case 3:
      return 'Chiết khấu thương mại';
    case 4:
      return 'Ghi chú, diễn giải';
    default:
      return 'Hàng hóa, dịch vụ';
  }
}

function normalizeGdtTaxRate(ltsuat?: string | number | null, tsuat?: string | number | null): string {
  const raw = String(ltsuat ?? tsuat ?? '').trim();
  if (!raw) return 'KCT';
  if (/kct|kkknt|không chịu|khong chiu/i.test(raw)) return 'KCT';
  const cleaned = raw.replace('%', '').trim();
  const num = Number(cleaned);
  if (Number.isFinite(num)) {
    if (num < 0) return 'KCT';
    return String(num);
  }
  return raw;
}

function toSafeDecimalStr(val: unknown): string {
  if (val === null || val === undefined || val === '') return '0';
  const parsed = parseLocaleDecimal(val);
  return parsed.valid ? parsed.value : '0';
}

function parseGdtIsoDate(raw?: string): string {
  return parseVietnamInvoiceDate(raw);
}

function encodeBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export type GdtAuthErrorCategory = 'SLOW_OR_DOWN' | 'CAPTCHA' | 'CREDENTIALS' | 'NETWORK';

export function classifyGdtAuthError(message: string): GdtAuthErrorCategory {
  const lower = message.toLowerCase();
  if (
    lower.includes('quá chậm') ||
    lower.includes('quá tải') ||
    lower.includes('quá thời gian') ||
    lower.includes('timeout') ||
    lower.includes('502') ||
    lower.includes('503') ||
    lower.includes('504') ||
    lower.includes('522') ||
    lower.includes('524') ||
    lower.includes('429') ||
    lower.includes('đang nghẽn') ||
    lower.includes('bị hủy kết nối')
  ) {
    return 'SLOW_OR_DOWN';
  }
  if (
    lower.includes('captcha') ||
    lower.includes('mã xác thực') ||
    lower.includes('mã xác nhận') ||
    lower.includes('mã bảo mật') ||
    lower.includes('cvalue')
  ) {
    return 'CAPTCHA';
  }
  if (
    lower.includes('worker') ||
    lower.includes('proxy') ||
    lower.includes('hành vi không hợp lệ') ||
    lower.includes('403') ||
    lower.includes('mất kết nối mạng') ||
    lower.includes('failed to fetch') ||
    lower.includes('network')
  ) {
    return 'NETWORK';
  }
  return 'CREDENTIALS';
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    const e = err as Error & { name?: string };
    if (externalSignal?.aborted) {
      throw new Error('Đã hủy thao tác kết nối cổng Thuế theo yêu cầu.');
    }
    if (timedOut || e?.name === 'AbortError') {
      const secs = Math.round(timeoutMs / 1000);
      throw new Error(
        `Cổng hoadondientu.gdt.gov.vn phản hồi quá chậm (quá ${secs} giây). Web hóa đơn Thuế đang bị nghẽn — vui lòng thử kết nối lại sau ít phút.`
      );
    }
    throw new Error(
      'Không thể kết nối tới cổng trung chuyển (Proxy / Worker) hoặc mất kết nối mạng. Vui lòng kiểm tra mạng và Cấu hình Proxy / Worker.'
    );
  } finally {
    window.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

function formatGdtGatewayStatusMessage(status: number, actionLabel: string): string | null {
  if (status === 502 || status === 503 || status === 504 || status === 520 || status === 522 || status === 524) {
    return `Cổng hoadondientu.gdt.gov.vn đang quá tải hoặc phản hồi quá chậm (HTTP ${status}) nên chưa thể ${actionLabel}. Vui lòng đợi ít phút rồi thử kết nối lại.`;
  }
  if (status === 429) {
    return `Cổng Tổng cục Thuế đang giới hạn lượt truy cập tạm thời (HTTP 429). Vui lòng đợi 1–2 phút rồi thử kết nối lại.`;
  }
  return null;
}

async function probeBuiltinProxyAvailable(): Promise<boolean> {
  try {
    const res = await fetchWithTimeout(
      `/api/gdt/health?_t=${Date.now()}`,
      { method: 'GET', cache: 'no-store' },
      4000
    );
    if (!res.ok) return false;
    const data = (await res.json().catch(() => null)) as { ok?: boolean } | null;
    return Boolean(data?.ok);
  } catch {
    return false;
  }
}

export async function checkGdtProxyHealth(
  config: GdtProxyConfig
): Promise<{ ok: boolean; outdatedWorker?: boolean; builtinAvailable?: boolean; message: string }> {
  try {
    const base = getProxyBaseUrl(config);
    const res = await fetchWithTimeout(
      `${base}/health?_t=${Date.now()}`,
      { method: 'GET', cache: 'no-store' },
      10000
    );
    if (!res.ok) {
      return {
        ok: false,
        message:
          config.mode === 'BUILTIN_PROXY'
            ? 'Trang hiện đang chạy ở chế độ tĩnh (như GitHub Pages) nên không có Proxy tích hợp. Hãy chuyển sang "Cloudflare Worker / Proxy riêng" hoặc dùng tab "Nạp file XML / ZIP".'
            : `Proxy phản hồi mã lỗi HTTP ${res.status}.`,
      };
    }
    const data = (await res.json().catch(() => null)) as { ok?: boolean; version?: number } | null;
    if (data?.ok) {
      if (config.mode === 'CUSTOM_PROXY' && (!data.version || data.version < 4)) {
        return {
          ok: false,
          outdatedWorker: true,
          message:
            'Cloudflare Worker của bạn đang chạy phiên bản cũ. Hãy nhấn "Cấu hình Proxy / Worker", sao chép mã Worker v7 mới và nhấn Deploy lại trên Cloudflare!',
        };
      }
      const verLabel = `v${data.version || 4}`;
      return {
        ok: true,
        message: `Kết nối cổng trung chuyển ${verLabel} sẵn sàng (hoadondientu.gdt.gov.vn/api).`,
      };
    }
    return { ok: false, message: 'Cổng trung chuyển trả về phản hồi không hợp lệ.' };
  } catch (err) {
    if (config.mode === 'BUILTIN_PROXY') {
      return {
        ok: false,
        message:
          'Không tìm thấy Proxy tích hợp (trên GitHub Pages hãy dùng link Cloudflare Worker riêng hoặc nạp file XML/ZIP).',
      };
    }
    const builtinAvailable = await probeBuiltinProxyAvailable();
    if (builtinAvailable) {
      return {
        ok: false,
        builtinAvailable: true,
        message:
          'Không thể gọi trực tiếp tới link Worker riêng (có thể do nhà mạng VN chặn *.workers.dev hoặc khác tên miền). Tuy nhiên, Proxy tích hợp (/api/gdt) trên máy chủ hiện tại ĐANG SẴN SÀNG — bấm "Chuyển sang Proxy tích hợp" để kết nối ngay!',
      };
    }
    return {
      ok: false,
      builtinAvailable: false,
      message: `Không thể kết nối Proxy riêng (${(err as Error).message}). Nếu dùng mạng VNPT/Viettel/FPT bị chặn *.workers.dev, hãy thử đổi DNS sang 1.1.1.1 / 8.8.8.8 hoặc gắn tên miền riêng cho Worker trên Cloudflare.`,
    };
  }
}

export async function fetchGdtCaptcha(
  config: GdtProxyConfig,
  signal?: AbortSignal
): Promise<GdtCaptchaResponse> {
  const base = getProxyBaseUrl(config);
  const cacheBust = `_t=${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const res = await fetchWithTimeout(
    `${base}/captcha?${cacheBust}`,
    { method: 'GET', cache: 'no-store' },
    20000,
    signal
  );
  const rawText = await res.text();
  let data: {
    key?: string;
    content?: string;
    error?: string;
    message?: string;
  } = {};
  try {
    data = JSON.parse(rawText);
  } catch {
    // Non-JSON response (often HTML 404 or 502/504 gateway page when GDT is down)
  }

  if (!res.ok || !data.key || !data.content) {
    if (res.status === 404 && config.mode === 'CUSTOM_PROXY') {
      throw new Error(
        'Worker của bạn đang chạy mã phiên bản cũ (cổng :30000 trả về 404). Vui lòng nhấn "Cấu hình Proxy / Worker", sao chép mã Worker v2 mới (hoadondientu.gdt.gov.vn/api) và Deploy lại trên Cloudflare!'
      );
    }
    const gwMsg = formatGdtGatewayStatusMessage(res.status, 'lấy mã Captcha');
    if (gwMsg) {
      throw new Error(gwMsg);
    }
    throw new Error(
      data.error ||
        data.message ||
        `Không lấy được ảnh Captcha từ Tổng cục Thuế (HTTP ${res.status}). Web Thuế có thể đang bận, vui lòng thử lại sau.`
    );
  }

  // Safely wrap SVG or base64 content into a data URL rendered inside <img> (XSS-safe)
  const content = data.content.replace(/^\uFEFF/, '').trim();
  let imageDataUrl: string;
  let rawSvg: string | undefined;
  if (/^<(?:svg|\?xml)/i.test(content)) {
    imageDataUrl = `data:image/svg+xml;base64,${encodeBase64Utf8(content)}`;
    rawSvg = content;
  } else if (/^data:image\/svg\+xml/i.test(content)) {
    imageDataUrl = content;
    const commaIdx = content.indexOf(',');
    if (commaIdx !== -1) {
      const meta = content.slice(0, commaIdx).toLowerCase();
      const payload = content.slice(commaIdx + 1);
      try {
        rawSvg = meta.includes(';base64')
          ? atob(payload)
          : decodeURIComponent(payload);
      } catch {
        // Leave rawSvg undefined if malformed
      }
    }
  } else if (content.startsWith('data:image/')) {
    imageDataUrl = content;
  } else {
    imageDataUrl = `data:image/png;base64,${content}`;
  }

  return { key: data.key, imageDataUrl, rawSvg, fetchedAt: Date.now() };
}

export async function authenticateGdt(
  config: GdtProxyConfig,
  params: { username: string; password: string; ckey: string; cvalue: string },
  signal?: AbortSignal
): Promise<{ token: string }> {
  const base = getProxyBaseUrl(config);
  const res = await fetchWithTimeout(
    `${base}/authenticate`,
    {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...params,
        username: params.username.trim(),
        ckey: params.ckey.trim(),
        cvalue: params.cvalue.trim().toUpperCase(),
      }),
    },
    28000,
    signal
  );

  const rawText = await res.text();
  let data: {
    token?: string;
    message?: string;
    error?: string;
  } = {};
  try {
    data = JSON.parse(rawText);
  } catch {
    // Non-JSON response (e.g. HTML 502/503/504 from GDT or Cloudflare)
  }

  if (!res.ok || !data.token) {
    const gwMsg = formatGdtGatewayStatusMessage(res.status, 'đăng nhập cổng Thuế');
    if (gwMsg) {
      throw new Error(gwMsg);
    }

    const rawMsg = (data.message || data.error || '').trim();
    const lower = rawMsg.toLowerCase();
    if (res.status === 403 || lower.includes('hành vi không hợp lệ')) {
      throw new Error(
        config.mode === 'CUSTOM_PROXY'
          ? 'Cổng Thuế từ chối yêu cầu (HTTP 403: thiếu header xác thực request-id/End-Point). Hãy nhấn "Kiểm tra Proxy / Worker", sao chép lại mã Cloudflare Worker v3 mới và nhấn Deploy lại trên Cloudflare!'
          : `Cổng Thuế chặn yêu cầu (HTTP 403): ${rawMsg || 'Yêu cầu bị từ chối'}. Vui lòng thử lại sau.`
      );
    }
    if (lower.includes('captcha') || lower.includes('mã xác thực') || lower.includes('mã bảo mật')) {
      throw new Error(`Mã Captcha chưa khớp (${rawMsg}). Hệ thống sẽ đổi mã Captcha mới để thử lại.`);
    }
    if (
      lower.includes('bad credentials') ||
      lower.includes('invalid username') ||
      lower.includes('sai tên đăng nhập') ||
      lower.includes('sai mật khẩu') ||
      res.status === 401
    ) {
      throw new Error(
        rawMsg
          ? `Đăng nhập không thành công: ${rawMsg}`
          : 'Sai Mã số thuế hoặc Mật khẩu cổng Hóa đơn điện tử Tổng cục Thuế (HTTP 401). Vui lòng kiểm tra lại.'
      );
    }

    throw new Error(
      rawMsg ||
        `Không thể đăng nhập cổng Tổng cục Thuế (HTTP ${res.status}). Web hóa đơn có thể đang chậm hoặc bảo trì — vui lòng thử lại.`
    );
  }
  return { token: data.token };
}

interface RawGdtLine {
  stt?: number;
  tchat?: number;
  mhhdvu?: string;
  ten?: string;
  dvtinh?: string;
  sluong?: number | string;
  dgia?: number | string;
  thtien?: number | string;
  ltsuat?: string;
  tsuat?: number | string;
  tthue?: number | string;
  tlckhau?: number | string;
  stckhau?: number | string;
}

interface RawGdtExtraItem {
  ttruong?: string;
  kdlieu?: string;
  dlieu?: unknown;
}

interface RawGdtTaxSummaryItem {
  tsuat?: string | number;
  ltsuat?: string;
  thtien?: number | string;
  tthue?: number | string;
}

interface RawGdtInvoice {
  thdon?: string;
  nbmst?: string;
  nbten?: string;
  nbdchi?: string;
  nbsdthoai?: string;
  nbdctdtu?: string;
  nbstknhang?: string;
  nbtnhang?: string;
  nbfax?: string;
  nbwebsite?: string;
  nmmst?: string;
  nmten?: string;
  nmtnmua?: string; // Họ và tên người mua hàng (đặc biệt cho hóa đơn xuất cho cá nhân!)
  nmdchi?: string;
  nmmkhang?: string;
  mkhang?: string;
  nmcccd?: string;
  cccdan?: string;
  nmgto?: string;
  shchieu?: string;
  nmdvqhnsach?: string;
  mdvqhnsach?: string;
  nmsdthoai?: string;
  nmdctdtu?: string;
  nmstknhang?: string;
  nmtnhang?: string;
  khmshdon?: number | string;
  khhdon?: string;
  shdon?: number | string;
  tdlap?: string;
  nky?: string;
  thtttoan?: string;
  htttoan?: string;
  dvtte?: string;
  tgia?: number | string;
  tgtcthue?: number | string;
  tgtthue?: number | string;
  ttcktmai?: number | string;
  ttphi?: number | string;
  tgtttbso?: number | string;
  tgtttbchu?: string;
  thttltsuat?: RawGdtTaxSummaryItem[];
  tthai?: number;
  ttxly?: number;
  mhdon?: string;
  gchu?: string;
  msttcgp?: string;
  ttkhac?: RawGdtExtraItem[];
  nbttkhac?: RawGdtExtraItem[];
  nmttkhac?: RawGdtExtraItem[];
  thttkhac?: RawGdtExtraItem[];
  tctbao?: number;
  ntbao?: string;
  ldo?: string;
  tencqt?: string;
  mcqt?: string;
  khhdclquan?: string;
  shdclquan?: string;
  tdhdclquan?: string;
  hdhhdvu?: RawGdtLine[];
}

function collectGdtExtraPairs(raw: RawGdtInvoice): KeyValuePair[] {
  const pairs: KeyValuePair[] = [];
  const pushArr = (arr?: RawGdtExtraItem[]) => {
    if (!Array.isArray(arr)) return;
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const k = String(item.ttruong ?? '').trim();
      const v = item.dlieu !== null && item.dlieu !== undefined ? String(item.dlieu).trim() : '';
      if (k || v) pairs.push({ key: k, value: v });
    }
  };
  pushArr(raw.ttkhac);
  pushArr(raw.nbttkhac);
  pushArr(raw.nmttkhac);
  pushArr(raw.thttkhac);
  return pairs;
}

function extractUsefulGdtExtraFields(pairs: KeyValuePair[]): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = [];
  const seen = new Set<string>();
  const noisy = [
    'signature',
    'hash',
    'fkey',
    'transactionid',
    'reservationcode',
    'secretcode',
    'lookup',
    'portal',
    'link',
    'url',
    'website',
    'msttcgp',
    'ma tra cuu',
    'ma nhan hoa don',
    'ma bi mat',
    'tvan',
    'xml',
    'pdf',
    'uuid',
    'guid',
    'token',
    'tien thue',
    'tthue',
    'vatamount',
  ];
  for (const p of pairs) {
    const label = normalizeSpaces(p.key);
    const value = normalizeSpaces(p.value);
    if (!label || !value || value.length > 180) continue;
    if (/^https?:\/\//i.test(value)) continue;
    const norm = normalizeMatchKey(label);
    if (!norm || noisy.some((k) => norm === k || norm.includes(k))) continue;
    const key = `${norm}|${normalizeMatchKey(value)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ label, value });
    if (out.length >= 12) break;
  }
  return out;
}

function mapGdtTaxSummary(rawList?: RawGdtTaxSummaryItem[]): TaxInvoiceTaxRateSummary[] | undefined {
  if (!Array.isArray(rawList) || rawList.length === 0) return undefined;
  const out: TaxInvoiceTaxRateSummary[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const rate = normalizeGdtTaxRate(
      item.ltsuat ?? (typeof item.tsuat === 'string' ? item.tsuat : undefined),
      item.tsuat
    );
    const taxableAmount = toSafeDecimalStr(item.thtien);
    const taxAmount = toSafeDecimalStr(item.tthue);
    if (!rate && D(taxableAmount).isZero() && D(taxAmount).isZero()) continue;
    out.push({
      taxRate: rate === 'KCT' || /kct|kkknt/i.test(rate) ? rate : `${rate}%`,
      taxableAmount,
      taxAmount,
    });
  }
  return out.length > 0 ? out : undefined;
}

function cleanOptStr(val: unknown): string | undefined {
  if (val === null || val === undefined) return undefined;
  const s = normalizeSpaces(String(val));
  return s || undefined;
}

function cleanNonZeroDec(val: unknown): string | undefined {
  if (val === null || val === undefined || val === '') return undefined;
  const s = toSafeDecimalStr(val as number | string);
  return D(s).isZero() ? undefined : s;
}

function extractExtraBuyerField(pairs: KeyValuePair[], patterns: string[]): string | undefined {
  for (const p of pairs) {
    const norm = normalizeMatchKey(p.key);
    if (!norm || !p.value) continue;
    if (patterns.some((pat) => norm.includes(pat))) {
      const cleaned = normalizeSpaces(p.value);
      if (cleaned) return cleaned;
    }
  }
  return undefined;
}

interface ExtractedGdtMetadataFields {
  invoiceTitle?: string;
  signingDate?: string;
  paymentMethod?: string;
  currencyCode?: string;
  exchangeRate?: string;
  sellerName?: string;
  sellerAddress?: string;
  sellerPhone?: string;
  sellerEmail?: string;
  sellerBankAccount?: string;
  sellerBankName?: string;
  sellerFax?: string;
  sellerWebsite?: string;
  buyerMst?: string;
  buyerOrgName?: string;
  buyerPersonName?: string;
  buyerAddress?: string;
  buyerCustomerCode?: string;
  buyerIdNumber?: string;
  buyerBudgetCode?: string;
  buyerPhone?: string;
  buyerEmail?: string;
  buyerBankAccount?: string;
  buyerBankName?: string;
  totalDiscount?: string;
  totalFee?: string;
  amountInWords?: string;
  taxSummary?: TaxInvoiceTaxRateSummary[];
  extraFields?: { label: string; value: string }[];
  gdtNote?: string;
  gdtInvoiceCode?: string;
}

function extractGdtInvoiceFields(raw: RawGdtInvoice): ExtractedGdtMetadataFields {
  const extraPairs = collectGdtExtraPairs(raw);
  const rawObj = raw as unknown as Record<string, unknown>;
  const buyerPersonName =
    cleanOptStr(raw.nmtnmua) ||
    cleanOptStr(rawObj.hvtnmhang) ||
    extractExtraBuyerField(extraPairs, ['ho ten nguoi mua', 'nguoi mua hang', 'hvtnmhang']);
  const buyerIdNumber =
    cleanOptStr(raw.nmcccd) ||
    cleanOptStr(raw.cccdan) ||
    cleanOptStr(raw.shchieu) ||
    cleanOptStr(raw.nmgto) ||
    cleanOptStr(rawObj.sgtto) ||
    extractExtraBuyerField(extraPairs, ['cccd', 'cmnd', 'can cuoc', 'ho chieu', 'so dinh danh']);
  const buyerCustomerCode =
    cleanOptStr(raw.nmmkhang) ||
    cleanOptStr(raw.mkhang) ||
    extractExtraBuyerField(extraPairs, ['ma khach hang', 'mkhang']);
  const buyerBudgetCode =
    cleanOptStr(raw.nmdvqhnsach) ||
    cleanOptStr(raw.mdvqhnsach) ||
    extractExtraBuyerField(extraPairs, ['ma dvqhns', 'quan he ngan sach', 'mdvqhnsach']);
  const usefulExtras = extractUsefulGdtExtraFields(extraPairs);
  const currencyRaw = cleanOptStr(raw.dvtte)?.toUpperCase();
  const rawExRate =
    raw.tgia !== null && raw.tgia !== undefined && raw.tgia !== ''
      ? toSafeDecimalStr(raw.tgia)
      : undefined;

  return {
    invoiceTitle: cleanOptStr(raw.thdon),
    signingDate: cleanOptStr(raw.nky),
    paymentMethod: cleanOptStr(raw.thtttoan) || cleanOptStr(raw.htttoan),
    currencyCode: currencyRaw,
    exchangeRate: rawExRate && !D(rawExRate).isZero() ? rawExRate : undefined,
    sellerName: cleanOptStr(raw.nbten),
    sellerAddress: cleanOptStr(raw.nbdchi),
    sellerPhone: cleanOptStr(raw.nbsdthoai),
    sellerEmail: cleanOptStr(raw.nbdctdtu),
    sellerBankAccount: cleanOptStr(raw.nbstknhang),
    sellerBankName: cleanOptStr(raw.nbtnhang),
    sellerFax: cleanOptStr(raw.nbfax),
    sellerWebsite: cleanOptStr(raw.nbwebsite),
    buyerMst: cleanOptStr(raw.nmmst),
    buyerOrgName: cleanOptStr(raw.nmten),
    buyerPersonName,
    buyerAddress: cleanOptStr(raw.nmdchi),
    buyerCustomerCode,
    buyerIdNumber,
    buyerBudgetCode,
    buyerPhone: cleanOptStr(raw.nmsdthoai),
    buyerEmail: cleanOptStr(raw.nmdctdtu),
    buyerBankAccount: cleanOptStr(raw.nmstknhang),
    buyerBankName: cleanOptStr(raw.nmtnhang),
    totalDiscount: cleanNonZeroDec(raw.ttcktmai),
    totalFee: cleanNonZeroDec(raw.ttphi),
    amountInWords: cleanOptStr(raw.tgtttbchu),
    taxSummary: mapGdtTaxSummary(raw.thttltsuat),
    extraFields: usefulExtras.length > 0 ? usefulExtras : undefined,
    gdtNote: cleanOptStr(raw.gchu),
    gdtInvoiceCode: cleanOptStr(raw.mhdon),
  };
}

export function mapGdtLines(rawLines?: RawGdtLine[]): TaxInvoiceLineItem[] {
  if (!Array.isArray(rawLines) || rawLines.length === 0) return [];
  return rawLines.map((item, idx) => {
    const tchatCode = item.tchat !== undefined ? Number(item.tchat) : 1;
    const taxRate = normalizeGdtTaxRate(item.ltsuat, item.tsuat);
    const amount = toSafeDecimalStr(item.thtien);
    let taxAmount = toSafeDecimalStr(item.tthue);

    // If GDT detail omits per-line tthue but has numeric taxRate and positive amount, compute exact decimal tax
    if (D(taxAmount).isZero() && !D(amount).isZero() && /^\d+(\.\d+)?$/.test(taxRate) && Number(taxRate) > 0) {
      taxAmount = toStr(roundVND(D(amount).times(D(taxRate)).dividedBy(100)));
    }

    return {
      lineNo: Number(item.stt) || idx + 1,
      itemCode: normalizeSpaces(String(item.mhhdvu ?? '')),
      itemName: normalizeSpaces(String(item.ten ?? '')),
      unit: normalizeSpaces(String(item.dvtinh ?? '')),
      quantity: toSafeDecimalStr(item.sluong),
      unitPrice: toSafeDecimalStr(item.dgia),
      amount,
      taxRate,
      taxAmount,
      nature: mapTchatCodeToText(tchatCode),
      tchatCode,
      discountRate: cleanNonZeroDec(item.tlckhau),
      discountAmount: cleanNonZeroDec(item.stckhau),
    };
  });
}

export function mapRawGdtInvoiceToRecord(
  raw: RawGdtInvoice,
  companyId: string,
  type: InvoiceType
): TaxInvoiceRecord {
  const fields = extractGdtInvoiceFields(raw);
  const sellerMst = String(raw.nbmst ?? '').trim();
  const sellerName = fields.sellerName || '';
  const buyerMst = fields.buyerMst || '';
  const buyerPersonName = fields.buyerPersonName;
  const buyerName = fields.buyerOrgName || buyerPersonName || '';
  const partnerMst = type === 'PURCHASE' ? sellerMst : buyerMst;
  const partnerName = type === 'PURCHASE' ? sellerName : buyerName;
  const templateCode = String(raw.khmshdon ?? '').trim();
  const serialNo = String(raw.khhdon ?? '').trim().toUpperCase();
  const invoiceNo = String(raw.shdon ?? '').trim();
  const invoiceDate = parseGdtIsoDate(raw.tdlap);

  const lines = mapGdtLines(raw.hdhhdvu);
  let totalAmount = toSafeDecimalStr(raw.tgtcthue);
  let totalTax = toSafeDecimalStr(raw.tgtthue);
  let totalPayment = toSafeDecimalStr(raw.tgtttbso);

  if (D(totalAmount).isZero() && lines.length > 0) {
    let sumAmt = D(0);
    let sumTax = D(0);
    for (const l of lines) {
      sumAmt = add(sumAmt, l.amount);
      sumTax = add(sumTax, l.taxAmount);
    }
    totalAmount = toStr(roundVND(sumAmt));
    if (D(totalTax).isZero()) totalTax = toStr(roundVND(sumTax));
  }
  if (D(totalPayment).isZero()) {
    totalPayment = toStr(roundVND(add(totalAmount, totalTax)));
  }

  const providerInfo = extractProviderInfoFromFields({
    providerMst: raw.msttcgp ? String(raw.msttcgp) : undefined,
    sellerMst,
    extraPairs: collectGdtExtraPairs(raw),
    noteText: raw.gchu ? String(raw.gchu) : undefined,
  });

  const baseRecord: TaxInvoiceRecord = {
    id: createId('taxinv'),
    companyId,
    uniqueKey: makeInvoiceUniqueKey(companyId, type, partnerMst, serialNo, invoiceNo),
    type,
    source: 'GDT_API',
    invoiceTitle: fields.invoiceTitle,
    templateCode,
    serialNo,
    invoiceNo,
    invoiceDate,
    signingDate: fields.signingDate,
    paymentMethod: fields.paymentMethod,
    currencyCode: fields.currencyCode,
    exchangeRate: fields.exchangeRate,
    sellerMst,
    sellerName,
    sellerAddress: fields.sellerAddress,
    sellerPhone: fields.sellerPhone,
    sellerEmail: fields.sellerEmail,
    sellerBankAccount: fields.sellerBankAccount,
    sellerBankName: fields.sellerBankName,
    sellerFax: fields.sellerFax,
    sellerWebsite: fields.sellerWebsite,
    buyerMst,
    buyerName,
    buyerPersonName,
    buyerAddress: fields.buyerAddress,
    buyerCustomerCode: fields.buyerCustomerCode,
    buyerIdNumber: fields.buyerIdNumber,
    buyerBudgetCode: fields.buyerBudgetCode,
    buyerPhone: fields.buyerPhone,
    buyerEmail: fields.buyerEmail,
    buyerBankAccount: fields.buyerBankAccount,
    buyerBankName: fields.buyerBankName,
    partnerMst,
    partnerName,
    totalAmount,
    totalTax,
    totalDiscount: fields.totalDiscount,
    totalFee: fields.totalFee,
    totalPayment,
    amountInWords: fields.amountInWords,
    taxSummary: fields.taxSummary,
    extraFields: fields.extraFields,
    gdtStatus: mapGdtStatusCode(raw.tthai),
    gdtStatusCode: raw.tthai !== undefined ? Number(raw.tthai) : undefined,
    gdtProcessingCode: raw.ttxly !== undefined ? Number(raw.ttxly) : undefined,
    gdtInvoiceCode: fields.gdtInvoiceCode,
    gdtNote: fields.gdtNote,
    hasDetailLines: lines.length > 0,
    lines,
    providerInfo,
    fetchedAt: new Date().toISOString(),
  };

  const rawObj = raw as unknown as Record<string, unknown>;
  if (
    raw.tctbao ||
    raw.ntbao ||
    rawObj.sotbao ||
    rawObj.tbss ||
    rawObj.tbao ||
    rawObj.cttbss ||
    rawObj.hdss
  ) {
    const built04 = buildNotice04FromGdtResponse(baseRecord, {
      detail: rawObj,
      related: null,
    });
    if (built04.hasNotice) {
      baseRecord.notice04 = built04;
    }
  }

  return baseRecord;
}

async function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return;
  await new Promise<void>((resolve) => {
    const timer = window.setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve();
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

/**
 * Fetches a GDT proxy endpoint with automatic exponential backoff on HTTP 429 (Too Many Requests)
 * and transient gateway errors (502/503/504), while remaining instantly cancellable via AbortSignal.
 */
async function fetchGdtWithRetry(
  url: string,
  init: RequestInit,
  options?: {
    maxRetries?: number;
    timeoutMs?: number;
    signal?: AbortSignal;
    onRetryWait?: (status: number, waitSec: number, attempt: number, maxRetries: number) => void;
  }
): Promise<Response> {
  const maxRetries = options?.maxRetries ?? 2;
  const timeoutMs = options?.timeoutMs ?? 22000;
  const signal = options?.signal;
  const reqInit: RequestInit = { cache: 'no-store', ...init };

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let res: Response;
    try {
      res = await fetchWithTimeout(url, reqInit, timeoutMs, signal);
    } catch (err) {
      if (signal?.aborted) {
        throw err;
      }
      if (attempt >= maxRetries) {
        throw err;
      }
      const waitSec = Math.min(2 * Math.pow(2, attempt), 6);
      options?.onRetryWait?.(504, waitSec, attempt + 1, maxRetries);
      await sleepAbortable(waitSec * 1000, signal);
      if (signal?.aborted) {
        throw new Error('Đã hủy thao tác kết nối cổng Thuế theo yêu cầu.');
      }
      continue;
    }

    const isRateLimited = res.status === 429;
    const isTransientGateway = res.status === 502 || res.status === 503 || res.status === 504;

    if ((!isRateLimited && !isTransientGateway) || attempt >= maxRetries) {
      return res;
    }

    // Respect Retry-After header when provided, otherwise bounded backoff (2s–10s)
    const retryAfterRaw = res.headers.get('Retry-After');
    const retryAfterSec = retryAfterRaw ? Number(retryAfterRaw) : NaN;
    const baseDelaySec = isRateLimited ? 3 * Math.pow(2, attempt) : 2 * Math.pow(2, attempt);
    const waitSec =
      Number.isFinite(retryAfterSec) && retryAfterSec > 0
        ? Math.min(Math.max(Math.ceil(retryAfterSec), 2), 12)
        : Math.min(baseDelaySec, isRateLimited ? 10 : 6);

    options?.onRetryWait?.(res.status, waitSec, attempt + 1, maxRetries);
    await sleepAbortable(waitSec * 1000, signal);
    if (signal?.aborted) {
      return res;
    }
  }

  return fetchWithTimeout(url, reqInit, timeoutMs, signal);
}

export interface GdtInvoiceDetailResult {
  lines: TaxInvoiceLineItem[];
  fields: ExtractedGdtMetadataFields;
  sellerAddress?: string;
  buyerAddress?: string;
  gdtNote?: string;
  providerInfo?: TaxInvoiceProviderInfo;
  notice04?: TaxInvoiceNotice04Info;
  rawDetail?: Record<string, unknown>;
}

/**
 * Merge a GDT `/invoice-detail` response into a TaxInvoiceRecord without losing existing XML or user classifications.
 */
export function applyGdtDetailToRecord(
  inv: TaxInvoiceRecord,
  detail: GdtInvoiceDetailResult
): TaxInvoiceRecord {
  const f = detail.fields;
  const buyerPersonName = f.buyerPersonName || inv.buyerPersonName;
  const buyerOrgName = f.buyerOrgName || (inv.buyerName && inv.buyerName !== inv.buyerPersonName ? inv.buyerName : '');
  const resolvedBuyerName = buyerOrgName || buyerPersonName || inv.buyerName || '';
  const resolvedSellerName = f.sellerName || inv.sellerName || '';
  const resolvedPartnerName =
    inv.type === 'PURCHASE'
      ? resolvedSellerName || inv.partnerName
      : resolvedBuyerName || inv.partnerName;

  const updated: TaxInvoiceRecord = {
    ...inv,
    invoiceTitle: f.invoiceTitle || inv.invoiceTitle,
    signingDate: f.signingDate || inv.signingDate,
    paymentMethod: f.paymentMethod || inv.paymentMethod,
    currencyCode: f.currencyCode || inv.currencyCode,
    exchangeRate: f.exchangeRate || inv.exchangeRate,
    sellerName: resolvedSellerName,
    sellerAddress: f.sellerAddress || detail.sellerAddress || inv.sellerAddress,
    sellerPhone: f.sellerPhone || inv.sellerPhone,
    sellerEmail: f.sellerEmail || inv.sellerEmail,
    sellerBankAccount: f.sellerBankAccount || inv.sellerBankAccount,
    sellerBankName: f.sellerBankName || inv.sellerBankName,
    sellerFax: f.sellerFax || inv.sellerFax,
    sellerWebsite: f.sellerWebsite || inv.sellerWebsite,
    buyerMst: f.buyerMst || inv.buyerMst,
    buyerName: resolvedBuyerName,
    buyerPersonName,
    buyerAddress: f.buyerAddress || detail.buyerAddress || inv.buyerAddress,
    buyerCustomerCode: f.buyerCustomerCode || inv.buyerCustomerCode,
    buyerIdNumber: f.buyerIdNumber || inv.buyerIdNumber,
    buyerBudgetCode: f.buyerBudgetCode || inv.buyerBudgetCode,
    buyerPhone: f.buyerPhone || inv.buyerPhone,
    buyerEmail: f.buyerEmail || inv.buyerEmail,
    buyerBankAccount: f.buyerBankAccount || inv.buyerBankAccount,
    buyerBankName: f.buyerBankName || inv.buyerBankName,
    partnerName: resolvedPartnerName,
    totalDiscount: f.totalDiscount || inv.totalDiscount,
    totalFee: f.totalFee || inv.totalFee,
    amountInWords: f.amountInWords || inv.amountInWords,
    taxSummary: f.taxSummary && f.taxSummary.length > 0 ? f.taxSummary : inv.taxSummary,
    extraFields: f.extraFields && f.extraFields.length > 0 ? f.extraFields : inv.extraFields,
    gdtInvoiceCode: f.gdtInvoiceCode || inv.gdtInvoiceCode,
    gdtNote: f.gdtNote || detail.gdtNote || inv.gdtNote,
    lines: detail.lines.length > 0 ? detail.lines : inv.lines,
    hasDetailLines: detail.lines.length > 0 || inv.hasDetailLines,
    providerInfo: mergeProviderInfo(inv.providerInfo, detail.providerInfo),
  };

  if (
    detail.rawDetail &&
    (detail.rawDetail.tctbao ||
      detail.rawDetail.ntbao ||
      detail.rawDetail.ldo ||
      detail.rawDetail.shdclquan)
  ) {
    updated.notice04 = buildNotice04FromGdtResponse(updated, {
      detail: detail.rawDetail,
      related: null,
    });
  } else if (detail.notice04) {
    updated.notice04 = detail.notice04;
  }

  return updated;
}

export async function fetchGdtInvoiceDetail(
  config: GdtProxyConfig,
  token: string,
  inv: Pick<TaxInvoiceRecord, 'sellerMst' | 'serialNo' | 'invoiceNo' | 'templateCode'>,
  sco = false,
  signal?: AbortSignal,
  onRetryWait?: (status: number, waitSec: number, attempt: number, maxRetries: number) => void
): Promise<GdtInvoiceDetailResult> {
  const base = getProxyBaseUrl(config);
  const qs = new URLSearchParams({
    nbmst: inv.sellerMst,
    khhdon: inv.serialNo,
    shdon: inv.invoiceNo,
    khmshdon: inv.templateCode || '1',
    ...(sco ? { sco: '1' } : {}),
  });
  const res = await fetchGdtWithRetry(
    `${base}/invoice-detail?${qs.toString()}`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    },
    { maxRetries: 2, timeoutMs: 20000, signal, onRetryWait }
  );
  if (!res.ok) {
    if (res.status === 401) {
      throw new Error('Phiên đăng nhập Tổng cục Thuế đã hết hạn. Vui lòng đăng nhập lại.');
    }
    if (res.status === 429) {
      throw new Error(
        `Cổng Thuế tạm giới hạn tốc độ tải chi tiết hóa đơn ${inv.serialNo}-${inv.invoiceNo} (HTTP 429).`
      );
    }
    throw new Error(`Không tải được chi tiết hóa đơn ${inv.serialNo}-${inv.invoiceNo} (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as RawGdtInvoice;
  const fields = extractGdtInvoiceFields(data);
  const providerInfo = extractProviderInfoFromFields({
    providerMst: data.msttcgp ? String(data.msttcgp) : undefined,
    sellerMst: inv.sellerMst,
    extraPairs: collectGdtExtraPairs(data),
    noteText: data.gchu ? String(data.gchu) : undefined,
  });
  const rawDetailObj = data as unknown as Record<string, unknown>;
  const hasRealNoticeFields = Boolean(
    data.tctbao ||
      data.ntbao ||
      rawDetailObj.sotbao ||
      rawDetailObj.tbss ||
      rawDetailObj.tbao ||
      rawDetailObj.cttbss ||
      rawDetailObj.hdss
  );
  const notice04: TaxInvoiceNotice04Info | undefined = hasRealNoticeFields
    ? {
        hasNotice: true,
        noticeNo: rawDetailObj.sotbao ? normalizeSpaces(String(rawDetailObj.sotbao)) : undefined,
        noticeDate: data.ntbao ? parseGdtIsoDate(String(data.ntbao)) || undefined : undefined,
        natureCode: data.tctbao ? Number(data.tctbao) : undefined,
        reason: data.ldo ? normalizeSpaces(String(data.ldo)) : undefined,
        taxAuthorityName: data.tencqt ? normalizeSpaces(String(data.tencqt)) : undefined,
        taxAuthorityCode: data.mcqt ? normalizeSpaces(String(data.mcqt)) : undefined,
        relatedSerialNo: data.khhdclquan ? normalizeSpaces(String(data.khhdclquan)) : undefined,
        relatedInvoiceNo: data.shdclquan ? normalizeSpaces(String(data.shdclquan)) : undefined,
        relatedInvoiceDate: data.tdhdclquan ? parseGdtIsoDate(String(data.tdhdclquan)) || undefined : undefined,
      }
    : undefined;
  return {
    lines: mapGdtLines(data.hdhhdvu),
    fields,
    sellerAddress: fields.sellerAddress,
    buyerAddress: fields.buyerAddress,
    gdtNote: fields.gdtNote,
    providerInfo,
    notice04,
    rawDetail: rawDetailObj,
  };
}

/**
 * Query Form 04/SS-HĐĐT error notices & related replacement/adjustment invoices from GDT
 * via `/notice-04` (falls back gracefully to `/invoice-detail` if an older Worker v4 is configured).
 */
export async function fetchGdtNotice04(
  config: GdtProxyConfig,
  token: string,
  inv: TaxInvoiceRecord,
  sco = false,
  signal?: AbortSignal,
  onRetryWait?: (status: number, waitSec: number, attempt: number, maxRetries: number) => void
): Promise<{ notice04: TaxInvoiceNotice04Info; providerInfo?: TaxInvoiceProviderInfo }> {
  const base = getProxyBaseUrl(config);
  const qs = new URLSearchParams({
    nbmst: inv.sellerMst,
    khhdon: inv.serialNo,
    shdon: inv.invoiceNo,
    khmshdon: inv.templateCode || '1',
    ...(sco ? { sco: '1' } : {}),
  });

  const res = await fetchGdtWithRetry(
    `${base}/notice-04?${qs.toString()}`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    },
    { maxRetries: 1, timeoutMs: 18000, signal, onRetryWait }
  );

  if (res.status === 401) {
    throw new Error('Phiên đăng nhập Tổng cục Thuế đã hết hạn. Vui lòng đăng nhập lại.');
  }

  if (res.ok) {
    const payload = (await res.json().catch(() => ({}))) as {
      detail?: RawGdtInvoice | null;
      related?: unknown;
      notices?: unknown;
      noticeXml?: string | null;
    };
    const detail = payload.detail ?? undefined;
    const providerInfo = detail
      ? extractProviderInfoFromFields({
          providerMst: detail.msttcgp ? String(detail.msttcgp) : undefined,
          sellerMst: inv.sellerMst,
          extraPairs: collectGdtExtraPairs(detail),
          noteText: detail.gchu ? String(detail.gchu) : undefined,
        })
      : undefined;
    const notice04 = buildNotice04FromGdtResponse(inv, {
      detail: (detail as unknown as Record<string, unknown>) ?? null,
      related: payload.related ?? null,
      notices: payload.notices ?? null,
      noticeXml: payload.noticeXml ?? null,
    });
    return { notice04, providerInfo: mergeProviderInfo(inv.providerInfo, providerInfo) };
  }

  // Fallback for Worker v4 (without /notice-04 route): use /invoice-detail
  const detailRes = await fetchGdtInvoiceDetail(config, token, inv, sco, signal);
  const notice04 = buildNotice04FromGdtResponse(inv, {
    detail: detailRes.rawDetail ?? null,
    related: null,
  });
  return { notice04, providerInfo: mergeProviderInfo(inv.providerInfo, detailRes.providerInfo) };
}

/**
 * Attempt to download the supplier's genuine PDF file via the SSRF-protected proxy endpoint.
 * Returns a verified PDF Blob if successful, or null if the provider portal requires Captcha / manual download.
 */
export async function fetchProviderPdfViaProxy(
  config: GdtProxyConfig,
  directPdfUrl: string,
  signal?: AbortSignal
): Promise<Blob | null> {
  if (!directPdfUrl || !directPdfUrl.startsWith('https://')) return null;
  try {
    const base = getProxyBaseUrl(config);
    const res = await fetchWithTimeout(
      `${base}/provider-pdf?url=${encodeURIComponent(directPdfUrl)}`,
      { method: 'GET' },
      18000,
      signal
    );
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    if (
      bytes.length < 5 ||
      bytes[0] !== 0x25 ||
      bytes[1] !== 0x50 ||
      bytes[2] !== 0x44 ||
      bytes[3] !== 0x46 ||
      bytes[4] !== 0x2d
    ) {
      return null;
    }
    return new Blob([buf], { type: 'application/pdf' });
  } catch {
    return null;
  }
}

export async function fetchGdtInvoiceXml(
  config: GdtProxyConfig,
  token: string,
  inv: Pick<TaxInvoiceRecord, 'sellerMst' | 'serialNo' | 'invoiceNo' | 'templateCode'>,
  sco = false,
  signal?: AbortSignal,
  onRetryWait?: (status: number, waitSec: number, attempt: number, maxRetries: number) => void
): Promise<string> {
  const base = getProxyBaseUrl(config);
  const qs = new URLSearchParams({
    nbmst: inv.sellerMst,
    khhdon: inv.serialNo,
    shdon: inv.invoiceNo,
    khmshdon: inv.templateCode || '1',
    ...(sco ? { sco: '1' } : {}),
  });

  const res = await fetchGdtWithRetry(
    `${base}/export-xml?${qs.toString()}`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    },
    { maxRetries: 1, timeoutMs: 18000, signal, onRetryWait }
  );
  if (!res.ok) {
    if (res.status === 401) {
      throw new Error('Phiên đăng nhập Tổng cục Thuế đã hết hạn. Vui lòng đăng nhập lại.');
    }
    if (res.status === 429) {
      throw new Error('Cổng Tổng cục Thuế đang giới hạn tốc độ tải XML (HTTP 429). Vui lòng đợi ít giây rồi thử lại.');
    }
    throw new Error(`Không tải được file XML gốc hóa đơn ${inv.serialNo}-${inv.invoiceNo} (HTTP ${res.status}).`);
  }

  const buf = await res.arrayBuffer();
  const bytes = new Uint8Array(buf);

  // GDT export-xml typically returns a ZIP archive containing invoice.xml (magic bytes PK 0x50 0x4B)
  if (bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const zip = await JSZip.loadAsync(buf);
    const xmlEntry = Object.values(zip.files).find(
      (f) => !f.dir && f.name.toLowerCase().endsWith('.xml')
    );
    if (!xmlEntry) {
      throw new Error('Gói ZIP tải từ Tổng cục Thuế không chứa file XML.');
    }
    return xmlEntry.async('string');
  }

  const text = new TextDecoder('utf-8').decode(bytes);
  if (!text.includes('<')) {
    throw new Error('Dữ liệu XML trả về từ Tổng cục Thuế không hợp lệ.');
  }
  return text;
}

/**
 * Download the original Excel (.xlsx) file directly from GDT portal (`export-excel-purchase` / `export-excel-sold`).
 * Returns null cleanly if GDT returns no file, non-xlsx response, or an older proxy does not implement `/export-excel`.
 */
export async function fetchGdtOriginalExcel(
  config: GdtProxyConfig,
  token: string,
  params: {
    type: InvoiceType;
    fromDmy: string;
    toDmy: string;
    sco?: boolean;
  },
  signal?: AbortSignal,
  onRetryWait?: (status: number, waitSec: number, attempt: number, maxRetries: number) => void
): Promise<Blob | null> {
  try {
    const base = getProxyBaseUrl(config);
    const qs = new URLSearchParams({
      type: params.type === 'SALE' ? 'sold' : 'purchase',
      fromDate: params.fromDmy,
      toDate: params.toDmy,
      ...(params.sco ? { sco: '1' } : {}),
    });

    const res = await fetchGdtWithRetry(
      `${base}/export-excel?${qs.toString()}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      },
      { maxRetries: 1, timeoutMs: 20000, signal, onRetryWait }
    );

    if (res.status === 401) {
      throw new Error('Phiên đăng nhập Tổng cục Thuế đã hết hạn. Vui lòng đăng nhập lại.');
    }
    if (!res.ok) return null;

    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    // Genuine .xlsx files are ZIP archives starting with PK (0x50 0x4B)
    if (bytes.length < 200 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
      return null;
    }

    return new Blob([buf], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
  } catch (err) {
    if ((err as Error)?.message?.includes('hết hạn')) throw err;
    return null;
  }
}

export async function fetchGdtInvoicesRange(params: {
  config: GdtProxyConfig;
  token: string;
  companyId: string;
  type: InvoiceType;
  fromDate: string;
  toDate: string;
  includeDetails: boolean;
  includeStandard?: boolean;
  includeSco?: boolean;
  signal?: AbortSignal;
  onProgress?: (p: GdtFetchProgress) => void;
  onPartialErrorSave?: (records: TaxInvoiceRecord[]) => Promise<void> | void;
}): Promise<{ records: TaxInvoiceRecord[]; chunkCount: number; aborted: boolean; scoSkippedChunks: number }> {
  const {
    config,
    token,
    companyId,
    type,
    fromDate,
    toDate,
    includeDetails,
    includeStandard = true,
    includeSco = false,
    signal,
    onProgress,
    onPartialErrorSave,
  } = params;

  const base = getProxyBaseUrl(config);
  const chunks = splitDateRangeIntoChunks(fromDate, toDate);
  if (chunks.length === 0) {
    throw new Error('Khoảng ngày tải hóa đơn không hợp lệ.');
  }

  const scoModes: boolean[] = [];
  if (includeStandard) scoModes.push(false);
  if (includeSco) scoModes.push(true);
  if (scoModes.length === 0) {
    throw new Error('Vui lòng chọn ít nhất một nguồn hóa đơn (Hóa đơn thông thường hoặc Máy tính tiền).');
  }

  const byKey = new Map<string, { record: TaxInvoiceRecord; isSco: boolean }>();
  const apiType = type === 'PURCHASE' ? 'purchase' : 'sold';

  let aborted = false;
  let scoSkippedChunks = 0;

  try {
    for (let i = 0; i < chunks.length; i++) {
      if (signal?.aborted) {
        aborted = true;
        break;
      }
      const chunk = chunks[i];
      const rangeLabel = `${chunk.fromDmy} – ${chunk.toDmy}`;

      for (const isSco of scoModes) {
        if (signal?.aborted) {
          aborted = true;
          break;
        }

        const modeTag = isSco ? ' [Máy tính tiền]' : '';
        let stateCursor: string | null = null;
        let pageGuard = 0;

        while (pageGuard < 40) {
          if (signal?.aborted) {
            aborted = true;
            break;
          }
          pageGuard++;

          onProgress?.({
            phase: 'LIST',
            chunkIndex: i + 1,
            totalChunks: chunks.length,
            currentRangeLabel: `${rangeLabel}${modeTag}`,
            fetchedInvoices: byKey.size,
            detailCurrent: 0,
            detailTotal: 0,
          });

          const qs = new URLSearchParams({
            type: apiType,
            fromDate: chunk.fromDmy,
            toDate: chunk.toDmy,
            size: '50',
            ...(isSco ? { sco: '1' } : {}),
            ...(stateCursor ? { state: stateCursor } : {}),
          });

          let res: Response;
          try {
            res = await fetchGdtWithRetry(
              `${base}/invoices?${qs.toString()}`,
              {
                method: 'GET',
                headers: { Authorization: `Bearer ${token}` },
              },
              {
                maxRetries: 2,
                timeoutMs: 24000,
                signal,
                onRetryWait: (status, waitSec, attempt, maxRetries) => {
                  onProgress?.({
                    phase: 'LIST',
                    chunkIndex: i + 1,
                    totalChunks: chunks.length,
                    currentRangeLabel: `${rangeLabel}${modeTag}`,
                    fetchedInvoices: byKey.size,
                    detailCurrent: 0,
                    detailTotal: 0,
                    statusNote:
                      status === 429
                        ? `Cổng Thuế giới hạn tốc độ (HTTP 429) — tự động đợi ${waitSec}s rồi tải tiếp (lần ${attempt}/${maxRetries})...`
                        : `Cổng Thuế phản hồi chậm (HTTP ${status}) — tự thử lại sau ${waitSec}s (lần ${attempt}/${maxRetries})...`,
                  });
                },
              }
            );
          } catch (err) {
            if (signal?.aborted || (err as Error)?.name === 'AbortError') {
              aborted = true;
              break;
            }
            // POS (/sco-query) endpoint on GDT is often slow/intermittent: skip chunk if Standard is also selected
            if (isSco && includeStandard) {
              scoSkippedChunks++;
              break;
            }
            throw err;
          }

          if (signal?.aborted) {
            aborted = true;
            break;
          }

          if (res.status === 401) {
            throw new Error('Phiên đăng nhập Tổng cục Thuế đã hết hạn. Vui lòng đăng nhập lại.');
          }

          if (!res.ok) {
            if (isSco && (res.status === 404 || res.status === 400 || res.status === 429 || res.status === 502 || res.status === 504)) {
              if (includeStandard) {
                scoSkippedChunks++;
                break;
              }
            }
            if (res.status === 429) {
              throw new Error(
                `Cổng Tổng cục Thuế đang giới hạn số lượt truy vấn kỳ ${rangeLabel}${modeTag} (HTTP 429) sau 3 lần tự động chờ. Các hóa đơn tải trước đó đã được lưu an toàn — bạn hãy đợi 15–30 giây rồi bấm tải lại kỳ này.`
              );
            }
            const errBody = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
            throw new Error(
              errBody.message ||
                errBody.error ||
                `Lỗi tải danh sách hóa đơn kỳ ${rangeLabel}${modeTag} (HTTP ${res.status}).`
            );
          }

          const data = (await res.json().catch(() => ({}))) as {
            datas?: RawGdtInvoice[];
            state?: string | null;
          };
          const items = Array.isArray(data.datas) ? data.datas : [];
          for (const raw of items) {
            const rec = mapRawGdtInvoiceToRecord(raw, companyId, type);
            byKey.set(rec.uniqueKey, { record: rec, isSco });
          }

          if (data.state && items.length > 0) {
            stateCursor = data.state;
            await sleepAbortable(450, signal);
          } else {
            break;
          }
        }

        if (!aborted && chunks.length > 1) {
          await sleepAbortable(500, signal);
        }
      }
    }
  } catch (err) {
    // Persist any invoices already fetched from earlier months before propagating the error
    if (byKey.size > 0 && onPartialErrorSave) {
      await onPartialErrorSave(Array.from(byKey.values()).map((c) => c.record));
    }
    throw err;
  }

  const collected = Array.from(byKey.values());

  // Optionally fetch itemized line details for each invoice with gentle pacing to avoid HTTP 429
  if (includeDetails && !aborted && collected.length > 0) {
    const needDetails = collected.filter((c) => !c.record.hasDetailLines);
    for (let idx = 0; idx < needDetails.length; idx++) {
      if (signal?.aborted) {
        aborted = true;
        break;
      }
      const target = needDetails[idx];
      onProgress?.({
        phase: 'DETAILS',
        chunkIndex: chunks.length,
        totalChunks: chunks.length,
        currentRangeLabel: `${target.record.serialNo}-${target.record.invoiceNo}`,
        fetchedInvoices: collected.length,
        detailCurrent: idx + 1,
        detailTotal: needDetails.length,
      });

      try {
        const detail = await fetchGdtInvoiceDetail(
          config,
          token,
          target.record,
          target.isSco,
          signal,
          (status, waitSec, attempt, maxRetries) => {
            onProgress?.({
              phase: 'DETAILS',
              chunkIndex: chunks.length,
              totalChunks: chunks.length,
              currentRangeLabel: `${target.record.serialNo}-${target.record.invoiceNo}`,
              fetchedInvoices: collected.length,
              detailCurrent: idx + 1,
              detailTotal: needDetails.length,
              statusNote:
                status === 429
                  ? `Cổng Thuế giới hạn tốc độ tải chi tiết (HTTP 429) — tự động đợi ${waitSec}s (lần ${attempt}/${maxRetries})...`
                  : `Đang thử lại chi tiết HĐ sau ${waitSec}s (HTTP ${status})...`,
            });
          }
        );
        target.record = applyGdtDetailToRecord(target.record, detail);
      } catch (err) {
        if ((err as Error)?.name === 'AbortError' || signal?.aborted) {
          aborted = true;
          break;
        }
        // Keep invoice header even if a single detail call fails transiently
      }
      await sleepAbortable(320, signal);
    }
  }

  onProgress?.({
    phase: 'DONE',
    chunkIndex: chunks.length,
    totalChunks: chunks.length,
    currentRangeLabel: '',
    fetchedInvoices: collected.length,
    detailCurrent: collected.length,
    detailTotal: collected.length,
  });

  return {
    records: collected.map((c) => c.record),
    chunkCount: chunks.length,
    aborted,
    scoSkippedChunks,
  };
}
