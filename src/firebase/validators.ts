import {
  CompanyProfile,
  CostingMethod,
  GdtProxyConfig,
  IndustryType,
  TaxInvoiceRecord,
  UiAppearanceSettings,
  VatFilingCycle,
  VatMethod,
} from '../types/inventory';

/**
 * Validation constants synchronized verbatim with firebase-blueprint.json & firestore.rules.
 */
export const BLUEPRINT_LIMITS = {
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  ID_MAX: 128,
  EMAIL_MAX: 320,
  DISPLAY_NAME_MAX: 200,
  PHOTO_URL_MAX: 1000,
  ISO_TS_MAX: 64,
  COMPANY_COUNT_MAX: 500,
  COMPANY_NAME_MAX: 300,
  MST_MAX: 32,
  ADDRESS_MAX: 500,
  CODE_PREFIX_MAX: 20,
  REF_LABEL_MAX: 120,
  REF_PATTERNS_MAX: 30,
  REF_PATTERN_ITEM_MAX: 200,
  UI_BG_MAX: 20,
  UI_FONT_MAX: 40,
  UI_FONT_SIZE_MIN: 10,
  UI_FONT_SIZE_MAX: 24,
  UI_BRAND_MAX: 100,
  UI_LOGO_MAX: 300000,
  UI_ICON_MAX: 200000,
  PROXY_URL_MAX: 500,
  GDT_USER_MAX: 64,
  GDT_CIPHER_MAX: 2000,
  RECORD_HASH_MAX: 64,
  RECORD_PAYLOAD_MAX_KEYS: 80,
  TAX_RAW_XML_CLOUD_MAX: 180000,
} as const;

export const ALLOWED_INDUSTRY_TYPES: readonly IndustryType[] = [
  'AUTO',
  'TRADE',
  'CONSTRUCTION',
  'MANUFACTURING',
  'SERVICE',
  'CUSTOM',
];

export const ALLOWED_VAT_METHODS: readonly VatMethod[] = ['DEDUCTION', 'DIRECT'];
export const ALLOWED_VAT_CYCLES: readonly VatFilingCycle[] = ['MONTHLY', 'QUARTERLY'];
export const ALLOWED_COSTING_METHODS: readonly CostingMethod[] = [
  'WEIGHTED_END',
  'WEIGHTED_MOVING',
  'FIFO',
];

export type CloudRecordType =
  | 'importBatch'
  | 'invoice'
  | 'invoiceLine'
  | 'product'
  | 'productAlias'
  | 'uomConversion'
  | 'classificationRule'
  | 'openingBalance'
  | 'stockAdjustment'
  | 'closedPeriod'
  | 'dismissedMergePair'
  | 'taxInvoice';

export const ALLOWED_RECORD_TYPES: readonly CloudRecordType[] = [
  'importBatch',
  'invoice',
  'invoiceLine',
  'product',
  'productAlias',
  'uomConversion',
  'classificationRule',
  'openingBalance',
  'stockAdjustment',
  'closedPeriod',
  'dismissedMergePair',
  'taxInvoice',
];

function clampString(value: unknown, maxLen: number, fallback = ''): string {
  const s = typeof value === 'string' ? value.trim() : fallback;
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

/**
 * Deterministic 32-bit FNV-1a hex hash for compact content fingerprints and ID fallbacks.
 */
export function fnv1aHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0xdeadbeef;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Guarantees a Firestore document ID adheres strictly to `^[a-zA-Z0-9_-]+$` and length <= 128.
 */
export function toSafeFirestoreId(rawId: string, prefix = 'doc'): string {
  const trimmed = (rawId || '').trim();
  if (
    trimmed.length >= 1 &&
    trimmed.length <= BLUEPRINT_LIMITS.ID_MAX &&
    BLUEPRINT_LIMITS.ID_PATTERN.test(trimmed)
  ) {
    return trimmed;
  }
  const cleaned = trimmed.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  const hash = fnv1aHash(trimmed || prefix);
  const candidate = `${prefix}_${cleaned ? `${cleaned}_` : ''}${hash}`.slice(0, BLUEPRINT_LIMITS.ID_MAX);
  return BLUEPRINT_LIMITS.ID_PATTERN.test(candidate) ? candidate : `${prefix}_${hash}`;
}

/**
 * Deeply strips `undefined`, functions, and non-finite numbers so native Firestore Maps/Lists are clean.
 */
export function stripUndefinedDeep<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (typeof value === 'number') {
    return (Number.isFinite(value) ? value : 0) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined && typeof item !== 'function')
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined || typeof v === 'function') continue;
      out[k] = stripUndefinedDeep(v);
    }
    return out as T;
  }
  return value;
}

export function sanitizeUserAccountFields(params: {
  ownerId: string;
  email: string;
  displayName: string;
  photoURL?: string | null;
  activeCompanyId: string;
  companyCount: number;
  lastSyncedAt?: string;
}): Record<string, unknown> {
  const result: Record<string, unknown> = {
    ownerId: toSafeFirestoreId(params.ownerId, 'usr'),
    email: clampString(params.email, BLUEPRINT_LIMITS.EMAIL_MAX),
    displayName: clampString(params.displayName || params.email || 'Người dùng', BLUEPRINT_LIMITS.DISPLAY_NAME_MAX),
    activeCompanyId: clampString(params.activeCompanyId, BLUEPRINT_LIMITS.ID_MAX),
    companyCount: Math.max(0, Math.min(BLUEPRINT_LIMITS.COMPANY_COUNT_MAX, Math.floor(params.companyCount || 0))),
  };
  if (params.photoURL && params.photoURL.trim()) {
    result.photoURL = clampString(params.photoURL, BLUEPRINT_LIMITS.PHOTO_URL_MAX);
  }
  if (params.lastSyncedAt && params.lastSyncedAt.trim()) {
    result.lastSyncedAt = clampString(params.lastSyncedAt, BLUEPRINT_LIMITS.ISO_TS_MAX);
  }
  return result;
}

export function sanitizeWorkspaceSettingFields(params: {
  ownerId: string;
  settingId: string;
  uiAppearance: UiAppearanceSettings;
  gdtProxyConfig: GdtProxyConfig;
}): Record<string, unknown> {
  const ui: Record<string, unknown> = {
    bgColor: clampString(params.uiAppearance.bgColor || '#f8fafc', BLUEPRINT_LIMITS.UI_BG_MAX, '#f8fafc'),
    fontFamily: clampString(params.uiAppearance.fontFamily || 'Inter', BLUEPRINT_LIMITS.UI_FONT_MAX, 'Inter'),
    fontSizePx: Math.max(
      BLUEPRINT_LIMITS.UI_FONT_SIZE_MIN,
      Math.min(BLUEPRINT_LIMITS.UI_FONT_SIZE_MAX, Math.round(params.uiAppearance.fontSizePx || 14))
    ),
    brandName: clampString(
      params.uiAppearance.brandName || 'Quản Lý Doanh Nghiệp',
      BLUEPRINT_LIMITS.UI_BRAND_MAX,
      'Quản Lý Doanh Nghiệp'
    ),
  };
  if (
    typeof params.uiAppearance.logoDataUrl === 'string' &&
    params.uiAppearance.logoDataUrl.length > 0 &&
    params.uiAppearance.logoDataUrl.length <= BLUEPRINT_LIMITS.UI_LOGO_MAX
  ) {
    ui.logoDataUrl = params.uiAppearance.logoDataUrl;
  }
  if (
    typeof params.uiAppearance.iconDataUrl === 'string' &&
    params.uiAppearance.iconDataUrl.length > 0 &&
    params.uiAppearance.iconDataUrl.length <= BLUEPRINT_LIMITS.UI_ICON_MAX
  ) {
    ui.iconDataUrl = params.uiAppearance.iconDataUrl;
  }

  const proxyMode =
    params.gdtProxyConfig.mode === 'CUSTOM_PROXY' ? 'CUSTOM_PROXY' : 'BUILTIN_PROXY';
  const proxy = {
    mode: proxyMode,
    customProxyUrl: clampString(params.gdtProxyConfig.customProxyUrl || '', BLUEPRINT_LIMITS.PROXY_URL_MAX),
  };

  return {
    ownerId: toSafeFirestoreId(params.ownerId, 'usr'),
    settingId: toSafeFirestoreId(params.settingId, 'workspace'),
    uiAppearance: ui,
    gdtProxyConfig: proxy,
  };
}

export function sanitizeCloudCompanyFields(params: {
  ownerId: string;
  company: CompanyProfile;
  stats: { invoiceCount: number; productCount: number; taxInvoiceCount: number };
}): { docId: string; data: Record<string, unknown> } {
  const c = params.company;
  const docId = toSafeFirestoreId(c.id, 'comp');
  const industryType: IndustryType = ALLOWED_INDUSTRY_TYPES.includes(c.industryType)
    ? c.industryType
    : 'CUSTOM';
  const vatMethod: VatMethod = ALLOWED_VAT_METHODS.includes(c.vatMethod) ? c.vatMethod : 'DEDUCTION';
  const vatFilingCycle: VatFilingCycle =
    c.vatFilingCycle && ALLOWED_VAT_CYCLES.includes(c.vatFilingCycle)
      ? c.vatFilingCycle
      : 'QUARTERLY';
  const costingMethod: CostingMethod = ALLOWED_COSTING_METHODS.includes(c.costingMethod)
    ? c.costingMethod
    : 'WEIGHTED_END';

  const patterns = (Array.isArray(c.referencePatterns) ? c.referencePatterns : [])
    .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
    .slice(0, BLUEPRINT_LIMITS.REF_PATTERNS_MAX)
    .map((p) => p.trim().slice(0, BLUEPRINT_LIMITS.REF_PATTERN_ITEM_MAX));

  const data: Record<string, unknown> = {
    ownerId: toSafeFirestoreId(params.ownerId, 'usr'),
    companyId: docId,
    name: clampString(c.name || 'Doanh nghiệp chưa đặt tên', BLUEPRINT_LIMITS.COMPANY_NAME_MAX, 'Doanh nghiệp'),
    mst: clampString(c.mst || '', BLUEPRINT_LIMITS.MST_MAX),
    address: clampString(c.address || '', BLUEPRINT_LIMITS.ADDRESS_MAX),
    industryType,
    vatMethod,
    vatFilingCycle,
    costingMethod,
    codePrefix: clampString(c.codePrefix || 'HH', BLUEPRINT_LIMITS.CODE_PREFIX_MAX, 'HH'),
    referenceLabel: clampString(c.referenceLabel || 'Đối tượng', BLUEPRINT_LIMITS.REF_LABEL_MAX, 'Đối tượng'),
    referencePatterns: patterns,
    stats: {
      invoiceCount: Math.max(0, Math.min(1000000, Math.floor(params.stats.invoiceCount || 0))),
      productCount: Math.max(0, Math.min(1000000, Math.floor(params.stats.productCount || 0))),
      taxInvoiceCount: Math.max(0, Math.min(1000000, Math.floor(params.stats.taxInvoiceCount || 0))),
    },
  };

  if (typeof c.vatOpeningDeductible === 'string' && c.vatOpeningDeductible.trim()) {
    data.vatOpeningDeductible = clampString(c.vatOpeningDeductible, 40);
  }

  if (
    c.gdtSavedAccount &&
    c.gdtSavedAccount.encryptedPassword &&
    c.gdtSavedAccount.encryptedPassword.version === 1 &&
    c.gdtSavedAccount.encryptedPassword.ciphertextB64.length <= BLUEPRINT_LIMITS.GDT_CIPHER_MAX
  ) {
    const ep = c.gdtSavedAccount.encryptedPassword;
    data.gdtSavedAccount = {
      username: clampString(c.gdtSavedAccount.username, BLUEPRINT_LIMITS.GDT_USER_MAX),
      encryptedPassword: {
        version: 1,
        alg: 'AES-GCM',
        kdf: 'PBKDF2-SHA256',
        iterations: Math.max(10000, Math.min(1000000, Math.floor(ep.iterations || 100000))),
        saltB64: clampString(ep.saltB64, 200),
        ivB64: clampString(ep.ivB64, 200),
        ciphertextB64: clampString(ep.ciphertextB64, BLUEPRINT_LIMITS.GDT_CIPHER_MAX),
      },
      savedAt: clampString(c.gdtSavedAccount.savedAt, BLUEPRINT_LIMITS.ISO_TS_MAX),
      updatedAt: clampString(c.gdtSavedAccount.updatedAt, BLUEPRINT_LIMITS.ISO_TS_MAX),
    };
  }

  return { docId, data };
}

export function sanitizeDatasetRecordFields(params: {
  ownerId: string;
  companyId: string;
  recordType: CloudRecordType;
  rawId: string;
  payload: Record<string, unknown>;
}): { docId: string; contentHash: string; data: Record<string, unknown> } {
  const safeCompanyId = toSafeFirestoreId(params.companyId, 'comp');
  const safeRecordId = toSafeFirestoreId(`${params.recordType}_${params.rawId}`, 'rec');

  let cleanedPayload = stripUndefinedDeep(params.payload);

  // Guard 1MB Firestore document limit on TaxInvoiceRecord rawXml / oversized notice04.rawXml
  if (params.recordType === 'taxInvoice') {
    const ti = cleanedPayload as unknown as Partial<TaxInvoiceRecord>;
    if (typeof ti.rawXml === 'string' && ti.rawXml.length > BLUEPRINT_LIMITS.TAX_RAW_XML_CLOUD_MAX) {
      const { rawXml: _omitXml, ...rest } = cleanedPayload;
      cleanedPayload = rest;
    }
    if (
      ti.notice04 &&
      typeof ti.notice04.rawNoticeXml === 'string' &&
      ti.notice04.rawNoticeXml.length > BLUEPRINT_LIMITS.TAX_RAW_XML_CLOUD_MAX
    ) {
      cleanedPayload = {
        ...cleanedPayload,
        notice04: { ...ti.notice04, rawNoticeXml: undefined },
      };
      cleanedPayload = stripUndefinedDeep(cleanedPayload);
    }
  }

  // Enforce max 80 top-level keys on payload map (matches firestore.rules)
  const keys = Object.keys(cleanedPayload);
  if (keys.length > BLUEPRINT_LIMITS.RECORD_PAYLOAD_MAX_KEYS) {
    const trimmed: Record<string, unknown> = {};
    for (const k of keys.slice(0, BLUEPRINT_LIMITS.RECORD_PAYLOAD_MAX_KEYS)) {
      trimmed[k] = cleanedPayload[k];
    }
    cleanedPayload = trimmed;
  }

  const contentHash = fnv1aHash(JSON.stringify(cleanedPayload));
  return {
    docId: safeRecordId,
    contentHash,
    data: {
      ownerId: toSafeFirestoreId(params.ownerId, 'usr'),
      companyId: safeCompanyId,
      recordId: safeRecordId,
      recordType: params.recordType,
      contentHash: clampString(contentHash, BLUEPRINT_LIMITS.RECORD_HASH_MAX),
      payload: cleanedPayload,
    },
  };
}
