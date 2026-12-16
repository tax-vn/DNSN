import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import {
  CompanyDataset,
  ImportBatch,
  ImportPreviewResult,
  Invoice,
  InvoiceLine,
  InvoiceType,
  LineType,
  NatureEffect,
  ParsedInvoicePreview,
  ParsedLinePreview,
  TaxInvoiceGdtStatus,
  TaxInvoiceLineItem,
  TaxInvoiceRecord,
  TaxInvoiceTaxRateSummary,
  TaxReconcileItem,
} from '../types/inventory';
import { add, D, isNeg, isPos, isZero, parseLocaleDecimal, roundVND, sub, toStr } from '../utils/decimal';
import { extractReferenceTag, suggestLineClassification } from '../utils/industryPresets';
import {
  buildNotice04FileName,
  buildTaxInvoicePdfFileName,
  extractProviderInfoFromXmlDoc,
  generateNotice04PdfBlob,
  getNotice04NatureLabel,
  getTaxInvoicePdfSubFolder,
  mergeProviderInfo,
} from '../utils/invoiceProviderAndNotice';
import {
  createId,
  formatDisplayDate,
  makeInvoiceUniqueKey,
  normalizeMatchKey,
  normalizeSpaces,
  normalizeUnit,
  parseVietnamInvoiceDate,
} from '../utils/normalize';

function localNameOf(el: Element): string {
  return (el.localName || el.nodeName.replace(/^[^:]+:/, '')).toLowerCase();
}

function findElementsByLocalName(parent: Element | Document | null, tagName: string): Element[] {
  if (!parent) return [];
  const target = tagName.toLowerCase();
  const all = parent.getElementsByTagName('*');
  const result: Element[] = [];
  for (let i = 0; i < all.length; i++) {
    if (localNameOf(all[i]) === target) result.push(all[i]);
  }
  return result;
}

function getDirectChildElement(parent: Element | Document | null, tagNames: string[]): Element | null {
  if (!parent) return null;
  const targets = tagNames.map((t) => t.toLowerCase());
  // 1. Strictly search direct element children first (avoids matching nested <TTHDLQuan>/<NLHDCLQuan> or <SigningTime>)
  if (parent instanceof Element) {
    for (const target of targets) {
      for (let i = 0; i < parent.children.length; i++) {
        const child = parent.children[i];
        if (localNameOf(child) === target) return child;
      }
    }
  }
  // 2. Fallback: namespace-agnostic descendant lookup (e.g. when wrapped in <TDiep><DLieu><HDon>)
  const all = parent.getElementsByTagName('*');
  for (const target of targets) {
    for (let i = 0; i < all.length; i++) {
      if (localNameOf(all[i]) === target) return all[i];
    }
  }
  return null;
}

function getDirectChildText(parent: Element | null, tagNames: string[]): string {
  if (!parent) return '';
  const targets = tagNames.map((t) => t.toLowerCase());
  for (const target of targets) {
    for (let i = 0; i < parent.children.length; i++) {
      const child = parent.children[i];
      if (localNameOf(child) === target) {
        const txt = child.textContent?.trim();
        if (txt) return txt;
      }
    }
  }
  return '';
}

function getFirstTagText(parent: Element | Document | null, tagNames: string[]): string {
  if (!parent) return '';
  // Prefer direct child text when parent is an Element to prevent matching nested tags
  if (parent instanceof Element) {
    const direct = getDirectChildText(parent, tagNames);
    if (direct) return direct;
  }
  const all = parent.getElementsByTagName('*');
  for (const tag of tagNames) {
    const target = tag.toLowerCase();
    for (let i = 0; i < all.length; i++) {
      if (localNameOf(all[i]) === target) {
        const txt = all[i].textContent?.trim();
        if (txt) return txt;
      }
    }
  }
  return '';
}

function toDecStr(raw: string): string {
  const parsed = parseLocaleDecimal(raw);
  return parsed.valid ? parsed.value : '0';
}

function normalizeXmlTaxRate(raw: string): string {
  const s = raw.trim();
  if (!s) return 'KCT';
  if (/kct|kkknt|không chịu|khong chiu/i.test(s)) return 'KCT';
  const cleaned = s.replace('%', '').trim();
  const num = Number(cleaned);
  if (Number.isFinite(num)) {
    return num < 0 ? 'KCT' : String(num);
  }
  return s;
}

function mapTchatCodeToNature(code: number): string {
  switch (code) {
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

function parseXmlInvoiceDate(raw: string): string {
  return parseVietnamInvoiceDate(raw);
}

const GENERIC_PLACEHOLDER_NAMES = new Set([
  '',
  '-',
  '—',
  'khach le',
  'khong co ten',
  '(khong co ten)',
  'khach hang le',
]);

function isMeaningfulName(name?: string): boolean {
  if (!name) return false;
  const cleaned = normalizeMatchKey(name);
  return Boolean(cleaned) && !GENERIC_PLACEHOLDER_NAMES.has(cleaned);
}

/**
 * Resolve the best display buyer name:
 * - Organization name (`buyerName`) if present and meaningful
 * - Otherwise individual buyer full name (`buyerPersonName` / `nmtnmua` / `<HVTNMHang>`)
 */
export function getDisplayBuyerName(
  inv: Pick<TaxInvoiceRecord, 'buyerName' | 'buyerPersonName'>
): string {
  const org = normalizeSpaces(inv.buyerName || '');
  const person = normalizeSpaces(inv.buyerPersonName || '');
  if (isMeaningfulName(org)) return org;
  if (isMeaningfulName(person)) return person;
  return org || person || '';
}

/**
 * Resolve counterparty name for lists, Excel exports, vouchers, and reports.
 * Always falls back to `buyerPersonName` for SALE invoices issued to individuals.
 */
export function getDisplayPartnerName(
  inv: Pick<TaxInvoiceRecord, 'type' | 'sellerName' | 'buyerName' | 'buyerPersonName' | 'partnerName'>
): string {
  if (inv.type === 'PURCHASE') {
    const seller = normalizeSpaces(inv.sellerName || '');
    const partner = normalizeSpaces(inv.partnerName || '');
    return isMeaningfulName(seller) ? seller : isMeaningfulName(partner) ? partner : seller || partner || '';
  }
  const buyerOrg = normalizeSpaces(inv.buyerName || '');
  const buyerPerson = normalizeSpaces(inv.buyerPersonName || '');
  const partner = normalizeSpaces(inv.partnerName || '');
  if (isMeaningfulName(buyerOrg)) return buyerOrg;
  if (isMeaningfulName(buyerPerson)) return buyerPerson;
  if (isMeaningfulName(partner)) return partner;
  return buyerOrg || buyerPerson || partner || '';
}

function isUsefulExtraField(label: string, value: string): boolean {
  if (!label || !value) return false;
  const norm = normalizeMatchKey(label);
  if (!norm || value.length > 180) return false;
  // Exclude technical XML/provider/signature/lookup fields already rendered elsewhere
  const noisyKeywords = [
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
    'id',
    'key',
    'token',
    'tien thue',
    'tthue',
    'vatamount',
  ];
  if (noisyKeywords.some((k) => norm === k || norm.includes(k))) return false;
  if (/^https?:\/\//i.test(value)) return false;
  return true;
}

function extractXmlExtraFields(container: Element | null): { label: string; value: string }[] {
  if (!container) return [];
  const ttKhacNodes = findElementsByLocalName(container, 'TTKhac');
  const out: { label: string; value: string }[] = [];
  const seen = new Set<string>();
  for (const node of ttKhacNodes) {
    // Only take top-level TTKhac belonging to TTChung / NBan / NMua / TToan (not individual HHDVu lines)
    if (node.parentElement && localNameOf(node.parentElement) === 'hhdvu') continue;
    const ttinNodes = findElementsByLocalName(node, 'TTin');
    for (const t of ttinNodes) {
      const label = normalizeSpaces(getDirectChildText(t, ['TTruong']));
      const value = normalizeSpaces(getDirectChildText(t, ['DLieu']));
      if (!isUsefulExtraField(label, value)) continue;
      const dedupeKey = `${normalizeMatchKey(label)}|${normalizeMatchKey(value)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      out.push({ label, value });
      if (out.length >= 12) return out;
    }
  }
  return out;
}

function extractXmlTaxSummary(tToan: Element | null): TaxInvoiceTaxRateSummary[] {
  if (!tToan) return [];
  const ltSuatNodes = findElementsByLocalName(tToan, 'LTSuat');
  const summary: TaxInvoiceTaxRateSummary[] = [];
  for (const node of ltSuatNodes) {
    const rawRate = normalizeSpaces(getDirectChildText(node, ['TSuat']) || getFirstTagText(node, ['TSuat']));
    const taxableAmount = toDecStr(getDirectChildText(node, ['ThTien']) || getFirstTagText(node, ['ThTien']));
    const taxAmount = toDecStr(getDirectChildText(node, ['TThue']) || getFirstTagText(node, ['TThue']));
    if (!rawRate && D(taxableAmount).isZero() && D(taxAmount).isZero()) continue;
    const normRate = normalizeXmlTaxRate(rawRate);
    summary.push({
      taxRate: normRate === 'KCT' || /kkknt/i.test(rawRate) ? rawRate || 'KCT' : `${normRate}%`,
      taxableAmount,
      taxAmount,
    });
  }
  return summary;
}

function extractXmlTotalFee(tToan: Element | null): string | undefined {
  if (!tToan) return undefined;
  const direct = getDirectChildText(tToan, ['TTPhi']);
  if (direct) {
    const val = toDecStr(direct);
    if (!D(val).isZero()) return val;
  }
  const lphiNodes = findElementsByLocalName(tToan, 'LPhi');
  if (lphiNodes.length > 0) {
    let sum = D(0);
    for (const n of lphiNodes) {
      const fee = toDecStr(getDirectChildText(n, ['TPhi']) || getFirstTagText(n, ['TPhi']));
      sum = add(sum, fee);
    }
    if (!sum.isZero()) return toStr(roundVND(sum));
  }
  return undefined;
}

interface ExtractedXmlMetadata {
  invoiceTitle?: string;
  templateCode?: string;
  serialNo?: string;
  invoiceNo?: string;
  invoiceDate?: string;
  signingDate?: string;
  paymentMethod?: string;
  currencyCode?: string;
  exchangeRate?: string;
  sellerMst?: string;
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
  totalAmount?: string;
  totalTax?: string;
  totalDiscount?: string;
  totalFee?: string;
  totalPayment?: string;
  amountInWords?: string;
  taxSummary?: TaxInvoiceTaxRateSummary[];
  extraFields?: { label: string; value: string }[];
  gdtInvoiceCode?: string;
  gdtStatus?: TaxInvoiceGdtStatus;
  gdtNote?: string;
  tchDon?: number;
  refSer?: string;
  refNo?: string;
  refDate?: string;
  lines: TaxInvoiceLineItem[];
  providerInfo?: TaxInvoiceRecord['providerInfo'];
}

function extractFullMetadataFromXmlDoc(doc: Document): ExtractedXmlMetadata {
  const hDon = getDirectChildElement(doc, ['HDon']) ?? doc.documentElement;
  const dlHDon = getDirectChildElement(hDon, ['DLHDon']) ?? hDon;
  const ttChung = getDirectChildElement(dlHDon, ['TTChung']);
  const ndHDon = getDirectChildElement(dlHDon, ['NDHDon']) ?? dlHDon;
  const nBan = getDirectChildElement(ndHDon, ['NBan']);
  const nMua = getDirectChildElement(ndHDon, ['NMua']);
  const tToan = getDirectChildElement(ndHDon, ['TToan']);

  const invoiceTitle =
    normalizeSpaces(getDirectChildText(ttChung, ['THDon']) || getFirstTagText(ttChung, ['THDon'])) || undefined;
  const templateCode =
    getDirectChildText(ttChung, ['KHMSHDon', 'MSHDon']) || getFirstTagText(ttChung, ['KHMSHDon', 'MSHDon']) || '1';
  const serialNo = (getDirectChildText(ttChung, ['KHHDon']) || getFirstTagText(ttChung, ['KHHDon'])).toUpperCase();
  const invoiceNo = getDirectChildText(ttChung, ['SHDon']) || getFirstTagText(ttChung, ['SHDon']);
  const rawInvoiceDate =
    getDirectChildText(ttChung, ['NLap', 'TDLap', 'NgayLap']) ||
    getFirstTagText(ttChung, ['NLap', 'TDLap']);
  const invoiceDate = parseXmlInvoiceDate(rawInvoiceDate) || undefined;
  const paymentMethod =
    normalizeSpaces(getDirectChildText(ttChung, ['HTTToan']) || getFirstTagText(ttChung, ['HTTToan'])) || undefined;
  const currencyCode =
    normalizeSpaces(getDirectChildText(ttChung, ['DVTTe']) || getFirstTagText(ttChung, ['DVTTe'])).toUpperCase() ||
    undefined;
  const rawExRate = getDirectChildText(ttChung, ['TGia']) || getFirstTagText(ttChung, ['TGia']);
  const exchangeRate = rawExRate ? toDecStr(rawExRate) : undefined;

  // Signing time from seller signature if present
  const dscks = getDirectChildElement(hDon, ['DSCKS']) ?? getDirectChildElement(doc, ['DSCKS']);
  const nBanSig = getDirectChildElement(dscks, ['NBan']);
  const rawSigningTime = getFirstTagText(nBanSig, ['SigningTime']) || getFirstTagText(dscks, ['SigningTime']);
  const signingDate = rawSigningTime || undefined;

  const sellerMst = getDirectChildText(nBan, ['MST']) || getFirstTagText(nBan, ['MST']) || undefined;
  const sellerName = normalizeSpaces(getDirectChildText(nBan, ['Ten']) || getFirstTagText(nBan, ['Ten'])) || undefined;
  const sellerAddress =
    normalizeSpaces(getDirectChildText(nBan, ['DChi']) || getFirstTagText(nBan, ['DChi'])) || undefined;
  const sellerPhone =
    normalizeSpaces(getDirectChildText(nBan, ['SDThoai']) || getFirstTagText(nBan, ['SDThoai'])) || undefined;
  const sellerEmail =
    normalizeSpaces(getDirectChildText(nBan, ['DCTDTu']) || getFirstTagText(nBan, ['DCTDTu'])) || undefined;
  const sellerBankAccount =
    normalizeSpaces(getDirectChildText(nBan, ['STKNHang']) || getFirstTagText(nBan, ['STKNHang'])) || undefined;
  const sellerBankName =
    normalizeSpaces(getDirectChildText(nBan, ['TNHang']) || getFirstTagText(nBan, ['TNHang'])) || undefined;
  const sellerFax = normalizeSpaces(getDirectChildText(nBan, ['Fax']) || getFirstTagText(nBan, ['Fax'])) || undefined;
  const sellerWebsite =
    normalizeSpaces(getDirectChildText(nBan, ['Website']) || getFirstTagText(nBan, ['Website'])) || undefined;

  const buyerMst = getDirectChildText(nMua, ['MST']) || getFirstTagText(nMua, ['MST']) || undefined;
  const buyerOrgName =
    normalizeSpaces(getDirectChildText(nMua, ['Ten']) || getFirstTagText(nMua, ['Ten'])) || undefined;
  const buyerPersonName =
    normalizeSpaces(
      getDirectChildText(nMua, ['HVTNMHang', 'TenNMua']) || getFirstTagText(nMua, ['HVTNMHang'])
    ) || undefined;
  const buyerAddress =
    normalizeSpaces(getDirectChildText(nMua, ['DChi']) || getFirstTagText(nMua, ['DChi'])) || undefined;
  const buyerCustomerCode =
    normalizeSpaces(getDirectChildText(nMua, ['MKHang']) || getFirstTagText(nMua, ['MKHang'])) || undefined;
  const buyerIdNumber =
    normalizeSpaces(
      getDirectChildText(nMua, ['CCCDan', 'SHChieu', 'SGTTo', 'SoCMND']) ||
        getFirstTagText(nMua, ['CCCDan', 'SHChieu', 'SGTTo'])
    ) || undefined;
  const buyerBudgetCode =
    normalizeSpaces(getDirectChildText(nMua, ['MDVQHNSach']) || getFirstTagText(nMua, ['MDVQHNSach'])) || undefined;
  const buyerPhone =
    normalizeSpaces(getDirectChildText(nMua, ['SDThoai']) || getFirstTagText(nMua, ['SDThoai'])) || undefined;
  const buyerEmail =
    normalizeSpaces(getDirectChildText(nMua, ['DCTDTu']) || getFirstTagText(nMua, ['DCTDTu'])) || undefined;
  const buyerBankAccount =
    normalizeSpaces(getDirectChildText(nMua, ['STKNHang']) || getFirstTagText(nMua, ['STKNHang'])) || undefined;
  const buyerBankName =
    normalizeSpaces(getDirectChildText(nMua, ['TNHang']) || getFirstTagText(nMua, ['TNHang'])) || undefined;

  // Detect replacement/adjustment info inside TTHDLQuan if present
  const tthdlQuan = getDirectChildElement(ttChung, ['TTHDLQuan']);
  const tchDon = Number(getFirstTagText(tthdlQuan, ['TCHDon'])) || 0;
  let gdtStatus: TaxInvoiceGdtStatus | undefined;
  let gdtNote: string | undefined;
  const refSer = getFirstTagText(tthdlQuan, ['KHHDCLQuan']) || undefined;
  const refNo = getFirstTagText(tthdlQuan, ['SHDCLQuan']) || undefined;
  const refDate = parseXmlInvoiceDate(getFirstTagText(tthdlQuan, ['NLHDCLQuan'])) || undefined;

  if (tchDon === 1) {
    gdtStatus = 'REPLACEMENT';
    gdtNote = refNo ? `Thay thế cho HĐ ${refSer || ''}-${refNo}` : 'Hóa đơn thay thế';
  } else if (tchDon === 2) {
    gdtStatus = 'ADJUSTMENT';
    gdtNote = refNo ? `Điều chỉnh cho HĐ ${refSer || ''}-${refNo}` : 'Hóa đơn điều chỉnh';
  }

  // Parse itemized lines <DSHHDVu><HHDVu> (namespace-agnostic)
  const hhNodes = findElementsByLocalName(ndHDon, 'HHDVu');
  const lines: TaxInvoiceLineItem[] = hhNodes.map((node, idx) => {
    const tchatCode = Number(getFirstTagText(node, ['TChat'])) || 1;
    const itemCode = normalizeSpaces(getFirstTagText(node, ['MHHDVu']));
    const itemName = normalizeSpaces(getFirstTagText(node, ['THHDVu', 'Ten']));
    const unit = normalizeSpaces(getFirstTagText(node, ['DVTinh']));
    const quantity = toDecStr(getFirstTagText(node, ['SLuong']));
    const unitPrice = toDecStr(getFirstTagText(node, ['DGia']));
    const amount = toDecStr(getFirstTagText(node, ['ThTien']));
    const taxRate = normalizeXmlTaxRate(getFirstTagText(node, ['TSuat']));
    const rawDiscountRate = getDirectChildText(node, ['TLCKhau']) || getFirstTagText(node, ['TLCKhau']);
    const rawDiscountAmt = getDirectChildText(node, ['STCKhau']) || getFirstTagText(node, ['STCKhau']);
    const discountRate = rawDiscountRate && !D(toDecStr(rawDiscountRate)).isZero() ? toDecStr(rawDiscountRate) : undefined;
    const discountAmount = rawDiscountAmt && !D(toDecStr(rawDiscountAmt)).isZero() ? toDecStr(rawDiscountAmt) : undefined;

    // Check explicit TThue or TTKhac/TTin for line VAT
    let taxAmount = toDecStr(getFirstTagText(node, ['TThue']));
    if (D(taxAmount).isZero()) {
      const ttinNodes = findElementsByLocalName(node, 'TTin');
      for (const t of ttinNodes) {
        const field = normalizeMatchKey(getFirstTagText(t, ['TTruong']));
        if (field.includes('tien thue') || field === 'tthue' || field === 'vatamount') {
          const val = toDecStr(getFirstTagText(t, ['DLieu']));
          if (!D(val).isZero()) {
            taxAmount = val;
            break;
          }
        }
      }
    }
    if (D(taxAmount).isZero() && !D(amount).isZero() && /^\d+(\.\d+)?$/.test(taxRate) && Number(taxRate) > 0) {
      taxAmount = toStr(roundVND(D(amount).times(D(taxRate)).dividedBy(100)));
    }

    return {
      lineNo: Number(getFirstTagText(node, ['STT'])) || idx + 1,
      itemCode,
      itemName,
      unit,
      quantity,
      unitPrice,
      amount,
      taxRate,
      taxAmount,
      nature: mapTchatCodeToNature(tchatCode),
      tchatCode,
      discountRate,
      discountAmount,
    };
  });

  let totalAmount = toDecStr(getFirstTagText(tToan, ['TgTCThue']));
  let totalTax = toDecStr(getFirstTagText(tToan, ['TgTThue']));
  let totalPayment = toDecStr(getFirstTagText(tToan, ['TgTTTBSo']));
  const rawTotalDiscount = getDirectChildText(tToan, ['TTCKTMai']) || getFirstTagText(tToan, ['TTCKTMai']);
  const totalDiscount =
    rawTotalDiscount && !D(toDecStr(rawTotalDiscount)).isZero() ? toDecStr(rawTotalDiscount) : undefined;
  const totalFee = extractXmlTotalFee(tToan);
  const amountInWords =
    normalizeSpaces(getDirectChildText(tToan, ['TgTTTBChu']) || getFirstTagText(tToan, ['TgTTTBChu'])) || undefined;
  const taxSummary = extractXmlTaxSummary(tToan);
  const extraFields = extractXmlExtraFields(dlHDon);

  if (D(totalAmount).isZero() && lines.length > 0) {
    let sAmt = D(0);
    let sTax = D(0);
    for (const l of lines) {
      sAmt = add(sAmt, l.amount);
      sTax = add(sTax, l.taxAmount);
    }
    totalAmount = toStr(roundVND(sAmt));
    if (D(totalTax).isZero()) totalTax = toStr(roundVND(sTax));
  }
  if (D(totalPayment).isZero()) {
    totalPayment = toStr(roundVND(add(totalAmount, totalTax)));
  }

  const mccqt = getFirstTagText(doc, ['MCCQT']) || undefined;
  const providerInfo = extractProviderInfoFromXmlDoc(doc, sellerMst || '');

  return {
    invoiceTitle,
    templateCode,
    serialNo,
    invoiceNo,
    invoiceDate,
    signingDate,
    paymentMethod,
    currencyCode,
    exchangeRate,
    sellerMst,
    sellerName,
    sellerAddress,
    sellerPhone,
    sellerEmail,
    sellerBankAccount,
    sellerBankName,
    sellerFax,
    sellerWebsite,
    buyerMst,
    buyerOrgName,
    buyerPersonName,
    buyerAddress,
    buyerCustomerCode,
    buyerIdNumber,
    buyerBudgetCode,
    buyerPhone,
    buyerEmail,
    buyerBankAccount,
    buyerBankName,
    totalAmount,
    totalTax,
    totalDiscount,
    totalFee,
    totalPayment,
    amountInWords,
    taxSummary: taxSummary.length > 0 ? taxSummary : undefined,
    extraFields: extraFields.length > 0 ? extraFields : undefined,
    gdtInvoiceCode: mccqt,
    gdtStatus,
    gdtNote,
    tchDon: tchDon || undefined,
    refSer,
    refNo,
    refDate,
    lines,
    providerInfo,
  };
}

/**
 * Extract the legally authoritative invoice date (<TTChung>/<NLap>) from raw GDT Circular 78 XML.
 * Returns empty string if XML cannot be parsed or lacks <NLap>.
 */
export function extractInvoiceDateFromRawXml(xmlText: string): string {
  if (!xmlText || !xmlText.trim()) return '';
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, 'text/xml');
    if (doc.getElementsByTagName('parsererror').length > 0) return '';
    const hDon = getDirectChildElement(doc, ['HDon']) ?? doc.documentElement;
    const dlHDon = getDirectChildElement(hDon, ['DLHDon']) ?? hDon;
    const ttChung = getDirectChildElement(dlHDon, ['TTChung']);
    const rawDate =
      getDirectChildText(ttChung, ['NLap', 'TDLap', 'NgayLap']) ||
      getFirstTagText(ttChung, ['NLap', 'TDLap']);
    return parseXmlInvoiceDate(rawDate);
  } catch {
    return '';
  }
}

/**
 * Enrich an existing TaxInvoiceRecord using its stored `rawXml` (if available)
 * and normalize buyer/partner names (especially individual buyer `buyerPersonName` / `<HVTNMHang>`).
 * Safe, pure, and backwards-compatible with records stored before full metadata support.
 */
export function enrichTaxInvoiceFromRawXml(inv: TaxInvoiceRecord): TaxInvoiceRecord {
  let meta: ExtractedXmlMetadata | null = null;
  if (inv.rawXml && inv.rawXml.trim()) {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(inv.rawXml, 'text/xml');
      if (doc.getElementsByTagName('parsererror').length === 0) {
        meta = extractFullMetadataFromXmlDoc(doc);
      }
    } catch {
      meta = null;
    }
  }

  const buyerPersonName = normalizeSpaces(inv.buyerPersonName || meta?.buyerPersonName || '') || undefined;
  const rawOrgName = normalizeSpaces(
    (isMeaningfulName(inv.buyerName) ? inv.buyerName : '') || meta?.buyerOrgName || ''
  );
  const resolvedBuyerName = rawOrgName || buyerPersonName || normalizeSpaces(inv.buyerName || '');
  const resolvedSellerName =
    normalizeSpaces((isMeaningfulName(inv.sellerName) ? inv.sellerName : '') || meta?.sellerName || inv.sellerName || '');
  const resolvedPartnerName =
    inv.type === 'PURCHASE'
      ? resolvedSellerName || normalizeSpaces(inv.partnerName || '')
      : resolvedBuyerName || normalizeSpaces(inv.partnerName || '');

  // Preserve user accountingClass overrides on existing lines if XML also provides lines
  const mergedLines =
    inv.lines.length > 0
      ? inv.lines.map((existingLine, idx) => {
          const xmlLine = meta?.lines[idx];
          if (!xmlLine) return existingLine;
          return {
            ...existingLine,
            discountRate: existingLine.discountRate || xmlLine.discountRate,
            discountAmount: existingLine.discountAmount || xmlLine.discountAmount,
          };
        })
      : meta?.lines ?? [];

  return {
    ...inv,
    invoiceTitle: inv.invoiceTitle || meta?.invoiceTitle,
    invoiceDate: meta?.invoiceDate || inv.invoiceDate,
    signingDate: inv.signingDate || meta?.signingDate,
    paymentMethod: inv.paymentMethod || meta?.paymentMethod,
    currencyCode: inv.currencyCode || meta?.currencyCode,
    exchangeRate: inv.exchangeRate || meta?.exchangeRate,
    sellerMst: inv.sellerMst || meta?.sellerMst || '',
    sellerName: resolvedSellerName,
    sellerAddress: inv.sellerAddress || meta?.sellerAddress,
    sellerPhone: inv.sellerPhone || meta?.sellerPhone,
    sellerEmail: inv.sellerEmail || meta?.sellerEmail,
    sellerBankAccount: inv.sellerBankAccount || meta?.sellerBankAccount,
    sellerBankName: inv.sellerBankName || meta?.sellerBankName,
    sellerFax: inv.sellerFax || meta?.sellerFax,
    sellerWebsite: inv.sellerWebsite || meta?.sellerWebsite,
    buyerMst: inv.buyerMst || meta?.buyerMst || '',
    buyerName: resolvedBuyerName,
    buyerPersonName,
    buyerAddress: inv.buyerAddress || meta?.buyerAddress,
    buyerCustomerCode: inv.buyerCustomerCode || meta?.buyerCustomerCode,
    buyerIdNumber: inv.buyerIdNumber || meta?.buyerIdNumber,
    buyerBudgetCode: inv.buyerBudgetCode || meta?.buyerBudgetCode,
    buyerPhone: inv.buyerPhone || meta?.buyerPhone,
    buyerEmail: inv.buyerEmail || meta?.buyerEmail,
    buyerBankAccount: inv.buyerBankAccount || meta?.buyerBankAccount,
    buyerBankName: inv.buyerBankName || meta?.buyerBankName,
    partnerMst: inv.partnerMst || (inv.type === 'PURCHASE' ? meta?.sellerMst : meta?.buyerMst) || '',
    partnerName: resolvedPartnerName,
    totalDiscount: inv.totalDiscount || meta?.totalDiscount,
    totalFee: inv.totalFee || meta?.totalFee,
    amountInWords: inv.amountInWords || meta?.amountInWords,
    taxSummary: inv.taxSummary && inv.taxSummary.length > 0 ? inv.taxSummary : meta?.taxSummary,
    extraFields: inv.extraFields && inv.extraFields.length > 0 ? inv.extraFields : meta?.extraFields,
    gdtInvoiceCode: inv.gdtInvoiceCode || meta?.gdtInvoiceCode,
    hasDetailLines: inv.hasDetailLines || mergedLines.length > 0,
    lines: mergedLines,
    providerInfo: mergeProviderInfo(inv.providerInfo, meta?.providerInfo),
  };
}

/**
 * Parse a single Vietnamese Decree 123 / Circular 78 XML string into a TaxInvoiceRecord.
 */
export function parseSingleInvoiceXml(
  xmlText: string,
  companyId: string,
  companyMst: string,
  forcedType: InvoiceType | 'AUTO'
): TaxInvoiceRecord {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'text/xml');
  const parseError = doc.getElementsByTagName('parsererror');
  if (parseError.length > 0) {
    throw new Error('Cấu trúc XML không hợp lệ hoặc bị hỏng.');
  }

  const meta = extractFullMetadataFromXmlDoc(doc);
  const templateCode = meta.templateCode || '1';
  const serialNo = meta.serialNo || '';
  const invoiceNo = meta.invoiceNo || '';
  const invoiceDate = meta.invoiceDate || '';

  if (!invoiceNo && !serialNo) {
    throw new Error('File XML không chứa thẻ thông tin hóa đơn chuẩn Nghị định 123 (TTChung / SHDon).');
  }

  const sellerMst = meta.sellerMst || '';
  const sellerName = meta.sellerName || '';
  const buyerMst = meta.buyerMst || '';
  const buyerOrgName = meta.buyerOrgName || '';
  const buyerPersonName = meta.buyerPersonName;
  const buyerName = buyerOrgName || buyerPersonName || '';

  // Auto-detect PURCHASE vs SALE using company MST if requested
  const cleanCompanyMst = companyMst.replace(/[^0-9]/g, '');
  const cleanSellerMst = sellerMst.replace(/[^0-9]/g, '');
  const cleanBuyerMst = buyerMst.replace(/[^0-9]/g, '');

  let type: InvoiceType;
  if (forcedType !== 'AUTO') {
    type = forcedType;
  } else if (cleanCompanyMst && cleanSellerMst === cleanCompanyMst && cleanBuyerMst !== cleanCompanyMst) {
    type = 'SALE';
  } else if (cleanCompanyMst && cleanBuyerMst === cleanCompanyMst && cleanSellerMst !== cleanCompanyMst) {
    type = 'PURCHASE';
  } else {
    type = 'PURCHASE';
  }

  const partnerMst = type === 'PURCHASE' ? sellerMst : buyerMst;
  const partnerName = type === 'PURCHASE' ? sellerName : buyerName || 'Khách lẻ';

  return {
    id: createId('taxinv'),
    companyId,
    uniqueKey: makeInvoiceUniqueKey(companyId, type, partnerMst, serialNo, invoiceNo),
    type,
    source: 'XML_UPLOAD',
    invoiceTitle: meta.invoiceTitle,
    templateCode,
    serialNo,
    invoiceNo,
    invoiceDate,
    signingDate: meta.signingDate,
    paymentMethod: meta.paymentMethod,
    currencyCode: meta.currencyCode,
    exchangeRate: meta.exchangeRate,
    sellerMst,
    sellerName,
    sellerAddress: meta.sellerAddress,
    sellerPhone: meta.sellerPhone,
    sellerEmail: meta.sellerEmail,
    sellerBankAccount: meta.sellerBankAccount,
    sellerBankName: meta.sellerBankName,
    sellerFax: meta.sellerFax,
    sellerWebsite: meta.sellerWebsite,
    buyerMst,
    buyerName,
    buyerPersonName,
    buyerAddress: meta.buyerAddress,
    buyerCustomerCode: meta.buyerCustomerCode,
    buyerIdNumber: meta.buyerIdNumber,
    buyerBudgetCode: meta.buyerBudgetCode,
    buyerPhone: meta.buyerPhone,
    buyerEmail: meta.buyerEmail,
    buyerBankAccount: meta.buyerBankAccount,
    buyerBankName: meta.buyerBankName,
    partnerMst,
    partnerName,
    totalAmount: meta.totalAmount || '0',
    totalTax: meta.totalTax || '0',
    totalDiscount: meta.totalDiscount,
    totalFee: meta.totalFee,
    totalPayment: meta.totalPayment || '0',
    amountInWords: meta.amountInWords,
    taxSummary: meta.taxSummary,
    extraFields: meta.extraFields,
    gdtStatus: meta.gdtStatus || 'NEW',
    gdtInvoiceCode: meta.gdtInvoiceCode,
    gdtNote: meta.gdtNote,
    hasDetailLines: meta.lines.length > 0,
    lines: meta.lines,
    rawXml: xmlText,
    providerInfo: meta.providerInfo,
    notice04:
      meta.tchDon === 1 || meta.tchDon === 2
        ? {
            hasNotice: true,
            noticeDate: invoiceDate || new Date().toISOString().slice(0, 10),
            natureCode: meta.tchDon === 1 ? 3 : 2,
            natureLabel: getNotice04NatureLabel(meta.tchDon === 1 ? 3 : 2),
            reason: meta.gdtNote,
            relatedSerialNo: meta.refSer,
            relatedInvoiceNo: meta.refNo,
            relatedInvoiceDate: meta.refDate,
          }
        : undefined,
    fetchedAt: new Date().toISOString(),
  };
}

async function extractXmlEntriesFromZipBuffer(
  buf: ArrayBuffer,
  depth = 0
): Promise<{ name: string; content: string }[]> {
  if (depth > 3) return [];
  const zip = await JSZip.loadAsync(buf);
  const out: { name: string; content: string }[] = [];

  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    const lower = entry.name.toLowerCase();
    if (lower.endsWith('.xml')) {
      const content = await entry.async('string');
      out.push({ name: entry.name, content });
    } else if (lower.endsWith('.zip')) {
      const nestedBuf = await entry.async('arraybuffer');
      const nested = await extractXmlEntriesFromZipBuffer(nestedBuf, depth + 1);
      out.push(...nested);
    }
  }
  return out;
}

export async function parseTaxInvoiceFiles(
  files: File[],
  companyId: string,
  companyMst: string,
  forcedType: InvoiceType | 'AUTO'
): Promise<{ records: TaxInvoiceRecord[]; errors: { fileName: string; message: string }[] }> {
  const records: TaxInvoiceRecord[] = [];
  const errors: { fileName: string; message: string }[] = [];

  for (const file of files) {
    const lower = file.name.toLowerCase();
    try {
      if (lower.endsWith('.xml')) {
        const text = await file.text();
        const rec = parseSingleInvoiceXml(text, companyId, companyMst, forcedType);
        records.push(rec);
      } else if (lower.endsWith('.zip')) {
        const buf = await file.arrayBuffer();
        const xmlEntries = await extractXmlEntriesFromZipBuffer(buf);
        if (xmlEntries.length === 0) {
          errors.push({ fileName: file.name, message: 'File ZIP không chứa tệp hóa đơn .xml nào.' });
          continue;
        }
        for (const entry of xmlEntries) {
          try {
            const rec = parseSingleInvoiceXml(entry.content, companyId, companyMst, forcedType);
            records.push(rec);
          } catch (err) {
            errors.push({
              fileName: `${file.name} → ${entry.name}`,
              message: (err as Error).message,
            });
          }
        }
      } else {
        errors.push({ fileName: file.name, message: 'Chỉ hỗ trợ file .xml hoặc .zip tải từ Tổng cục Thuế.' });
      }
    } catch (err) {
      errors.push({ fileName: file.name, message: (err as Error).message });
    }
  }

  return { records, errors };
}

function buildLooseInvoiceKey(type: InvoiceType, partnerMst: string, serialNo: string, invoiceNo: string): string {
  const normMst = partnerMst.replace(/[^0-9]/g, '');
  const normSerial = serialNo.trim().toUpperCase().replace(/\s+/g, '');
  const normNo = invoiceNo.trim().replace(/^0+/, '') || '0';
  return `${type}|${normMst}|${normSerial}|${normNo}`;
}

/**
 * Reconcile GDT/XML Tax Invoices against invoices already committed in the Warehouse Ledger.
 */
export function reconcileTaxInvoicesWithLedger(
  taxInvoices: TaxInvoiceRecord[],
  dataset: CompanyDataset
): TaxReconcileItem[] {
  const exactMap = new Map<string, Invoice>();
  const looseMap = new Map<string, Invoice>();

  for (const inv of dataset.invoices) {
    exactMap.set(inv.uniqueKey, inv);
    looseMap.set(buildLooseInvoiceKey(inv.type, inv.partnerMst, inv.serialNo, inv.invoiceNo), inv);
  }

  return taxInvoices.map((taxInv) => {
    const matched =
      exactMap.get(taxInv.uniqueKey) ??
      looseMap.get(buildLooseInvoiceKey(taxInv.type, taxInv.partnerMst, taxInv.serialNo, taxInv.invoiceNo));

    if (taxInv.gdtStatus === 'CANCELLED') {
      if (matched) {
        return {
          taxInvoice: taxInv,
          status: 'CANCELLED_ON_TAX_IN_WAREHOUSE',
          warehouseInvoiceId: matched.id,
          warehouseAmount: matched.totalAmount,
          warehouseTax: matched.totalTax,
          amountDiff: toStr(sub(0, matched.totalAmount)),
          taxDiff: toStr(sub(0, matched.totalTax)),
        };
      }
      return {
        taxInvoice: taxInv,
        status: 'CANCELLED_EXCLUDED',
      };
    }

    if (!matched) {
      return {
        taxInvoice: taxInv,
        status: 'NOT_IN_WAREHOUSE',
      };
    }

    const amountDiff = sub(roundVND(taxInv.totalAmount), roundVND(matched.totalAmount));
    const taxDiff = sub(roundVND(taxInv.totalTax), roundVND(matched.totalTax));

    // Allow exact 0 VND check (strict accounting accuracy)
    if (amountDiff.isZero() && taxDiff.isZero()) {
      return {
        taxInvoice: taxInv,
        status: 'MATCHED',
        warehouseInvoiceId: matched.id,
        warehouseAmount: matched.totalAmount,
        warehouseTax: matched.totalTax,
        amountDiff: '0',
        taxDiff: '0',
      };
    }

    return {
      taxInvoice: taxInv,
      status: 'MISMATCH_AMOUNT',
      warehouseInvoiceId: matched.id,
      warehouseAmount: matched.totalAmount,
      warehouseTax: matched.totalTax,
      amountDiff: toStr(amountDiff),
      taxDiff: toStr(taxDiff),
    };
  });
}

function forceTextCells(
  ws: XLSX.WorkSheet,
  colIndexes: number[],
  startRow: number,
  endRow: number
) {
  for (let r = startRow; r <= endRow; r++) {
    for (const c of colIndexes) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = ws[addr];
      if (cell && cell.v !== '' && cell.v !== null && cell.v !== undefined) {
        cell.t = 's';
        cell.v = String(cell.v);
        cell.z = '@';
      }
    }
  }
}

function formatNumberCells(
  ws: XLSX.WorkSheet,
  colFormats: { col: number; fmt: string }[],
  startRow: number,
  endRow: number
) {
  for (let r = startRow; r <= endRow; r++) {
    for (const { col, fmt } of colFormats) {
      const addr = XLSX.utils.encode_cell({ r, c: col });
      const cell = ws[addr];
      if (cell && typeof cell.v === 'number' && Number.isFinite(cell.v)) {
        cell.t = 'n';
        cell.z = fmt;
      }
    }
  }
}

function formatGdtStatusVi(status: TaxInvoiceGdtStatus): string {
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
      return 'Hợp lệ';
  }
}

export interface ExportBangkeOptions {
  companyName?: string;
  companyMst?: string;
  periodLabel?: string;
  skipBrowserDownload?: boolean;
}

export interface ExportBangkeResult {
  invoiceCount: number;
  lineCount: number;
  missingDetailCount: number;
  fileName: string;
  blob: Blob;
}

/**
 * Export selected Tax Invoices to standard Vietnamese accounting Excel (.xlsx):
 * - Sheet 1 "Bangke": Full itemized line-by-line detailed invoice ledger (100% compatible with Bangke importer)
 * - Sheet 2 "TongHop": Invoice-level summary table
 * Preserves leading zeros on MST, Invoice No, Serial, and Item Code, with exact Decimal totals.
 */
export function exportTaxInvoicesToBangkeExcel(
  records: TaxInvoiceRecord[],
  type: InvoiceType,
  filePrefix?: string,
  options?: ExportBangkeOptions
): ExportBangkeResult {
  const wb = XLSX.utils.book_new();
  const sorted = records
    .map((r) => enrichTaxInvoiceFromRawXml(r))
    .sort((a, b) => {
      const dateCmp = (a.invoiceDate || '').localeCompare(b.invoiceDate || '');
      if (dateCmp !== 0) return dateCmp;
      const serCmp = (a.serialNo || '').localeCompare(b.serialNo || '');
      if (serCmp !== 0) return serCmp;
      return (a.invoiceNo || '').localeCompare(b.invoiceNo || '', undefined, { numeric: true });
    });

  const isPurchase = type === 'PURCHASE';
  const typeTitle = isPurchase ? 'MUA VÀO' : 'BÁN RA';
  const partnerColLabel = 'Tên';
  const companyLine = options?.companyName
    ? `Đơn vị: ${options.companyName}${options.companyMst ? ` — MST: ${options.companyMst}` : ''}`
    : options?.companyMst
    ? `MST đơn vị: ${options.companyMst}`
    : 'Hệ thống Quản lý Hóa đơn điện tử (GDT)';
  const periodLine = `Kỳ dữ liệu: ${options?.periodLabel || 'Tất cả hóa đơn đang chọn'} · Ngày xuất: ${formatDisplayDate(
    new Date().toISOString().slice(0, 10)
  )}`;

  // Sheet 1: Bangke (Detailed itemized rows — all canonical Bangke columns + full buyer/payment metadata)
  const bangkeHeaderRowIdx = 3; // 0-indexed row 3 (Excel row 4)
  const bangkeRows: (string | number)[][] = [
    [`BẢNG KÊ CHI TIẾT HÓA ĐƠN ${typeTitle} (TỪ TỔNG CỤC THUẾ)`],
    [companyLine],
    [periodLine],
    [
      'STT',
      'Ký hiệu mẫu',
      'Số seri',
      'Số',
      'Ngày',
      partnerColLabel,
      'Mst',
      'Địa chỉ',
      'Mã vt',
      'Tên vt',
      'Đvt',
      'Số lượng',
      'Giá',
      'Tiền',
      'Thuế suất',
      'Thuế',
      'Tổng thanh toán',
      'Tính chất',
      'Trạng thái GDT',
      'Mã CQT',
      'Họ tên người mua',
      'CCCD / Mã KH',
      'Hình thức TT',
      'SĐT / Email',
      'Ghi chú',
    ],
  ];

  // Sheet 2: TongHop (1 summary row per invoice)
  const tongHopHeaderRowIdx = 3;
  const tongHopRows: (string | number)[][] = [
    [`BẢNG TỔNG HỢP HÓA ĐƠN ${typeTitle} (TỪ TỔNG CỤC THUẾ)`],
    [companyLine],
    [periodLine],
    [
      'STT',
      'Ký hiệu mẫu',
      'Số seri',
      'Số',
      'Ngày',
      isPurchase ? 'Tên người bán' : 'Tên người mua',
      'Mst',
      'Địa chỉ',
      'Họ tên người mua',
      'CCCD / Mã KH',
      'Hình thức TT',
      'SĐT / Email',
      'Số dòng hàng',
      'Tiền chưa thuế',
      'Thuế GTGT',
      'Tổng thanh toán',
      'Trạng thái GDT',
      'Mã CQT',
      'Ghi chú',
    ],
  ];

  let sumInvAmt = D(0);
  let sumInvTax = D(0);
  let sumInvPay = D(0);

  let sumLineQty = D(0);
  let sumLineAmt = D(0);
  let sumLineTax = D(0);
  let sumLinePay = D(0);

  let lineSeq = 0;
  let invSeq = 0;
  let missingDetailCount = 0;

  for (const inv of sorted) {
    invSeq += 1;
    const dispDate = inv.invoiceDate ? formatDisplayDate(inv.invoiceDate) : '';
    const partnerDisplayName = getDisplayPartnerName(inv);
    const partnerAddress = isPurchase ? inv.sellerAddress ?? '' : inv.buyerAddress ?? '';
    const buyerPerson = inv.buyerPersonName ?? '';
    const buyerIdOrCode = [inv.buyerIdNumber, inv.buyerCustomerCode, inv.buyerBudgetCode]
      .filter(Boolean)
      .join(' / ');
    const paymentMethod = inv.paymentMethod ?? '';
    const contactStr = (
      isPurchase
        ? [inv.sellerPhone, inv.sellerEmail]
        : [inv.buyerPhone, inv.buyerEmail]
    )
      .filter(Boolean)
      .join(' · ');
    const statusVi = formatGdtStatusVi(inv.gdtStatus);

    const invAmtRounded = roundVND(inv.totalAmount);
    const invTaxRounded = roundVND(inv.totalTax);
    const invPayRounded = roundVND(inv.totalPayment);

    sumInvAmt = add(sumInvAmt, invAmtRounded);
    sumInvTax = add(sumInvTax, invTaxRounded);
    sumInvPay = add(sumInvPay, invPayRounded);

    tongHopRows.push([
      invSeq,
      inv.templateCode || '1',
      inv.serialNo,
      inv.invoiceNo,
      dispDate,
      partnerDisplayName,
      inv.partnerMst,
      partnerAddress,
      buyerPerson,
      buyerIdOrCode,
      paymentMethod,
      contactStr,
      inv.lines.length,
      Number(toStr(invAmtRounded)),
      Number(toStr(invTaxRounded)),
      Number(toStr(invPayRounded)),
      statusVi,
      inv.gdtInvoiceCode ?? '',
      inv.gdtNote ?? '',
    ]);

    if (inv.lines.length > 0) {
      for (const l of inv.lines) {
        lineSeq += 1;
        const lineAmtRounded = roundVND(l.amount);
        const lineTaxRounded = roundVND(l.taxAmount);
        const linePayRounded = roundVND(add(lineAmtRounded, lineTaxRounded));
        const qtyDec = D(l.quantity || '0');

        sumLineQty = add(sumLineQty, qtyDec);
        sumLineAmt = add(sumLineAmt, lineAmtRounded);
        sumLineTax = add(sumLineTax, lineTaxRounded);
        sumLinePay = add(sumLinePay, linePayRounded);

        bangkeRows.push([
          lineSeq,
          inv.templateCode || '1',
          inv.serialNo,
          inv.invoiceNo,
          dispDate,
          partnerDisplayName,
          inv.partnerMst,
          partnerAddress,
          l.itemCode,
          l.itemName,
          l.unit,
          Number(toStr(qtyDec)),
          Number(toStr(D(l.unitPrice || '0'))),
          Number(toStr(lineAmtRounded)),
          l.taxRate,
          Number(toStr(lineTaxRounded)),
          Number(toStr(linePayRounded)),
          l.nature,
          statusVi,
          inv.gdtInvoiceCode ?? '',
          buyerPerson,
          buyerIdOrCode,
          paymentMethod,
          contactStr,
          inv.gdtNote ?? '',
        ]);
      }
    } else {
      missingDetailCount += 1;
      lineSeq += 1;
      sumLineQty = add(sumLineQty, 1);
      sumLineAmt = add(sumLineAmt, invAmtRounded);
      sumLineTax = add(sumLineTax, invTaxRounded);
      sumLinePay = add(sumLinePay, invPayRounded);

      bangkeRows.push([
        lineSeq,
        inv.templateCode || '1',
        inv.serialNo,
        inv.invoiceNo,
        dispDate,
        partnerDisplayName,
        inv.partnerMst,
        partnerAddress,
        '',
        `Hàng hóa theo HĐ ${inv.serialNo}-${inv.invoiceNo} (chưa tải chi tiết dòng)`,
        'Gói',
        1,
        Number(toStr(invAmtRounded)),
        Number(toStr(invAmtRounded)),
        '',
        Number(toStr(invTaxRounded)),
        Number(toStr(invPayRounded)),
        'Hàng hóa, dịch vụ',
        statusVi,
        inv.gdtInvoiceCode ?? '',
        buyerPerson,
        buyerIdOrCode,
        paymentMethod,
        contactStr,
        inv.gdtNote ?? '',
      ]);
    }
  }

  // Append Tổng cộng footer rows (Bangke importer skips these cleanly via isTotalOrSummaryRow)
  bangkeRows.push([
    '',
    '',
    '',
    '',
    '',
    'Tổng cộng',
    '',
    '',
    '',
    `${sorted.length} hóa đơn · ${lineSeq} dòng chi tiết`,
    '',
    Number(toStr(sumLineQty)),
    '',
    Number(toStr(roundVND(sumLineAmt))),
    '',
    Number(toStr(roundVND(sumLineTax))),
    Number(toStr(roundVND(sumLinePay))),
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
  ]);

  tongHopRows.push([
    '',
    '',
    '',
    '',
    '',
    'Tổng cộng',
    '',
    '',
    '',
    '',
    '',
    '',
    lineSeq,
    Number(toStr(roundVND(sumInvAmt))),
    Number(toStr(roundVND(sumInvTax))),
    Number(toStr(roundVND(sumInvPay))),
    '',
    '',
    '',
  ]);

  // Build Sheet 1: Bangke (Detailed)
  const wsBangke = XLSX.utils.aoa_to_sheet(bangkeRows);
  const bangkeLastDataRow = bangkeRows.length - 1;
  forceTextCells(wsBangke, [1, 2, 3, 4, 6, 8, 14, 19, 21], bangkeHeaderRowIdx + 1, bangkeLastDataRow);
  formatNumberCells(
    wsBangke,
    [
      { col: 11, fmt: '#,##0.###' },
      { col: 12, fmt: '#,##0.##' },
      { col: 13, fmt: '#,##0' },
      { col: 15, fmt: '#,##0' },
      { col: 16, fmt: '#,##0' },
    ],
    bangkeHeaderRowIdx + 1,
    bangkeLastDataRow
  );
  wsBangke['!autofilter'] = {
    ref: `A${bangkeHeaderRowIdx + 1}:Y${Math.max(bangkeHeaderRowIdx + 1, bangkeLastDataRow)}`,
  };
  wsBangke['!cols'] = [
    { wch: 6 },  // STT
    { wch: 11 }, // Ký hiệu mẫu
    { wch: 11 }, // Số seri
    { wch: 11 }, // Số
    { wch: 12 }, // Ngày
    { wch: 34 }, // Tên
    { wch: 15 }, // Mst
    { wch: 30 }, // Địa chỉ
    { wch: 13 }, // Mã vt
    { wch: 40 }, // Tên vt
    { wch: 10 }, // Đvt
    { wch: 11 }, // Số lượng
    { wch: 14 }, // Giá
    { wch: 16 }, // Tiền
    { wch: 10 }, // Thuế suất
    { wch: 14 }, // Thuế
    { wch: 16 }, // Tổng thanh toán
    { wch: 18 }, // Tính chất
    { wch: 18 }, // Trạng thái GDT
    { wch: 24 }, // Mã CQT
    { wch: 24 }, // Họ tên người mua
    { wch: 18 }, // CCCD / Mã KH
    { wch: 14 }, // Hình thức TT
    { wch: 24 }, // SĐT / Email
    { wch: 28 }, // Ghi chú
  ];
  XLSX.utils.book_append_sheet(wb, wsBangke, 'Bangke');

  // Build Sheet 2: TongHop (Invoice Summary)
  const wsTongHop = XLSX.utils.aoa_to_sheet(tongHopRows);
  const tongHopLastDataRow = tongHopRows.length - 1;
  forceTextCells(wsTongHop, [1, 2, 3, 4, 6, 9, 17], tongHopHeaderRowIdx + 1, tongHopLastDataRow);
  formatNumberCells(
    wsTongHop,
    [
      { col: 12, fmt: '#,##0' },
      { col: 13, fmt: '#,##0' },
      { col: 14, fmt: '#,##0' },
      { col: 15, fmt: '#,##0' },
    ],
    tongHopHeaderRowIdx + 1,
    tongHopLastDataRow
  );
  wsTongHop['!autofilter'] = {
    ref: `A${tongHopHeaderRowIdx + 1}:S${Math.max(tongHopHeaderRowIdx + 1, tongHopLastDataRow)}`,
  };
  wsTongHop['!cols'] = [
    { wch: 6 },  // STT
    { wch: 11 }, // Ký hiệu mẫu
    { wch: 11 }, // Số seri
    { wch: 11 }, // Số
    { wch: 12 }, // Ngày
    { wch: 36 }, // Tên đối tác
    { wch: 15 }, // Mst
    { wch: 32 }, // Địa chỉ
    { wch: 24 }, // Họ tên người mua
    { wch: 18 }, // CCCD / Mã KH
    { wch: 14 }, // Hình thức TT
    { wch: 24 }, // SĐT / Email
    { wch: 13 }, // Số dòng hàng
    { wch: 16 }, // Tiền chưa thuế
    { wch: 14 }, // Thuế GTGT
    { wch: 16 }, // Tổng thanh toán
    { wch: 18 }, // Trạng thái GDT
    { wch: 24 }, // Mã CQT
    { wch: 28 }, // Ghi chú
  ];
  XLSX.utils.book_append_sheet(wb, wsTongHop, 'TongHop');

  const stamp = new Date().toISOString().slice(0, 10);
  const typeTag = isPurchase ? 'MuaVao' : 'BanRa';
  const fileName = `${filePrefix || 'BangKe_ChiTiet_GDT'}_${typeTag}_${stamp}.xlsx`;

  const wbBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  const blob = new Blob([wbBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });

  if (!options?.skipBrowserDownload) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  return {
    invoiceCount: sorted.length,
    lineCount: lineSeq,
    missingDetailCount,
    fileName,
    blob,
  };
}

/**
 * Standard XML invoice filename format:
 * - PURCHASE (Hóa đơn mua vào): "YYYY-MM-DD_<Ký hiệu>_<Số HĐ>_<MST người bán>.xml"
 * - SALE     (Hóa đơn bán ra):  "YYYY-MM-DD_<Ký hiệu>_<Số HĐ>_<MST người mua>.xml"
 */
export function buildTaxInvoiceXmlFileName(record: TaxInvoiceRecord): string {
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
  return `${safeDate}_${safeSer}_${safeNo}_${safeMst}.xml`;
}

export function getTaxInvoiceXmlSubFolder(type: InvoiceType): 'XML_MuaVao' | 'XML_BanRa' {
  return type === 'PURCHASE' ? 'XML_MuaVao' : 'XML_BanRa';
}

export function downloadSingleInvoiceXml(record: TaxInvoiceRecord): string | null {
  if (!record.rawXml) return null;
  const fileName = buildTaxInvoiceXmlFileName(record);
  const blob = new Blob([record.rawXml], { type: 'application/xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return fileName;
}

export async function downloadTaxInvoicesXmlZip(
  records: TaxInvoiceRecord[],
  companyMst?: string
): Promise<number> {
  const withXml = records.filter((r) => Boolean(r.rawXml));
  if (withXml.length === 0) return 0;

  const zip = new JSZip();
  const usedPaths = new Set<string>();
  const safeRootMst = (companyMst || '').trim().replace(/[^A-Za-z0-9-]/g, '');

  for (const r of withXml) {
    const baseFileName = buildTaxInvoiceXmlFileName(r);
    const subFolder = getTaxInvoiceXmlSubFolder(r.type);
    const dirPrefix = safeRootMst ? `${safeRootMst}/${subFolder}` : subFolder;

    let entryPath = `${dirPrefix}/${baseFileName}`;
    let dup = 2;
    while (usedPaths.has(entryPath)) {
      entryPath = `${dirPrefix}/${baseFileName.replace(/\.xml$/i, '')}_${dup++}.xml`;
    }
    usedPaths.add(entryPath);
    zip.file(entryPath, r.rawXml!);
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = safeRootMst ? `HoaDonGoc_XML_${safeRootMst}_${stamp}.zip` : `HoaDonGoc_XML_${stamp}.zip`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return withXml.length;
}

export function downloadBlobFile(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Package ONLY genuine GDT Form 04/SS-HĐĐT records into a ZIP archive when no local backup folder is connected.
 * NEVER fabricates fake XML files — only includes genuine rawNoticeXml returned from GDT alongside PDF summary.
 */
export async function downloadNotice04BundleZip(params: {
  invoices: TaxInvoiceRecord[];
  taxpayerName: string;
  taxpayerMst: string;
}): Promise<number> {
  const { invoices, taxpayerName, taxpayerMst } = params;
  const genuine = invoices.filter((inv) => Boolean(inv.notice04?.hasNotice));
  if (genuine.length === 0) return 0;

  const zip = new JSZip();
  const safeRootMst = (taxpayerMst || '').trim().replace(/[^A-Za-z0-9-]/g, '');
  const dirPrefix = safeRootMst ? `${safeRootMst}/Mau04_TBSS` : 'Mau04_TBSS';
  const used = new Set<string>();

  for (const inv of genuine) {
    const pdfBlob = generateNotice04PdfBlob({
      invoices: [inv],
      taxpayerName: inv.sellerName || taxpayerName,
      taxpayerMst: inv.sellerMst || taxpayerMst,
    });

    const xmlName = buildNotice04FileName(inv, 'xml');
    const pdfName = buildNotice04FileName(inv, 'pdf');
    let xmlPath = `${dirPrefix}/${xmlName}`;
    let pdfPath = `${dirPrefix}/${pdfName}`;
    let dup = 2;
    while (used.has(pdfPath)) {
      xmlPath = `${dirPrefix}/${xmlName.replace(/\.xml$/i, '')}_${dup}.xml`;
      pdfPath = `${dirPrefix}/${pdfName.replace(/\.pdf$/i, '')}_${dup}.pdf`;
      dup++;
    }
    used.add(pdfPath);
    if (inv.notice04?.rawNoticeXml) {
      zip.file(xmlPath, inv.notice04.rawNoticeXml);
    }
    zip.file(pdfPath, pdfBlob);
  }

  // Also include a combined Form 04/SS-HĐĐT summary PDF if multiple genuine notices exist
  if (genuine.length > 1) {
    const stamp = new Date().toISOString().slice(0, 10);
    const combinedPdf = generateNotice04PdfBlob({ invoices: genuine, taxpayerName, taxpayerMst });
    zip.file(`${dirPrefix}/04SS_TongHop_${safeRootMst || 'DN'}_${stamp}.pdf`, combinedPdf);
  }

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const stamp = new Date().toISOString().slice(0, 10);
  downloadBlobFile(
    zipBlob,
    safeRootMst ? `Mau04_TBSS_${safeRootMst}_${stamp}.zip` : `Mau04_TBSS_${stamp}.zip`
  );
  return genuine.length;
}

/**
 * Package generated or supplier-fetched PDF invoice representations into a single organized ZIP.
 */
export async function downloadInvoicePdfsZip(params: {
  items: { record: TaxInvoiceRecord; pdfBlob: Blob }[];
  companyMst?: string;
}): Promise<number> {
  const { items, companyMst } = params;
  if (items.length === 0) return 0;

  const zip = new JSZip();
  const safeRootMst = (companyMst || '').trim().replace(/[^A-Za-z0-9-]/g, '');
  const used = new Set<string>();

  for (const { record, pdfBlob } of items) {
    const subFolder = getTaxInvoicePdfSubFolder(record.type);
    const dirPrefix = safeRootMst ? `${safeRootMst}/${subFolder}` : subFolder;
    const baseName = buildTaxInvoicePdfFileName(record);
    let entryPath = `${dirPrefix}/${baseName}`;
    let dup = 2;
    while (used.has(entryPath)) {
      entryPath = `${dirPrefix}/${baseName.replace(/\.pdf$/i, '')}_${dup++}.pdf`;
    }
    used.add(entryPath);
    zip.file(entryPath, pdfBlob);
  }

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const stamp = new Date().toISOString().slice(0, 10);
  downloadBlobFile(
    zipBlob,
    safeRootMst ? `HoaDon_PDF_${safeRootMst}_${stamp}.zip` : `HoaDon_PDF_${stamp}.zip`
  );
  return items.length;
}

/**
 * Package all downloaded GDT artifacts (XML, original & detailed Excel, auto A4 PDFs, Form 04/SS)
 * into a single organized ZIP archive when no local storage folder is granted.
 */
export async function downloadFullGdtArchiveZip(params: {
  companyMst?: string;
  fromDate: string;
  toDate: string;
  files: { subFolder: string; fileName: string; data: Blob | string }[];
}): Promise<number> {
  const { companyMst, fromDate, toDate, files } = params;
  if (files.length === 0) return 0;

  const zip = new JSZip();
  const safeRootMst = (companyMst || '').trim().replace(/[^A-Za-z0-9-]/g, '') || 'DoanhNghiep';
  const used = new Set<string>();

  for (const item of files) {
    const cleanSub = item.subFolder.replace(/^\/+|\/+$/g, '');
    const dirPrefix = cleanSub ? `${safeRootMst}/${cleanSub}` : safeRootMst;
    let entryPath = `${dirPrefix}/${item.fileName}`;
    let dup = 2;
    while (used.has(entryPath)) {
      const dotIdx = item.fileName.lastIndexOf('.');
      if (dotIdx > 0) {
        entryPath = `${dirPrefix}/${item.fileName.slice(0, dotIdx)}_${dup++}${item.fileName.slice(dotIdx)}`;
      } else {
        entryPath = `${dirPrefix}/${item.fileName}_${dup++}`;
      }
    }
    used.add(entryPath);
    zip.file(entryPath, item.data);
  }

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const safeFrom = (fromDate || '').replace(/[^0-9-]/g, '');
  const safeTo = (toDate || '').replace(/[^0-9-]/g, '');
  const rangePart = safeFrom && safeTo ? `_${safeFrom}_den_${safeTo}` : `_${new Date().toISOString().slice(0, 10)}`;
  downloadBlobFile(zipBlob, `HoSo_HoaDon_GDT_${safeRootMst}${rangePart}.zip`);
  return files.length;
}

function detectNatureFromTaxLine(line: TaxInvoiceLineItem): NatureEffect {
  if (line.tchatCode === 2) return 'PROMO';
  if (line.tchatCode === 3) return 'DISCOUNT';
  const norm = normalizeMatchKey(line.nature);
  if (norm.includes('khuyen mai') || norm === 'km') return 'PROMO';
  if (norm.includes('chiet khau') || norm.includes('cktm')) return 'DISCOUNT';
  if (isNeg(line.amount) && isZero(line.quantity)) return 'DISCOUNT';
  if (isPos(line.quantity) && isZero(line.unitPrice) && isZero(line.amount)) return 'PROMO';
  return 'NORMAL';
}

/**
 * Convert selected GDT/XML Tax Invoices into a full ImportPreviewResult so the user can review,
 * classify lines, match products, and commit directly into the Warehouse Ledger inside ImportView.
 */
export function buildImportPreviewFromTaxInvoices(
  records: TaxInvoiceRecord[],
  type: InvoiceType,
  dataset: CompanyDataset
): ImportPreviewResult {
  const existingKeys = new Set(dataset.invoices.map((i) => i.uniqueKey));
  const lockedPeriods = new Set(dataset.closedPeriods.map((cp) => cp.periodKey));
  const savedRulesMap = new Map(dataset.classificationRules.map((r) => [r.normalizedKeyword, r.lineType]));
  const productByCode = new Map(dataset.products.map((p) => [normalizeMatchKey(p.code), p.id]));
  const productByNormName = new Map(dataset.products.map((p) => [p.normalizedName, p.id]));
  const productByAlias = new Map(dataset.productAliases.map((a) => [a.normalizedAlias, a.productId]));

  const parsedLines: ParsedLinePreview[] = [];
  const invoiceMap = new Map<string, ParsedInvoicePreview>();

  let rowNum = 1;

  for (const rawRec of records) {
    const rec = enrichTaxInvoiceFromRawXml(rawRec);
    const resolvedPartnerName = getDisplayPartnerName(rec);
    const uniqueKey = makeInvoiceUniqueKey(dataset.company.id, type, rec.partnerMst, rec.serialNo, rec.invoiceNo);
    const isDuplicate = existingKeys.has(uniqueKey);
    const periodKey = rec.invoiceDate ? rec.invoiceDate.slice(0, 7) : '';
    const isLockedPeriod = Boolean(periodKey && lockedPeriods.has(periodKey));

    let currentRefTag = '';
    const sourceLines: TaxInvoiceLineItem[] =
      rec.lines.length > 0
        ? rec.lines
        : [
            {
              lineNo: 1,
              itemCode: '',
              itemName: `Hàng hóa theo HĐ ${rec.serialNo}-${rec.invoiceNo}`,
              unit: 'Gói',
              quantity: '1',
              unitPrice: rec.totalAmount,
              amount: rec.totalAmount,
              taxRate: '',
              taxAmount: rec.totalTax,
              nature: 'Hàng hóa, dịch vụ',
              tchatCode: 1,
            },
          ];

    let invAmount = D(0);
    let invTax = D(0);
    let invHasErrors = false;
    const invErrors: string[] = [];

    sourceLines.forEach((srcLine, idx) => {
      const errors: string[] = [];
      const warnings: string[] = [];

      if (!rec.invoiceDate) errors.push('Thiếu ngày lập hóa đơn');
      if (!rec.invoiceNo) errors.push('Thiếu số hóa đơn');
      if (!srcLine.itemName) errors.push('Thiếu tên hàng hóa/dịch vụ');
      if (rec.lines.length === 0) {
        warnings.push('Hóa đơn chưa tải chi tiết dòng hàng — đang tạm gom thành 1 dòng tổng');
      }
      if (rec.gdtStatus === 'ADJUSTMENT' || rec.gdtStatus === 'REPLACEMENT') {
        warnings.push(rec.gdtNote || 'Hóa đơn thay thế/điều chỉnh — kiểm tra kỹ số lượng & giá trị');
      }
      if (rec.gdtStatus === 'REPLACED' || rec.gdtStatus === 'ADJUSTED') {
        warnings.push('Hóa đơn đã bị thay thế hoặc điều chỉnh trên Tổng cục Thuế');
      }

      const natureEffect = detectNatureFromTaxLine(srcLine);
      const nameNorm = normalizeMatchKey(srcLine.itemName);
      const extractedRef = extractReferenceTag(srcLine.itemName, dataset.company);

      let suggestedLineType: LineType;
      let suggestionSource: ParsedLinePreview['suggestionSource'];

      if (srcLine.accountingClass) {
        suggestedLineType = srcLine.accountingClass;
        suggestionSource = 'SAVED_RULE';
      } else if (srcLine.tchatCode === 4) {
        suggestedLineType = 'NOTE';
        suggestionSource = 'NATURE';
      } else if (savedRulesMap.has(nameNorm)) {
        suggestedLineType = savedRulesMap.get(nameNorm)!;
        suggestionSource = 'SAVED_RULE';
      } else if (natureEffect === 'DISCOUNT') {
        suggestedLineType = 'EXPENSE';
        suggestionSource = 'NATURE';
      } else {
        const res = suggestLineClassification({
          itemName: srcLine.itemName,
          nature: srcLine.nature,
          quantity: srcLine.quantity,
          amount: srcLine.amount,
          company: dataset.company,
          savedRulesMap,
        });
        suggestedLineType = res.lineType;
        suggestionSource = res.source;
      }

      if (extractedRef) {
        currentRefTag = extractedRef;
      }

      let matchedProductId: string | null = null;
      let matchedBy: ParsedLinePreview['matchedBy'] = 'NONE';
      if (suggestedLineType === 'INVENTORY') {
        const codeKey = normalizeMatchKey(srcLine.itemCode);
        if (codeKey && productByCode.has(codeKey)) {
          matchedProductId = productByCode.get(codeKey)!;
          matchedBy = 'CODE';
        } else if (productByNormName.has(nameNorm)) {
          matchedProductId = productByNormName.get(nameNorm)!;
          matchedBy = 'NAME';
        } else if (productByAlias.has(nameNorm)) {
          matchedProductId = productByAlias.get(nameNorm)!;
          matchedBy = 'ALIAS';
        } else {
          matchedProductId = null;
          matchedBy = 'NEW';
        }
      }

      if (errors.length > 0) {
        invHasErrors = true;
        invErrors.push(...errors);
      }

      invAmount = add(invAmount, srcLine.amount);
      invTax = add(invTax, srcLine.taxAmount);

      parsedLines.push({
        rowNumber: rowNum++,
        invoiceKey: uniqueKey,
        templateCode: rec.templateCode || '1',
        serialNo: rec.serialNo,
        invoiceNo: rec.invoiceNo,
        invoiceDate: rec.invoiceDate,
        partnerName: resolvedPartnerName,
        partnerMst: rec.partnerMst,
        rawItemCode: srcLine.itemCode,
        rawItemName: srcLine.itemName,
        rawUnit: srcLine.unit,
        normalizedUnit: normalizeUnit(srcLine.unit) || (suggestedLineType === 'INVENTORY' ? 'Cái' : ''),
        quantity: srcLine.quantity,
        unitPrice: srcLine.unitPrice,
        amount: srcLine.amount,
        taxRate: srcLine.taxRate,
        taxAmount: srcLine.taxAmount,
        nature: srcLine.nature,
        natureEffect,
        suggestedLineType,
        lineType: suggestedLineType,
        suggestionSource,
        rememberRule: false,
        referenceTag: currentRefTag,
        extractedRefOnRow: extractedRef,
        matchedProductId,
        matchedBy,
        errors,
        warnings,
        isDuplicateInvoice: isDuplicate,
        isLockedPeriod,
        lineIndexInInvoice: idx + 1,
      });
    });

    invoiceMap.set(uniqueKey, {
      uniqueKey,
      templateCode: rec.templateCode || '1',
      serialNo: rec.serialNo,
      invoiceNo: rec.invoiceNo,
      invoiceDate: rec.invoiceDate,
      partnerName: resolvedPartnerName,
      partnerMst: rec.partnerMst,
      totalAmount: toStr(roundVND(invAmount)),
      totalTax: toStr(roundVND(invTax)),
      lineCount: sourceLines.length,
      isDuplicate,
      duplicateReason: isDuplicate ? 'Hóa đơn đã tồn tại trong sổ kho (trùng MST + Seri + Số)' : undefined,
      isLockedPeriod,
      hasErrors: invHasErrors,
      errors: Array.from(new Set(invErrors)),
    });
  }

  const invoices = Array.from(invoiceMap.values());
  let validInvoices = 0;
  let duplicateInvoices = 0;
  let lockedPeriodInvoices = 0;
  let errorInvoices = 0;
  let validAmount = D(0);
  let validTax = D(0);
  let allAmount = D(0);
  let allTax = D(0);

  for (const inv of invoices) {
    allAmount = add(allAmount, inv.totalAmount);
    allTax = add(allTax, inv.totalTax);
    if (inv.isDuplicate) duplicateInvoices++;
    else if (inv.isLockedPeriod) lockedPeriodInvoices++;
    else if (inv.hasErrors) errorInvoices++;
    else {
      validInvoices++;
      validAmount = add(validAmount, inv.totalAmount);
      validTax = add(validTax, inv.totalTax);
    }
  }

  const errorLines = parsedLines.filter((l) => l.errors.length > 0).length;
  const stamp = new Date().toISOString().slice(0, 10);

  return {
    fileName: `HoaDonThue_GDT_${type === 'PURCHASE' ? 'MuaVao' : 'BanRa'}_${stamp}`,
    sheetName: 'GDT / XML',
    type,
    headerRowNumber: 1,
    mappedColumns: {
      'Ký hiệu mẫu': 'KHMSHDon',
      'Số seri': 'KHHDon',
      Số: 'SHDon',
      Ngày: 'NLap',
      Tên: type === 'PURCHASE' ? 'NBan/Ten' : 'NMua/Ten',
      Mst: type === 'PURCHASE' ? 'NBan/MST' : 'NMua/MST',
      'Tên vt': 'THHDVu',
      Đvt: 'DVTinh',
      'Số lượng': 'SLuong',
      Giá: 'DGia',
      Tiền: 'ThTien',
      'Thuế suất': 'TSuat',
      Thuế: 'TThue',
      'Tính chất': 'TChat',
    },
    missingOptionalColumns: [],
    missingRequiredColumns: [],
    skippedTotalRows: 0,
    invoices,
    lines: parsedLines,
    summary: {
      totalInvoices: invoices.length,
      validInvoices,
      duplicateInvoices,
      lockedPeriodInvoices,
      errorInvoices,
      totalLines: parsedLines.length,
      errorLines,
      validAmount: toStr(roundVND(validAmount)),
      validTax: toStr(roundVND(validTax)),
      allAmount: toStr(roundVND(allAmount)),
      allTax: toStr(roundVND(allTax)),
    },
  };
}

export type TaxInvoicePurpose = 'INVENTORY' | 'EXPENSE' | 'MIXED' | 'SALE';

export interface TaxInvoiceClassificationSummary {
  purpose: TaxInvoicePurpose;
  inventoryLineCount: number;
  expenseLineCount: number;
  serviceLineCount: number;
  noteLineCount: number;
  inventoryAmount: string;
  expenseAmount: string;
  resolvedLines: {
    line: TaxInvoiceLineItem;
    lineType: LineType;
    natureEffect: NatureEffect;
    isUserOverride: boolean;
  }[];
}

/**
 * Determine effective accounting classification (INVENTORY vs EXPENSE vs SERVICE vs NOTE)
 * for a single line of a GDT Tax Invoice, prioritizing explicit user overrides.
 */
export function resolveTaxInvoiceLineClass(
  line: TaxInvoiceLineItem,
  dataset: CompanyDataset,
  savedRulesMap?: Map<string, LineType>
): { lineType: LineType; natureEffect: NatureEffect; isUserOverride: boolean } {
  const natureEffect = detectNatureFromTaxLine(line);
  if (line.accountingClass) {
    return { lineType: line.accountingClass, natureEffect, isUserOverride: true };
  }
  if (line.tchatCode === 4) {
    return { lineType: 'NOTE', natureEffect, isUserOverride: false };
  }
  const rules =
    savedRulesMap ?? new Map(dataset.classificationRules.map((r) => [r.normalizedKeyword, r.lineType]));
  const nameNorm = normalizeMatchKey(line.itemName);
  if (nameNorm && rules.has(nameNorm)) {
    return { lineType: rules.get(nameNorm)!, natureEffect, isUserOverride: false };
  }
  if (natureEffect === 'DISCOUNT') {
    return { lineType: 'EXPENSE', natureEffect, isUserOverride: false };
  }
  const suggestion = suggestLineClassification({
    itemName: line.itemName,
    nature: line.nature,
    quantity: line.quantity,
    amount: line.amount,
    company: dataset.company,
    savedRulesMap: rules,
  });
  return { lineType: suggestion.lineType, natureEffect, isUserOverride: false };
}

/**
 * Classify a GDT Tax Invoice into INVENTORY (goods to stock for resale),
 * EXPENSE (operating expense invoice), MIXED (contains both goods & expenses), or SALE.
 */
export function classifyTaxInvoiceSummary(
  rec: TaxInvoiceRecord,
  dataset: CompanyDataset,
  savedRulesMap?: Map<string, LineType>
): TaxInvoiceClassificationSummary {
  const rules =
    savedRulesMap ?? new Map(dataset.classificationRules.map((r) => [r.normalizedKeyword, r.lineType]));

  const sourceLines: TaxInvoiceLineItem[] =
    rec.lines.length > 0
      ? rec.lines
      : [
          {
            lineNo: 1,
            itemCode: '',
            itemName: rec.partnerName
              ? `Hóa đơn ${rec.serialNo}-${rec.invoiceNo} (${rec.partnerName})`
              : `Hóa đơn ${rec.serialNo}-${rec.invoiceNo}`,
            unit: 'Gói',
            quantity: '1',
            unitPrice: rec.totalAmount,
            amount: rec.totalAmount,
            taxRate: '',
            taxAmount: rec.totalTax,
            nature: 'Hàng hóa, dịch vụ',
            tchatCode: 1,
          },
        ];

  let inventoryLineCount = 0;
  let expenseLineCount = 0;
  let serviceLineCount = 0;
  let noteLineCount = 0;
  let inventoryAmount = D(0);
  let expenseAmount = D(0);

  const resolvedLines = sourceLines.map((line) => {
    const resolved = resolveTaxInvoiceLineClass(line, dataset, rules);
    if (resolved.lineType === 'INVENTORY') {
      inventoryLineCount++;
      inventoryAmount = add(inventoryAmount, line.amount);
    } else if (resolved.lineType === 'EXPENSE') {
      expenseLineCount++;
      expenseAmount = add(expenseAmount, line.amount);
    } else if (resolved.lineType === 'SERVICE') {
      serviceLineCount++;
      expenseAmount = add(expenseAmount, line.amount);
    } else {
      noteLineCount++;
    }
    return { line, ...resolved };
  });

  let purpose: TaxInvoicePurpose;
  if (rec.type === 'SALE') {
    purpose = 'SALE';
  } else if (inventoryLineCount > 0 && expenseLineCount + serviceLineCount > 0) {
    purpose = 'MIXED';
  } else if (inventoryLineCount > 0) {
    purpose = 'INVENTORY';
  } else {
    purpose = 'EXPENSE';
  }

  return {
    purpose,
    inventoryLineCount,
    expenseLineCount,
    serviceLineCount,
    noteLineCount,
    inventoryAmount: toStr(roundVND(inventoryAmount)),
    expenseAmount: toStr(roundVND(expenseAmount)),
    resolvedLines,
  };
}

/**
 * Build an atomic ledger commit payload for recording GDT Purchase Expense invoices
 * directly into the accounting books as EXPENSE / SERVICE lines without creating warehouse stock.
 */
export function buildExpenseCommitPayloadFromTaxInvoices(
  records: TaxInvoiceRecord[],
  dataset: CompanyDataset
): {
  batch: ImportBatch;
  invoices: Invoice[];
  lines: InvoiceLine[];
  skippedDuplicateCount: number;
  skippedLockedCount: number;
} {
  const existingKeys = new Set(dataset.invoices.map((i) => i.uniqueKey));
  const lockedPeriods = new Set(dataset.closedPeriods.map((cp) => cp.periodKey));
  const rules = new Map(dataset.classificationRules.map((r) => [r.normalizedKeyword, r.lineType]));

  const batchId = createId('batch');
  const invoices: Invoice[] = [];
  const lines: InvoiceLine[] = [];
  let skippedDuplicateCount = 0;
  let skippedLockedCount = 0;
  let batchTotalAmount = D(0);
  let batchTotalTax = D(0);

  for (const rawRec of records) {
    const rec = enrichTaxInvoiceFromRawXml(rawRec);
    if (rec.type !== 'PURCHASE' || rec.gdtStatus === 'CANCELLED') continue;
    const uniqueKey = makeInvoiceUniqueKey(
      dataset.company.id,
      'PURCHASE',
      rec.partnerMst,
      rec.serialNo,
      rec.invoiceNo
    );
    if (existingKeys.has(uniqueKey)) {
      skippedDuplicateCount++;
      continue;
    }
    const periodKey = rec.invoiceDate ? rec.invoiceDate.slice(0, 7) : '';
    if (periodKey && lockedPeriods.has(periodKey)) {
      skippedLockedCount++;
      continue;
    }

    const summary = classifyTaxInvoiceSummary(rec, dataset, rules);
    const invoiceId = createId('inv');
    let invAmt = D(0);
    let invTax = D(0);

    summary.resolvedLines.forEach((item, idx) => {
      const src = item.line;
      const effectiveLineType: LineType =
        item.lineType === 'NOTE' ? 'NOTE' : item.lineType === 'SERVICE' ? 'SERVICE' : 'EXPENSE';
      const extractedRef = extractReferenceTag(src.itemName, dataset.company);

      invAmt = add(invAmt, src.amount);
      invTax = add(invTax, src.taxAmount);

      lines.push({
        id: createId('line'),
        companyId: dataset.company.id,
        invoiceId,
        batchId,
        lineIndex: idx + 1,
        rawItemCode: src.itemCode,
        rawItemName: src.itemName,
        rawUnit: src.unit,
        normalizedUnit: normalizeUnit(src.unit),
        quantity: src.quantity,
        unitPrice: src.unitPrice,
        amount: src.amount,
        taxRate: src.taxRate,
        taxAmount: src.taxAmount,
        nature: src.nature,
        lineType: effectiveLineType,
        natureEffect: item.natureEffect,
        referenceTag: extractedRef,
        productId: null,
      });
    });

    const roundedAmt = roundVND(invAmt);
    const roundedTax = roundVND(invTax);
    batchTotalAmount = add(batchTotalAmount, roundedAmt);
    batchTotalTax = add(batchTotalTax, roundedTax);

    invoices.push({
      id: invoiceId,
      companyId: dataset.company.id,
      batchId,
      type: 'PURCHASE',
      uniqueKey,
      templateCode: rec.templateCode || '1',
      serialNo: rec.serialNo,
      invoiceNo: rec.invoiceNo,
      invoiceDate: rec.invoiceDate,
      partnerName: getDisplayPartnerName(rec),
      partnerMst: rec.partnerMst,
      totalAmount: toStr(roundedAmt),
      totalTax: toStr(roundedTax),
      lineCount: summary.resolvedLines.length,
    });
    existingKeys.add(uniqueKey);
  }

  const batch: ImportBatch = {
    id: batchId,
    companyId: dataset.company.id,
    type: 'PURCHASE',
    fileName: `GhiNhan_ChiPhi_GDT_${new Date().toISOString().slice(0, 10)} (${invoices.length} HĐ)`,
    importedAt: new Date().toISOString(),
    invoiceCount: invoices.length,
    lineCount: lines.length,
    totalAmount: toStr(roundVND(batchTotalAmount)),
    totalTax: toStr(roundVND(batchTotalTax)),
    status: 'ACTIVE',
  };

  return { batch, invoices, lines, skippedDuplicateCount, skippedLockedCount };
}
