import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import {
  CompanyDataset,
  ImportPreviewResult,
  Invoice,
  InvoiceType,
  LineType,
  NatureEffect,
  ParsedInvoicePreview,
  ParsedLinePreview,
  TaxInvoiceGdtStatus,
  TaxInvoiceLineItem,
  TaxInvoiceRecord,
  TaxReconcileItem,
} from '../types/inventory';
import { add, D, isNeg, isPos, isZero, parseLocaleDecimal, roundVND, sub, toStr } from '../utils/decimal';
import { extractReferenceTag, suggestLineClassification } from '../utils/industryPresets';
import {
  createId,
  formatDisplayDate,
  makeInvoiceUniqueKey,
  normalizeMatchKey,
  normalizeSpaces,
  normalizeUnit,
} from '../utils/normalize';

function getFirstTagText(parent: Element | Document | null, tagNames: string[]): string {
  if (!parent) return '';
  for (const tag of tagNames) {
    const els = parent.getElementsByTagName(tag);
    if (els.length > 0) {
      const txt = els[0].textContent?.trim();
      if (txt) return txt;
    }
  }
  return '';
}

function getDirectChildElement(parent: Element | Document | null, tagNames: string[]): Element | null {
  if (!parent) return null;
  for (const tag of tagNames) {
    const els = parent.getElementsByTagName(tag);
    if (els.length > 0) return els[0];
  }
  return null;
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
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  return '';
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

  const dlHDon = getDirectChildElement(doc, ['DLHDon', 'HDon']) ?? doc.documentElement;
  const ttChung = getDirectChildElement(dlHDon, ['TTChung']);
  const ndHDon = getDirectChildElement(dlHDon, ['NDHDon']) ?? dlHDon;
  const nBan = getDirectChildElement(ndHDon, ['NBan']);
  const nMua = getDirectChildElement(ndHDon, ['NMua']);
  const tToan = getDirectChildElement(ndHDon, ['TToan']);

  const templateCode = getFirstTagText(ttChung, ['KHMSHDon', 'MSHDon']) || '1';
  const serialNo = getFirstTagText(ttChung, ['KHHDon']).toUpperCase();
  const invoiceNo = getFirstTagText(ttChung, ['SHDon']);
  const invoiceDate = parseXmlInvoiceDate(getFirstTagText(ttChung, ['NLap']));

  if (!invoiceNo && !serialNo) {
    throw new Error('File XML không chứa thẻ thông tin hóa đơn chuẩn Nghị định 123 (TTChung / SHDon).');
  }

  const sellerMst = getFirstTagText(nBan, ['MST']);
  const sellerName = normalizeSpaces(getFirstTagText(nBan, ['Ten']));
  const sellerAddress = normalizeSpaces(getFirstTagText(nBan, ['DChi'])) || undefined;

  const buyerMst = getFirstTagText(nMua, ['MST']);
  const buyerName = normalizeSpaces(
    getFirstTagText(nMua, ['Ten']) || getFirstTagText(nMua, ['HVTNMHang']) || 'Khách lẻ'
  );
  const buyerAddress = normalizeSpaces(getFirstTagText(nMua, ['DChi'])) || undefined;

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
  const partnerName = type === 'PURCHASE' ? sellerName : buyerName;

  // Detect replacement/adjustment info inside TTHDLQuan if present
  const tthdlQuan = getDirectChildElement(ttChung, ['TTHDLQuan']);
  const tchDon = Number(getFirstTagText(tthdlQuan, ['TCHDon']));
  let gdtStatus: TaxInvoiceGdtStatus = 'NEW';
  let gdtNote: string | undefined;
  if (tchDon === 1) {
    gdtStatus = 'REPLACEMENT';
    const refNo = getFirstTagText(tthdlQuan, ['SHDCLQuan']);
    const refSer = getFirstTagText(tthdlQuan, ['KHHDCLQuan']);
    gdtNote = refNo ? `Thay thế cho HĐ ${refSer}-${refNo}` : 'Hóa đơn thay thế';
  } else if (tchDon === 2) {
    gdtStatus = 'ADJUSTMENT';
    const refNo = getFirstTagText(tthdlQuan, ['SHDCLQuan']);
    const refSer = getFirstTagText(tthdlQuan, ['KHHDCLQuan']);
    gdtNote = refNo ? `Điều chỉnh cho HĐ ${refSer}-${refNo}` : 'Hóa đơn điều chỉnh';
  }

  // Parse itemized lines <DSHHDVu><HHDVu>
  const hhNodes = Array.from(ndHDon.getElementsByTagName('HHDVu'));
  const lines: TaxInvoiceLineItem[] = hhNodes.map((node, idx) => {
    const tchatCode = Number(getFirstTagText(node, ['TChat'])) || 1;
    const itemCode = normalizeSpaces(getFirstTagText(node, ['MHHDVu']));
    const itemName = normalizeSpaces(getFirstTagText(node, ['THHDVu', 'Ten']));
    const unit = normalizeSpaces(getFirstTagText(node, ['DVTinh']));
    const quantity = toDecStr(getFirstTagText(node, ['SLuong']));
    const unitPrice = toDecStr(getFirstTagText(node, ['DGia']));
    const amount = toDecStr(getFirstTagText(node, ['ThTien']));
    const taxRate = normalizeXmlTaxRate(getFirstTagText(node, ['TSuat']));

    // Check explicit TThue or TTKhac/TTin for line VAT
    let taxAmount = toDecStr(getFirstTagText(node, ['TThue']));
    if (D(taxAmount).isZero()) {
      const ttinNodes = Array.from(node.getElementsByTagName('TTin'));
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
    };
  });

  let totalAmount = toDecStr(getFirstTagText(tToan, ['TgTCThue']));
  let totalTax = toDecStr(getFirstTagText(tToan, ['TgTThue']));
  let totalPayment = toDecStr(getFirstTagText(tToan, ['TgTTTBSo']));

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

  const mccqt = getFirstTagText(doc, ['MCCQT']);

  return {
    id: createId('taxinv'),
    companyId,
    uniqueKey: makeInvoiceUniqueKey(companyId, type, partnerMst, serialNo, invoiceNo),
    type,
    source: 'XML_UPLOAD',
    templateCode,
    serialNo,
    invoiceNo,
    invoiceDate,
    sellerMst,
    sellerName,
    sellerAddress,
    buyerMst,
    buyerName,
    buyerAddress,
    partnerMst,
    partnerName,
    totalAmount,
    totalTax,
    totalPayment,
    gdtStatus,
    gdtInvoiceCode: mccqt || undefined,
    gdtNote,
    hasDetailLines: lines.length > 0,
    lines,
    rawXml: xmlText,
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

function forceTextCells(ws: XLSX.WorkSheet, colIndexes: number[], rowCount: number) {
  for (let r = 1; r <= rowCount; r++) {
    for (const c of colIndexes) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = ws[addr];
      if (cell) {
        cell.t = 's';
        cell.v = String(cell.v ?? '');
        cell.z = '@';
      }
    }
  }
}

/**
 * Export selected Tax Invoices to standard Excel (.xlsx) with BOTH "TongHop" and "Bangke" sheets,
 * preserving leading zeros on MST & Invoice No and matching our Bangke importer 100%.
 */
export function exportTaxInvoicesToBangkeExcel(
  records: TaxInvoiceRecord[],
  type: InvoiceType,
  filePrefix?: string
): void {
  const wb = XLSX.utils.book_new();

  // Sheet 1: TongHop (1 row per invoice)
  const tongHopRows: (string | number)[][] = [
    [
      'Ký hiệu mẫu',
      'Số seri',
      'Số',
      'Ngày',
      'Tên',
      'Mst',
      'Tiền chưa thuế',
      'Thuế GTGT',
      'Tổng thanh toán',
      'Trạng thái GDT',
    ],
  ];

  // Sheet 2: Bangke (1 row per line item — canonical headers)
  const bangkeRows: (string | number)[][] = [
    [
      'Ký hiệu mẫu',
      'Số seri',
      'Số',
      'Ngày',
      'Tên',
      'Mst',
      'Mã vt',
      'Tên vt',
      'Đvt',
      'Số lượng',
      'Giá',
      'Tiền',
      'Thuế suất',
      'Thuế',
      'Tính chất',
    ],
  ];

  let sumAmt = D(0);
  let sumTax = D(0);

  for (const inv of records) {
    const dispDate = inv.invoiceDate ? formatDisplayDate(inv.invoiceDate) : '';
    sumAmt = add(sumAmt, inv.totalAmount);
    sumTax = add(sumTax, inv.totalTax);

    tongHopRows.push([
      inv.templateCode || '1',
      inv.serialNo,
      inv.invoiceNo,
      dispDate,
      inv.partnerName,
      inv.partnerMst,
      Number(toStr(roundVND(inv.totalAmount))),
      Number(toStr(roundVND(inv.totalTax))),
      Number(toStr(roundVND(inv.totalPayment))),
      inv.gdtStatus,
    ]);

    if (inv.lines.length > 0) {
      for (const l of inv.lines) {
        bangkeRows.push([
          inv.templateCode || '1',
          inv.serialNo,
          inv.invoiceNo,
          dispDate,
          inv.partnerName,
          inv.partnerMst,
          l.itemCode,
          l.itemName,
          l.unit,
          Number(l.quantity),
          Number(l.unitPrice),
          Number(toStr(roundVND(l.amount))),
          l.taxRate,
          Number(toStr(roundVND(l.taxAmount))),
          l.nature,
        ]);
      }
    } else {
      // Fallback summary row if detail lines haven't been fetched yet
      bangkeRows.push([
        inv.templateCode || '1',
        inv.serialNo,
        inv.invoiceNo,
        dispDate,
        inv.partnerName,
        inv.partnerMst,
        '',
        `Hàng hóa theo HĐ ${inv.serialNo}-${inv.invoiceNo} (chưa tải chi tiết dòng)`,
        'Gói',
        1,
        Number(toStr(roundVND(inv.totalAmount))),
        Number(toStr(roundVND(inv.totalAmount))),
        '',
        Number(toStr(roundVND(inv.totalTax))),
        'Hàng hóa, dịch vụ',
      ]);
    }
  }

  // Append Tổng cộng row (our Bangke importer ignores it cleanly while accountants love seeing totals)
  bangkeRows.push([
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
    Number(toStr(roundVND(sumAmt))),
    '',
    Number(toStr(roundVND(sumTax))),
    '',
  ]);

  const wsTongHop = XLSX.utils.aoa_to_sheet(tongHopRows);
  forceTextCells(wsTongHop, [0, 1, 2, 3, 5], tongHopRows.length - 1);
  wsTongHop['!cols'] = [
    { wch: 12 },
    { wch: 12 },
    { wch: 12 },
    { wch: 12 },
    { wch: 36 },
    { wch: 16 },
    { wch: 16 },
    { wch: 14 },
    { wch: 16 },
    { wch: 16 },
  ];
  XLSX.utils.book_append_sheet(wb, wsTongHop, 'TongHop');

  const wsBangke = XLSX.utils.aoa_to_sheet(bangkeRows);
  forceTextCells(wsBangke, [0, 1, 2, 3, 5, 6, 12], bangkeRows.length - 1);
  wsBangke['!cols'] = [
    { wch: 12 },
    { wch: 11 },
    { wch: 11 },
    { wch: 12 },
    { wch: 34 },
    { wch: 15 },
    { wch: 12 },
    { wch: 38 },
    { wch: 10 },
    { wch: 10 },
    { wch: 14 },
    { wch: 16 },
    { wch: 10 },
    { wch: 14 },
    { wch: 18 },
  ];
  XLSX.utils.book_append_sheet(wb, wsBangke, 'Bangke');

  const stamp = new Date().toISOString().slice(0, 10);
  const typeTag = type === 'PURCHASE' ? 'MuaVao' : 'BanRa';
  const name = `${filePrefix || 'BangKe_GDT'}_${typeTag}_${stamp}.xlsx`;
  XLSX.writeFile(wb, name);
}

export function downloadSingleInvoiceXml(record: TaxInvoiceRecord): void {
  if (!record.rawXml) return;
  const blob = new Blob([record.rawXml], { type: 'application/xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeMst = record.sellerMst.replace(/[^A-Za-z0-9]/g, '') || 'MST';
  const safeSer = record.serialNo.replace(/[^A-Za-z0-9]/g, '') || 'SER';
  const safeNo = record.invoiceNo.replace(/[^A-Za-z0-9]/g, '') || '0';
  a.href = url;
  a.download = `${safeMst}_${safeSer}_${safeNo}.xml`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function downloadTaxInvoicesXmlZip(records: TaxInvoiceRecord[]): Promise<number> {
  const withXml = records.filter((r) => Boolean(r.rawXml));
  if (withXml.length === 0) return 0;

  const zip = new JSZip();
  const usedNames = new Set<string>();

  for (const r of withXml) {
    const safeMst = r.sellerMst.replace(/[^A-Za-z0-9]/g, '') || 'MST';
    const safeSer = r.serialNo.replace(/[^A-Za-z0-9]/g, '') || 'SER';
    const safeNo = r.invoiceNo.replace(/[^A-Za-z0-9]/g, '') || '0';
    let fileName = `${safeMst}_${safeSer}_${safeNo}.xml`;
    let dup = 2;
    while (usedNames.has(fileName)) {
      fileName = `${safeMst}_${safeSer}_${safeNo}_${dup++}.xml`;
    }
    usedNames.add(fileName);
    zip.file(fileName, r.rawXml!);
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `HoaDonGoc_XML_${stamp}.zip`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return withXml.length;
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

  for (const rec of records) {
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

      if (srcLine.tchatCode === 4) {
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
        partnerName: rec.partnerName,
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
      partnerName: rec.partnerName,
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
