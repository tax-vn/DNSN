import { CompanyProfile, IndustryType, LineType } from '../types/inventory';
import { normalizeMatchKey, normalizeSpaces } from './normalize';

export interface IndustryPreset {
  type: IndustryType;
  label: string;
  shortLabel: string;
  description: string;
  defaultCodePrefix: string;
  defaultReferenceLabel: string;
  defaultReferencePatterns: string[];
  serviceKeywords: string[];
  expenseKeywords: string[];
  noteKeywords: string[];
}

export const INDUSTRY_PRESETS: Record<IndustryType, IndustryPreset> = {
  AUTO: {
    type: 'AUTO',
    label: 'Phụ tùng & Sửa chữa Ô tô / Xe máy',
    shortLabel: 'Ô tô & Phụ tùng',
    description: 'Nhận diện công thợ sửa chữa điện/máy, tự động tách Biển số xe gắn vào phụ tùng thay thế.',
    defaultCodePrefix: 'PT',
    defaultReferenceLabel: 'Biển số xe',
    defaultReferencePatterns: [
      '(?:bi[eể]n\\s*s[oố]\\s*(?:xe)?|bsx|bks|xe)\\s*[:\\-]?\\s*([0-9]{2}[A-Za-zĐđ]{1,2}[\\-\\s.]?[0-9]{3,5}(?:\\.[0-9]{2})?)',
      '\\b([0-9]{2}[A-Za-z]{1,2}[\\-][0-9]{3}\\.[0-9]{2}|[0-9]{2}[A-Za-z]{1,2}[\\-][0-9]{4,5})\\b',
    ],
    serviceKeywords: [
      'cong tho',
      'tien cong',
      'cong sua',
      'cong thao lap',
      'cong kiem tra',
      'cong bao duong',
      'cong do dien',
      'cong han',
      'cong ve sinh',
      'dich vu',
      'sua chua',
      'can chinh',
      'cai dat',
      'chuan doan',
      'cuu ho',
      'van chuyen',
      'giao hang',
    ],
    expenseKeywords: [
      'bang keo',
      'gie lau',
      'khan lau',
      'xang rua',
      'dung dich ve sinh',
      'van phong pham',
      'giay in',
      'tien dien',
      'tien nuoc',
      'cuoc phi',
      'vat tu phu',
      'vat tu tieu hao',
      'chiet khau',
      'chi phi',
    ],
    noteKeywords: ['bien so xe', 'bsx', 'bks', 'ghi chu', 'dien giai', 'so khung', 'so may', 'km hien tai', 'bao hanh'],
  },
  TRADE: {
    type: 'TRADE',
    label: 'Thương mại & Phân phối',
    shortLabel: 'Thương mại',
    description: 'Phù hợp cửa hàng bán buôn/bán lẻ, phân phối hàng hóa, tự tách cước vận chuyển và mã đơn hàng.',
    defaultCodePrefix: 'HH',
    defaultReferenceLabel: 'Đơn hàng / Dự án',
    defaultReferencePatterns: [
      '(?:đơn\\s*h[àa]ng|po|h[ợo]p\\s*đ[ồo]ng|hđ|d[ựư]\\s*[áa]n)\\s*(?:s[oố])?\\s*[:\\-#]?\\s*([A-Za-z0-9\\-\\/._]+)',
    ],
    serviceKeywords: [
      'van chuyen',
      'cuoc van chuyen',
      'phi giao hang',
      'phi boc xep',
      'lap dat',
      'dich vu',
      'bao hanh',
      'tu van',
      'hoa hong',
    ],
    expenseKeywords: [
      'van phong pham',
      'tui nilon',
      'thung carton',
      'bang dinh',
      'chi phi',
      'tien dien',
      'tien nuoc',
      'cuoc vien thong',
      'tiep khach',
      'chiet khau',
    ],
    noteKeywords: ['ghi chu', 'don hang', 'hop dong', 'kem bang ke', 'dien giai', 'so po'],
  },
  CONSTRUCTION: {
    type: 'CONSTRUCTION',
    label: 'Xây dựng & Thi công / Cơ điện (M&E)',
    shortLabel: 'Xây dựng & M&E',
    description: 'Tách vật tư nhập kho với nhân công/ca máy, tự gắn mã Công trình / Hợp đồng từ dòng ghi chú.',
    defaultCodePrefix: 'VT',
    defaultReferenceLabel: 'Công trình / Hợp đồng',
    defaultReferencePatterns: [
      '(?:c[ôo]ng\\s*tr[ìi]nh|ct|h[ợo]p\\s*đ[ồo]ng|hđ|h[ạa]ng\\s*m[ụu]c)\\s*(?:s[oố])?\\s*[:\\-#]?\\s*([^,;()]{2,45})',
    ],
    serviceKeywords: [
      'nhan cong',
      'cong tho',
      'thi cong',
      'lap dat',
      'thue may',
      'ca may',
      'van chuyen',
      'bom be tong',
      'dao dat',
      'khao sat',
      'thiet ke',
      'tu van giam sat',
      'dich vu',
    ],
    expenseKeywords: [
      'vat tu phu',
      'que han',
      'da cat',
      'da mai',
      'bao ho lao dong',
      'chi phi chung',
      'dien nuoc cong truong',
      'van phong pham',
      'chiet khau',
    ],
    noteKeywords: ['cong trinh', 'hang muc', 'hop dong', 'theo bien ban', 'ghi chu', 'dien giai'],
  },
  MANUFACTURING: {
    type: 'MANUFACTURING',
    label: 'Sản xuất & Gia công',
    shortLabel: 'Sản xuất',
    description: 'Quản lý nguyên vật liệu & thành phẩm, tách chi phí gia công ngoài và theo dõi Lệnh sản xuất / Mã lô.',
    defaultCodePrefix: 'NVL',
    defaultReferenceLabel: 'Lệnh sản xuất / Mã lô',
    defaultReferencePatterns: [
      '(?:l[ệe]nh\\s*sx|l[ệe]nh\\s*s[ảa]n\\s*xu[ấa]t|lsx|m[ãa]\\s*l[ôo]|lot)\\s*[:\\-#]?\\s*([A-Za-z0-9\\-\\/._]+)',
    ],
    serviceKeywords: [
      'gia cong',
      'tien cong',
      'van chuyen',
      'kiem dinh',
      'thu nghiem',
      'bao tri may',
      'sua chua may',
      'dich vu',
    ],
    expenseKeywords: [
      'vat tu tieu hao',
      'dau mo boi tron',
      'bao bi dong goi',
      'bang keo',
      'van phong pham',
      'tien dien san xuat',
      'chi phi',
      'chiet khau',
    ],
    noteKeywords: ['lenh san xuat', 'lsx', 'ma lo', 'ghi chu', 'dien giai', 'theo hop dong'],
  },
  SERVICE: {
    type: 'SERVICE',
    label: 'Dịch vụ kỹ thuật & Bảo trì',
    shortLabel: 'Dịch vụ kỹ thuật',
    description: 'Theo dõi linh kiện thay thế tách biệt với phí bảo trì, gắn mã Thiết bị / Phiếu dịch vụ.',
    defaultCodePrefix: 'LK',
    defaultReferenceLabel: 'Thiết bị / Phiếu dịch vụ',
    defaultReferencePatterns: [
      '(?:thi[ếe]t\\s*b[ịi]|m[ãa]\\s*m[áa]y|serial|s\\/n|phi[ếe]u\\s*dv|ticket)\\s*[:\\-#]?\\s*([A-Za-z0-9\\-\\/._]+)',
    ],
    serviceKeywords: [
      'phi bao tri',
      'phi dich vu',
      'cong lap dat',
      'cong sua chua',
      'cong ky thuat',
      'kiem tra',
      've sinh',
      'cai dat',
      'nang cap',
      'ho tro ky thuat',
      'dich vu',
    ],
    expenseKeywords: [
      'vat tu phu',
      'dung dich ve sinh',
      'chi phi di lai',
      'van phong pham',
      'chi phi',
      'chiet khau',
    ],
    noteKeywords: ['thiet bi', 'serial', 'phieu dich vu', 'ghi chu', 'dien giai', 'bao hanh'],
  },
  CUSTOM: {
    type: 'CUSTOM',
    label: 'Đa ngành tùy chỉnh',
    shortLabel: 'Tùy chỉnh',
    description: 'Tự do cấu hình tiền tố mã hàng, nhãn đối tượng theo dõi và bộ quy tắc phân loại riêng.',
    defaultCodePrefix: 'MH',
    defaultReferenceLabel: 'Đối tượng theo dõi',
    defaultReferencePatterns: [
      '(?:bi[eể]n\\s*s[oố]\\s*(?:xe)?|bsx|c[ôo]ng\\s*tr[ìi]nh|h[ợo]p\\s*đ[ồo]ng|đơn\\s*h[àa]ng|lsx)\\s*[:\\-#]?\\s*([^,;()]{2,40})',
    ],
    serviceKeywords: ['cong tho', 'tien cong', 'dich vu', 'van chuyen', 'sua chua', 'lap dat', 'gia cong', 'bao tri'],
    expenseKeywords: ['chi phi', 'van phong pham', 'vat tu tieu hao', 'chiet khau', 'tien dien', 'tien nuoc'],
    noteKeywords: ['ghi chu', 'dien giai', 'bien so xe', 'cong trinh', 'hop dong'],
  },
};

export const INDUSTRY_LIST: IndustryPreset[] = Object.values(INDUSTRY_PRESETS);

/**
 * Extract reference tag (e.g., Biển số xe, Công trình, Hợp đồng, Lệnh SX) from a line's item name.
 */
export function extractReferenceTag(text: string, company: CompanyProfile): string {
  const cleaned = normalizeSpaces(text);
  if (!cleaned) return '';

  const patterns =
    company.referencePatterns && company.referencePatterns.length > 0
      ? company.referencePatterns
      : INDUSTRY_PRESETS[company.industryType].defaultReferencePatterns;

  for (const pat of patterns) {
    try {
      const regex = new RegExp(pat, 'i');
      const match = cleaned.match(regex);
      if (match) {
        const extracted = normalizeSpaces(match[1] ?? match[0]);
        if (extracted) {
          // Format Vietnam vehicle plate neatly uppercase if AUTO
          if (company.industryType === 'AUTO') {
            return extracted.toUpperCase().replace(/\s+/g, '');
          }
          return extracted;
        }
      }
    } catch {
      // Ignore invalid user-entered regex safely
    }
  }

  return '';
}

/**
 * Suggest LineType for a parsed Bangke row based on saved rules -> nature column -> industry keywords.
 */
export function suggestLineClassification(params: {
  itemName: string;
  nature: string;
  quantity: string;
  amount: string;
  company: CompanyProfile;
  savedRulesMap: Map<string, LineType>;
}): {
  lineType: LineType;
  source: 'SAVED_RULE' | 'NATURE' | 'PRESET' | 'DEFAULT';
  extractedRef: string;
} {
  const { itemName, nature, quantity, amount, company, savedRulesMap } = params;
  const normName = normalizeMatchKey(itemName);
  const normNature = normalizeMatchKey(nature);
  const extractedRef = extractReferenceTag(itemName, company);

  // 1. User-saved rule exact match first
  if (normName && savedRulesMap.has(normName)) {
    return {
      lineType: savedRulesMap.get(normName)!,
      source: 'SAVED_RULE',
      extractedRef,
    };
  }

  // 2. Column Tính chất cues (Vietnamese e-invoice standards)
  if (
    normNature.includes('ghi chu') ||
    normNature.includes('dien giai') ||
    normNature === '4' ||
    normNature === 'note'
  ) {
    return { lineType: 'NOTE', source: 'NATURE', extractedRef };
  }

  if (
    normNature.includes('chiet khau') ||
    normNature.includes('cktm') ||
    normNature === '3'
  ) {
    return { lineType: 'EXPENSE', source: 'NATURE', extractedRef };
  }

  // Zero quantity and zero amount with descriptive text => NOTE (e.g. Biển số xe / Công trình row)
  const qtyIsZero = quantity === '0' || quantity === '';
  const amtIsZero = amount === '0' || amount === '';
  if (qtyIsZero && amtIsZero && normName.length > 0) {
    return { lineType: 'NOTE', source: 'PRESET', extractedRef };
  }

  const preset = INDUSTRY_PRESETS[company.industryType] ?? INDUSTRY_PRESETS.TRADE;

  // Check if the row is strictly a reference/note header (e.g., "Biển số xe 51G-123.45")
  if (extractedRef && qtyIsZero) {
    return { lineType: 'NOTE', source: 'PRESET', extractedRef };
  }

  if (preset.noteKeywords.some((kw) => normName.startsWith(kw) || (qtyIsZero && normName.includes(kw)))) {
    return { lineType: 'NOTE', source: 'PRESET', extractedRef };
  }

  if (preset.serviceKeywords.some((kw) => normName.includes(kw))) {
    return { lineType: 'SERVICE', source: 'PRESET', extractedRef };
  }

  const universalExpenseKeywords = [
    'chuyen phat',
    'buu chinh',
    'buu dien',
    'cuoc van chuyen',
    'cuoc phi',
    'cuoc dich vu',
    'phi van chuyen',
    'phi giao hang',
    'phi nen tang',
    'phi dich vu',
    'phi quan ly',
    'phi cau duong',
    'phi thu ho',
    'phi thanh toan',
    'phi luu kho',
    'phi gui xe',
    'phi su dung',
    'phi duy tri',
    'phi thuong nien',
    'phi ho tro',
    'phi xu ly',
    'phu phi',
    'platform fee',
    'transportation fee',
    'service fee',
    'delivery fee',
    'hoa hong',
    'giao nhan',
    'chu ky so',
    'chung thu so',
    'token',
    'hoa don dien tu',
    'phan mem',
    'vien thong',
    'cuoc internet',
    'tien dien',
    'tien nuoc',
    'thue van phong',
    'thue mat bang',
    'van phong pham',
    'giay in',
    'tiep khach',
    'le phi',
    'giam dinh',
    'bao hiem',
    'cong tac phi',
    'quang cao',
    've cau duong',
    'xang ron',
    'dau do',
    'dien thoai',
    'di dong',
    'may chu',
    'ten mien',
    'hosting',
  ];

  if (
    preset.expenseKeywords.some((kw) => normName.includes(kw)) ||
    universalExpenseKeywords.some((kw) => normName.includes(kw))
  ) {
    return { lineType: 'EXPENSE', source: 'PRESET', extractedRef };
  }

  // Default for goods with quantity or value: INVENTORY
  return { lineType: 'INVENTORY', source: 'DEFAULT', extractedRef };
}

export function createDefaultCompany(overrides?: Partial<CompanyProfile>): CompanyProfile {
  const industryType: IndustryType = overrides?.industryType ?? 'AUTO';
  const preset = INDUSTRY_PRESETS[industryType];
  return {
    id: overrides?.id ?? 'comp_default',
    name: overrides?.name ?? 'Công ty TNHH Phụ Tùng & Điện Ô Tô',
    mst: overrides?.mst ?? '0316888999',
    address: overrides?.address ?? 'TP. Hồ Chí Minh',
    industryType,
    codePrefix: overrides?.codePrefix ?? preset.defaultCodePrefix,
    referenceLabel: overrides?.referenceLabel ?? preset.defaultReferenceLabel,
    referencePatterns: overrides?.referencePatterns ?? [...preset.defaultReferencePatterns],
    vatMethod: overrides?.vatMethod ?? 'DEDUCTION',
    costingMethod: overrides?.costingMethod ?? 'WEIGHTED_END',
    createdAt: overrides?.createdAt ?? new Date().toISOString(),
  };
}
