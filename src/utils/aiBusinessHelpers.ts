import { CompanyDataset, IndustryType, InvoiceType, LineType } from '../types/inventory';
import { invokeAi3Tier } from './aiClient';

export interface AiLineClassificationInput {
  index: number;
  name: string;
  unit: string;
  amount: string;
  currentType: LineType;
}

export interface AiLineClassificationSuggestion {
  index: number;
  lineType: LineType;
  matchedProductCode?: string;
  normalizedName?: string;
  reason?: string;
}

export interface AiLineClassificationResponse {
  ok: boolean;
  suggestions: AiLineClassificationSuggestion[];
  providerUsed?: string;
  fromCache?: boolean;
  error?: string;
}

export interface AiExtractedInvoiceLine {
  name: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  amount: number;
  taxRate: number;
  taxAmount: number;
}

export interface AiExtractedInvoice {
  templateCode: string;
  serialNo: string;
  invoiceNo: string;
  invoiceDate: string; // YYYY-MM-DD
  partnerName: string;
  partnerMst: string;
  lines: AiExtractedInvoiceLine[];
}

export interface AiInvoiceOcrResponse {
  ok: boolean;
  invoice?: AiExtractedInvoice;
  providerUsed?: string;
  fromCache?: boolean;
  error?: string;
}

export interface AiPeriodAuditWarning {
  area: 'THUẾ' | 'KHO' | 'LƯƠNG' | 'CHI PHÍ' | 'CHUNG';
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  title: string;
  detail: string;
  action: string;
}

export interface AiPeriodAuditReport {
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  summary: string;
  highlights: string[];
  warnings: AiPeriodAuditWarning[];
}

export interface AiPeriodAuditResponse {
  ok: boolean;
  report?: AiPeriodAuditReport;
  providerUsed?: string;
  fromCache?: boolean;
  error?: string;
}

const VALID_LINE_TYPES = new Set<LineType>(['INVENTORY', 'EXPENSE', 'SERVICE', 'NOTE']);

/**
 * Compresses an uploaded image file to a clean JPEG Base64 data URL (<= 1600px wide)
 * so Cloudflare Workers AI / Groq / Gemini Vision process it rapidly within payload limits.
 */
export async function compressImageFileForAiVision(
  file: File,
  maxWidth = 1600,
  quality = 0.85
): Promise<{ dataUrl: string; mimeType: string }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Không thể đọc tệp ảnh hóa đơn.'));
      el.src = objectUrl;
    });

    const scale = img.naturalWidth > maxWidth ? maxWidth / img.naturalWidth : 1;
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Trình duyệt không hỗ trợ xử lý ảnh Canvas.');
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    return { dataUrl, mimeType: 'image/jpeg' };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Feature 2: Batch-classify invoice line items & match fuzzy product names using 3-tier AI.
 */
export async function classifyInvoiceLinesWithAi(params: {
  industryType: IndustryType;
  invoiceType: InvoiceType;
  items: AiLineClassificationInput[];
  existingProducts: Array<{ code: string; name: string; unit: string }>;
  workerBaseUrl?: string;
}): Promise<AiLineClassificationResponse> {
  if (params.items.length === 0) {
    return { ok: true, suggestions: [] };
  }

  const batch = params.items.slice(0, 40);
  const catalogSample = params.existingProducts.slice(0, 60);

  const systemPrompt =
    'Bạn là trợ lý kế toán kho Việt Nam. Nhiệm vụ: phân loại dòng hóa đơn vào 4 nhóm: INVENTORY (hàng hóa/vật tư nhập-xuất kho), EXPENSE (chi phí dùng ngay: điện, nước, cước, VPP, tiếp khách, xăng dầu dùng ngay), SERVICE (dịch vụ sửa chữa, gia công, vận chuyển, tư vấn), NOTE (dòng ghi chú, chiết khấu diễn giải không có hàng). Nếu dòng là INVENTORY và gần giống 1 mã hàng sẵn có trong danh mục thì trả về matchedProductCode chính xác. Chỉ trả JSON hợp lệ.';

  const prompt = JSON.stringify({
    task: 'classify_invoice_lines',
    industryType: params.industryType,
    invoiceType: params.invoiceType,
    existingCatalog: catalogSample,
    linesToClassify: batch,
    outputSchema: {
      items: [
        {
          index: 'number (khớp trường index đầu vào)',
          lineType: 'INVENTORY | EXPENSE | SERVICE | NOTE',
          matchedProductCode: 'string (tùy chọn, mã hàng khớp từ existingCatalog nếu có)',
          normalizedName: 'string (tên hàng chuẩn hóa ngắn gọn)',
          reason: 'string (lý do ngắn <= 12 từ)',
        },
      ],
    },
  });

  const res = await invokeAi3Tier({
    prompt,
    systemPrompt,
    expectJson: true,
    temperature: 0.1,
    maxTokens: 2048,
    workerBaseUrl: params.workerBaseUrl,
  });

  if (!res.ok) {
    return { ok: false, suggestions: [], error: res.error || 'Không gọi được AI phân loại.' };
  }

  const rawJson = (res.json ?? (res.text ? JSON.parse(res.text) : null)) as
    | { items?: Array<Record<string, unknown>> }
    | Array<Record<string, unknown>>
    | null;
  const rawItems = Array.isArray(rawJson)
    ? rawJson
    : Array.isArray(rawJson?.items)
    ? rawJson.items
    : [];

  const suggestions: AiLineClassificationSuggestion[] = [];
  for (const item of rawItems) {
    const idx = Number(item.index);
    const lt = String(item.lineType || '').trim().toUpperCase() as LineType;
    if (!Number.isInteger(idx) || !VALID_LINE_TYPES.has(lt)) continue;
    suggestions.push({
      index: idx,
      lineType: lt,
      matchedProductCode:
        typeof item.matchedProductCode === 'string' && item.matchedProductCode.trim()
          ? item.matchedProductCode.trim()
          : undefined,
      normalizedName:
        typeof item.normalizedName === 'string' && item.normalizedName.trim()
          ? item.normalizedName.trim()
          : undefined,
      reason: typeof item.reason === 'string' ? item.reason.trim() : undefined,
    });
  }

  return {
    ok: true,
    suggestions,
    providerUsed: res.providerUsed,
    fromCache: res.fromCache,
  };
}

/**
 * Feature 3: Extract Vietnamese invoice header + line items from a photo/scan using AI Vision.
 */
export async function extractInvoiceFromImageWithAi(params: {
  file: File;
  invoiceType: InvoiceType;
  workerBaseUrl?: string;
}): Promise<AiInvoiceOcrResponse> {
  const { dataUrl, mimeType } = await compressImageFileForAiVision(params.file);

  const systemPrompt =
    'Bạn là chuyên gia OCR hóa đơn điện tử / hóa đơn GTGT Việt Nam. Hãy đọc thật chính xác thông tin từ ảnh hóa đơn và chỉ trả về 1 đối tượng JSON duy nhất, không kèm markdown hay giải thích.';

  const partnerRole = params.invoiceType === 'PURCHASE' ? 'người bán (đơn vị bán hàng)' : 'người mua (khách hàng)';
  const prompt = `Trích xuất dữ liệu hóa đơn (${
    params.invoiceType === 'PURCHASE' ? 'Mua vào' : 'Bán ra'
  }) từ ảnh đính kèm. Lấy partnerName và partnerMst là thông tin của ${partnerRole}.
Trả đúng JSON theo mẫu sau (số tiền không dấu phẩy, ngày YYYY-MM-DD, giữ nguyên số 0 ở đầu MST và số hóa đơn):
{
  "templateCode": "1",
  "serialNo": "C26TAA",
  "invoiceNo": "00001234",
  "invoiceDate": "2026-03-15",
  "partnerName": "Tên công ty đối tác",
  "partnerMst": "0101234567",
  "lines": [
    {
      "name": "Tên hàng hóa, dịch vụ",
      "unit": "Cái",
      "quantity": 2,
      "unitPrice": 150000,
      "amount": 300000,
      "taxRate": 8,
      "taxAmount": 24000
    }
  ]
}`;

  const res = await invokeAi3Tier({
    prompt,
    systemPrompt,
    expectJson: true,
    imageBase64: dataUrl,
    imageMimeType: mimeType,
    temperature: 0.1,
    maxTokens: 2048,
    workerBaseUrl: params.workerBaseUrl,
  });

  if (!res.ok) {
    return { ok: false, error: res.error || 'Không thể đọc ảnh hóa đơn bằng AI Vision.' };
  }

  const parsed = (res.json ?? (res.text ? JSON.parse(res.text) : null)) as Record<string, unknown> | null;
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'AI Vision trả về dữ liệu hóa đơn không hợp lệ.' };
  }

  const rawLines = Array.isArray(parsed.lines) ? (parsed.lines as Array<Record<string, unknown>>) : [];
  const cleanNum = (v: unknown): number => {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    const cleaned = String(v ?? '0').replace(/[^\d.-]/g, '');
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
  };

  const lines: AiExtractedInvoiceLine[] = rawLines
    .map((l) => {
      const name = String(l.name || l.rawItemName || '').trim();
      const unit = String(l.unit || 'Cái').trim() || 'Cái';
      const quantity = cleanNum(l.quantity) || 1;
      const unitPrice = cleanNum(l.unitPrice);
      const amount = cleanNum(l.amount) || Math.round(quantity * unitPrice);
      const taxRate = cleanNum(l.taxRate);
      const taxAmount =
        cleanNum(l.taxAmount) || (taxRate > 0 ? Math.round((amount * taxRate) / 100) : 0);
      return { name, unit, quantity, unitPrice: unitPrice || (quantity > 0 ? Math.round(amount / quantity) : 0), amount, taxRate, taxAmount };
    })
    .filter((l) => l.name.length > 0);

  if (lines.length === 0) {
    return { ok: false, error: 'AI không nhận diện được dòng hàng hóa nào trên ảnh. Hãy thử ảnh rõ nét hơn.' };
  }

  const rawDate = String(parsed.invoiceDate || '').trim();
  const isoDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : new Date().toISOString().slice(0, 10);

  return {
    ok: true,
    invoice: {
      templateCode: String(parsed.templateCode || '1').trim() || '1',
      serialNo: String(parsed.serialNo || '').trim().toUpperCase(),
      invoiceNo: String(parsed.invoiceNo || '').trim(),
      invoiceDate: isoDate,
      partnerName: String(parsed.partnerName || 'Đối tác chưa rõ').trim(),
      partnerMst: String(parsed.partnerMst || '').replace(/\s+/g, ''),
      lines,
    },
    providerUsed: res.providerUsed,
    fromCache: res.fromCache,
  };
}

/**
 * Feature 4: Executive AI Audit for Tax, Inventory & Payroll period KPIs (aggregate numbers only, zero PII).
 */
export async function runPeriodAuditWithAi(params: {
  dataset: CompanyDataset;
  periodLabel: string;
  metrics: {
    stockValueVnd: string;
    activeSkuCount: number;
    totalSkuCount: number;
    belowMinSkuCount: number;
    anomalyCount: number;
    periodSalesRevenueVnd: string;
    periodGrossProfitVnd: string;
    periodGrossMarginPct: string;
    purchaseInvoiceCount: number;
    saleInvoiceCount: number;
    purchaseAmountVnd: string;
    purchaseTaxVnd: string;
    saleAmountVnd: string;
    saleTaxVnd: string;
    vatPayableVnd?: string;
    vatCarryForwardVnd?: string;
    activeEmployeeCount: number;
    latestPayrollTotalGrossVnd?: string;
    latestPayrollPeriod?: string;
  };
  bypassCache?: boolean;
  workerBaseUrl?: string;
}): Promise<AiPeriodAuditResponse> {
  const systemPrompt =
    'Bạn là Kế toán trưởng & Chuyên gia kiểm soát rủi ro thuế doanh nghiệp Việt Nam. Hãy phân tích các chỉ số tổng hợp theo kỳ (Thuế GTGT, Tồn kho, Doanh thu/Biên lãi gộp, Quỹ lương) và chỉ trả về 1 đối tượng JSON duy nhất bằng tiếng Việt ngắn gọn, thực tế, dễ hành động.';

  const prompt = JSON.stringify({
    task: 'period_tax_inventory_payroll_audit',
    companyIndustry: params.dataset.company.industryType,
    vatMethod: params.dataset.company.vatMethod,
    vatFilingCycle: params.dataset.company.vatFilingCycle ?? 'MONTHLY',
    costingMethod: params.dataset.company.costingMethod,
    periodLabel: params.periodLabel,
    metrics: params.metrics,
    outputSchema: {
      riskLevel: 'LOW | MEDIUM | HIGH',
      summary: 'Tóm tắt tổng quan 2-3 câu ngắn gọn tình hình kỳ này',
      highlights: ['Điểm tích cực ngắn (1-3 mục)'],
      warnings: [
        {
          area: 'THUẾ | KHO | LƯƠNG | CHI PHÍ | CHUNG',
          severity: 'HIGH | MEDIUM | LOW',
          title: 'Tiêu đề cảnh báo ngắn',
          detail: 'Phân tích cụ thể dựa trên số liệu đầu vào',
          action: 'Đề xuất hành động kiểm tra cụ thể cho kế toán',
        },
      ],
    },
  });

  const res = await invokeAi3Tier({
    prompt,
    systemPrompt,
    expectJson: true,
    temperature: 0.2,
    maxTokens: 1536,
    bypassCache: params.bypassCache,
    workerBaseUrl: params.workerBaseUrl,
  });

  if (!res.ok) {
    return { ok: false, error: res.error || 'Không thể chạy phân tích AI lúc này.' };
  }

  const parsed = (res.json ?? (res.text ? JSON.parse(res.text) : null)) as Record<string, unknown> | null;
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'Kết quả phân tích AI không đúng định dạng.' };
  }

  const riskRaw = String(parsed.riskLevel || 'LOW').toUpperCase();
  const riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' =
    riskRaw === 'HIGH' ? 'HIGH' : riskRaw === 'MEDIUM' ? 'MEDIUM' : 'LOW';

  const highlights = Array.isArray(parsed.highlights)
    ? parsed.highlights.map((h) => String(h || '').trim()).filter(Boolean).slice(0, 5)
    : [];

  const validAreas = new Set(['THUẾ', 'KHO', 'LƯƠNG', 'CHI PHÍ', 'CHUNG']);
  const warnings: AiPeriodAuditWarning[] = Array.isArray(parsed.warnings)
    ? (parsed.warnings as Array<Record<string, unknown>>)
        .map((w) => {
          const areaRaw = String(w.area || 'CHUNG').toUpperCase();
          const sevRaw = String(w.severity || 'MEDIUM').toUpperCase();
          return {
            area: (validAreas.has(areaRaw) ? areaRaw : 'CHUNG') as AiPeriodAuditWarning['area'],
            severity: (sevRaw === 'HIGH' ? 'HIGH' : sevRaw === 'LOW' ? 'LOW' : 'MEDIUM') as AiPeriodAuditWarning['severity'],
            title: String(w.title || '').trim(),
            detail: String(w.detail || '').trim(),
            action: String(w.action || '').trim(),
          };
        })
        .filter((w) => w.title.length > 0)
        .slice(0, 6)
    : [];

  return {
    ok: true,
    report: {
      riskLevel,
      summary: String(parsed.summary || 'Đã hoàn tất rà soát số liệu kỳ hiện tại.').trim(),
      highlights,
      warnings,
    },
    providerUsed: res.providerUsed,
    fromCache: res.fromCache,
  };
}
