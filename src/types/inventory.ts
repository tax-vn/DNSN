export type IndustryType =
  | 'AUTO'
  | 'TRADE'
  | 'CONSTRUCTION'
  | 'MANUFACTURING'
  | 'SERVICE'
  | 'CUSTOM';

export type VatMethod = 'DEDUCTION' | 'DIRECT';

export type VatFilingCycle = 'MONTHLY' | 'QUARTERLY';

export type CostingMethod = 'WEIGHTED_END' | 'WEIGHTED_MOVING' | 'FIFO';

export type InvoiceType = 'PURCHASE' | 'SALE';

export type LineType = 'INVENTORY' | 'EXPENSE' | 'SERVICE' | 'NOTE';

export type NatureEffect = 'NORMAL' | 'PROMO' | 'DISCOUNT';

export interface CompanyProfile {
  id: string;
  name: string;
  mst: string;
  address: string;
  industryType: IndustryType;
  codePrefix: string;
  referenceLabel: string;
  referencePatterns: string[];
  vatMethod: VatMethod;
  vatFilingCycle?: VatFilingCycle;
  vatOpeningDeductible?: string; // Decimal string: Thuế GTGT còn được khấu trừ kỳ trước chuyển sang
  costingMethod: CostingMethod;
  createdAt: string;
}

export interface ImportBatch {
  id: string;
  companyId: string;
  type: InvoiceType;
  fileName: string;
  importedAt: string;
  invoiceCount: number;
  lineCount: number;
  totalAmount: string; // Decimal string
  totalTax: string; // Decimal string
  status: 'ACTIVE' | 'CANCELLED';
  cancelledAt?: string;
}

export interface Invoice {
  id: string;
  companyId: string;
  batchId: string;
  type: InvoiceType;
  uniqueKey: string; // companyId|type|mst|serial|number
  templateCode: string; // Ký hiệu mẫu
  serialNo: string; // Số seri
  invoiceNo: string; // Số (giữ nguyên số 0 đầu)
  invoiceDate: string; // YYYY-MM-DD
  partnerName: string; // Tên đối tác
  partnerMst: string; // Mst (giữ nguyên số 0 đầu)
  totalAmount: string; // Decimal string
  totalTax: string; // Decimal string
  lineCount: number;
}

export interface InvoiceLine {
  id: string;
  companyId: string;
  invoiceId: string;
  batchId: string;
  lineIndex: number; // Thứ tự dòng gốc trong sheet Bangke (không gộp dòng giống nhau)
  rawItemCode: string;
  rawItemName: string;
  rawUnit: string;
  normalizedUnit: string;
  quantity: string; // Decimal string (theo ĐVT trên hóa đơn)
  unitPrice: string; // Decimal string
  amount: string; // Decimal string (Tiền chưa thuế)
  taxRate: string; // Decimal string hoặc chuỗi (VD "8", "10", "KCT")
  taxAmount: string; // Decimal string
  nature: string; // Cột Tính chất gốc
  lineType: LineType;
  natureEffect: NatureEffect;
  referenceTag: string; // Biển số xe / Công trình / Hợp đồng / Lệnh SX gắn kèm
  productId: string | null;
}

export interface Product {
  id: string;
  companyId: string;
  code: string;
  name: string;
  normalizedName: string;
  baseUnit: string;
  minStock: string; // Decimal string
  note?: string;
  createdAt: string;
}

export interface ProductAlias {
  id: string;
  companyId: string;
  productId: string;
  aliasName: string;
  normalizedAlias: string;
  createdAt: string;
}

export interface UomConversion {
  id: string;
  companyId: string;
  productId: string;
  fromUnit: string; // Normalized unit name (VD: "Hộp")
  toBaseFactor: string; // Decimal string (VD: "10" => 1 Hộp = 10 baseUnit)
  createdAt: string;
}

export interface ClassificationRule {
  id: string;
  companyId: string;
  normalizedKeyword: string;
  sampleName: string;
  lineType: LineType;
  updatedAt: string;
}

export interface OpeningBalance {
  id: string;
  companyId: string;
  productId: string;
  effectiveDate: string; // YYYY-MM-DD
  quantity: string; // Decimal string (theo baseUnit)
  totalValue: string; // Decimal string
  note: string;
}

export interface StockAdjustment {
  id: string;
  companyId: string;
  voucherNo: string;
  adjustmentDate: string; // YYYY-MM-DD
  productId: string;
  systemQty: string; // Decimal string tại thời điểm kiểm kê
  actualQty: string; // Decimal string
  diffQty: string; // actualQty - systemQty
  unitCostOverride: string; // Decimal string (dùng khi điều chỉnh tăng mà chưa có giá vốn)
  reason: string;
  createdAt: string;
}

export interface PeriodProductSnapshot {
  productId: string;
  closingQty: string;
  closingValue: string;
  unitCost: string;
}

export interface ClosedPeriod {
  id: string; // `${companyId}|${periodKey}`
  companyId: string;
  periodKey: string; // YYYY-MM
  closedAt: string;
  costingMethod: CostingMethod;
  snapshots: Record<string, PeriodProductSnapshot>;
}

export interface DismissedMergePair {
  id: string; // `${companyId}|${minId}|${maxId}`
  companyId: string;
  productAId: string;
  productBId: string;
  createdAt: string;
}

export interface CompanyDataset {
  company: CompanyProfile;
  importBatches: ImportBatch[];
  invoices: Invoice[];
  invoiceLines: InvoiceLine[];
  products: Product[];
  productAliases: ProductAlias[];
  uomConversions: UomConversion[];
  classificationRules: ClassificationRule[];
  openingBalances: OpeningBalance[];
  stockAdjustments: StockAdjustment[];
  closedPeriods: ClosedPeriod[];
  dismissedMergePairs: DismissedMergePair[];
}

export interface BackupPayload {
  appName: 'QuanLyDoanhNghiep' | 'SoKhoViet';
  schemaVersion: number;
  exportedAt: string;
  scope: 'SINGLE_COMPANY' | 'ALL_COMPANIES';
  datasets: CompanyDataset[];
}

export type BackupTriggerType =
  | 'EXIT_SESSION'
  | 'AUTO_SESSION'
  | 'MANUAL_FOLDER'
  | 'MANUAL_DOWNLOAD'
  | 'RESTORE';

export interface BackupHistoryEntry {
  id: string;
  timestamp: string; // ISO string
  trigger: BackupTriggerType;
  fileName: string;
  folderName?: string;
  fileSizeBytes: number;
  companyCount: number;
  invoiceCount: number;
  status: 'SUCCESS' | 'FAILED';
  prunedOldFilesCount: number;
  prunedFileNames?: string[];
  note?: string;
}

export interface BackupPreviewInfo {
  fileName: string;
  exportedAt: string;
  scope: 'SINGLE_COMPANY' | 'ALL_COMPANIES';
  companyCount: number;
  companyNames: string[];
  invoiceCount: number;
  fileSizeBytes: number;
}

// Import preview structures
export interface ParsedLinePreview {
  rowNumber: number; // Excel 1-indexed row number
  invoiceKey: string;
  templateCode: string;
  serialNo: string;
  invoiceNo: string;
  invoiceDate: string; // YYYY-MM-DD
  partnerName: string;
  partnerMst: string;
  rawItemCode: string;
  rawItemName: string;
  rawUnit: string;
  normalizedUnit: string;
  quantity: string;
  unitPrice: string;
  amount: string;
  taxRate: string;
  taxAmount: string;
  nature: string;
  natureEffect: NatureEffect;
  suggestedLineType: LineType;
  lineType: LineType;
  suggestionSource: 'SAVED_RULE' | 'NATURE' | 'PRESET' | 'DEFAULT';
  rememberRule: boolean;
  referenceTag: string;
  extractedRefOnRow: string;
  matchedProductId: string | null;
  matchedBy: 'CODE' | 'NAME' | 'ALIAS' | 'NEW' | 'NONE';
  errors: string[];
  warnings: string[];
  isDuplicateInvoice: boolean;
  isLockedPeriod: boolean;
  lineIndexInInvoice: number;
}

export interface ParsedInvoicePreview {
  uniqueKey: string;
  templateCode: string;
  serialNo: string;
  invoiceNo: string;
  invoiceDate: string;
  partnerName: string;
  partnerMst: string;
  totalAmount: string;
  totalTax: string;
  lineCount: number;
  isDuplicate: boolean;
  duplicateReason?: string;
  isLockedPeriod: boolean;
  hasErrors: boolean;
  errors: string[];
}

export interface ImportPreviewResult {
  fileName: string;
  sheetName: string;
  type: InvoiceType;
  headerRowNumber: number;
  mappedColumns: Record<string, string>;
  missingOptionalColumns: string[];
  missingRequiredColumns: string[];
  fatalError?: string;
  skippedTotalRows: number;
  invoices: ParsedInvoicePreview[];
  lines: ParsedLinePreview[];
  summary: {
    totalInvoices: number;
    validInvoices: number;
    duplicateInvoices: number;
    lockedPeriodInvoices: number;
    errorInvoices: number;
    totalLines: number;
    errorLines: number;
    validAmount: string;
    validTax: string;
    allAmount: string;
    allTax: string;
  };
}

// Engine output structures
export interface StockCardEntry {
  id: string;
  productId: string;
  date: string; // YYYY-MM-DD
  periodKey: string; // YYYY-MM
  kind: 'OPENING' | 'IN' | 'OUT' | 'ADJUST_IN' | 'ADJUST_OUT';
  voucherLabel: string;
  invoiceId?: string;
  invoiceNo?: string;
  serialNo?: string;
  partnerName?: string;
  partnerMst?: string;
  referenceTag?: string;
  rawUnit?: string;
  rawQty?: string;
  conversionFactor?: string;
  inQty: string;
  inValue: string;
  outQty: string;
  outValue: string;
  unitCost: string;
  runningQty: string;
  runningValue: string;
  note?: string;
  isPromo?: boolean;
  allocatedDiscount?: string;
}

export interface NegativeStockAlert {
  id: string;
  productId: string;
  productCode: string;
  productName: string;
  baseUnit: string;
  date: string;
  invoiceId?: string;
  serialNo: string;
  invoiceNo: string;
  partnerName: string;
  qtyBefore: string;
  outQty: string;
  qtyAfter: string; // Negative decimal string
  voucherLabel: string;
}

export interface NxtReportRow {
  productId: string;
  productCode: string;
  productName: string;
  baseUnit: string;
  minStock: string;
  openQty: string;
  openValue: string;
  inQty: string;
  inValue: string;
  outQty: string;
  outValue: string;
  closeQty: string;
  closeValue: string;
  unitCost: string;
}

export interface GrossMarginRow {
  key: string;
  code: string;
  label: string;
  subLabel?: string;
  date?: string;
  quantity: string;
  revenue: string; // Doanh thu thuần (đã trừ chiết khấu bán)
  cogs: string; // Giá vốn hàng bán
  grossProfit: string;
  marginPercent: string;
}

export interface PartnerSummaryRow {
  partnerMst: string;
  partnerName: string;
  invoiceCount: number;
  lineCount: number;
  totalAmount: string;
  totalTax: string;
  totalWithTax: string;
  lastDate: string;
}

export interface AgedStockRow {
  productId: string;
  productCode: string;
  productName: string;
  baseUnit: string;
  closeQty: string;
  closeValue: string;
  lastInDate: string | null;
  lastOutDate: string | null;
  daysSinceLastOut: number | null;
  minStock: string;
  isBelowMin: boolean;
  shortageQty: string;
}

export interface ReferenceHistoryGroup {
  referenceTag: string;
  invoiceCount: number;
  firstDate: string;
  lastDate: string;
  totalAmount: string;
  totalTax: string;
  items: {
    date: string;
    invoiceId: string;
    invoiceType: InvoiceType;
    serialNo: string;
    invoiceNo: string;
    partnerName: string;
    itemName: string;
    unit: string;
    quantity: string;
    amount: string;
    lineType: LineType;
  }[];
}

export interface VatRateBreakdownRow {
  rateLabel: string;
  purchaseAmount: string;
  purchaseTax: string;
  saleAmount: string;
  saleTax: string;
}

export interface VatPeriodRow {
  periodKey: string;
  label: string;
  fromDate: string;
  toDate: string;
  purchaseInvoiceCount: number;
  purchaseAmount: string;
  inputVat: string;
  saleInvoiceCount: number;
  saleAmount: string;
  outputVat: string;
  priorDeductible: string;
  netVat: string;
  vatPayable: string;
  vatDeductibleCarry: string;
  status: 'PAYABLE' | 'REFUND_OR_CARRY' | 'BALANCED';
  rateBreakdown: VatRateBreakdownRow[];
}

export interface LedgerCalculationResult {
  stockCards: Record<string, StockCardEntry[]>;
  currentStockByProduct: Record<
    string,
    { qty: string; value: string; unitCost: string; lastInDate: string | null; lastOutDate: string | null }
  >;
  lineCogsByLineId: Record<string, { unitCost: string; totalCost: string; baseQty: string }>;
  negativeAlerts: NegativeStockAlert[];
  availablePeriods: string[]; // Sorted YYYY-MM
}
