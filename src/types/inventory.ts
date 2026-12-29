import {
  HrCompanySignatory,
  HrCustomTemplates,
  LaborContract,
  LaborContractAddendum,
  PayrollEmployee,
  PayrollMonthRecord,
  PayrollYearPlan,
} from './payroll';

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
  gdtSavedAccount?: GdtSavedAccount;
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

export type TaxInvoiceGdtStatus =
  | 'NEW' // 1: Hóa đơn mới
  | 'REPLACEMENT' // 2: Hóa đơn thay thế
  | 'ADJUSTMENT' // 3: Hóa đơn điều chỉnh
  | 'REPLACED' // 4: Hóa đơn đã bị thay thế
  | 'ADJUSTED' // 5: Hóa đơn đã bị điều chỉnh
  | 'CANCELLED' // 6: Hóa đơn đã bị hủy
  | 'UNKNOWN';

export type TaxReconcileStatus =
  | 'MATCHED'
  | 'NOT_IN_WAREHOUSE'
  | 'MISMATCH_AMOUNT'
  | 'CANCELLED_ON_TAX_IN_WAREHOUSE'
  | 'CANCELLED_EXCLUDED';

export interface TaxInvoiceLineItem {
  lineNo: number;
  itemCode: string;
  itemName: string;
  unit: string;
  quantity: string; // Decimal string
  unitPrice: string; // Decimal string
  amount: string; // Decimal string (Tiền chưa thuế)
  taxRate: string; // VD: "8", "10", "0", "KCT"
  taxAmount: string; // Decimal string
  nature: string; // Tính chất (VD: "Hàng hóa, dịch vụ", "Khuyến mãi", "Chiết khấu thương mại")
  tchatCode?: number; // 1: HH/DV, 2: Khuyến mãi, 3: Chiết khấu, 4: Ghi chú
  discountRate?: string; // Tỷ lệ chiết khấu (TLCKhau / tlckhau)
  discountAmount?: string; // Số tiền chiết khấu dòng (STCKhau / stckhau)
  accountingClass?: LineType; // Người dùng phân loại: INVENTORY (Nhập kho) | EXPENSE (Chi phí) | SERVICE | NOTE
}

export interface TaxInvoiceTaxRateSummary {
  taxRate: string; // VD: "8%", "10%", "0%", "KCT", "KKKNT"
  taxableAmount: string; // Tiền chưa thuế theo thuế suất (ThTien / thtien)
  taxAmount: string; // Tiền thuế GTGT theo thuế suất (TThue / tthue)
}

export interface TaxInvoiceNotice04Info {
  hasNotice: boolean;
  noticeNo?: string; // Số thông báo 04/SS-HĐĐT
  noticeDate?: string; // YYYY-MM-DD (ntbao)
  natureCode?: number; // 1: Hủy, 2: Điều chỉnh, 3: Thay thế, 4: Giải trình
  natureLabel?: string;
  reason?: string; // Lý do sai sót (ldo)
  taxAuthorityName?: string;
  taxAuthorityCode?: string;
  cqtStatus?: string; // Trạng thái tiếp nhận từ CQT
  relatedSerialNo?: string;
  relatedInvoiceNo?: string;
  relatedInvoiceDate?: string;
  rawNoticeXml?: string;
  fetchedAt?: string;
}

export interface TaxInvoiceProviderInfo {
  providerMst?: string; // MST tổ chức cung cấp giải pháp HĐĐT (msttcgp / <MSTTCGP>)
  providerName?: string; // Tên nhà cung cấp (MISA meInvoice, Viettel S-Invoice, VNPT-Invoice, ...)
  lookupUrl?: string; // Link cổng tra cứu của nhà cung cấp (đã xác thực http/https)
  lookupCode?: string; // Mã tra cứu / Mã nhận hóa đơn / Fkey / TransactionID
  directPdfUrl?: string; // Đường dẫn tải trực tiếp PDF của nhà cung cấp (nếu có)
}

export interface TaxInvoiceRecord {
  id: string;
  companyId: string;
  uniqueKey: string; // companyId|type|partnerMst|serialNo|invoiceNo
  type: InvoiceType;
  source: 'GDT_API' | 'XML_UPLOAD';
  invoiceTitle?: string; // Tên hóa đơn thực tế (thdon / <THDon>, VD: HÓA ĐƠN GIÁ TRỊ GIA TĂNG, HÓA ĐƠN BÁN HÀNG)
  templateCode: string; // khmshdon (VD: "1", "2")
  serialNo: string; // khhdon (VD: "C26TAA", "K26TXX")
  invoiceNo: string; // shdon (giữ số 0 đầu)
  invoiceDate: string; // YYYY-MM-DD
  signingDate?: string; // Ngày ký (nky / <SigningTime>)
  paymentMethod?: string; // Hình thức thanh toán (thtttoan / htttoan / <HTTToan>)
  currencyCode?: string; // Đơn vị tiền tệ (dvtte / <DVTTe>, mặc định VND)
  exchangeRate?: string; // Tỷ giá (tgia / <TGia>)
  sellerMst: string;
  sellerName: string;
  sellerAddress?: string;
  sellerPhone?: string; // nbsdthoai / <NBan><SDThoai>
  sellerEmail?: string; // nbdctdtu / <NBan><DCTDTu>
  sellerBankAccount?: string; // nbstknhang / <NBan><STKNHang>
  sellerBankName?: string; // nbtnhang / <NBan><TNHang>
  sellerFax?: string; // nbfax / <NBan><Fax>
  sellerWebsite?: string; // nbwebsite / <NBan><Website>
  buyerMst: string;
  buyerName: string; // Tên đơn vị mua hàng (nmten / <NMua><Ten>), fallback sang buyerPersonName nếu là cá nhân
  buyerPersonName?: string; // Họ và tên người mua hàng (nmtnmua / <NMua><HVTNMHang>) — đặc biệt quan trọng cho hóa đơn cá nhân
  buyerAddress?: string;
  buyerCustomerCode?: string; // Mã khách hàng (nmmkhang / mkhang / <NMua><MKHang>)
  buyerIdNumber?: string; // Số CCCD / CMND / Hộ chiếu (ND70/2025: nmcccd / cccdan / shchieu / <CCCDan> / <SHChieu>)
  buyerBudgetCode?: string; // Mã ĐVQHNS (nmdvqhnsach / mdvqhnsach / <MDVQHNSach>)
  buyerPhone?: string; // nmsdthoai / <NMua><SDThoai>
  buyerEmail?: string; // nmdctdtu / <NMua><DCTDTu>
  buyerBankAccount?: string; // nmstknhang / <NMua><STKNHang>
  buyerBankName?: string; // nmtnhang / <NMua><TNHang>
  partnerMst: string; // Seller MST if PURCHASE, Buyer MST if SALE
  partnerName: string; // Resolved counterparty name (uses buyerName || buyerPersonName for SALE)
  totalAmount: string; // Decimal string (Tiền hàng chưa thuế)
  totalTax: string; // Decimal string (Tổng tiền thuế GTGT)
  totalDiscount?: string; // Tổng tiền chiết khấu thương mại (ttcktmai / <TTCKTMai>)
  totalFee?: string; // Tổng tiền phí khác (ttphi / <TTPhi>)
  totalPayment: string; // Decimal string (Tổng thanh toán)
  amountInWords?: string; // Số tiền viết bằng chữ gốc trên hóa đơn (tgtttbchu / <TgTTTBChu>)
  taxSummary?: TaxInvoiceTaxRateSummary[]; // Bảng tổng hợp theo từng mức thuế suất (thttltsuat / <THTTLTSuat>)
  extraFields?: { label: string; value: string }[]; // Thông tin bổ sung hữu ích từ <TTKhac> / ttkhac
  gdtStatus: TaxInvoiceGdtStatus;
  gdtStatusCode?: number; // tthai (1..6)
  gdtProcessingCode?: number; // ttxly
  gdtInvoiceCode?: string; // mhdon / mã CQT
  gdtNote?: string;
  hasDetailLines: boolean;
  lines: TaxInvoiceLineItem[];
  rawXml?: string;
  notice04?: TaxInvoiceNotice04Info;
  providerInfo?: TaxInvoiceProviderInfo;
  fetchedAt: string;
}

export interface TaxReconcileItem {
  taxInvoice: TaxInvoiceRecord;
  status: TaxReconcileStatus;
  warehouseInvoiceId?: string;
  warehouseAmount?: string;
  warehouseTax?: string;
  amountDiff?: string; // taxAmount - warehouseAmount
  taxDiff?: string; // taxVat - warehouseVat
}

export type GdtProxyMode = 'BUILTIN_PROXY' | 'CUSTOM_PROXY';

export interface GdtProxyConfig {
  mode: GdtProxyMode;
  customProxyUrl: string;
}

export interface EncryptedSecretBlob {
  version: 1;
  alg: 'AES-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  saltB64: string;
  ivB64: string;
  ciphertextB64: string;
}

export interface GdtSavedAccount {
  username: string;
  encryptedPassword: EncryptedSecretBlob;
  savedAt: string;
  updatedAt: string;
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
  taxInvoices?: TaxInvoiceRecord[];
  payrollEmployees?: PayrollEmployee[];
  payrollYearPlans?: PayrollYearPlan[];
  payrollMonthRecords?: PayrollMonthRecord[];
  laborContracts?: LaborContract[];
  laborContractAddenda?: LaborContractAddendum[];
  hrSignatory?: HrCompanySignatory;
  hrCustomTemplates?: HrCustomTemplates;
}

export interface UiAppearanceSettings {
  bgColor: string; // Hex color e.g. #f8fafc
  fontFamily: 'PUBLIC_SANS' | 'INTER' | 'BE_VIETNAM' | 'ROBOTO' | 'SYSTEM';
  fontSizePx: number; // 12..16
  brandName?: string;
  logoDataUrl?: string; // Sanitized PNG/JPEG/WebP data URL
  iconDataUrl?: string; // Sanitized PNG/JPEG/WebP data URL for sidebar icon & favicon
}

export interface BackupPayload {
  appName: 'QuanLyDoanhNghiep' | 'SoKhoViet';
  schemaVersion: number;
  exportedAt: string;
  scope: 'SINGLE_COMPANY' | 'ALL_COMPANIES';
  datasets: CompanyDataset[];
  gdtProxyConfig?: GdtProxyConfig;
  uiAppearance?: UiAppearanceSettings;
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

export type PnlDataSource = 'LEDGER' | 'GDT_PREVIEW';

export interface IncomeStatementMonthlyRow {
  periodKey: string; // YYYY-MM
  label: string; // T01/2026
  saleInvoiceCount: number;
  expenseInvoiceCount: number;
  netRevenue: string;
  cogs: string;
  grossProfit: string;
  operatingExpenses: string;
  profitBeforeTax: string;
  estimatedCit: string;
  netProfit: string;
}

export interface ExpenseDetailRow {
  id: string;
  date: string;
  serialNo: string;
  invoiceNo: string;
  partnerMst: string;
  partnerName: string;
  itemName: string;
  unit: string;
  quantity: string;
  amount: string; // Giá trị ghi nhận chi phí (chưa VAT hoặc gồm VAT nếu phương pháp Trực tiếp)
  taxAmount: string;
  lineType: LineType;
}

export interface ExpensePartnerSummaryRow {
  partnerMst: string;
  partnerName: string;
  invoiceCount: number;
  lineCount: number;
  expenseAmount: string;
  taxAmount: string;
}

export interface IncomeStatementResult {
  source: PnlDataSource;
  fromDate: string;
  toDate: string;
  citRatePercent: string;
  saleInvoiceCount: number;
  purchaseInventoryInvoiceCount: number;
  purchaseExpenseInvoiceCount: number;
  goodsRevenue: string; // Doanh thu bán hàng hóa
  serviceRevenue: string; // Doanh thu dịch vụ / khác
  grossRevenue: string; // [01] Doanh thu bán hàng và cung cấp dịch vụ
  revenueDeductions: string; // [02] Các khoản giảm trừ doanh thu (chiết khấu bán)
  netRevenue: string; // [10] Doanh thu thuần = [01] - [02]
  cogs: string; // [11] Giá vốn hàng bán
  grossProfit: string; // [20] Lợi nhuận gộp = [10] - [11]
  grossMarginPercent: string;
  operatingExpenses: string; // [25/26] Chi phí hoạt động kinh doanh (HĐ chi phí + dịch vụ mua vào)
  operatingExpenseVat: string; // VAT đầu vào của các hóa đơn chi phí
  profitBeforeTax: string; // [30] Lợi nhuận thuần từ HĐKD / LN trước thuế = [20] - [25/26]
  estimatedCit: string; // [51] Chi phí thuế TNDN ước tính
  netProfit: string; // [60] Lợi nhuận sau thuế = [30] - [51]
  netMarginPercent: string;
  goodsPurchasedInPeriod: string; // Giá trị hàng hóa mua nhập kho trong kỳ (tham khảo dòng tiền)
  unlinkedSalesLineCount: number; // Số dòng bán hàng hóa chưa có giá vốn (chưa nhập kho)
  monthlyBreakdown: IncomeStatementMonthlyRow[];
  expenseDetails: ExpenseDetailRow[];
  expenseByPartner: ExpensePartnerSummaryRow[];
}

// ============================================================
// Daily Scheduled Batch GDT Auto-Download Types (Device-Local)
// ============================================================

export type GdtAutoTriggerType =
  | 'SCHEDULED'
  | 'CATCH_UP'
  | 'AUTO_RETRY'
  | 'RESUME_INTERRUPTED'
  | 'MANUAL_TEST';

export type GdtAutoRetryErrorCategory = 'CAPTCHA' | 'TIMEOUT' | 'NETWORK';

export type GdtAutoCompanyRunStatus = 'DONE' | 'ERROR' | 'SKIPPED' | 'MISSING_CREDS';

export interface GdtAutoScheduleConfig {
  enabled: boolean;
  runTime: string; // HH:mm (24h local Windows clock)
  daysOfWeek: number[]; // 0=Sun .. 6=Sat
  companyIds: string[]; // Fixed selected company IDs
  fetchScope: 'PURCHASE' | 'SALE' | 'BOTH';
  includeStandard: boolean;
  includeSco: boolean;
  initialLookbackDays: number; // Default fallback for companies with no checkpoint yet (e.g. 7)
  catchUpOnStartup: boolean; // Auto-run missed today's schedule when app opens late
  autoRetryEnabled: boolean; // Auto-retry transient failures (CAPTCHA/TIMEOUT/NETWORK)
  maxRetryRounds: number; // Max backoff rounds same day (default 3: 15m -> 45m -> 120m)
  stallTimeoutSeconds: number; // Watchdog timeout per company when progress stalls (default 90s)
  desktopNotifications: boolean; // Optional Windows browser Notification API alerts
}

export interface GdtCompanyCheckpoint {
  lastSuccessDate: string; // YYYY-MM-DD (used as inclusive fromDate on next run)
  lastAttemptAt: string; // ISO string
  lastStatus: 'DONE' | 'ERROR' | 'SKIPPED';
  lastError?: string;
  lastErrorCategory?: GdtAutoRetryErrorCategory | 'CREDENTIALS';
  lastInvoiceCount?: number;
}

export interface GdtInProgressAutoRun {
  runId: string;
  trigger: GdtAutoTriggerType;
  startedAt: string;
  dateKey: string; // YYYY-MM-DD
  targetCompanyIds: string[];
  completedCompanyIds: string[];
  remainingCompanyIds: string[];
}

export interface GdtAutoScheduleState {
  lastTriggeredDate?: string; // YYYY-MM-DD when scheduled/catch-up run was executed or snoozed
  snoozedDate?: string; // YYYY-MM-DD when user clicked "Hoãn hôm nay"
  companyCheckpoints: Record<string, GdtCompanyCheckpoint>;
  inProgressRun?: GdtInProgressAutoRun | null;
}

export interface GdtRetryQueueItem {
  companyId: string;
  companyName: string;
  companyMst: string;
  errorCategory: GdtAutoRetryErrorCategory;
  errorMessage: string;
  attemptRound: number; // 1..maxRounds (next round to execute)
  maxRounds: number;
  nextRetryAt: number; // Epoch ms
  dateKey: string; // YYYY-MM-DD
  fromDate: string;
  toDate: string;
  updatedAt: string;
}

export interface GdtPendingExportItem {
  id: string;
  companyId: string;
  companyMst: string;
  companyName: string;
  fromDate: string;
  toDate: string;
  createdAt: string;
  invoiceKeys: string[];
  totalInvoices: number;
  xmlCount: number;
  notice04Count: number;
}

export interface GdtAutoRunCompanyDetail {
  companyId: string;
  companyName: string;
  companyMst: string;
  fromDate: string;
  toDate: string;
  status: GdtAutoCompanyRunStatus;
  errorCategory?: GdtAutoRetryErrorCategory | 'CREDENTIALS';
  errorMessage?: string;
  retryRound?: number;
  queuedForRetry?: boolean;
  invoiceCount: number;
  xmlCount: number;
  excelCount: number;
  pdfCount: number;
  savedVia: 'FOLDER' | 'APP_PENDING_EXPORT' | 'EMPTY' | 'NONE';
  durationMs: number;
}

export interface GdtAutoRunHistoryEntry {
  id: string;
  trigger: GdtAutoTriggerType;
  startedAt: string;
  completedAt: string;
  dateKey: string;
  aborted: boolean;
  totalCompanies: number;
  succeededCount: number;
  failedCount: number;
  skippedCount: number;
  queuedRetryCount: number;
  totalInvoices: number;
  pendingExportCount: number;
  details: GdtAutoRunCompanyDetail[];
}

