import * as XLSX from 'xlsx';
import {
  CompanyDataset,
  ImportPreviewResult,
  IndustryType,
  InvoiceType,
  NatureEffect,
  ParsedInvoicePreview,
  ParsedLinePreview,
} from '../types/inventory';
import { add, D, isNeg, isPos, isZero, parseLocaleDecimal, toStr } from '../utils/decimal';
import { suggestLineClassification } from '../utils/industryPresets';
import {
  getPeriodKey,
  makeInvoiceUniqueKey,
  normalizeDisplayName,
  normalizeMatchKey,
  normalizeSpaces,
  normalizeUnit,
  parseVietnameseDate,
} from '../utils/normalize';

type CanonicalColKey =
  | 'templateCode'
  | 'serialNo'
  | 'invoiceNo'
  | 'invoiceDate'
  | 'partnerName'
  | 'partnerMst'
  | 'itemCode'
  | 'itemName'
  | 'unit'
  | 'quantity'
  | 'unitPrice'
  | 'amount'
  | 'taxRate'
  | 'taxAmount'
  | 'nature';

const COLUMN_ALIASES: Record<CanonicalColKey, string[]> = {
  templateCode: ['ky hieu mau', 'mau so', 'kh mau', 'ky hieu mau so', 'mau hoa don', 'ky hieu mau hd'],
  serialNo: ['so seri', 'seri', 'ky hieu', 'ky hieu hd', 'ky hieu hoa don'],
  invoiceNo: ['so', 'so hd', 'so hoa don', 'so chung tu'],
  invoiceDate: ['ngay', 'ngay hd', 'ngay hoa don', 'ngay lap', 'ngay chung tu'],
  partnerName: [
    'ten',
    'ten doi tac',
    'ten khach hang',
    'ten nha cung cap',
    'ten nguoi ban',
    'ten nguoi mua',
    'ten don vi',
    'khach hang',
    'nha cung cap',
  ],
  partnerMst: ['mst', 'ma so thue', 'mst nguoi ban', 'mst nguoi mua', 'mst doi tac'],
  itemCode: ['ma vt', 'ma hang', 'ma hh', 'ma vat tu', 'ma hang hoa', 'ma sp'],
  itemName: [
    'ten vt',
    'ten hang',
    'ten hh',
    'ten vat tu',
    'ten hang hoa',
    'ten hang hoa, dich vu',
    'ten hang hoa dich vu',
    'ten sp',
    'dien giai',
  ],
  unit: ['dvt', 'don vi tinh', 'don vi', 'dvtinh'],
  quantity: ['so luong', 'sl'],
  unitPrice: ['gia', 'don gia', 'gia ban', 'gia mua'],
  amount: [
    'tien',
    'thanh tien',
    'tien hang',
    'doanh so chua thue',
    'gia tri chua thue',
    'thanh tien chua thue',
    'doanh thu chua thue',
  ],
  taxRate: ['thue suat', 'ts', '% thue', 'thue suat gtgt', 'thue suat (%)'],
  taxAmount: ['thue', 'tien thue', 'thue gtgt', 'tien thue gtgt'],
  nature: ['tinh chat', 'tc', 'tinh chat hang hoa'],
};

const REQUIRED_COLUMNS: CanonicalColKey[] = ['invoiceNo', 'invoiceDate', 'itemName', 'amount'];

const ALL_COLUMN_LABELS: Record<CanonicalColKey, string> = {
  templateCode: 'Ký hiệu mẫu',
  serialNo: 'Số seri',
  invoiceNo: 'Số',
  invoiceDate: 'Ngày',
  partnerName: 'Tên',
  partnerMst: 'Mst',
  itemCode: 'Mã vt',
  itemName: 'Tên vt',
  unit: 'Đvt',
  quantity: 'Số lượng',
  unitPrice: 'Giá',
  amount: 'Tiền',
  taxRate: 'Thuế suất',
  taxAmount: 'Thuế',
  nature: 'Tính chất',
};

function readCellTextPreserveZero(sheet: XLSX.WorkSheet, rowIdx: number, colIdx: number): string {
  const addr = XLSX.utils.encode_cell({ r: rowIdx, c: colIdx });
  const cell = sheet[addr] as XLSX.CellObject | undefined;
  if (!cell) return '';
  if (cell.t === 's') {
    return normalizeSpaces(cell.v);
  }
  if (cell.t === 'n') {
    // Prefer formatted text `w` when Excel preserved leading zeros (e.g. format "0000000000")
    if (typeof cell.w === 'string' && cell.w.trim() !== '') {
      const w = normalizeSpaces(cell.w);
      // Avoid scientific notation if Excel formatted e.g. 3.1E+09
      if (!/[eE][+-]?\d+/.test(w)) {
        return w;
      }
    }
    return normalizeSpaces(Math.trunc(Number(cell.v)).toString());
  }
  return normalizeSpaces(cell.w ?? cell.v ?? '');
}

function readCellRawNumeric(sheet: XLSX.WorkSheet, rowIdx: number, colIdx: number): { value: string; valid: boolean } {
  const addr = XLSX.utils.encode_cell({ r: rowIdx, c: colIdx });
  const cell = sheet[addr] as XLSX.CellObject | undefined;
  if (!cell) return { value: '0', valid: true };
  if (cell.t === 'n' && typeof cell.v === 'number') {
    return parseLocaleDecimal(cell.v);
  }
  return parseLocaleDecimal(cell.v ?? cell.w ?? '');
}

function readCellDate(sheet: XLSX.WorkSheet, rowIdx: number, colIdx: number): string | null {
  const addr = XLSX.utils.encode_cell({ r: rowIdx, c: colIdx });
  const cell = sheet[addr] as XLSX.CellObject | undefined;
  if (!cell) return null;
  if (cell.t === 's') {
    return parseVietnameseDate(cell.v);
  }
  if (cell.t === 'n') {
    // Try Excel serial number first; also check formatted text `w` if serial parse fails
    const fromSerial = parseVietnameseDate(cell.v);
    if (fromSerial) return fromSerial;
    if (cell.w) return parseVietnameseDate(cell.w);
  }
  if (cell.t === 'd') {
    return parseVietnameseDate(cell.v);
  }
  return parseVietnameseDate(cell.w ?? cell.v);
}

function detectHeaderRow(
  sheet: XLSX.WorkSheet,
  maxRow: number,
  maxCol: number
): { rowIdx: number; colMap: Partial<Record<CanonicalColKey, number>>; mappedHeaders: Record<string, string> } | null {
  let bestRow = -1;
  let bestScore = 0;
  let bestColMap: Partial<Record<CanonicalColKey, number>> = {};
  let bestHeaders: Record<string, string> = {};

  const scanLimit = Math.min(maxRow, 30);

  for (let r = 0; r <= scanLimit; r++) {
    const rowCells: { col: number; raw: string; norm: string }[] = [];
    for (let c = 0; c <= maxCol; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = sheet[addr] as XLSX.CellObject | undefined;
      if (!cell) continue;
      const raw = normalizeSpaces(cell.w ?? cell.v ?? '');
      if (!raw) continue;
      rowCells.push({ col: c, raw, norm: normalizeMatchKey(raw) });
    }
    if (rowCells.length < 4) continue;

    const colMap: Partial<Record<CanonicalColKey, number>> = {};
    const mappedHeaders: Record<string, string> = {};
    const usedCols = new Set<number>();

    // Pass 1: exact normalized matches (prevents "ten" matching "ten vt" or "so" matching "so luong")
    (Object.keys(COLUMN_ALIASES) as CanonicalColKey[]).forEach((key) => {
      const aliases = COLUMN_ALIASES[key];
      for (const cellInfo of rowCells) {
        if (usedCols.has(cellInfo.col)) continue;
        if (aliases.includes(cellInfo.norm)) {
          colMap[key] = cellInfo.col;
          mappedHeaders[ALL_COLUMN_LABELS[key]] = cellInfo.raw;
          usedCols.add(cellInfo.col);
          break;
        }
      }
    });

    // Pass 2: safe startsWith / contains matches for remaining unmapped columns (longer aliases only)
    (Object.keys(COLUMN_ALIASES) as CanonicalColKey[]).forEach((key) => {
      if (colMap[key] !== undefined) return;
      const aliases = COLUMN_ALIASES[key].filter((a) => a.length >= 4);
      for (const cellInfo of rowCells) {
        if (usedCols.has(cellInfo.col)) continue;
        if (aliases.some((a) => cellInfo.norm.includes(a))) {
          colMap[key] = cellInfo.col;
          mappedHeaders[ALL_COLUMN_LABELS[key]] = cellInfo.raw;
          usedCols.add(cellInfo.col);
          break;
        }
      }
    });

    const matchCount = Object.keys(colMap).length;
    if (matchCount > bestScore) {
      bestScore = matchCount;
      bestRow = r;
      bestColMap = colMap;
      bestHeaders = mappedHeaders;
    }
  }

  if (bestRow === -1 || bestScore < 4) return null;
  return { rowIdx: bestRow, colMap: bestColMap, mappedHeaders: bestHeaders };
}

function isTotalOrSummaryRow(values: string[]): boolean {
  const joined = normalizeMatchKey(values.join(' '));
  if (!joined) return false;
  return (
    /^(tong cong|tong so|cong cong|tong gia tri|tong doanh so|tong tien|cong trang|subtotal|grand total)\b/.test(
      joined
    ) ||
    values.some((v) => {
      const k = normalizeMatchKey(v);
      return (
        k === 'tong cong' ||
        k === 'tong' ||
        k === 'cong' ||
        k.startsWith('tong cong') ||
        k.startsWith('cong:') ||
        k.startsWith('tong:')
      );
    })
  );
}

function detectNatureEffect(nature: string, quantity: string, unitPrice: string, amount: string): NatureEffect {
  const norm = normalizeMatchKey(nature);
  if (norm.includes('khuyen mai') || norm.includes('khuyen mai') || norm === 'km' || norm === '2') {
    return 'PROMO';
  }
  if (norm.includes('chiet khau') || norm.includes('cktm') || norm === '3') {
    return 'DISCOUNT';
  }
  // Heuristic fallback when nature column is blank:
  // Negative amount with zero qty => commercial discount
  if (isNeg(amount) && isZero(quantity)) {
    return 'DISCOUNT';
  }
  // Positive qty with zero unit price and zero amount => promotion
  if (isPos(quantity) && isZero(unitPrice) && isZero(amount)) {
    return 'PROMO';
  }
  return 'NORMAL';
}

export async function parseBangkeExcel(
  file: File,
  type: InvoiceType,
  dataset: CompanyDataset
): Promise<ImportPreviewResult> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, {
    type: 'array',
    cellText: true,
    cellNF: true,
    cellDates: false,
  });

  // Strictly select ONLY sheet "Bangke" (ignore other summary/duplicate sheets)
  const bangkeSheetName = workbook.SheetNames.find(
    (name) => normalizeMatchKey(name).replace(/\s+/g, '') === 'bangke'
  );

  if (!bangkeSheetName) {
    return {
      fileName: file.name,
      sheetName: '',
      type,
      headerRowNumber: 0,
      mappedColumns: {},
      missingOptionalColumns: [],
      missingRequiredColumns: [],
      fatalError: `Không tìm thấy sheet "Bangke" trong file (file hiện có các sheet: ${workbook.SheetNames.join(
        ', '
      )}). Để tránh cộng trùng dữ liệu giữa nhiều sheet, hệ thống chỉ đọc duy nhất sheet "Bangke".`,
      skippedTotalRows: 0,
      invoices: [],
      lines: [],
      summary: {
        totalInvoices: 0,
        validInvoices: 0,
        duplicateInvoices: 0,
        lockedPeriodInvoices: 0,
        errorInvoices: 0,
        totalLines: 0,
        errorLines: 0,
        validAmount: '0',
        validTax: '0',
        allAmount: '0',
        allTax: '0',
      },
    };
  }

  const sheet = workbook.Sheets[bangkeSheetName];
  const ref = sheet['!ref'];
  if (!ref) {
    return {
      fileName: file.name,
      sheetName: bangkeSheetName,
      type,
      headerRowNumber: 0,
      mappedColumns: {},
      missingOptionalColumns: [],
      missingRequiredColumns: [],
      fatalError: `Sheet "${bangkeSheetName}" không có dữ liệu.`,
      skippedTotalRows: 0,
      invoices: [],
      lines: [],
      summary: {
        totalInvoices: 0,
        validInvoices: 0,
        duplicateInvoices: 0,
        lockedPeriodInvoices: 0,
        errorInvoices: 0,
        totalLines: 0,
        errorLines: 0,
        validAmount: '0',
        validTax: '0',
        allAmount: '0',
        allTax: '0',
      },
    };
  }

  const range = XLSX.utils.decode_range(ref);
  const headerInfo = detectHeaderRow(sheet, range.e.r, range.e.c);
  if (!headerInfo) {
    return {
      fileName: file.name,
      sheetName: bangkeSheetName,
      type,
      headerRowNumber: 0,
      mappedColumns: {},
      missingOptionalColumns: [],
      missingRequiredColumns: REQUIRED_COLUMNS.map((k) => ALL_COLUMN_LABELS[k]),
      fatalError: `Không nhận diện được dòng tiêu đề bảng kê trong sheet "${bangkeSheetName}". Vui lòng kiểm tra các cột như Số, Ngày, Mst, Tên vt, Tiền, Thuế.`,
      skippedTotalRows: 0,
      invoices: [],
      lines: [],
      summary: {
        totalInvoices: 0,
        validInvoices: 0,
        duplicateInvoices: 0,
        lockedPeriodInvoices: 0,
        errorInvoices: 0,
        totalLines: 0,
        errorLines: 0,
        validAmount: '0',
        validTax: '0',
        allAmount: '0',
        allTax: '0',
      },
    };
  }

  const { rowIdx: headerRowIdx, colMap, mappedHeaders } = headerInfo;
  const missingRequiredColumns = REQUIRED_COLUMNS.filter((k) => colMap[k] === undefined).map(
    (k) => ALL_COLUMN_LABELS[k]
  );
  const missingOptionalColumns = (Object.keys(ALL_COLUMN_LABELS) as CanonicalColKey[])
    .filter((k) => !REQUIRED_COLUMNS.includes(k) && colMap[k] === undefined)
    .map((k) => ALL_COLUMN_LABELS[k]);

  if (missingRequiredColumns.length > 0) {
    return {
      fileName: file.name,
      sheetName: bangkeSheetName,
      type,
      headerRowNumber: headerRowIdx + 1,
      mappedColumns: mappedHeaders,
      missingOptionalColumns,
      missingRequiredColumns,
      fatalError: `Thiếu cột bắt buộc trong sheet "${bangkeSheetName}": ${missingRequiredColumns.join(', ')}.`,
      skippedTotalRows: 0,
      invoices: [],
      lines: [],
      summary: {
        totalInvoices: 0,
        validInvoices: 0,
        duplicateInvoices: 0,
        lockedPeriodInvoices: 0,
        errorInvoices: 0,
        totalLines: 0,
        errorLines: 0,
        validAmount: '0',
        validTax: '0',
        allAmount: '0',
        allTax: '0',
      },
    };
  }

  // Build lookups from existing dataset
  const existingInvoiceKeys = new Set(dataset.invoices.map((i) => i.uniqueKey));
  const lockedPeriodKeys = new Set(dataset.closedPeriods.map((cp) => cp.periodKey));
  const savedRulesMap = new Map(
    dataset.classificationRules.map((r) => [r.normalizedKeyword, r.lineType])
  );
  const productByCode = new Map(
    dataset.products.map((p) => [normalizeMatchKey(p.code), p.id])
  );
  const productByNormName = new Map(
    dataset.products.map((p) => [p.normalizedName, p.id])
  );
  const productByAlias = new Map(
    dataset.productAliases.map((a) => [a.normalizedAlias, a.productId])
  );

  const lines: ParsedLinePreview[] = [];
  let skippedTotalRows = 0;

  // Carry-forward context if an invoice spans multiple rows with blank header cells
  let lastInvoiceHeader: {
    templateCode: string;
    serialNo: string;
    invoiceNo: string;
    invoiceDate: string;
    partnerName: string;
    partnerMst: string;
  } | null = null;

  const lineIndexCounterByInvoice = new Map<string, number>();

  for (let r = headerRowIdx + 1; r <= range.e.r; r++) {
    const rawValuesForTotalCheck: string[] = [];
    for (let c = range.s.c; c <= Math.min(range.e.c, 16); c++) {
      const txt = readCellTextPreserveZero(sheet, r, c);
      if (txt) rawValuesForTotalCheck.push(txt);
    }

    if (rawValuesForTotalCheck.length === 0) continue;

    if (isTotalOrSummaryRow(rawValuesForTotalCheck)) {
      skippedTotalRows++;
      continue;
    }

    const templateCode =
      colMap.templateCode !== undefined ? readCellTextPreserveZero(sheet, r, colMap.templateCode) : '';
    const serialNo =
      colMap.serialNo !== undefined ? readCellTextPreserveZero(sheet, r, colMap.serialNo) : '';
    const invoiceNo =
      colMap.invoiceNo !== undefined ? readCellTextPreserveZero(sheet, r, colMap.invoiceNo) : '';
    const parsedDate =
      colMap.invoiceDate !== undefined ? readCellDate(sheet, r, colMap.invoiceDate) : null;
    const partnerName =
      colMap.partnerName !== undefined ? readCellTextPreserveZero(sheet, r, colMap.partnerName) : '';
    const partnerMst =
      colMap.partnerMst !== undefined ? readCellTextPreserveZero(sheet, r, colMap.partnerMst) : '';

    const rawItemCode =
      colMap.itemCode !== undefined ? readCellTextPreserveZero(sheet, r, colMap.itemCode) : '';
    const rawItemName =
      colMap.itemName !== undefined ? normalizeDisplayName(readCellTextPreserveZero(sheet, r, colMap.itemName)) : '';
    const rawUnit =
      colMap.unit !== undefined ? readCellTextPreserveZero(sheet, r, colMap.unit) : '';
    const normalizedUnit = normalizeUnit(rawUnit);

    const qtyRes =
      colMap.quantity !== undefined ? readCellRawNumeric(sheet, r, colMap.quantity) : { value: '0', valid: true };
    const priceRes =
      colMap.unitPrice !== undefined ? readCellRawNumeric(sheet, r, colMap.unitPrice) : { value: '0', valid: true };
    const amtRes =
      colMap.amount !== undefined ? readCellRawNumeric(sheet, r, colMap.amount) : { value: '0', valid: true };
    const taxRate =
      colMap.taxRate !== undefined ? readCellTextPreserveZero(sheet, r, colMap.taxRate) : '';
    const taxRes =
      colMap.taxAmount !== undefined ? readCellRawNumeric(sheet, r, colMap.taxAmount) : { value: '0', valid: true };
    const nature =
      colMap.nature !== undefined ? readCellTextPreserveZero(sheet, r, colMap.nature) : '';

    // Skip stray footer/signature rows with no invoiceNo and no itemName
    if (!invoiceNo && !rawItemName && isZero(amtRes.value) && isZero(taxRes.value)) {
      continue;
    }

    // Carry forward invoice info ONLY if invoiceNo/serial/mst are all blank and we have an item row
    let effTemplate = templateCode;
    let effSerial = serialNo;
    let effInvoiceNo = invoiceNo;
    let effDate = parsedDate;
    let effPartnerName = partnerName;
    let effPartnerMst = partnerMst;

    if (!effInvoiceNo && !effSerial && !effPartnerMst && lastInvoiceHeader && rawItemName) {
      effTemplate = lastInvoiceHeader.templateCode;
      effSerial = lastInvoiceHeader.serialNo;
      effInvoiceNo = lastInvoiceHeader.invoiceNo;
      effDate = lastInvoiceHeader.invoiceDate;
      effPartnerName = lastInvoiceHeader.partnerName;
      effPartnerMst = lastInvoiceHeader.partnerMst;
    } else if (effInvoiceNo) {
      lastInvoiceHeader = {
        templateCode: effTemplate,
        serialNo: effSerial,
        invoiceNo: effInvoiceNo,
        invoiceDate: effDate ?? '',
        partnerName: effPartnerName,
        partnerMst: effPartnerMst,
      };
    }

    const errors: string[] = [];
    const warnings: string[] = [];

    if (!effInvoiceNo) errors.push('Thiếu số hóa đơn');
    if (!effDate) errors.push('Ngày hóa đơn không hợp lệ (cần dd/mm/yyyy)');
    if (!qtyRes.valid) errors.push('Số lượng không hợp lệ');
    if (!priceRes.valid) errors.push('Đơn giá không hợp lệ');
    if (!amtRes.valid) errors.push('Tiền hàng không hợp lệ');
    if (!taxRes.valid) errors.push('Tiền thuế không hợp lệ');

    if (!effPartnerMst) {
      warnings.push('Không có MST đối tác (vẫn dùng tên/số HĐ để nhận diện)');
    }

    const invoiceKey = makeInvoiceUniqueKey(
      dataset.company.id,
      type,
      effPartnerMst || normalizeMatchKey(effPartnerName),
      effSerial,
      effInvoiceNo
    );

    const isDuplicateInvoice = Boolean(effInvoiceNo && existingInvoiceKeys.has(invoiceKey));
    if (isDuplicateInvoice) {
      warnings.push('Hóa đơn đã tồn tại trong sổ (chống nhập trùng)');
    }

    const periodKey = effDate ? getPeriodKey(effDate) : '';
    const isLockedPeriod = Boolean(periodKey && lockedPeriodKeys.has(periodKey));
    if (isLockedPeriod) {
      errors.push(`Kỳ ${periodKey} đã khóa sổ — không thể nhập thêm chứng từ`);
    }

    const lineIdx = lineIndexCounterByInvoice.get(invoiceKey) ?? 0;
    lineIndexCounterByInvoice.set(invoiceKey, lineIdx + 1);

    const natureEffect = detectNatureEffect(nature, qtyRes.value, priceRes.value, amtRes.value);
    const suggestion = suggestLineClassification({
      itemName: rawItemName,
      nature,
      quantity: qtyRes.value,
      amount: amtRes.value,
      company: dataset.company,
      savedRulesMap,
    });

    // Match product strictly by exact code, exact normalized name, or saved alias (NEVER auto-merge fuzzy matches!)
    let matchedProductId: string | null = null;
    let matchedBy: ParsedLinePreview['matchedBy'] = 'NONE';

    if (suggestion.lineType === 'INVENTORY' && rawItemName) {
      const codeKey = normalizeMatchKey(rawItemCode);
      const nameKey = normalizeMatchKey(rawItemName);
      if (codeKey && productByCode.has(codeKey)) {
        matchedProductId = productByCode.get(codeKey)!;
        matchedBy = 'CODE';
      } else if (productByNormName.has(nameKey)) {
        matchedProductId = productByNormName.get(nameKey)!;
        matchedBy = 'NAME';
      } else if (productByAlias.has(nameKey)) {
        matchedProductId = productByAlias.get(nameKey)!;
        matchedBy = 'ALIAS';
      } else {
        matchedBy = 'NEW';
      }
    }

    lines.push({
      rowNumber: r + 1,
      invoiceKey,
      templateCode: effTemplate,
      serialNo: effSerial,
      invoiceNo: effInvoiceNo,
      invoiceDate: effDate ?? '',
      partnerName: effPartnerName,
      partnerMst: effPartnerMst,
      rawItemCode,
      rawItemName: rawItemName || '(Dòng không có tên hàng)',
      rawUnit,
      normalizedUnit,
      quantity: qtyRes.value,
      unitPrice: priceRes.value,
      amount: amtRes.value,
      taxRate,
      taxAmount: taxRes.value,
      nature,
      natureEffect,
      suggestedLineType: suggestion.lineType,
      lineType: suggestion.lineType,
      suggestionSource: suggestion.source,
      rememberRule: false,
      referenceTag: suggestion.extractedRef,
      extractedRefOnRow: suggestion.extractedRef,
      matchedProductId,
      matchedBy,
      errors,
      warnings,
      isDuplicateInvoice,
      isLockedPeriod,
      lineIndexInInvoice: lineIdx,
    });
  }

  // Propagate referenceTag (e.g. Biển số xe / Công trình) from NOTE/header rows to subsequent lines in the SAME invoice
  const currentRefByInvoice = new Map<string, string>();
  for (const line of lines) {
    if (line.extractedRefOnRow) {
      currentRefByInvoice.set(line.invoiceKey, line.extractedRefOnRow);
      line.referenceTag = line.extractedRefOnRow;
    } else if (currentRefByInvoice.has(line.invoiceKey)) {
      line.referenceTag = currentRefByInvoice.get(line.invoiceKey)!;
    }
  }

  return recomputePreviewSummary({
    fileName: file.name,
    sheetName: bangkeSheetName,
    type,
    headerRowNumber: headerRowIdx + 1,
    mappedColumns: mappedHeaders,
    missingOptionalColumns,
    missingRequiredColumns,
    skippedTotalRows,
    invoices: [],
    lines,
    summary: {
      totalInvoices: 0,
      validInvoices: 0,
      duplicateInvoices: 0,
      lockedPeriodInvoices: 0,
      errorInvoices: 0,
      totalLines: lines.length,
      errorLines: 0,
      validAmount: '0',
      validTax: '0',
      allAmount: '0',
      allTax: '0',
    },
  });
}

export function recomputePreviewSummary(preview: ImportPreviewResult): ImportPreviewResult {
  const invoiceMap = new Map<string, ParsedInvoicePreview>();

  let allAmount = D(0);
  let allTax = D(0);
  let errorLines = 0;

  for (const line of preview.lines) {
    allAmount = add(allAmount, line.amount);
    allTax = add(allTax, line.taxAmount);
    if (line.errors.length > 0) errorLines++;

    const existing = invoiceMap.get(line.invoiceKey);
    if (!existing) {
      invoiceMap.set(line.invoiceKey, {
        uniqueKey: line.invoiceKey,
        templateCode: line.templateCode,
        serialNo: line.serialNo,
        invoiceNo: line.invoiceNo,
        invoiceDate: line.invoiceDate,
        partnerName: line.partnerName,
        partnerMst: line.partnerMst,
        totalAmount: line.amount,
        totalTax: line.taxAmount,
        lineCount: 1,
        isDuplicate: line.isDuplicateInvoice,
        duplicateReason: line.isDuplicateInvoice ? 'Trùng MST + Số seri + Số hóa đơn đã nhập' : undefined,
        isLockedPeriod: line.isLockedPeriod,
        hasErrors: line.errors.length > 0,
        errors: [...line.errors],
      });
    } else {
      existing.totalAmount = toStr(add(existing.totalAmount, line.amount));
      existing.totalTax = toStr(add(existing.totalTax, line.taxAmount));
      existing.lineCount += 1;
      if (line.errors.length > 0) {
        existing.hasErrors = true;
        for (const err of line.errors) {
          if (!existing.errors.includes(err)) existing.errors.push(err);
        }
      }
      if (line.isLockedPeriod) existing.isLockedPeriod = true;
    }
  }

  const invoices = Array.from(invoiceMap.values());
  let validInvoices = 0;
  let duplicateInvoices = 0;
  let lockedPeriodInvoices = 0;
  let errorInvoices = 0;
  let validAmount = D(0);
  let validTax = D(0);

  for (const inv of invoices) {
    if (inv.isDuplicate) {
      duplicateInvoices++;
    } else if (inv.isLockedPeriod) {
      lockedPeriodInvoices++;
    } else if (inv.hasErrors) {
      errorInvoices++;
    } else {
      validInvoices++;
      validAmount = add(validAmount, inv.totalAmount);
      validTax = add(validTax, inv.totalTax);
    }
  }

  return {
    ...preview,
    invoices,
    summary: {
      totalInvoices: invoices.length,
      validInvoices,
      duplicateInvoices,
      lockedPeriodInvoices,
      errorInvoices,
      totalLines: preview.lines.length,
      errorLines,
      validAmount: toStr(validAmount),
      validTax: toStr(validTax),
      allAmount: toStr(allAmount),
      allTax: toStr(allTax),
    },
  };
}

/**
 * Parse Opening Balance Excel file (.xls/.xlsx)
 */
export interface OpeningBalanceRowPreview {
  rowNumber: number;
  code: string;
  name: string;
  unit: string;
  quantity: string;
  totalValue: string;
  effectiveDate: string;
  note: string;
  errors: string[];
}

export async function parseOpeningBalanceExcel(
  file: File,
  defaultDate: string
): Promise<{ rows: OpeningBalanceRowPreview[]; fatalError?: string }> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array', cellText: true, cellDates: false });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  if (!sheet || !sheet['!ref']) {
    return { rows: [], fatalError: 'File không có dữ liệu.' };
  }

  const range = XLSX.utils.decode_range(sheet['!ref']);
  let headerRow = -1;
  const cols: Record<string, number> = {};

  for (let r = 0; r <= Math.min(range.e.r, 15); r++) {
    const found: Record<string, number> = {};
    for (let c = 0; c <= range.e.c; c++) {
      const txt = normalizeMatchKey(readCellTextPreserveZero(sheet, r, c));
      if (!txt) continue;
      if (['ma hang', 'ma vt', 'ma', 'ma hh'].includes(txt)) found.code = c;
      else if (['ten hang', 'ten vt', 'ten', 'ten hang hoa', 'ten vat tu'].includes(txt)) found.name = c;
      else if (['dvt', 'don vi tinh', 'don vi'].includes(txt)) found.unit = c;
      else if (['so luong', 'sl', 'ton dau', 'sl ton dau'].includes(txt)) found.quantity = c;
      else if (['gia tri', 'thanh tien', 'tien', 'gia tri ton dau'].includes(txt)) found.totalValue = c;
      else if (['ngay', 'ngay ton dau'].includes(txt)) found.date = c;
      else if (['ghi chu', 'dien giai'].includes(txt)) found.note = c;
    }
    if (found.name !== undefined && found.quantity !== undefined) {
      headerRow = r;
      Object.assign(cols, found);
      break;
    }
  }

  if (headerRow === -1) {
    return {
      rows: [],
      fatalError: 'Không tìm thấy dòng tiêu đề (cần ít nhất cột "Tên hàng" và "Số lượng"). Hãy tải file mẫu tồn đầu kỳ để tham khảo.',
    };
  }

  const rows: OpeningBalanceRowPreview[] = [];
  for (let r = headerRow + 1; r <= range.e.r; r++) {
    const name = normalizeDisplayName(readCellTextPreserveZero(sheet, r, cols.name));
    const code = cols.code !== undefined ? readCellTextPreserveZero(sheet, r, cols.code) : '';
    if (!name && !code) continue;
    if (isTotalOrSummaryRow([name, code])) continue;

    const unit = cols.unit !== undefined ? normalizeUnit(readCellTextPreserveZero(sheet, r, cols.unit)) : 'Cái';
    const qtyRes = readCellRawNumeric(sheet, r, cols.quantity);
    const valRes =
      cols.totalValue !== undefined ? readCellRawNumeric(sheet, r, cols.totalValue) : { value: '0', valid: true };
    const dateVal =
      cols.date !== undefined ? readCellDate(sheet, r, cols.date) ?? defaultDate : defaultDate;
    const note = cols.note !== undefined ? readCellTextPreserveZero(sheet, r, cols.note) : '';

    const errors: string[] = [];
    if (!name) errors.push('Thiếu tên hàng');
    if (!qtyRes.valid || isNeg(qtyRes.value)) errors.push('Số lượng tồn đầu không hợp lệ');
    if (!valRes.valid || isNeg(valRes.value)) errors.push('Giá trị tồn đầu không hợp lệ');

    rows.push({
      rowNumber: r + 1,
      code,
      name,
      unit: unit || 'Cái',
      quantity: qtyRes.value,
      totalValue: valRes.value,
      effectiveDate: dateVal,
      note,
      errors,
    });
  }

  return { rows };
}

/**
 * Generic Excel exporter for all reports
 */
export function exportTableToExcel(params: {
  fileName: string;
  sheetName: string;
  title?: string;
  subtitle?: string;
  headers: string[];
  rows: (string | number)[][];
  totalsRow?: (string | number)[];
}): void {
  const aoa: (string | number)[][] = [];
  if (params.title) aoa.push([params.title]);
  if (params.subtitle) aoa.push([params.subtitle]);
  if (params.title || params.subtitle) aoa.push([]);
  aoa.push(params.headers);
  for (const r of params.rows) {
    aoa.push(r);
  }
  if (params.totalsRow) {
    aoa.push(params.totalsRow);
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  // Set clean column widths
  ws['!cols'] = params.headers.map((h, i) => {
    let maxLen = h.length + 4;
    for (const r of params.rows.slice(0, 200)) {
      const cellStr = String(r[i] ?? '');
      if (cellStr.length + 2 > maxLen) maxLen = cellStr.length + 2;
    }
    return { wch: Math.min(Math.max(maxLen, 12), 45) };
  });

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, params.sheetName.slice(0, 31));
  XLSX.writeFile(wb, params.fileName.endsWith('.xlsx') ? params.fileName : `${params.fileName}.xlsx`);
}

/**
 * Download realistic sample Bangke .xlsx file (with BOTH "TongHop" and "Bangke" sheets to verify single-sheet reading!)
 */
export function downloadSampleBangkeExcel(industry: IndustryType, type: InvoiceType): void {
  const headers = [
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
  ];

  let rows: (string | number)[][] = [];

  if (industry === 'AUTO') {
    if (type === 'PURCHASE') {
      rows = [
        ['1', 'C26TAA', '0000101', '02/03/2026', 'Công ty CP Phụ Tùng Ô Tô Miền Nam', '0312456789', '', 'Máy phát điện Innova 12V', 'cái', 5, 2450000, 12250000, '8%', 980000, 'Hàng hóa, dịch vụ'],
        ['1', 'C26TAA', '0000101', '02/03/2026', 'Công ty CP Phụ Tùng Ô Tô Miền Nam', '0312456789', '', 'Bình ắc quy GS 12V-60Ah', 'Bình', 10, 1380000, 13800000, '8%', 1104000, 'Hàng hóa, dịch vụ'],
        ['1', 'C26TAA', '0000101', '02/03/2026', 'Công ty CP Phụ Tùng Ô Tô Miền Nam', '0312456789', '', 'Bóng đèn pha H4 Philips', 'Hộp', 4, 850000, 3400000, '8%', 272000, 'Hàng hóa, dịch vụ'],
        ['1', 'C26TAA', '0000101', '02/03/2026', 'Công ty CP Phụ Tùng Ô Tô Miền Nam', '0312456789', '', 'Chiết khấu thương mại đơn hàng', '', 0, 0, -450000, '8%', -36000, 'Chiết khấu thương mại'],
        ['1', 'C26TDK', '0000248', '05/03/2026', 'Công ty TNHH Điện Ô Tô Nhật Việt', '0108765432', '', 'Củ đề Toyota Vios', 'Cái', 6, 1850000, 11100000, '8%', 888000, 'Hàng hóa, dịch vụ'],
        ['1', 'C26TDK', '0000248', '05/03/2026', 'Công ty TNHH Điện Ô Tô Nhật Việt', '0108765432', '', 'Cầu chì lá 15A (tặng kèm)', 'Cái', 50, 0, 0, '8%', 0, 'Khuyến mãi'],
        ['1', 'C26TDK', '0000248', '05/03/2026', 'Công ty TNHH Điện Ô Tô Nhật Việt', '0108765432', '', 'Băng keo điện 3M (dùng xưởng)', 'Cuộn', 20, 18000, 360000, '8%', 28800, 'Hàng hóa, dịch vụ'],
        ['1', 'C26TAA', '0000155', '12/03/2026', 'Công ty CP Phụ Tùng Ô Tô Miền Nam', '0312456789', '', 'Máy phát Innova 12V', 'Cái', 3, 2500000, 7500000, '8%', 600000, 'Hàng hóa, dịch vụ'],
        ['', '', '', '', 'Tổng cộng', '', '', '', '', '', '', 47960000, '', 3836800, ''],
      ];
    } else {
      rows = [
        ['1', 'C26TKT', '0000011', '06/03/2026', 'Công ty TNHH Vận Tải Hoàng Long', '0309887766', '', 'Biển số xe 51G-456.78', '', 0, 0, 0, '', 0, 'Ghi chú'],
        ['1', 'C26TKT', '0000011', '06/03/2026', 'Công ty TNHH Vận Tải Hoàng Long', '0309887766', '', 'Máy phát điện Innova 12V', 'Cái', 1, 3200000, 3200000, '8%', 256000, 'Hàng hóa, dịch vụ'],
        ['1', 'C26TKT', '0000011', '06/03/2026', 'Công ty TNHH Vận Tải Hoàng Long', '0309887766', '', 'Bình ắc quy GS 12V-60Ah', 'Bình', 1, 1750000, 1750000, '8%', 140000, 'Hàng hóa, dịch vụ'],
        ['1', 'C26TKT', '0000011', '06/03/2026', 'Công ty TNHH Vận Tải Hoàng Long', '0309887766', '', 'Công thợ tháo lắp kiểm tra hệ thống điện', 'Lần', 1, 450000, 450000, '8%', 36000, 'Hàng hóa, dịch vụ'],
        ['1', 'C26TKT', '0000012', '10/03/2026', 'Doanh nghiệp Tư Nhân Minh Phát', '0315223344', '', 'Biển số xe 50H-889.12', '', 0, 0, 0, '', 0, 'Ghi chú'],
        ['1', 'C26TKT', '0000012', '10/03/2026', 'Doanh nghiệp Tư Nhân Minh Phát', '0315223344', '', 'Củ đề Toyota Vios', 'Cái', 1, 2400000, 2400000, '8%', 192000, 'Hàng hóa, dịch vụ'],
        ['1', 'C26TKT', '0000012', '10/03/2026', 'Doanh nghiệp Tư Nhân Minh Phát', '0315223344', '', 'Bóng đèn pha H4 Philips', 'Cái', 2, 120000, 240000, '8%', 19200, 'Hàng hóa, dịch vụ'],
        ['1', 'C26TKT', '0000012', '10/03/2026', 'Doanh nghiệp Tư Nhân Minh Phát', '0315223344', '', 'Bóng đèn pha H4 Philips', 'Cái', 2, 120000, 240000, '8%', 19200, 'Hàng hóa, dịch vụ'],
        ['1', 'C26TKT', '0000012', '10/03/2026', 'Doanh nghiệp Tư Nhân Minh Phát', '0315223344', '', 'Công thợ sửa chữa điện đề', 'Lần', 1, 350000, 350000, '8%', 28000, 'Hàng hóa, dịch vụ'],
        ['', '', '', '', 'Tổng cộng', '', '', '', '', '', '', 8630000, '', 690400, ''],
      ];
    }
  } else {
    if (type === 'PURCHASE') {
      rows = [
        ['1', 'C26TMB', '0000301', '03/03/2026', 'Công ty CP Vật Tư Thương Mại An Phú', '0104567890', '', 'Cáp điện Cadivi CVV 2x2.5', 'Cuộn', 10, 1450000, 14500000, '8%', 1160000, 'Hàng hóa, dịch vụ'],
        ['1', 'C26TMB', '0000301', '03/03/2026', 'Công ty CP Vật Tư Thương Mại An Phú', '0104567890', '', 'Aptomat 2P 32A Panasonic', 'Hộp', 5, 1120000, 5600000, '8%', 448000, 'Hàng hóa, dịch vụ'],
        ['1', 'C26TMB', '0000301', '03/03/2026', 'Công ty CP Vật Tư Thương Mại An Phú', '0104567890', '', 'Chiết khấu thương mại 2%', '', 0, 0, -402000, '8%', -32160, 'Chiết khấu thương mại'],
        ['1', 'C26TMB', '0000315', '09/03/2026', 'Công ty TNHH Thiết Bị Điện Minh Quang', '0311223344', '', 'Đèn LED âm trần 9W Rạng Đông', 'Cái', 100, 78000, 7800000, '8%', 624000, 'Hàng hóa, dịch vụ'],
        ['1', 'C26TMB', '0000315', '09/03/2026', 'Công ty TNHH Thiết Bị Điện Minh Quang', '0311223344', '', 'Phí vận chuyển giao hàng', 'Lần', 1, 350000, 350000, '8%', 28000, 'Hàng hóa, dịch vụ'],
        ['', '', '', '', 'Tổng cộng', '', '', '', '', '', '', 27848000, '', 2227840, ''],
      ];
    } else {
      rows = [
        ['1', 'C26TBD', '0000051', '11/03/2026', 'Công ty TNHH Xây Dựng Hòa Bình', '0305667788', '', 'Công trình: Nhà xưởng KCN VSIP', '', 0, 0, 0, '', 0, 'Ghi chú'],
        ['1', 'C26TBD', '0000051', '11/03/2026', 'Công ty TNHH Xây Dựng Hòa Bình', '0305667788', '', 'Cáp điện Cadivi CVV 2x2.5', 'Cuộn', 6, 1780000, 10680000, '8%', 854400, 'Hàng hóa, dịch vụ'],
        ['1', 'C26TBD', '0000051', '11/03/2026', 'Công ty TNHH Xây Dựng Hòa Bình', '0305667788', '', 'Đèn LED âm trần 9W Rạng Đông', 'Cái', 60, 105000, 6300000, '8%', 504000, 'Hàng hóa, dịch vụ'],
        ['1', 'C26TBD', '0000051', '11/03/2026', 'Công ty TNHH Xây Dựng Hòa Bình', '0305667788', '', 'Nhân công lắp đặt hệ thống chiếu sáng', 'Công', 4, 650000, 2600000, '8%', 208000, 'Hàng hóa, dịch vụ'],
        ['', '', '', '', 'Tổng cộng', '', '', '', '', '', '', 19580000, '', 1566400, ''],
      ];
    }
  }

  const wb = XLSX.utils.book_new();
  // Create a dummy TongHop sheet first to prove parser strictly selects Bangke
  const summarySheet = XLSX.utils.aoa_to_sheet([
    ['BẢNG TỔNG HỢP HÓA ĐƠN (Sheet tham khảo - hệ thống sẽ bỏ qua để không cộng trùng)'],
    ['Số lượng hóa đơn', type === 'PURCHASE' ? 3 : 2],
  ]);
  XLSX.utils.book_append_sheet(wb, summarySheet, 'TongHop');

  const bangkeAoa: (string | number)[][] = [
    [`BẢNG KÊ HÓA ĐƠN ${type === 'PURCHASE' ? 'MUA VÀO' : 'BÁN RA'} MẪU`],
    [],
    headers,
    ...rows,
  ];
  const bangkeSheet = XLSX.utils.aoa_to_sheet(bangkeAoa);
  // Ensure MST and Invoice No cells stay explicit text strings preserving leading zeros
  for (let r = 3; r < bangkeAoa.length; r++) {
    for (const c of [0, 1, 2, 5]) {
      const addr = XLSX.utils.encode_cell({ r, c });
      if (bangkeSheet[addr]) {
        bangkeSheet[addr].t = 's';
        bangkeSheet[addr].v = String(bangkeAoa[r][c] ?? '');
      }
    }
  }
  XLSX.utils.book_append_sheet(wb, bangkeSheet, 'Bangke');

  const fileName = `Mau_Bangke_${type === 'PURCHASE' ? 'MuaVao' : 'BanRa'}_${industry}.xlsx`;
  XLSX.writeFile(wb, fileName);
}

export function downloadOpeningBalanceTemplate(): void {
  const aoa: (string | number)[][] = [
    ['MẪU NHẬP TỒN ĐẦU KỲ'],
    ['Mã hàng', 'Tên hàng', 'ĐVT', 'Số lượng', 'Giá trị', 'Ngày', 'Ghi chú'],
    ['PT-0001', 'Máy phát điện Innova 12V', 'Cái', 2, 4800000, '01/03/2026', 'Tồn đầu tháng 03/2026'],
    ['PT-0002', 'Bình ắc quy GS 12V-60Ah', 'Bình', 4, 5400000, '01/03/2026', 'Tồn đầu tháng 03/2026'],
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [{ wch: 14 }, { wch: 32 }, { wch: 10 }, { wch: 12 }, { wch: 16 }, { wch: 14 }, { wch: 26 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'TonDauKy');
  XLSX.writeFile(wb, 'Mau_TonDauKy.xlsx');
}
