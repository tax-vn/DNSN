import { jsPDF } from 'jspdf';
import {
  InvoiceType,
  TaxInvoiceNotice04Info,
  TaxInvoiceProviderInfo,
  TaxInvoiceRecord,
} from '../types/inventory';
import { D, formatQty, formatVND } from './decimal';
import { formatDisplayDate, normalizeSpaces, parseVietnamInvoiceDate } from './normalize';

interface ProviderRegistryEntry {
  mst: string[];
  name: string;
  domains: string[];
  defaultLookupUrl: string;
  buildDirectPdfUrl?: (lookupCode: string, sellerMst: string) => string | undefined;
}

const PROVIDER_REGISTRY: ProviderRegistryEntry[] = [
  {
    mst: ['0101243150'],
    name: 'MISA meInvoice',
    domains: ['meinvoice.vn', 'misa.vn'],
    defaultLookupUrl: 'https://www.meinvoice.vn/tra-cuu/',
    buildDirectPdfUrl: (code) =>
      code ? `https://www.meinvoice.vn/tra-cuu/DownloadHandler.ashx?type=pdf&code=${encodeURIComponent(code)}` : undefined,
  },
  {
    mst: ['0100109106', '0100109106-001', '0100109106-476'],
    name: 'Viettel S-Invoice',
    domains: ['sinvoice.viettel.vn', 'vinvoice.viettel.vn'],
    defaultLookupUrl: 'https://vinvoice.viettel.vn/utilities/invoice-search',
  },
  {
    mst: ['0100684378', '0106869738'],
    name: 'VNPT-Invoice',
    domains: ['vnpt-invoice.com.vn'],
    defaultLookupUrl: 'https://portaltool.vnpt-invoice.com.vn/',
  },
  {
    mst: ['0101360697', '0101909154'],
    name: 'BKAV eHoadon',
    domains: ['ehoadon.vn', 'bkav.com.vn'],
    defaultLookupUrl: 'https://tracuu.ehoadon.vn/',
  },
  {
    mst: ['0105987432', '0106594580'],
    name: 'SoftDreams EasyInvoice',
    domains: ['easyinvoice.vn', 'easyinvoice.com.vn', 'softdreams.vn'],
    defaultLookupUrl: 'https://tracuu.easyinvoice.vn/',
  },
  {
    mst: ['0101300842', '0101768702'],
    name: 'Thái Sơn E-Invoice',
    domains: ['einvoice.vn', 'einvoice.com.vn', 'thaison.vn'],
    defaultLookupUrl: 'https://einvoice.vn/tra-cuu',
  },
  {
    mst: ['0104128565', '0101248141'],
    name: 'FPT.eInvoice',
    domains: ['fpt.com.vn'],
    defaultLookupUrl: 'https://tracuuhoadon.fpt.com.vn/search.html',
  },
  {
    mst: ['0106026495'],
    name: 'M-Invoice',
    domains: ['minvoice.vn', 'minvoice.com.vn'],
    defaultLookupUrl: 'https://tracuuhoadon.minvoice.vn/',
  },
  {
    mst: ['0102963747'],
    name: 'CyberBill (CyberLotus)',
    domains: ['cyberbill.vn', 'xcyber.vn', 'cyberlotus.com'],
    defaultLookupUrl: 'https://tracuu.cyberbill.vn/',
  },
  {
    mst: ['0100686209'],
    name: 'MobiFone Invoice',
    domains: ['mobifoneinvoice.vn'],
    defaultLookupUrl: 'https://tracuu.mobifoneinvoice.vn/',
  },
  {
    mst: ['0302712571'],
    name: 'Mắt Bão Invoice',
    domains: ['matbao.in', 'matbao.net'],
    defaultLookupUrl: 'https://tracuu.matbao.in/',
  },
  {
    mst: ['0102519041'],
    name: 'EFY iHoadon',
    domains: ['ihoadon.vn', 'efy.com.vn'],
    defaultLookupUrl: 'https://ihoadon.vn/tra-cuu',
  },
  {
    mst: ['0309478306'],
    name: 'TS24 eInvoice',
    domains: ['ts24.com.vn'],
    defaultLookupUrl: 'https://tracuu.ts24.com.vn/',
  },
  {
    mst: ['0108383482'],
    name: 'Hilo Invoice',
    domains: ['hilo.com.vn'],
    defaultLookupUrl: 'https://tracuu.hilo.com.vn/',
  },
  {
    mst: ['0100727825'],
    name: 'FAST e-Invoice',
    domains: ['fast.com.vn'],
    defaultLookupUrl: 'https://einvoice.fast.com.vn/',
  },
  {
    mst: ['0101122000'],
    name: 'NewCA / NewInvoice',
    domains: ['newinvoice.vn'],
    defaultLookupUrl: 'https://tracuu.newinvoice.vn/',
  },
  {
    mst: ['0108785772'],
    name: 'SmartVAS',
    domains: ['smartvas.vn'],
    defaultLookupUrl: 'https://tracuu.smartvas.vn/',
  },
  {
    mst: ['0108174157'],
    name: 'VietInvoice',
    domains: ['vietinvoice.vn'],
    defaultLookupUrl: 'https://tracuu.vietinvoice.vn/',
  },
  {
    mst: ['0312303803'],
    name: 'Vin-Hoadon',
    domains: ['vin-hoadon.com', 'vinhoadon.com'],
    defaultLookupUrl: 'https://tracuu.vin-hoadon.com/',
  },
];

/**
 * Strictly validate an external URL to prevent javascript: / data: / vbscript: XSS injection.
 */
export function sanitizeHttpUrl(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  let candidate = raw.trim();
  if (!candidate) return undefined;
  // Extract first http/https URL if embedded inside Vietnamese text
  const embedded = candidate.match(/https?:\/\/[^\s<>"')]+/i);
  if (embedded) {
    candidate = embedded[0];
  } else if (/^[a-z0-9.-]+\.[a-z]{2,}(\/[^\s]*)?$/i.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function findProviderByMst(mst?: string): ProviderRegistryEntry | undefined {
  if (!mst) return undefined;
  const clean = mst.trim();
  const base10 = clean.replace(/[^0-9]/g, '').slice(0, 10);
  return PROVIDER_REGISTRY.find(
    (p) => p.mst.includes(clean) || (base10.length === 10 && p.mst.some((m) => m.startsWith(base10)))
  );
}

function findProviderByUrl(url?: string): ProviderRegistryEntry | undefined {
  if (!url) return undefined;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return PROVIDER_REGISTRY.find((p) =>
      p.domains.some((d) => host === d || host.endsWith(`.${d}`))
    );
  } catch {
    return undefined;
  }
}

export interface KeyValuePair {
  key: string;
  value: string;
}

const LOOKUP_URL_KEY_RE =
  /(portal|link|url|web|website|tracuu|tra\s*cuu|diachi.*tracuu|cổng\s*tra\s*cứu|địa\s*chỉ\s*tra\s*cứu)/i;
const DIRECT_PDF_KEY_RE = /(pdf|download.*pdf|link.*pdf|url.*pdf|file.*pdf)/i;
const LOOKUP_CODE_KEY_RE =
  /(transactionid|matracuu|ma\s*tra\s*cuu|mã\s*tra\s*cứu|lookupcode|fkey|secretcode|reservationcode|securitycode|mabimat|ma\s*bi\s*mat|mã\s*bí\s*mật|manhanhoadon|mã\s*nhận\s*hóa\s*đơn|invoicekey|searchcode|macode|so\s*bi\s*mat)/i;

export function extractProviderInfoFromFields(params: {
  providerMst?: string;
  sellerMst?: string;
  extraPairs?: KeyValuePair[];
  noteText?: string;
}): TaxInvoiceProviderInfo | undefined {
  const providerMst = params.providerMst?.trim() || undefined;
  let lookupUrl: string | undefined;
  let lookupCode: string | undefined;
  let directPdfUrl: string | undefined;

  const pairs = params.extraPairs ?? [];
  for (const { key, value } of pairs) {
    const k = normalizeSpaces(key);
    const v = normalizeSpaces(value);
    if (!v) continue;

    if (!directPdfUrl && (DIRECT_PDF_KEY_RE.test(k) || /\.pdf(\?|$)/i.test(v))) {
      const safe = sanitizeHttpUrl(v);
      if (safe && safe.startsWith('https://')) {
        directPdfUrl = safe;
      }
    }

    if (!lookupUrl && (LOOKUP_URL_KEY_RE.test(k) || /^https?:\/\//i.test(v))) {
      const safe = sanitizeHttpUrl(v);
      if (safe) {
        lookupUrl = safe;
      }
    }

    if (!lookupCode && LOOKUP_CODE_KEY_RE.test(k) && !/^https?:\/\//i.test(v) && v.length <= 120) {
      lookupCode = v;
    }
  }

  // Fallback scan inside gdtNote for lookup link/code if present
  if (params.noteText) {
    if (!lookupUrl) {
      const urlMatch = params.noteText.match(/https?:\/\/[^\s<>"')]+/i);
      if (urlMatch) lookupUrl = sanitizeHttpUrl(urlMatch[0]);
    }
    if (!lookupCode) {
      const codeMatch = params.noteText.match(
        /(?:mã\s*tra\s*cứu|ma\s*tra\s*cuu|mã\s*nhận|fkey|transaction\s*id)[:\s#-]+([A-Za-z0-9._-]{4,64})/i
      );
      if (codeMatch?.[1]) lookupCode = codeMatch[1].trim();
    }
  }

  const registryEntry =
    findProviderByMst(providerMst) ??
    findProviderByUrl(lookupUrl) ??
    findProviderByUrl(directPdfUrl);

  const resolvedLookupUrl = lookupUrl || registryEntry?.defaultLookupUrl;
  const resolvedDirectPdfUrl =
    directPdfUrl ||
    (registryEntry?.buildDirectPdfUrl && lookupCode
      ? registryEntry.buildDirectPdfUrl(lookupCode, params.sellerMst || '')
      : undefined);

  if (!providerMst && !registryEntry && !resolvedLookupUrl && !lookupCode && !resolvedDirectPdfUrl) {
    return undefined;
  }

  return {
    providerMst: providerMst || registryEntry?.mst[0],
    providerName: registryEntry?.name,
    lookupUrl: resolvedLookupUrl,
    lookupCode,
    directPdfUrl: resolvedDirectPdfUrl,
  };
}

export function extractProviderInfoFromXmlDoc(doc: Document, sellerMst?: string): TaxInvoiceProviderInfo | undefined {
  const getTag = (tag: string) => {
    const els = doc.getElementsByTagName(tag);
    return els.length > 0 ? els[0].textContent?.trim() || '' : '';
  };

  const providerMst = getTag('MSTTCGP') || getTag('MSTTVAN') || undefined;
  const pairs: KeyValuePair[] = [];

  const ttinNodes = Array.from(doc.getElementsByTagName('TTin'));
  for (const node of ttinNodes) {
    const kEl = node.getElementsByTagName('TTruong')[0];
    const vEl = node.getElementsByTagName('DLieu')[0];
    const key = kEl?.textContent?.trim() || '';
    const value = vEl?.textContent?.trim() || '';
    if (key || value) {
      pairs.push({ key, value });
    }
  }

  // Some providers place custom lookup fields directly in <TTKhac> child tags
  const ttKhacNodes = Array.from(doc.getElementsByTagName('TTKhac'));
  for (const block of ttKhacNodes) {
    for (let i = 0; i < block.children.length; i++) {
      const child = block.children[i];
      if ((child.localName || child.nodeName).toLowerCase() === 'ttin') continue;
      const val = child.textContent?.trim() || '';
      if (val && child.children.length === 0) {
        pairs.push({ key: child.localName || child.nodeName, value: val });
      }
    }
  }

  // Also check custom lookup tags like <PortalLink>, <Fkey>, <TransactionID>, <MaTraCuu>
  for (const customTag of [
    'PortalLink',
    'LinkTraCuu',
    'UrlTraCuu',
    'DiaChiTraCuu',
    'Fkey',
    'TransactionID',
    'MaTraCuu',
    'SecretCode',
    'ReservationCode',
    'LookupCode',
    'PDFLink',
  ]) {
    const v = getTag(customTag);
    if (v) pairs.push({ key: customTag, value: v });
  }

  return extractProviderInfoFromFields({
    providerMst,
    sellerMst,
    extraPairs: pairs,
    noteText: getTag('GChu'),
  });
}

export function mergeProviderInfo(
  prev?: TaxInvoiceProviderInfo,
  next?: TaxInvoiceProviderInfo
): TaxInvoiceProviderInfo | undefined {
  if (!prev) return next;
  if (!next) return prev;
  return {
    providerMst: next.providerMst || prev.providerMst,
    providerName: next.providerName || prev.providerName,
    lookupUrl: next.lookupUrl || prev.lookupUrl,
    lookupCode: next.lookupCode || prev.lookupCode,
    directPdfUrl: next.directPdfUrl || prev.directPdfUrl,
  };
}

// =============================================================================
// FORM 04/SS-HĐĐT (THÔNG BÁO HÓA ĐƠN ĐIỆN TỬ CÓ SAI SÓT)
// =============================================================================

export function getNotice04NatureLabel(code?: number): string {
  switch (Number(code)) {
    case 1:
      return 'Hủy';
    case 2:
      return 'Điều chỉnh';
    case 3:
      return 'Thay thế';
    case 4:
      return 'Giải trình';
    default:
      return 'Giải trình / Rà soát';
  }
}

export function inferNotice04NatureFromStatus(inv: TaxInvoiceRecord): number {
  if (inv.notice04?.natureCode) return inv.notice04.natureCode;
  switch (inv.gdtStatus) {
    case 'CANCELLED':
      return 1;
    case 'ADJUSTED':
    case 'ADJUSTMENT':
      return 2;
    case 'REPLACED':
    case 'REPLACEMENT':
      return 3;
    default:
      return 4;
  }
}

export function hasOrNeedsNotice04(inv: TaxInvoiceRecord): boolean {
  if (inv.notice04?.hasNotice) return true;
  return (
    inv.gdtStatus === 'CANCELLED' ||
    inv.gdtStatus === 'REPLACED' ||
    inv.gdtStatus === 'ADJUSTED' ||
    inv.gdtStatus === 'REPLACEMENT' ||
    inv.gdtStatus === 'ADJUSTMENT'
  );
}

function parseLooseIsoDate(raw?: unknown): string | undefined {
  const parsed = parseVietnamInvoiceDate(raw);
  return parsed || undefined;
}

/**
 * Extract genuine Form 04/SS-HĐĐT error-notice metadata from GDT `/api/gdt/notice-04` JSON payload
 * (which queries GDT `notices`, `notices/export-xml`, `detail`, and `related-invoices`).
 * NEVER fabricates a notice when GDT does not have an actual Form 04/SS record.
 */
export function buildNotice04FromGdtResponse(
  inv: TaxInvoiceRecord,
  payload: {
    detail?: Record<string, unknown> | null;
    related?: unknown;
    notices?: unknown;
    noticeXml?: string | null;
  }
): TaxInvoiceNotice04Info {
  const detail = (payload.detail ?? {}) as Record<string, unknown>;
  const relatedList: Record<string, unknown>[] = Array.isArray(payload.related)
    ? (payload.related as Record<string, unknown>[])
    : Array.isArray((payload.related as { datas?: unknown[] } | null)?.datas)
    ? ((payload.related as { datas: Record<string, unknown>[] }).datas)
    : [];

  const noticeList: Record<string, unknown>[] = Array.isArray(payload.notices)
    ? (payload.notices as Record<string, unknown>[])
    : Array.isArray((payload.notices as { datas?: unknown[] } | null)?.datas)
    ? ((payload.notices as { datas: Record<string, unknown>[] }).datas)
    : [];
  const primaryNotice = noticeList[0];

  // Look for nested tbss / hdss / tbao objects if GDT returns them
  const nestedNotice =
    primaryNotice ||
    (detail.tbss as Record<string, unknown> | undefined) ||
    (detail.tbao as Record<string, unknown> | undefined) ||
    (Array.isArray(detail.cttbss) ? (detail.cttbss[0] as Record<string, unknown> | undefined) : undefined) ||
    (Array.isArray(detail.hdss) ? (detail.hdss[0] as Record<string, unknown> | undefined) : undefined);

  // Extract inner invoice item inside a matched notice if present
  const nestedLine = (() => {
    if (!nestedNotice) return undefined;
    const arr =
      (Array.isArray(nestedNotice.hdss) && (nestedNotice.hdss as Record<string, unknown>[])) ||
      (Array.isArray(nestedNotice.dshdon) && (nestedNotice.dshdon as Record<string, unknown>[])) ||
      (Array.isArray(nestedNotice.cttbss) && (nestedNotice.cttbss as Record<string, unknown>[])) ||
      [];
    if (arr.length === 0) return undefined;
    const normNo = (inv.invoiceNo || '').replace(/^0+/, '') || inv.invoiceNo;
    return (
      arr.find((it) => {
        const sNo = String(it.shdon ?? '').trim();
        return (sNo.replace(/^0+/, '') || sNo) === normNo;
      }) || arr[0]
    );
  })();

  const rawNatureCode =
    Number(
      nestedLine?.tctbao ??
        nestedNotice?.tctbao ??
        nestedNotice?.tchat ??
        detail.tctbao
    ) || undefined;
  const noticeDate =
    parseLooseIsoDate(nestedNotice?.ntbao ?? nestedNotice?.ntbccqt ?? detail.ntbao) || undefined;
  const reason =
    normalizeSpaces(
      String(nestedLine?.ldo ?? nestedNotice?.ldo ?? detail.ldo ?? '')
    ) || undefined;
  const noticeNo =
    normalizeSpaces(String(nestedNotice?.so ?? nestedNotice?.sotbao ?? detail.sotbao ?? '')) ||
    undefined;
  const taxAuthorityName =
    normalizeSpaces(String(nestedNotice?.tcqt ?? detail.tencqt ?? detail.cqt ?? '')) || undefined;
  const taxAuthorityCode =
    normalizeSpaces(String(nestedNotice?.mcqt ?? detail.mcqt ?? detail.mcqtc ?? '')) || undefined;

  const firstRelated = relatedList[0];
  const relatedSerialNo =
    normalizeSpaces(String(detail.khhdclquan ?? firstRelated?.khhdon ?? '')) || undefined;
  const relatedInvoiceNo =
    normalizeSpaces(String(detail.shdclquan ?? firstRelated?.shdon ?? '')) || undefined;
  const relatedInvoiceDate = parseLooseIsoDate(detail.tdhdclquan ?? firstRelated?.tdlap);

  const rawNoticeXml =
    typeof payload.noticeXml === 'string' && payload.noticeXml.trim().startsWith('<')
      ? payload.noticeXml.trim()
      : undefined;

  // STRICT: hasNotice is true ONLY if GDT actually returned a real Form 04/SS notice record,
  // explicit GDT notice fields (sotbao / ntbao / tctbao / tbss / tbao / cttbss / hdss), or genuine notice XML.
  const hasNotice = Boolean(
    rawNoticeXml ||
      primaryNotice ||
      nestedNotice ||
      rawNatureCode ||
      noticeNo ||
      noticeDate ||
      (detail.ldo && normalizeSpaces(String(detail.ldo)))
  );

  const effectiveNature = rawNatureCode || (hasNotice ? inferNotice04NatureFromStatus(inv) : undefined);

  const cqtStatus = hasNotice
    ? rawNoticeXml
      ? 'Đã tải được Thông báo Mẫu 04/SS-HĐĐT gốc (XML) từ cổng Tổng cục Thuế'
      : 'Đã tìm thấy thông tin Thông báo Mẫu 04/SS-HĐĐT trên cổng Tổng cục Thuế'
    : 'Không tìm thấy Thông báo Mẫu 04/SS-HĐĐT trên cổng Tổng cục Thuế';

  return {
    hasNotice,
    noticeNo,
    noticeDate,
    natureCode: effectiveNature,
    natureLabel: effectiveNature ? getNotice04NatureLabel(effectiveNature) : undefined,
    reason,
    taxAuthorityName,
    taxAuthorityCode,
    cqtStatus,
    relatedSerialNo,
    relatedInvoiceNo,
    relatedInvoiceDate,
    rawNoticeXml,
    fetchedAt: new Date().toISOString(),
  };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildNotice04FileName(record: TaxInvoiceRecord, ext: 'xml' | 'pdf'): string {
  const safeDate = (record.invoiceDate || '').slice(0, 10).replace(/[^0-9-]/g, '') || '0000-00-00';
  const safeSer = (record.serialNo || '').trim().replace(/[^A-Za-z0-9-]/g, '') || 'KH';
  const safeNo = (record.invoiceNo || '').trim().replace(/[^A-Za-z0-9]/g, '') || '0';
  const rawCounterpartyMst =
    record.type === 'PURCHASE'
      ? record.sellerMst || record.partnerMst || ''
      : record.buyerMst || record.partnerMst || '';
  const safeMst =
    rawCounterpartyMst.trim().replace(/[^A-Za-z0-9-]/g, '') ||
    (record.type === 'SALE' ? 'KhachLe' : 'MST');
  return `04SS_${safeDate}_${safeSer}_${safeNo}_${safeMst}.${ext}`;
}

export function buildTaxInvoicePdfFileName(record: TaxInvoiceRecord): string {
  const safeDate = (record.invoiceDate || '').slice(0, 10).replace(/[^0-9-]/g, '') || '0000-00-00';
  const safeSer = (record.serialNo || '').trim().replace(/[^A-Za-z0-9-]/g, '') || 'KH';
  const safeNo = (record.invoiceNo || '').trim().replace(/[^A-Za-z0-9]/g, '') || '0';
  const rawCounterpartyMst =
    record.type === 'PURCHASE'
      ? record.sellerMst || record.partnerMst || ''
      : record.buyerMst || record.partnerMst || '';
  const safeMst =
    rawCounterpartyMst.trim().replace(/[^A-Za-z0-9-]/g, '') ||
    (record.type === 'SALE' ? 'KhachLe' : 'MST');
  return `${safeDate}_${safeSer}_${safeNo}_${safeMst}.pdf`;
}

export function getTaxInvoicePdfSubFolder(type: InvoiceType): 'PDF_MuaVao' | 'PDF_BanRa' {
  return type === 'PURCHASE' ? 'PDF_MuaVao' : 'PDF_BanRa';
}

/**
 * Generate standards-compliant Mẫu số 04/SS-HĐĐT XML (Quyết định 1450/QĐ-TCT & Nghị định 123/2020/NĐ-CP).
 */
export function generateNotice04Xml(params: {
  invoices: TaxInvoiceRecord[];
  taxpayerName: string;
  taxpayerMst: string;
  taxAuthorityName?: string;
  taxAuthorityCode?: string;
  noticeDate?: string;
}): string {
  const { invoices, taxpayerName, taxpayerMst } = params;
  const firstNotice = invoices[0]?.notice04;
  const noticeDate = params.noticeDate || firstNotice?.noticeDate || new Date().toISOString().slice(0, 10);
  const taxAuthName = params.taxAuthorityName || firstNotice?.taxAuthorityName || 'Cơ quan thuế quản lý trực tiếp';
  const taxAuthCode = params.taxAuthorityCode || firstNotice?.taxAuthorityCode || '';

  const rowsXml = invoices
    .map((inv, idx) => {
      const n04 = inv.notice04;
      const tctbao = n04?.natureCode || inferNotice04NatureFromStatus(inv);
      const ldo =
        n04?.reason ||
        inv.gdtNote ||
        (inv.gdtStatus === 'CANCELLED'
          ? 'Hủy hóa đơn điện tử đã lập có sai sót'
          : inv.gdtStatus === 'REPLACED' || inv.gdtStatus === 'REPLACEMENT'
          ? 'Thay thế hóa đơn điện tử đã lập có sai sót'
          : inv.gdtStatus === 'ADJUSTED' || inv.gdtStatus === 'ADJUSTMENT'
          ? 'Điều chỉnh hóa đơn điện tử đã lập có sai sót'
          : 'Giải trình thông tin hóa đơn điện tử');
      const fullSerial = `${inv.templateCode || '1'}${inv.serialNo || ''}`;
      return `      <HDon>
        <STT>${idx + 1}</STT>
        <MCQTCap>${escapeXml(inv.gdtInvoiceCode || '')}</MCQTCap>
        <KHMSHDon>${escapeXml(inv.templateCode || '1')}</KHMSHDon>
        <KHHDon>${escapeXml(inv.serialNo || '')}</KHHDon>
        <SHDon>${escapeXml(inv.invoiceNo || '')}</SHDon>
        <Ngay>${escapeXml(inv.invoiceDate || '')}</Ngay>
        <LADHDDT>1</LADHDDT>
        <TCTBao>${tctbao}</TCTBao>
        <LDo>${escapeXml(ldo)}</LDo>
        <TTKhac>
          <TTin>
            <TTruong>KyHieuDayDu</TTruong>
            <KDLieu>string</KDLieu>
            <DLieu>${escapeXml(fullSerial)}</DLieu>
          </TTin>
          <TTin>
            <TTruong>MSTNguoiBan</TTruong>
            <KDLieu>string</KDLieu>
            <DLieu>${escapeXml(inv.sellerMst || '')}</DLieu>
          </TTin>
          <TTin>
            <TTruong>MSTNguoiMua</TTruong>
            <KDLieu>string</KDLieu>
            <DLieu>${escapeXml(inv.buyerMst || '')}</DLieu>
          </TTin>
        </TTKhac>
      </HDon>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<TBao>
  <DLTBao Id="ID_04SS">
    <PBan>2.0.1</PBan>
    <MSo>04/SS-HĐĐT</MSo>
    <Ten>Thông báo hóa đơn điện tử có sai sót</Ten>
    <Loai>1</Loai>
    <So>${escapeXml(firstNotice?.noticeNo || '')}</So>
    <NTBCCQT>${escapeXml(noticeDate)}</NTBCCQT>
    <MCQT>${escapeXml(taxAuthCode)}</MCQT>
    <TCQT>${escapeXml(taxAuthName)}</TCQT>
    <TNNT>${escapeXml(taxpayerName || invoices[0]?.sellerName || '')}</TNNT>
    <MST>${escapeXml(taxpayerMst || invoices[0]?.sellerMst || '')}</MST>
    <DDanh>Việt Nam</DDanh>
    <NTBao>${escapeXml(noticeDate)}</NTBao>
    <DSHDon>
${rowsXml}
    </DSHDon>
  </DLTBao>
</TBao>`;
}

// =============================================================================
// CRISP VIETNAMESE UNICODE A4 PDF GENERATORS (CANVAS 2D -> jsPDF)
// =============================================================================

const A4_PX_W = 1240; // ~150 DPI crisp print quality
const A4_PX_H = 1754;
const MARGIN_X = 68;
const CONTENT_W = A4_PX_W - MARGIN_X * 2;
const FONT_FAMILY = '"Segoe UI", Arial, "Helvetica Neue", sans-serif';

function createPageCanvas(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = A4_PX_W;
  canvas.height = A4_PX_H;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, A4_PX_W, A4_PX_H);
  ctx.textBaseline = 'top';
  return { canvas, ctx };
}

function wrapCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const cleaned = String(text || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return [''];
  const words = cleaned.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      // Break ultra-long unbroken tokens (like codes/URLs)
      if (ctx.measureText(word).width > maxWidth) {
        let chunk = '';
        for (const ch of word) {
          if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        current = chunk;
      } else {
        current = word;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

export interface InvoiceA4PdfOptions {
  showDigitalSignature?: boolean;
  showCqtStamp?: boolean;
  showAmountInWords?: boolean;
}

const VI_DIGITS = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];
const VI_SCALES = ['', 'nghìn', 'triệu', 'tỷ', 'nghìn tỷ', 'triệu tỷ'];

function readVietnameseThreeDigits(n: number, showLeadingZero: boolean): string {
  const hundreds = Math.floor(n / 100);
  const tens = Math.floor((n % 100) / 10);
  const ones = n % 10;
  const parts: string[] = [];

  if (hundreds > 0 || showLeadingZero) {
    parts.push(`${VI_DIGITS[hundreds]} trăm`);
  }

  if (tens > 1) {
    parts.push(`${VI_DIGITS[tens]} mươi`);
    if (ones === 1) parts.push('mốt');
    else if (ones === 4) parts.push('tư');
    else if (ones === 5) parts.push('lăm');
    else if (ones > 0) parts.push(VI_DIGITS[ones]);
  } else if (tens === 1) {
    parts.push('mười');
    if (ones === 5) parts.push('lăm');
    else if (ones > 0) parts.push(VI_DIGITS[ones]);
  } else {
    if (ones > 0) {
      if (hundreds > 0 || showLeadingZero) {
        parts.push('lẻ');
      }
      parts.push(VI_DIGITS[ones]);
    }
  }

  return parts.join(' ').trim();
}

/**
 * Convert a numeric VND amount string into official Vietnamese accounting words
 * (e.g. "2700000" -> "Hai triệu bảy trăm nghìn đồng chẵn").
 */
export function formatVndInWords(amountRaw: string | number): string {
  const cleaned = String(amountRaw ?? '0').trim().replace(/,/g, '');
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return 'Không đồng';

  const rounded = Math.round(num);
  if (rounded === 0) return 'Không đồng';

  const isNegative = rounded < 0;
  const absStr = String(Math.abs(rounded));
  const groups: number[] = [];
  for (let i = absStr.length; i > 0; i -= 3) {
    const start = Math.max(0, i - 3);
    groups.unshift(Number(absStr.slice(start, i)));
  }

  const words: string[] = [];
  const totalGroups = groups.length;
  for (let i = 0; i < totalGroups; i++) {
    const grp = groups[i];
    if (grp === 0) continue;
    const scaleIdx = totalGroups - 1 - i;
    const hasHigherNonZero = words.length > 0;
    const chunkText = readVietnameseThreeDigits(grp, hasHigherNonZero);
    const scaleText = VI_SCALES[scaleIdx] ?? '';
    words.push(scaleText ? `${chunkText} ${scaleText}` : chunkText);
  }

  const rawSentence = `${isNegative ? 'Âm ' : ''}${words.join(' ')} đồng${Math.abs(rounded) % 1000 === 0 ? ' chẵn' : ''}`;
  return rawSentence.charAt(0).toUpperCase() + rawSentence.slice(1);
}

interface PdfParsedSig {
  present: boolean;
  signerName?: string;
  signingDate?: string;
  serialNumber?: string;
}

interface PdfParsedXmlSignatures {
  seller: PdfParsedSig;
  buyer: PdfParsedSig;
  cqt: PdfParsedSig;
}

function findFirstXmlElByLocalName(root: Document | Element, localName: string): Element | null {
  const all = root.getElementsByTagName('*');
  const target = localName.toLowerCase();
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    if ((el.localName || el.nodeName).toLowerCase() === target) return el;
  }
  return null;
}

function extractPdfSigFromContainer(container: Element | null): PdfParsedSig {
  if (!container) return { present: false };
  const sigEl = findFirstXmlElByLocalName(container, 'Signature');
  if (!sigEl) return { present: false };

  const subj = findFirstXmlElByLocalName(sigEl, 'X509SubjectName')?.textContent || '';
  const cnMatch = subj.match(/(?:^|,)\s*CN\s*=\s*([^,]+)/i);
  const signerName = cnMatch?.[1]?.trim().replace(/^["']|["']$/g, '') || undefined;

  const rawTime =
    (
      findFirstXmlElByLocalName(sigEl, 'SigningTime') ??
      findFirstXmlElByLocalName(container, 'SigningTime')
    )?.textContent?.trim() || '';
  const isoMatch = rawTime.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}:\d{2}:\d{2}))?/);
  const signingDate = isoMatch
    ? isoMatch[4]
      ? `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]} ${isoMatch[4]}`
      : `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}`
    : rawTime || undefined;

  const serialNumber = findFirstXmlElByLocalName(sigEl, 'X509SerialNumber')?.textContent?.trim() || undefined;
  return { present: true, signerName, signingDate, serialNumber };
}

function parseXmlDigitalSignaturesForPdf(rawXml?: string): PdfParsedXmlSignatures {
  const empty: PdfParsedXmlSignatures = {
    seller: { present: false },
    buyer: { present: false },
    cqt: { present: false },
  };
  if (!rawXml || !rawXml.trim()) return empty;
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(rawXml, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length > 0) return empty;
    const dscks = findFirstXmlElByLocalName(doc, 'DSCKS');
    if (!dscks) return empty;
    return {
      seller: extractPdfSigFromContainer(findFirstXmlElByLocalName(dscks, 'NBan')),
      buyer: extractPdfSigFromContainer(findFirstXmlElByLocalName(dscks, 'NMua')),
      cqt: extractPdfSigFromContainer(
        findFirstXmlElByLocalName(dscks, 'CQT') ?? findFirstXmlElByLocalName(dscks, 'CCKSKhac')
      ),
    };
  } catch {
    return empty;
  }
}

function drawSignatureBoxOnCanvas(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  options: {
    badgeTitle: string;
    caption: string;
    signerName: string;
    signingDate: string;
    serialNumber?: string;
    variant: 'seller' | 'cqt' | 'cancelled';
  }
) {
  ctx.save();
  if (options.variant === 'cancelled') {
    ctx.fillStyle = '#fef2f2';
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([8, 6]);
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
    ctx.setLineDash([]);

    ctx.fillStyle = '#b91c1c';
    ctx.font = `700 22px ${FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.fillText('HÓA ĐƠN ĐÃ BỊ HỦY', x + w / 2, y + 26);
    ctx.font = `400 16px ${FONT_FAMILY}`;
    ctx.fillText('Không còn hiệu lực pháp lý trên cổng Tổng cục Thuế', x + w / 2, y + 60);
    ctx.restore();
    return;
  }

  const isCqt = options.variant === 'cqt';
  ctx.fillStyle = isCqt ? '#eff6ff' : '#f0fdf4';
  ctx.strokeStyle = isCqt ? '#2563eb' : '#dc2626';
  ctx.lineWidth = 2;
  ctx.fillRect(x, y, w, h);
  ctx.strokeRect(x, y, w, h);

  // Authentic double-ring circular watermark seal & checkmark on right side
  const cx = x + w - 62;
  const cy = y + h / 2;
  ctx.save();
  ctx.globalAlpha = 0.17;
  ctx.strokeStyle = isCqt ? '#1d4ed8' : '#059669';
  ctx.lineWidth = 3.5;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.arc(cx, cy, 42, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(cx, cy, 33, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 8.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - 21, cy + 2);
  ctx.lineTo(cx - 6, cy + 17);
  ctx.lineTo(cx + 24, cy - 19);
  ctx.stroke();
  ctx.restore();

  // Foreground crisp green/blue checkmark badge
  const bx = x + 16;
  const by = y + 13;
  ctx.fillStyle = isCqt ? '#1d4ed8' : '#059669';
  ctx.beginPath();
  ctx.arc(bx + 10, by + 10, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(bx + 5, by + 10.5);
  ctx.lineTo(bx + 8.8, by + 14);
  ctx.lineTo(bx + 15.5, by + 6.5);
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = isCqt ? '#1e40af' : '#047857';
  ctx.font = `700 17px ${FONT_FAMILY}`;
  ctx.fillText(`${options.badgeTitle} (${options.caption})`, bx + 28, by + 1);

  ctx.fillStyle = isCqt ? '#1e3a8a' : '#991b1b';
  ctx.font = `700 15px ${FONT_FAMILY}`;
  const signerLines = wrapCanvasText(ctx, `Ký bởi: ${(options.signerName || '—').toUpperCase()}`, w - 40).slice(0, 2);
  signerLines.forEach((ln, idx) => {
    ctx.fillText(ln, x + 16, y + 41 + idx * 20);
  });

  ctx.font = `500 14px ${FONT_FAMILY}`;
  const dateY = options.serialNumber ? y + h - 42 : y + h - 26;
  ctx.fillText(`Ngày ký: ${options.signingDate || '—'}`, x + 16, dateY);

  if (options.serialNumber) {
    ctx.fillStyle = '#64748b';
    ctx.font = `400 12px ${FONT_FAMILY}`;
    const shortSerial =
      options.serialNumber.length > 38
        ? `${options.serialNumber.slice(0, 38)}…`
        : options.serialNumber;
    ctx.fillText(`Serial CTS: ${shortSerial}`, x + 16, y + h - 20);
  }
  ctx.restore();
}

function releaseCanvases(canvases: HTMLCanvasElement[]): void {
  for (const c of canvases) {
    c.width = 0;
    c.height = 0;
  }
}

function canvasesToPdfBlob(canvases: HTMLCanvasElement[]): Blob {
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  canvases.forEach((canvas, idx) => {
    if (idx > 0) pdf.addPage('a4', 'portrait');
    const imgData = canvas.toDataURL('image/jpeg', 0.92);
    pdf.addImage(imgData, 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
  });
  releaseCanvases(canvases);
  return pdf.output('blob');
}

function getStatusBannerText(invoice: TaxInvoiceRecord): { bg: string; border: string; fg: string; text: string } | null {
  switch (invoice.gdtStatus) {
    case 'CANCELLED':
      return {
        bg: '#fef2f2',
        border: '#fca5a5',
        fg: '#b91c1c',
        text: 'CẢNH BÁO: HÓA ĐƠN ĐÃ BỊ HỦY TRÊN HỆ THỐNG TỔNG CỤC THUẾ — KHÔNG CÓ GIÁ TRỊ KÊ KHAI',
      };
    case 'REPLACEMENT':
      return {
        bg: '#fffbeb',
        border: '#fcd34d',
        fg: '#92400e',
        text: `LƯU Ý: HÓA ĐƠN THAY THẾ${invoice.gdtNote ? ` — ${invoice.gdtNote}` : ''}`,
      };
    case 'ADJUSTMENT':
      return {
        bg: '#fffbeb',
        border: '#fcd34d',
        fg: '#92400e',
        text: `LƯU Ý: HÓA ĐƠN ĐIỀU CHỈNH${invoice.gdtNote ? ` — ${invoice.gdtNote}` : ''}`,
      };
    case 'REPLACED':
      return {
        bg: '#fffbeb',
        border: '#fcd34d',
        fg: '#92400e',
        text: `LƯU Ý: HÓA ĐƠN ĐÃ BỊ THAY THẾ${invoice.gdtNote ? ` — ${invoice.gdtNote}` : ''}`,
      };
    case 'ADJUSTED':
      return {
        bg: '#fffbeb',
        border: '#fcd34d',
        fg: '#92400e',
        text: `LƯU Ý: HÓA ĐƠN ĐÃ BỊ ĐIỀU CHỈNH${invoice.gdtNote ? ` — ${invoice.gdtNote}` : ''}`,
      };
    default:
      return null;
  }
}

function getDirectChildXmlText(parent: Element | null, tagNames: string[]): string {
  if (!parent) return '';
  const targets = tagNames.map((t) => t.toLowerCase());
  for (const target of targets) {
    for (let i = 0; i < parent.children.length; i++) {
      const child = parent.children[i];
      const ln = (child.localName || child.nodeName.replace(/^[^:]+:/, '')).toLowerCase();
      if (ln === target) {
        const txt = child.textContent?.trim();
        if (txt) return txt;
      }
    }
  }
  return '';
}

function hydrateInvoiceFieldsFromRawXmlForPdf(raw: TaxInvoiceRecord): TaxInvoiceRecord {
  if (!raw.rawXml || !raw.rawXml.trim()) return raw;
  try {
    const doc = new DOMParser().parseFromString(raw.rawXml, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length > 0) return raw;
    const dlHDon = findFirstXmlElByLocalName(doc, 'DLHDon') ?? doc.documentElement;
    const ttChung = findFirstXmlElByLocalName(dlHDon, 'TTChung');
    const ndHDon = findFirstXmlElByLocalName(dlHDon, 'NDHDon') ?? dlHDon;
    const nBan = findFirstXmlElByLocalName(ndHDon, 'NBan');
    const nMua = findFirstXmlElByLocalName(ndHDon, 'NMua');
    const tToan = findFirstXmlElByLocalName(ndHDon, 'TToan');

    const xmlBuyerOrg = normalizeSpaces(getDirectChildXmlText(nMua, ['Ten']));
    const xmlBuyerPerson = normalizeSpaces(getDirectChildXmlText(nMua, ['HVTNMHang', 'TenNMua'])) || undefined;
    const buyerPersonName = raw.buyerPersonName || xmlBuyerPerson;
    const buyerName = raw.buyerName || xmlBuyerOrg || buyerPersonName || '';

    return {
      ...raw,
      invoiceTitle: raw.invoiceTitle || normalizeSpaces(getDirectChildXmlText(ttChung, ['THDon'])) || undefined,
      paymentMethod: raw.paymentMethod || normalizeSpaces(getDirectChildXmlText(ttChung, ['HTTToan'])) || undefined,
      currencyCode:
        raw.currencyCode || normalizeSpaces(getDirectChildXmlText(ttChung, ['DVTTe'])).toUpperCase() || undefined,
      exchangeRate: raw.exchangeRate || normalizeSpaces(getDirectChildXmlText(ttChung, ['TGia'])) || undefined,
      sellerName: raw.sellerName || normalizeSpaces(getDirectChildXmlText(nBan, ['Ten'])) || '',
      sellerAddress: raw.sellerAddress || normalizeSpaces(getDirectChildXmlText(nBan, ['DChi'])) || undefined,
      sellerPhone: raw.sellerPhone || normalizeSpaces(getDirectChildXmlText(nBan, ['SDThoai'])) || undefined,
      sellerEmail: raw.sellerEmail || normalizeSpaces(getDirectChildXmlText(nBan, ['DCTDTu'])) || undefined,
      sellerBankAccount: raw.sellerBankAccount || normalizeSpaces(getDirectChildXmlText(nBan, ['STKNHang'])) || undefined,
      sellerBankName: raw.sellerBankName || normalizeSpaces(getDirectChildXmlText(nBan, ['TNHang'])) || undefined,
      sellerFax: raw.sellerFax || normalizeSpaces(getDirectChildXmlText(nBan, ['Fax'])) || undefined,
      sellerWebsite: raw.sellerWebsite || normalizeSpaces(getDirectChildXmlText(nBan, ['Website'])) || undefined,
      buyerMst: raw.buyerMst || normalizeSpaces(getDirectChildXmlText(nMua, ['MST'])) || '',
      buyerName,
      buyerPersonName,
      buyerAddress: raw.buyerAddress || normalizeSpaces(getDirectChildXmlText(nMua, ['DChi'])) || undefined,
      buyerCustomerCode: raw.buyerCustomerCode || normalizeSpaces(getDirectChildXmlText(nMua, ['MKHang'])) || undefined,
      buyerIdNumber:
        raw.buyerIdNumber ||
        normalizeSpaces(getDirectChildXmlText(nMua, ['CCCDan', 'SHChieu', 'SGTTo'])) ||
        undefined,
      buyerBudgetCode:
        raw.buyerBudgetCode || normalizeSpaces(getDirectChildXmlText(nMua, ['MDVQHNSach'])) || undefined,
      buyerPhone: raw.buyerPhone || normalizeSpaces(getDirectChildXmlText(nMua, ['SDThoai'])) || undefined,
      buyerEmail: raw.buyerEmail || normalizeSpaces(getDirectChildXmlText(nMua, ['DCTDTu'])) || undefined,
      buyerBankAccount: raw.buyerBankAccount || normalizeSpaces(getDirectChildXmlText(nMua, ['STKNHang'])) || undefined,
      buyerBankName: raw.buyerBankName || normalizeSpaces(getDirectChildXmlText(nMua, ['TNHang'])) || undefined,
      totalDiscount: raw.totalDiscount || normalizeSpaces(getDirectChildXmlText(tToan, ['TTCKTMai'])) || undefined,
      totalFee: raw.totalFee || normalizeSpaces(getDirectChildXmlText(tToan, ['TTPhi'])) || undefined,
      amountInWords: raw.amountInWords || normalizeSpaces(getDirectChildXmlText(tToan, ['TgTTTBChu'])) || undefined,
    };
  } catch {
    return raw;
  }
}

/**
 * Render one Vietnamese Electronic Invoice onto 1 or more crisp A4 Canvas pages.
 */
function renderInvoicePresentationCanvases(
  rawInvoice: TaxInvoiceRecord,
  options: InvoiceA4PdfOptions = {}
): HTMLCanvasElement[] {
  const invoice = hydrateInvoiceFieldsFromRawXmlForPdf(rawInvoice);
  const showDigitalSignature = options.showDigitalSignature !== false;
  const showCqtStamp = options.showCqtStamp !== false;
  const showAmountInWords = options.showAmountInWords !== false;

  const currencyCode = (invoice.currencyCode || 'VND').toUpperCase();
  const currencySuffix = currencyCode === 'VND' ? 'đ' : currencyCode;
  const hasForeignCurrency = currencyCode !== 'VND';
  const hasTotalDiscount = Boolean(invoice.totalDiscount && !D(invoice.totalDiscount).isZero());
  const hasTotalFee = Boolean(invoice.totalFee && !D(invoice.totalFee).isZero());

  const pages: HTMLCanvasElement[] = [];
  let { canvas, ctx } = createPageCanvas();
  pages.push(canvas);
  let y = 52;

  const ensureSpace = (needed: number) => {
    if (y + needed > A4_PX_H - 78) {
      const next = createPageCanvas();
      canvas = next.canvas;
      ctx = next.ctx;
      pages.push(canvas);
      y = 52;
    }
  };

  // Optional status notice banner (Cancelled / Replacement / Adjustment)
  const statusBanner = getStatusBannerText(invoice);
  if (statusBanner) {
    ctx.font = `700 14px ${FONT_FAMILY}`;
    const bannerLines = wrapCanvasText(ctx, statusBanner.text, CONTENT_W - 28).slice(0, 2);
    const bannerH = bannerLines.length * 20 + 18;
    ctx.fillStyle = statusBanner.bg;
    ctx.strokeStyle = statusBanner.border;
    ctx.lineWidth = 1.5;
    ctx.fillRect(MARGIN_X, y, CONTENT_W, bannerH);
    ctx.strokeRect(MARGIN_X, y, CONTENT_W, bannerH);
    ctx.fillStyle = statusBanner.fg;
    ctx.textAlign = 'left';
    bannerLines.forEach((ln, idx) => {
      ctx.fillText(ln, MARGIN_X + 14, y + 10 + idx * 20);
    });
    y += bannerH + 14;
  }

  // Header block
  const invoiceHeading = (invoice.invoiceTitle || 'HÓA ĐƠN GIÁ TRỊ GIA TĂNG').toUpperCase();
  ctx.fillStyle = '#0f172a';
  ctx.font = `700 ${invoiceHeading.length > 32 ? '24px' : '28px'} ${FONT_FAMILY}`;
  ctx.textAlign = 'left';
  ctx.fillText(invoiceHeading, MARGIN_X, y);

  // Right metadata block
  ctx.textAlign = 'right';
  ctx.font = `600 18px ${FONT_FAMILY}`;
  ctx.fillStyle = '#334155';
  ctx.fillText(`Mẫu số: ${invoice.templateCode || '1'}`, A4_PX_W - MARGIN_X, y);
  ctx.fillText(`Ký hiệu: ${invoice.serialNo || '—'}`, A4_PX_W - MARGIN_X, y + 26);
  ctx.fillStyle = '#b91c1c';
  ctx.font = `700 22px ${FONT_FAMILY}`;
  ctx.fillText(`Số: ${invoice.invoiceNo || '—'}`, A4_PX_W - MARGIN_X, y + 52);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#475569';
  ctx.font = `italic 15px ${FONT_FAMILY}`;
  ctx.fillText(
    '(Bản thể hiện của hóa đơn điện tử theo Nghị định 123/2020/NĐ-CP & Thông tư 78/2021/TT-BTC)',
    MARGIN_X,
    y + 38
  );
  ctx.fillStyle = '#0f172a';
  ctx.font = `600 16px ${FONT_FAMILY}`;
  const headerMetaParts: string[] = [
    `Ngày lập: ${invoice.invoiceDate ? formatDisplayDate(invoice.invoiceDate) : '—'}`,
  ];
  if (invoice.paymentMethod) {
    headerMetaParts.push(`HTTT: ${invoice.paymentMethod}`);
  }
  headerMetaParts.push(
    hasForeignCurrency && invoice.exchangeRate
      ? `Tiền tệ: ${currencyCode} (TG: ${formatVND(invoice.exchangeRate)})`
      : `Tiền tệ: ${currencyCode}`
  );
  ctx.fillText(headerMetaParts.join('   ·   '), MARGIN_X, y + 63);
  if (invoice.gdtInvoiceCode) {
    ctx.fillStyle = '#475569';
    ctx.font = `500 15px ${FONT_FAMILY}`;
    ctx.fillText(`Mã của CQT: ${invoice.gdtInvoiceCode}`, MARGIN_X, y + 87);
    y += 114;
  } else {
    y += 94;
  }

  // Divider
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(MARGIN_X, y);
  ctx.lineTo(A4_PX_W - MARGIN_X, y);
  ctx.stroke();
  y += 16;

  // Seller & Buyer info boxes (complete ND123 / TT78 / ND70 fields)
  const boxGap = 20;
  const boxW = (CONTENT_W - boxGap) / 2;
  const maxInnerW = boxW - 28;

  const displayBuyerOrg =
    invoice.buyerName && invoice.buyerName !== invoice.buyerPersonName ? invoice.buyerName : '';
  const displayBuyerPerson = invoice.buyerPersonName || '';
  const buyerHeadingText = displayBuyerOrg || displayBuyerPerson || invoice.buyerName || '—';

  const buildPartyDetailLines = (items: string[]): string[] => {
    ctx.font = `400 14px ${FONT_FAMILY}`;
    const out: string[] = [];
    for (const rawItem of items) {
      if (!rawItem) continue;
      out.push(...wrapCanvasText(ctx, rawItem, maxInnerW));
    }
    return out;
  };

  ctx.font = `700 16px ${FONT_FAMILY}`;
  const sellerNameLines = wrapCanvasText(ctx, invoice.sellerName || '—', maxInnerW);
  const buyerNameLines = wrapCanvasText(ctx, buyerHeadingText, maxInnerW);

  const sellerExtraItems: string[] = [];
  if (invoice.sellerAddress) sellerExtraItems.push(`Địa chỉ: ${invoice.sellerAddress}`);
  const sellerContacts = [
    invoice.sellerPhone ? `ĐT: ${invoice.sellerPhone}` : '',
    invoice.sellerFax ? `Fax: ${invoice.sellerFax}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (sellerContacts) sellerExtraItems.push(sellerContacts);
  if (invoice.sellerEmail) sellerExtraItems.push(`Email: ${invoice.sellerEmail}`);
  if (invoice.sellerWebsite) sellerExtraItems.push(`Website: ${invoice.sellerWebsite}`);
  if (invoice.sellerBankAccount || invoice.sellerBankName) {
    sellerExtraItems.push(
      `STK: ${invoice.sellerBankAccount || '—'}${invoice.sellerBankName ? ` — ${invoice.sellerBankName}` : ''}`
    );
  }

  const buyerExtraItems: string[] = [];
  if (displayBuyerOrg && displayBuyerPerson) {
    buyerExtraItems.push(`Họ tên người mua hàng: ${displayBuyerPerson}`);
  } else if (!displayBuyerOrg && displayBuyerPerson) {
    buyerExtraItems.push('Họ và tên người mua hàng (Cá nhân)');
  }
  if (invoice.buyerIdNumber) buyerExtraItems.push(`CCCD / Hộ chiếu: ${invoice.buyerIdNumber}`);
  if (invoice.buyerCustomerCode) buyerExtraItems.push(`Mã khách hàng: ${invoice.buyerCustomerCode}`);
  if (invoice.buyerBudgetCode) buyerExtraItems.push(`Mã ĐVQHNS: ${invoice.buyerBudgetCode}`);
  if (invoice.buyerAddress) buyerExtraItems.push(`Địa chỉ: ${invoice.buyerAddress}`);
  const buyerContacts = [
    invoice.buyerPhone ? `ĐT: ${invoice.buyerPhone}` : '',
    invoice.buyerEmail ? `Email: ${invoice.buyerEmail}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (buyerContacts) buyerExtraItems.push(buyerContacts);
  if (invoice.buyerBankAccount || invoice.buyerBankName) {
    buyerExtraItems.push(
      `STK: ${invoice.buyerBankAccount || '—'}${invoice.buyerBankName ? ` — ${invoice.buyerBankName}` : ''}`
    );
  }
  if (invoice.paymentMethod) {
    buyerExtraItems.push(`Hình thức thanh toán: ${invoice.paymentMethod}`);
  }

  const sellerDetailLines = buildPartyDetailLines(sellerExtraItems);
  const buyerDetailLines = buildPartyDetailLines(buyerExtraItems);

  const sellerBoxH = 66 + sellerNameLines.length * 22 + sellerDetailLines.length * 19;
  const buyerBoxH = 66 + buyerNameLines.length * 22 + buyerDetailLines.length * 19;
  const infoBoxH = Math.max(sellerBoxH, buyerBoxH, 126);

  const drawPartyBox = (
    bx: number,
    title: string,
    nameLines: string[],
    mst: string,
    detailLines: string[]
  ) => {
    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.5;
    ctx.fillRect(bx, y, boxW, infoBoxH);
    ctx.strokeRect(bx, y, boxW, infoBoxH);

    let ty = y + 12;
    ctx.fillStyle = '#64748b';
    ctx.font = `600 13px ${FONT_FAMILY}`;
    ctx.fillText(title, bx + 14, ty);
    ty += 20;

    ctx.fillStyle = '#0f172a';
    ctx.font = `700 16px ${FONT_FAMILY}`;
    nameLines.forEach((ln) => {
      ctx.fillText(ln, bx + 14, ty);
      ty += 22;
    });

    ctx.fillStyle = '#334155';
    ctx.font = `600 14px ${FONT_FAMILY}`;
    ctx.fillText(`Mã số thuế: ${mst || '—'}`, bx + 14, ty);
    ty += 21;

    ctx.fillStyle = '#475569';
    ctx.font = `400 14px ${FONT_FAMILY}`;
    detailLines.forEach((ln) => {
      ctx.fillText(ln, bx + 14, ty);
      ty += 19;
    });
  };

  drawPartyBox(MARGIN_X, 'ĐƠN VỊ BÁN HÀNG', sellerNameLines, invoice.sellerMst, sellerDetailLines);
  drawPartyBox(
    MARGIN_X + boxW + boxGap,
    displayBuyerOrg ? 'ĐƠN VỊ MUA HÀNG' : 'NGƯỜI MUA HÀNG',
    buyerNameLines,
    invoice.buyerMst,
    buyerDetailLines
  );
  y += infoBoxH + 20;

  // Table definition
  const cols = [
    { label: 'STT', w: 54, align: 'center' as const },
    { label: 'Tên hàng hóa, dịch vụ', w: 400, align: 'left' as const },
    { label: 'ĐVT', w: 80, align: 'center' as const },
    { label: 'SL', w: 80, align: 'right' as const },
    { label: 'Đơn giá', w: 132, align: 'right' as const },
    { label: 'Thành tiền', w: 152, align: 'right' as const },
    { label: 'TS', w: 66, align: 'center' as const },
    { label: 'Tiền thuế', w: 140, align: 'right' as const },
  ];

  const drawTableHeader = () => {
    const headerH = 38;
    ctx.fillStyle = '#f1f5f9';
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1.5;
    ctx.fillRect(MARGIN_X, y, CONTENT_W, headerH);
    ctx.strokeRect(MARGIN_X, y, CONTENT_W, headerH);

    let cx = MARGIN_X;
    ctx.fillStyle = '#0f172a';
    ctx.font = `700 15px ${FONT_FAMILY}`;
    for (const col of cols) {
      if (cx > MARGIN_X) {
        ctx.beginPath();
        ctx.moveTo(cx, y);
        ctx.lineTo(cx, y + headerH);
        ctx.stroke();
      }
      ctx.textAlign = col.align;
      const tx =
        col.align === 'left'
          ? cx + 8
          : col.align === 'right'
          ? cx + col.w - 8
          : cx + col.w / 2;
      ctx.fillText(col.label, tx, y + 10);
      cx += col.w;
    }
    ctx.textAlign = 'left';
    y += headerH;
  };

  drawTableHeader();

  const linesToRender =
    invoice.lines.length > 0
      ? invoice.lines
      : [
          {
            lineNo: 1,
            itemCode: '',
            itemName: `Hàng hóa, dịch vụ theo hóa đơn ${invoice.serialNo}-${invoice.invoiceNo}`,
            unit: 'Gói',
            quantity: '1',
            unitPrice: invoice.totalAmount,
            amount: invoice.totalAmount,
            taxRate: '',
            taxAmount: invoice.totalTax,
            nature: 'Hàng hóa, dịch vụ',
          },
        ];

  for (let i = 0; i < linesToRender.length; i++) {
    const ln = linesToRender[i];
    ctx.font = `400 15px ${FONT_FAMILY}`;
    const discountNote =
      ln.discountAmount && !D(ln.discountAmount).isZero()
        ? ` [CK: ${formatVND(ln.discountAmount)}]`
        : ln.discountRate && !D(ln.discountRate).isZero()
        ? ` [CK: ${ln.discountRate}%]`
        : '';
    const fullItemLabel = `${ln.itemCode ? `${ln.itemName} (Mã: ${ln.itemCode})` : ln.itemName}${discountNote}`;
    const nameLines = wrapCanvasText(ctx, fullItemLabel, cols[1].w - 16);
    const rowH = Math.max(35, nameLines.length * 20 + 14);

    if (y + rowH > A4_PX_H - 96) {
      const next = createPageCanvas();
      canvas = next.canvas;
      ctx = next.ctx;
      pages.push(canvas);
      y = 52;
      drawTableHeader();
    }

    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.fillStyle = i % 2 === 1 ? '#fafafa' : '#ffffff';
    ctx.fillRect(MARGIN_X, y, CONTENT_W, rowH);
    ctx.strokeRect(MARGIN_X, y, CONTENT_W, rowH);

    const cellVals = [
      String(ln.lineNo || i + 1),
      nameLines,
      ln.unit || '—',
      formatQty(ln.quantity),
      formatVND(ln.unitPrice),
      formatVND(ln.amount),
      ln.taxRate ? (ln.taxRate === 'KCT' ? 'KCT' : `${ln.taxRate}%`) : '—',
      formatVND(ln.taxAmount),
    ];

    let cx = MARGIN_X;
    ctx.fillStyle = '#0f172a';
    for (let c = 0; c < cols.length; c++) {
      const col = cols[c];
      if (c > 0) {
        ctx.beginPath();
        ctx.moveTo(cx, y);
        ctx.lineTo(cx, y + rowH);
        ctx.stroke();
      }
      ctx.font = c === 5 ? `600 15px ${FONT_FAMILY}` : `400 15px ${FONT_FAMILY}`;
      const val = cellVals[c];
      if (Array.isArray(val)) {
        ctx.textAlign = 'left';
        val.forEach((lineText, lIdx) => {
          ctx.fillText(lineText, cx + 8, y + 8 + lIdx * 20);
        });
      } else {
        ctx.textAlign = col.align;
        const tx =
          col.align === 'left'
            ? cx + 8
            : col.align === 'right'
            ? cx + col.w - 8
            : cx + col.w / 2;
        ctx.fillText(val, tx, y + 9);
      }
      cx += col.w;
    }
    ctx.textAlign = 'left';
    y += rowH;
  }

  // Totals box + Amount in Words + Digital Signatures
  const xmlSigs = parseXmlDigitalSignaturesForPdf(invoice.rawXml);
  const isCancelled = invoice.gdtStatus === 'CANCELLED';
  const hasCqtBox = showCqtStamp && !isCancelled && (xmlSigs.cqt.present || Boolean(invoice.gdtInvoiceCode));
  const hasBuyerSigBox = showDigitalSignature && !isCancelled && xmlSigs.buyer.present;
  const sigTotalHeight = (showDigitalSignature ? 175 : 0) + (hasCqtBox && hasBuyerSigBox ? 132 : 0);

  const extraTotalRows = (hasTotalDiscount ? 1 : 0) + (hasTotalFee ? 1 : 0);
  const totalBoxH = 114 + extraTotalRows * 28;

  ensureSpace(totalBoxH + 64 + (showAmountInWords ? 36 : 0) + sigTotalHeight);
  y += 18;

  const totalBoxW = 480;
  const totalBoxX = A4_PX_W - MARGIN_X - totalBoxW;
  ctx.fillStyle = '#f8fafc';
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.fillRect(totalBoxX, y, totalBoxW, totalBoxH);
  ctx.strokeRect(totalBoxX, y, totalBoxW, totalBoxH);

  const drawTotalLine = (label: string, val: string, ly: number, bold = false) => {
    ctx.textAlign = 'left';
    ctx.fillStyle = bold ? '#0f172a' : '#475569';
    ctx.font = `${bold ? '700 18px' : '500 16px'} ${FONT_FAMILY}`;
    ctx.fillText(label, totalBoxX + 16, ly);
    ctx.textAlign = 'right';
    ctx.fillStyle = bold ? '#1e3a8a' : '#0f172a';
    ctx.font = `700 ${bold ? '19px' : '16px'} ${FONT_FAMILY}`;
    ctx.fillText(val, totalBoxX + totalBoxW - 16, ly);
  };

  let totY = y + 14;
  drawTotalLine('Cộng tiền hàng (chưa thuế GTGT):', `${formatVND(invoice.totalAmount)} ${currencySuffix}`, totY);
  totY += 28;
  if (hasTotalDiscount) {
    drawTotalLine('Tổng chiết khấu thương mại:', `-${formatVND(invoice.totalDiscount!)} ${currencySuffix}`, totY);
    totY += 28;
  }
  if (hasTotalFee) {
    drawTotalLine('Tổng tiền phí khác:', `${formatVND(invoice.totalFee!)} ${currencySuffix}`, totY);
    totY += 28;
  }
  drawTotalLine('Tiền thuế GTGT:', `${formatVND(invoice.totalTax)} ${currencySuffix}`, totY);
  totY += 28;
  ctx.strokeStyle = '#cbd5e1';
  ctx.beginPath();
  ctx.moveTo(totalBoxX + 12, totY);
  ctx.lineTo(totalBoxX + totalBoxW - 12, totY);
  ctx.stroke();
  drawTotalLine('Tổng cộng tiền thanh toán:', `${formatVND(invoice.totalPayment)} ${currencySuffix}`, totY + 10, true);
  ctx.textAlign = 'left';
  y += totalBoxH + 12;

  // Amount in Vietnamese words
  if (showAmountInWords) {
    const wordsText = `Số tiền viết bằng chữ: ${
      invoice.amountInWords || `${formatVndInWords(invoice.totalPayment)}.`
    }`;
    ctx.font = `italic 600 15px ${FONT_FAMILY}`;
    const wordLines = wrapCanvasText(ctx, wordsText, CONTENT_W);
    ctx.fillStyle = '#1e293b';
    wordLines.forEach((ln) => {
      ctx.fillText(ln, MARGIN_X, y);
      y += 22;
    });
    y += 12;
  } else {
    y += 12;
  }

  // Digital Signatures Section
  if (showDigitalSignature) {
    const sigBoxW = 490;
    const sigBoxH = xmlSigs.seller.serialNumber ? 124 : 114;

    ctx.textAlign = 'center';
    ctx.fillStyle = '#0f172a';
    ctx.font = `700 17px ${FONT_FAMILY}`;
    ctx.fillText('Người mua hàng', MARGIN_X + sigBoxW / 2, y);
    ctx.fillText('Người bán hàng', A4_PX_W - MARGIN_X - sigBoxW / 2, y);
    ctx.fillStyle = '#64748b';
    ctx.font = `italic 14px ${FONT_FAMILY}`;
    ctx.fillText('(Chữ ký số nếu có)', MARGIN_X + sigBoxW / 2, y + 22);
    ctx.fillText('(Ký điện tử, đóng dấu số)', A4_PX_W - MARGIN_X - sigBoxW / 2, y + 22);
    y += 44;

    // Right column: Seller Valid Digital Signature (or Cancelled stamp)
    drawSignatureBoxOnCanvas(ctx, A4_PX_W - MARGIN_X - sigBoxW, y, sigBoxW, sigBoxH, {
      badgeTitle: 'Signature Valid',
      caption: xmlSigs.seller.present ? 'Xác thực từ XML gốc' : 'Chữ ký số hợp lệ',
      signerName: xmlSigs.seller.signerName || invoice.sellerName || 'Đơn vị bán hàng',
      signingDate:
        xmlSigs.seller.signingDate || (invoice.invoiceDate ? formatDisplayDate(invoice.invoiceDate) : '—'),
      serialNumber: xmlSigs.seller.serialNumber,
      variant: isCancelled ? 'cancelled' : 'seller',
    });

    // Left column: Buyer XML signature if present, else CQT stamp if enabled
    if (hasBuyerSigBox) {
      drawSignatureBoxOnCanvas(ctx, MARGIN_X, y, sigBoxW, sigBoxH, {
        badgeTitle: 'Signature Valid',
        caption: 'Xác thực từ XML gốc',
        signerName: xmlSigs.buyer.signerName || buyerHeadingText || 'Đơn vị mua hàng',
        signingDate:
          xmlSigs.buyer.signingDate || (invoice.invoiceDate ? formatDisplayDate(invoice.invoiceDate) : '—'),
        serialNumber: xmlSigs.buyer.serialNumber,
        variant: 'seller',
      });
      y += sigBoxH + 16;

      if (hasCqtBox) {
        const cqtW = 540;
        const cqtX = (A4_PX_W - cqtW) / 2;
        drawSignatureBoxOnCanvas(ctx, cqtX, y, cqtW, 114, {
          badgeTitle: 'Cơ quan thuế đã cấp mã',
          caption: xmlSigs.cqt.present ? 'Chữ ký số CQT hợp lệ' : 'Xác thực Tổng cục Thuế',
          signerName: xmlSigs.cqt.signerName || 'Tổng cục Thuế — Cơ quan thuế cấp mã',
          signingDate: `${
            xmlSigs.cqt.signingDate || (invoice.invoiceDate ? formatDisplayDate(invoice.invoiceDate) : '—')
          }${invoice.gdtInvoiceCode ? ` · Mã CQT: ${invoice.gdtInvoiceCode.slice(0, 22)}` : ''}`,
          variant: 'cqt',
        });
      }
    } else if (hasCqtBox) {
      drawSignatureBoxOnCanvas(ctx, MARGIN_X, y, sigBoxW, sigBoxH, {
        badgeTitle: 'Cơ quan thuế đã cấp mã',
        caption: xmlSigs.cqt.present ? 'Chữ ký số CQT hợp lệ' : 'Xác thực Tổng cục Thuế',
        signerName: xmlSigs.cqt.signerName || 'Tổng cục Thuế — Cơ quan thuế cấp mã',
        signingDate: `${
          xmlSigs.cqt.signingDate || (invoice.invoiceDate ? formatDisplayDate(invoice.invoiceDate) : '—')
        }${invoice.gdtInvoiceCode ? ` · Mã CQT: ${invoice.gdtInvoiceCode.slice(0, 22)}` : ''}`,
        variant: 'cqt',
      });
    } else {
      ctx.fillStyle = '#94a3b8';
      ctx.font = `italic 14px ${FONT_FAMILY}`;
      ctx.textAlign = 'center';
      ctx.fillText('(Không bắt buộc chữ ký số người mua)', MARGIN_X + sigBoxW / 2, y + 44);
    }
  }

  // Draw crisp footer & page numbering on every page of this invoice
  const totalPages = pages.length;
  const providerParts: string[] = [];
  if (invoice.providerInfo?.providerName) {
    providerParts.push(`Nhà cung cấp HĐĐT: ${invoice.providerInfo.providerName}`);
  }
  if (invoice.providerInfo?.lookupCode) {
    providerParts.push(`Mã tra cứu: ${invoice.providerInfo.lookupCode}`);
  }
  if (invoice.providerInfo?.lookupUrl) {
    providerParts.push(`Tra cứu NCC: ${invoice.providerInfo.lookupUrl}`);
  }

  pages.forEach((pgCanvas, idx) => {
    const pCtx = pgCanvas.getContext('2d')!;
    const footerY = A4_PX_H - 64;
    pCtx.strokeStyle = '#e2e8f0';
    pCtx.lineWidth = 1;
    pCtx.beginPath();
    pCtx.moveTo(MARGIN_X, footerY - 10);
    pCtx.lineTo(A4_PX_W - MARGIN_X, footerY - 10);
    pCtx.stroke();

    pCtx.textAlign = 'center';
    pCtx.fillStyle = '#64748b';
    pCtx.font = `400 13px ${FONT_FAMILY}`;
    if (providerParts.length > 0) {
      pCtx.fillText(providerParts.join('  ·  '), A4_PX_W / 2, footerY);
      pCtx.fillText(
        'Tra cứu tính hợp lệ của hóa đơn gốc tại cổng Tổng cục Thuế: hoadondientu.gdt.gov.vn',
        A4_PX_W / 2,
        footerY + 20
      );
    } else {
      pCtx.fillText(
        'Tra cứu tính hợp lệ của hóa đơn gốc tại cổng Tổng cục Thuế: hoadondientu.gdt.gov.vn',
        A4_PX_W / 2,
        footerY + 8
      );
    }

    if (totalPages > 1) {
      pCtx.textAlign = 'right';
      pCtx.fillStyle = '#475569';
      pCtx.font = `600 13px ${FONT_FAMILY}`;
      pCtx.fillText(`Trang ${idx + 1}/${totalPages}`, A4_PX_W - MARGIN_X, footerY + 20);
    }
  });

  return pages;
}

/**
 * Render an authentic multi-page A4 Vietnamese Electronic Invoice PDF (Nghị định 123 / Thông tư 78)
 * with full Unicode diacritics, Valid Digital Signature stamp, amount in words, and provider lookup details.
 */
export function generateInvoicePresentationPdfBlob(
  invoice: TaxInvoiceRecord,
  options?: InvoiceA4PdfOptions
): Blob {
  const pages = renderInvoicePresentationCanvases(invoice, options);
  return canvasesToPdfBlob(pages);
}

/**
 * Stream-generate a single merged multi-page A4 PDF containing multiple Vietnamese electronic invoices
 * (each invoice starts cleanly on a new A4 page) for fast batch printing. Yields between invoices to keep UI smooth.
 */
export async function generateMergedInvoicesA4PdfBlob(params: {
  invoices: TaxInvoiceRecord[];
  options?: InvoiceA4PdfOptions;
  signal?: AbortSignal;
  onProgress?: (current: number, total: number, invoice: TaxInvoiceRecord) => void;
}): Promise<{ blob: Blob; invoiceCount: number; pageCount: number; aborted: boolean }> {
  const { invoices, options, signal, onProgress } = params;
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  let pageCount = 0;
  let invoiceCount = 0;
  let aborted = false;

  for (let i = 0; i < invoices.length; i++) {
    if (signal?.aborted) {
      aborted = true;
      break;
    }
    const inv = invoices[i];
    onProgress?.(i + 1, invoices.length, inv);

    const canvases = renderInvoicePresentationCanvases(inv, options);
    for (const c of canvases) {
      if (pageCount > 0) pdf.addPage('a4', 'portrait');
      const imgData = c.toDataURL('image/jpeg', 0.9);
      pdf.addImage(imgData, 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
      pageCount++;
    }
    releaseCanvases(canvases);
    invoiceCount++;

    // Yield to browser paint loop so progress bar & Cancel button stay responsive
    if (i < invoices.length - 1) {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    }
  }

  return {
    blob: pdf.output('blob'),
    invoiceCount,
    pageCount,
    aborted,
  };
}

/**
 * Generate individual Vietnamese A4 PDFs with Valid Digital Signature graphic in batch
 * without freezing the UI thread.
 */
export async function generateBatchIndividualInvoicesA4Pdfs(params: {
  invoices: TaxInvoiceRecord[];
  options?: InvoiceA4PdfOptions;
  signal?: AbortSignal;
  onProgress?: (current: number, total: number, invoice: TaxInvoiceRecord) => void;
}): Promise<{ items: { record: TaxInvoiceRecord; pdfBlob: Blob }[]; aborted: boolean }> {
  const { invoices, options, signal, onProgress } = params;
  const items: { record: TaxInvoiceRecord; pdfBlob: Blob }[] = [];
  let aborted = false;

  for (let i = 0; i < invoices.length; i++) {
    if (signal?.aborted) {
      aborted = true;
      break;
    }
    const inv = invoices[i];
    onProgress?.(i + 1, invoices.length, inv);
    const pdfBlob = generateInvoicePresentationPdfBlob(inv, options);
    items.push({ record: inv, pdfBlob });

    if (i < invoices.length - 1) {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    }
  }

  return { items, aborted };
}

/**
 * Render official Vietnamese Form 04/SS-HĐĐT (Thông báo hóa đơn điện tử có sai sót)
 * as a crisp, printable multi-page A4 PDF.
 */
export function generateNotice04PdfBlob(params: {
  invoices: TaxInvoiceRecord[];
  taxpayerName: string;
  taxpayerMst: string;
  taxAuthorityName?: string;
  noticeDate?: string;
}): Blob {
  const { invoices, taxpayerName, taxpayerMst } = params;
  const firstNotice = invoices[0]?.notice04;
  const noticeDate = params.noticeDate || firstNotice?.noticeDate || new Date().toISOString().slice(0, 10);
  const taxAuthName = params.taxAuthorityName || firstNotice?.taxAuthorityName || 'Cơ quan thuế quản lý trực tiếp';

  const pages: HTMLCanvasElement[] = [];
  let { canvas, ctx } = createPageCanvas();
  pages.push(canvas);
  let y = 52;

  // Top Vietnamese official administrative header
  ctx.textAlign = 'right';
  ctx.fillStyle = '#0f172a';
  ctx.font = `700 16px ${FONT_FAMILY}`;
  ctx.fillText('Mẫu số 04/SS-HĐĐT', A4_PX_W - MARGIN_X, y);
  ctx.font = `italic 13px ${FONT_FAMILY}`;
  ctx.fillStyle = '#475569';
  ctx.fillText('(Ban hành kèm theo Nghị định số 123/2020/NĐ-CP', A4_PX_W - MARGIN_X, y + 21);
  ctx.fillText('ngày 19 tháng 10 năm 2020 của Chính phủ)', A4_PX_W - MARGIN_X, y + 39);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#0f172a';
  ctx.font = `700 18px ${FONT_FAMILY}`;
  ctx.fillText('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', A4_PX_W / 2, y + 72);
  ctx.font = `700 17px ${FONT_FAMILY}`;
  ctx.fillText('Độc lập - Tự do - Hạnh phúc', A4_PX_W / 2, y + 98);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(A4_PX_W / 2 - 110, y + 122);
  ctx.lineTo(A4_PX_W / 2 + 110, y + 122);
  ctx.stroke();

  ctx.font = `700 24px ${FONT_FAMILY}`;
  ctx.fillText('THÔNG BÁO HÓA ĐƠN ĐIỆN TỬ CÓ SAI SÓT', A4_PX_W / 2, y + 144);
  ctx.font = `italic 16px ${FONT_FAMILY}`;
  ctx.fillStyle = '#334155';
  ctx.fillText(
    `Ngày thông báo: ${formatDisplayDate(noticeDate)}${firstNotice?.noticeNo ? ` · Số TB: ${firstNotice.noticeNo}` : ''}`,
    A4_PX_W / 2,
    y + 178
  );

  y += 220;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0f172a';
  ctx.font = `600 16px ${FONT_FAMILY}`;
  ctx.fillText(`Kính gửi: ${taxAuthName}`, MARGIN_X, y);
  y += 28;
  ctx.fillText(`Tên người nộp thuế: ${taxpayerName || invoices[0]?.sellerName || '—'}`, MARGIN_X, y);
  y += 28;
  ctx.fillText(`Mã số thuế: ${taxpayerMst || invoices[0]?.sellerMst || '—'}`, MARGIN_X, y);
  y += 32;

  ctx.font = `400 15px ${FONT_FAMILY}`;
  ctx.fillStyle = '#334155';
  ctx.fillText(
    'Người nộp thuế thông báo về việc hóa đơn điện tử đã lập có sai sót như sau:',
    MARGIN_X,
    y
  );
  y += 30;

  // 8-column official Form 04/SS-HĐĐT table
  const cols = [
    { label: 'STT', w: 46, align: 'center' as const },
    { label: 'Mã CQT cấp', w: 170, align: 'left' as const },
    { label: 'Ký hiệu mẫu & HĐ', w: 120, align: 'center' as const },
    { label: 'Số HĐĐT', w: 96, align: 'center' as const },
    { label: 'Ngày lập', w: 102, align: 'center' as const },
    { label: 'Loại áp dụng', w: 106, align: 'center' as const },
    { label: 'Tính chất', w: 122, align: 'center' as const },
    { label: 'Lý do sai sót', w: 342, align: 'left' as const },
  ];

  const drawHeader = () => {
    const hh = 46;
    ctx.fillStyle = '#f1f5f9';
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 1.5;
    ctx.fillRect(MARGIN_X, y, CONTENT_W, hh);
    ctx.strokeRect(MARGIN_X, y, CONTENT_W, hh);

    let cx = MARGIN_X;
    ctx.fillStyle = '#0f172a';
    ctx.font = `700 14px ${FONT_FAMILY}`;
    for (const col of cols) {
      if (cx > MARGIN_X) {
        ctx.beginPath();
        ctx.moveTo(cx, y);
        ctx.lineTo(cx, y + hh);
        ctx.stroke();
      }
      ctx.textAlign = 'center';
      ctx.fillText(col.label, cx + col.w / 2, y + 14);
      cx += col.w;
    }
    ctx.textAlign = 'left';
    y += hh;
  };

  drawHeader();

  invoices.forEach((inv, idx) => {
    const n04 = inv.notice04;
    const natureCode = n04?.natureCode || inferNotice04NatureFromStatus(inv);
    const natureLabel = n04?.natureLabel || getNotice04NatureLabel(natureCode);
    const reason =
      n04?.reason ||
      inv.gdtNote ||
      (inv.gdtStatus === 'CANCELLED'
        ? 'Hủy hóa đơn điện tử có sai sót'
        : inv.gdtStatus === 'REPLACED' || inv.gdtStatus === 'REPLACEMENT'
        ? 'Thay thế hóa đơn điện tử có sai sót'
        : inv.gdtStatus === 'ADJUSTED' || inv.gdtStatus === 'ADJUSTMENT'
        ? 'Điều chỉnh hóa đơn điện tử có sai sót'
        : 'Giải trình thông tin hóa đơn điện tử');

    ctx.font = `400 14px ${FONT_FAMILY}`;
    const cqtLines = wrapCanvasText(ctx, inv.gdtInvoiceCode || 'Không mã', cols[1].w - 12);
    const reasonLines = wrapCanvasText(ctx, reason, cols[7].w - 14);
    const rowH = Math.max(42, Math.max(cqtLines.length, reasonLines.length) * 20 + 14);

    if (y + rowH > A4_PX_H - 120) {
      const next = createPageCanvas();
      canvas = next.canvas;
      ctx = next.ctx;
      pages.push(canvas);
      y = 56;
      drawHeader();
    }

    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1;
    ctx.fillStyle = idx % 2 === 1 ? '#fafafa' : '#ffffff';
    ctx.fillRect(MARGIN_X, y, CONTENT_W, rowH);
    ctx.strokeRect(MARGIN_X, y, CONTENT_W, rowH);

    const rowData: (string | string[])[] = [
      String(idx + 1),
      cqtLines,
      `${inv.templateCode || '1'}${inv.serialNo || ''}`,
      inv.invoiceNo || '—',
      inv.invoiceDate ? formatDisplayDate(inv.invoiceDate) : '—',
      'NĐ 123/2020',
      natureLabel,
      reasonLines,
    ];

    let cx = MARGIN_X;
    ctx.fillStyle = '#0f172a';
    for (let c = 0; c < cols.length; c++) {
      const col = cols[c];
      if (c > 0) {
        ctx.beginPath();
        ctx.moveTo(cx, y);
        ctx.lineTo(cx, y + rowH);
        ctx.stroke();
      }
      const val = rowData[c];
      ctx.font = c === 6 ? `700 14px ${FONT_FAMILY}` : `400 14px ${FONT_FAMILY}`;
      if (Array.isArray(val)) {
        ctx.textAlign = 'left';
        val.forEach((l, li) => ctx.fillText(l, cx + 7, y + 8 + li * 20));
      } else {
        ctx.textAlign = col.align;
        const tx = col.align === 'left' ? cx + 7 : cx + col.w / 2;
        ctx.fillText(val, tx, y + 11);
      }
      cx += col.w;
    }
    ctx.textAlign = 'left';
    y += rowH;
  });

  // Footer signature area
  if (y + 230 > A4_PX_H - 60) {
    const next = createPageCanvas();
    canvas = next.canvas;
    ctx = next.ctx;
    pages.push(canvas);
    y = 70;
  } else {
    y += 36;
  }

  if (firstNotice?.cqtStatus) {
    ctx.fillStyle = '#1e40af';
    ctx.font = `600 14px ${FONT_FAMILY}`;
    ctx.fillText(`Trạng thái CQT: ${firstNotice.cqtStatus}`, MARGIN_X, y);
    y += 30;
  }

  const sigW = 460;
  const sigX = A4_PX_W - MARGIN_X - sigW;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#0f172a';
  ctx.font = `700 16px ${FONT_FAMILY}`;
  ctx.fillText('NGƯỜI NỘP THUẾ HOẶC ĐẠI DIỆN HỢP PHÁP', sigX + sigW / 2, y);
  ctx.fillStyle = '#64748b';
  ctx.font = `italic 14px ${FONT_FAMILY}`;
  ctx.fillText('(Ký điện tử và ghi rõ họ tên)', sigX + sigW / 2, y + 23);

  drawSignatureBoxOnCanvas(ctx, sigX, y + 48, sigW, 110, {
    badgeTitle: 'Mẫu 04/SS-HĐĐT',
    caption: 'Trích xuất từ dữ liệu GDT',
    signerName: taxpayerName || invoices[0]?.sellerName || 'Người nộp thuế',
    signingDate: formatDisplayDate(noticeDate),
    variant: 'cqt',
  });

  return canvasesToPdfBlob(pages);
}
