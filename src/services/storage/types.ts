import { CostingMethod, GdtSavedAccount, IndustryType, VatFilingCycle, VatMethod } from '../../types/inventory';

export const PRIMARY_ADMIN_EMAIL = 'thongbao.khaithue@gmail.com';
export const LOCAL_GUEST_UID = 'LOCAL_GUEST';

export type AppMode = 'LOCAL_ALL' | 'CLOUD_HYBRID';
export type UserRole = 'guest' | 'member' | 'admin';
export type LocalInvoiceFileType = 'xml' | 'pdf' | 'zip' | 'xlsx' | 'csv' | 'image';

export interface LightweightDefaultSettings {
  activeEntityId?: string;
  bgColor?: string;
  fontFamily?: string;
  fontSizePx?: number;
  brandName?: string;
  gdtProxyMode?: 'BUILTIN_PROXY' | 'CUSTOM_PROXY';
  gdtCustomProxyUrl?: string;
}

export interface LocalStorageSummary {
  fileCount: number;
  totalBytes: number;
  lastReportedAt: string;
}

export interface CloudUsageSnapshot {
  entityCount: number;
  summaryCount: number;
  invoiceIndexCount: number;
  estimatedBytes: number;
  updatedAt: string;
}

export interface LocalProfileRecord {
  ownerUid: string;
  displayName: string;
  phone: string;
  defaultSettings: LightweightDefaultSettings;
  updatedAt: string;
}

export interface StorageEntityRecord {
  id: string;
  ownerUid: string;
  mst: string;
  tenDonVi: string;
  diaChi: string;
  cheDoKeToan: string;
  nganhNghe: IndustryType;
  vatMethod?: VatMethod;
  vatFilingCycle?: VatFilingCycle;
  vatOpeningDeductible?: string;
  costingMethod?: CostingMethod;
  codePrefix?: string;
  referenceLabel?: string;
  referencePatterns?: string[];
  gdtSavedAccount?: GdtSavedAccount | null;
  createdAt: string;
  updatedAt: string;
}

export interface SummaryMetricRecord {
  id: string;
  ownerUid: string;
  entityId: string;
  periodKey: string;
  tongDoanhThu: number;
  tongChiPhi: number;
  tongThueGTGT_DauVao: number;
  tongThueGTGT_DauRa: number;
  soLuongHDMua: number;
  soLuongHDBan: number;
  congNoPhaiThu: number;
  congNoPhaiTra: number;
  trangThaiKhoaKy: boolean;
  updatedAt: string;
}

export interface LocalFileRef {
  fileName: string;
  fileSize: number;
  fileType: LocalInvoiceFileType;
  sha256Hash: string;
}

export interface InvoiceIndexRecord {
  id: string;
  ownerUid: string;
  entityId: string;
  invoiceKey: string;
  loai: 'PURCHASE' | 'SALE';
  kyHieu: string;
  soHoaDon: string;
  ngayLap: string;
  mstDoiTac: string;
  tenDoiTac: string;
  tienChuaThue: number;
  tienThue: number;
  tongTienThanhToan: number;
  trangThai: string;
  localFileRef?: LocalFileRef | null;
  updatedAt: string;
}

export interface LocalInvoiceFileRecord {
  id: string;
  ownerUid: string;
  entityId: string;
  invoiceKey: string;
  sha256Hash: string;
  fileName: string;
  fileType: LocalInvoiceFileType;
  fileSize: number;
  rawBlob: Blob;
  parsedItems?: unknown[];
  storedAt: string;
}

export interface AllowedUserRecord {
  email: string;
  uid: string | null;
  displayName: string;
  photoURL: string;
  role: 'admin' | 'member';
  active: boolean;
  aiEnabled: boolean;
  note: string;
  quotaLimitMB: number;
  addedBy: string;
  createdAt: string;
  lastLoginAt: string | null;
  updatedAt: string;
}

export interface CloudUserDoc {
  uid: string;
  email: string;
  displayName: string;
  phone: string;
  photoURL: string;
  defaultSettings: LightweightDefaultSettings;
  localStorageSummary: LocalStorageSummary;
  usageSnapshot: CloudUsageSnapshot;
  createdAt: string;
  lastLoginAt: string;
  updatedAt: string;
}

export interface EmailUsageMeterRow {
  email: string;
  uid: string | null;
  displayName: string;
  role: 'admin' | 'member';
  active: boolean;
  note: string;
  quotaLimitMB: number;
  entityCount: number;
  summaryCount: number;
  invoiceIndexCount: number;
  estimatedCloudBytes: number;
  usagePercent: number;
  localFileCount: number;
  localTotalBytes: number;
  localLastReportedAt: string | null;
  lastLoginAt: string | null;
}

export interface IProfileRepository {
  getProfile(): Promise<LocalProfileRecord | null>;
  saveProfile(profile: Partial<LocalProfileRecord>): Promise<void>;
  updateLocalSummary?(summary: LocalStorageSummary): Promise<void>;
  updateUsageSnapshot?(snapshot: CloudUsageSnapshot): Promise<void>;
}

export interface IEntityRepository {
  listEntities(): Promise<StorageEntityRecord[]>;
  upsertEntity(entity: StorageEntityRecord): Promise<void>;
  upsertEntitiesBatch(
    entities: StorageEntityRecord[],
    options?: { pruneMissing?: boolean }
  ): Promise<{ deletedCount: number }>;
  deleteEntity(entityId: string): Promise<void>;
}

export interface ISummaryRepository {
  listSummaries(entityId?: string): Promise<SummaryMetricRecord[]>;
  upsertSummary(metric: SummaryMetricRecord): Promise<void>;
  upsertSummariesBatch(metrics: SummaryMetricRecord[]): Promise<void>;
  deleteSummary(id: string): Promise<void>;
}

export interface IInvoiceIndexRepository {
  listInvoiceIndexes(entityId?: string): Promise<InvoiceIndexRecord[]>;
  upsertInvoiceIndex(item: InvoiceIndexRecord): Promise<void>;
  upsertInvoiceIndexesBatch(items: InvoiceIndexRecord[]): Promise<void>;
  deleteInvoiceIndex(id: string): Promise<void>;
}

export interface IStorageRepositories {
  mode: AppMode;
  ownerUid: string;
  profileRepo: IProfileRepository;
  entityRepo: IEntityRepository;
  summaryRepo: ISummaryRepository;
  invoiceIndexRepo: IInvoiceIndexRepository;
}
