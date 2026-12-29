import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  BackupHistoryEntry,
  ClassificationRule,
  ClosedPeriod,
  CompanyDataset,
  CompanyProfile,
  CostingMethod,
  GdtProxyConfig,
  ImportBatch,
  ImportPreviewResult,
  Invoice,
  InvoiceLine,
  LedgerCalculationResult,
  OpeningBalance,
  Product,
  ProductAlias,
  StockAdjustment,
  TaxInvoiceRecord,
  UiAppearanceSettings,
  UomConversion,
} from '../types/inventory';
import * as db from '../db/indexedDb';
import { calculateLedger, computePeriodSnapshots } from '../engines/inventoryEngine';
import {
  clearLocalDevicePassword,
  decryptSecretWithPin,
  encryptSecretWithPin,
  loadLocalDevicePassword,
  saveLocalDevicePassword,
} from '../utils/credentialVault';
import { CompanyExcelImportRow } from '../utils/excelDecrypt';
import { createDefaultCompany, INDUSTRY_PRESETS } from '../utils/industryPresets';
import { createId, normalizeMatchKey, normalizeMst, normalizeSpaces, normalizeUnit } from '../utils/normalize';
import {
  applyUiAppearanceToDocument,
  DEFAULT_UI_APPEARANCE,
  loadCachedUiAppearance,
  sanitizeUiAppearance,
  saveCachedUiAppearance,
} from '../utils/uiAppearance';
import {
  BACKUP_RETENTION_DAYS,
  checkDirectoryPermission,
  CompanyBackupFileInput,
  createSessionBackupFileName,
  downloadBackupJsonFile,
  FolderPermissionState,
  isDirectoryPickerSupported,
  LocalDirectoryHandle,
  pickLocalBackupDirectory,
  writeBackupToDirectory,
  writeCompanyFilesToBackupDirectory,
} from '../utils/localBackupManager';

export type AppView =
  | 'dashboard'
  | 'import'
  | 'tax-invoices'
  | 'vouchers'
  | 'catalog'
  | 'operations'
  | 'reports'
  | 'payroll'
  | 'settings';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  text: string;
}

export interface NavigationTarget {
  view: AppView;
  tab?: string;
  productId?: string;
  invoiceId?: string;
  referenceTag?: string;
}

export type GdtPipelineStage = 'LIST' | 'DETAILS' | 'XML' | 'EXCEL' | 'PDF_A4' | 'ARCHIVE';

export interface GdtDownloadLockState {
  active: boolean;
  stage: GdtPipelineStage;
  stageLabel: string;
  detailText: string;
  statusNote?: string;
  currentCount: number;
  totalCount: number;
  fetchedInvoices: number;
  percent: number;
  destinationLabel: string;
  startedAtMs: number;
  aborting?: boolean;
}

interface AppContextValue {
  loading: boolean;
  companies: CompanyProfile[];
  activeCompanyId: string;
  dataset: CompanyDataset | null;
  ledger: LedgerCalculationResult;
  activeView: AppView;
  navContext: NavigationTarget;
  toasts: ToastMessage[];
  navigate: (target: NavigationTarget) => void;
  notify: (text: string, type?: ToastMessage['type']) => void;
  dismissToast: (id: string) => void;
  refreshDataset: () => Promise<void>;
  switchCompany: (companyId: string) => Promise<void>;
  createCompany: (company: CompanyProfile) => Promise<void>;
  updateCompany: (company: CompanyProfile) => Promise<void>;
  removeCompany: (companyId: string) => Promise<void>;
  importCompaniesBatch: (
    rows: CompanyExcelImportRow[],
    options?: { pinForTaxPasswords?: string; rememberPasswordsOnDevice?: boolean }
  ) => Promise<{ createdCount: number; updatedCount: number; encryptedTaxCount: number }>;
  uiAppearance: UiAppearanceSettings;
  updateUiAppearance: (patch: Partial<UiAppearanceSettings>) => Promise<void>;
  resetUiAppearance: () => Promise<void>;
  commitImport: (params: {
    batch: ImportBatch;
    invoices: Invoice[];
    lines: InvoiceLine[];
    newProducts: Product[];
    newRules: ClassificationRule[];
  }) => Promise<void>;
  cancelImportBatch: (batchId: string) => Promise<void>;
  upsertProduct: (product: Product) => Promise<void>;
  removeProduct: (productId: string) => Promise<void>;
  updateProductsBatch: (
    productIds: string[],
    patch: { baseUnit?: string; minStock?: string; note?: string }
  ) => Promise<number>;
  removeProductsBatch: (productIds: string[]) => Promise<{ deletedCount: number; lockedCount: number }>;
  importProductsBatch: (products: Product[], aliases: ProductAlias[]) => Promise<void>;
  mergeProductInto: (sourceId: string, targetId: string) => Promise<void>;
  dismissMergeSuggestion: (productAId: string, productBId: string) => Promise<void>;
  addAlias: (productId: string, aliasName: string) => Promise<void>;
  removeAlias: (aliasId: string) => Promise<void>;
  upsertUomConversion: (conv: UomConversion) => Promise<void>;
  removeUomConversion: (id: string) => Promise<void>;
  upsertClassificationRule: (rule: ClassificationRule) => Promise<void>;
  removeClassificationRule: (id: string) => Promise<void>;
  editInvoiceLine: (line: InvoiceLine, rememberRule?: boolean) => Promise<void>;
  upsertOpeningBalance: (ob: OpeningBalance) => Promise<void>;
  importOpeningBalances: (obs: OpeningBalance[], newProducts: Product[]) => Promise<void>;
  removeOpeningBalance: (id: string) => Promise<void>;
  addStockAdjustment: (adj: StockAdjustment) => Promise<void>;
  removeStockAdjustment: (id: string) => Promise<void>;
  changeCostingMethod: (method: CostingMethod) => Promise<void>;
  lockPeriod: (periodKey: string) => Promise<void>;
  unlockPeriod: (periodKey: string) => Promise<void>;
  exportJsonBackup: (scope: 'SINGLE' | 'ALL') => Promise<void>;
  restoreJsonBackup: (file: File, replaceAll: boolean) => Promise<void>;
  generateNextProductCode: (extraExistingCodes?: Set<string>) => string;
  // Local auto-backup & session lifecycle
  directoryPickerSupported: boolean;
  showFirstRunModal: boolean;
  openFirstRunModal: () => void;
  completeFirstRun: () => Promise<void>;
  showExitModal: boolean;
  openExitModal: () => void;
  closeExitModal: () => void;
  backupFolderName: string | null;
  backupPermissionState: FolderPermissionState;
  autoBackupEnabled: boolean;
  backupHistory: BackupHistoryEntry[];
  hasUnsavedSessionChanges: boolean;
  markSessionDirty: () => void;
  lastSessionBackupAt: string | null;
  backupInProgress: boolean;
  selectBackupFolder: (runImmediateBackup?: boolean) => Promise<boolean>;
  reconnectBackupFolderPermission: (runImmediateBackup?: boolean) => Promise<boolean>;
  clearBackupFolder: () => Promise<void>;
  setAutoBackupEnabled: (enabled: boolean) => Promise<void>;
  runSessionBackup: (
    trigger: 'EXIT_SESSION' | 'AUTO_SESSION' | 'MANUAL_FOLDER',
    options?: { allowDownloadFallback?: boolean; silent?: boolean }
  ) => Promise<{ ok: boolean; entry?: BackupHistoryEntry; mode?: 'FOLDER' | 'DOWNLOAD'; error?: string }>;
  clearBackupHistoryLog: () => Promise<void>;
  saveCompanyBackupFiles: (params: {
    companyMst: string;
    companyName?: string;
    files: CompanyBackupFileInput[];
    requestPermissionIfNeeded?: boolean;
    customRootHandle?: LocalDirectoryHandle | null;
  }) => Promise<{
    ok: boolean;
    savedCount: number;
    failedCount: number;
    rootFolderName?: string;
    companyFolderName?: string;
    reason?: 'NO_FOLDER' | 'PERMISSION_DENIED' | 'UNSUPPORTED' | 'ERROR';
    error?: string;
  }>;
  // GDT Tax Invoices & direct handoff to ImportView
  gdtProxyConfig: GdtProxyConfig;
  updateGdtProxyConfig: (
    cfg: GdtProxyConfig,
    options?: { silent?: boolean; skipDirty?: boolean }
  ) => Promise<void>;
  saveCompanyGdtAccount: (params: {
    username: string;
    password: string;
    pin: string;
    rememberOnDevice: boolean;
  }) => Promise<void>;
  unlockCompanyGdtAccount: (
    pin: string,
    rememberOnDevice: boolean
  ) => Promise<{ username: string; password: string }>;
  loadSavedCompanyGdtPassword: () => Promise<{ username: string; password: string } | null>;
  removeCompanyGdtAccount: () => Promise<void>;
  upsertTaxInvoices: (records: TaxInvoiceRecord[], silent?: boolean) => Promise<void>;
  upsertTaxInvoicesForCompany: (companyId: string, records: TaxInvoiceRecord[]) => Promise<void>;
  removeTaxInvoices: (ids: string[]) => Promise<void>;
  clearTaxInvoices: () => Promise<void>;
  pendingImportPreview: ImportPreviewResult | null;
  pushPreviewToImport: (preview: ImportPreviewResult) => void;
  consumePendingImportPreview: () => void;
  // Global GDT download lock (blocks tab switching, company switching, exit & warns on page unload)
  gdtDownloadLock: GdtDownloadLockState | null;
  setGdtDownloadLock: React.Dispatch<React.SetStateAction<GdtDownloadLockState | null>>;
  registerGdtAbortHandler: (fn: (() => void) | null) => void;
  triggerGdtAbort: () => void;
  // Local revision counter & reload hook for Firebase cloud sync
  dataVersion: number;
  reloadAfterCloudSync: (preferredCompanyId?: string) => Promise<void>;
}

const EMPTY_LEDGER: LedgerCalculationResult = {
  stockCards: {},
  currentStockByProduct: {},
  lineCogsByLineId: {},
  negativeAlerts: [],
  availablePeriods: [],
};

const ACTIVE_COMPANY_STORAGE_KEY = 'sokhoviet_active_company_id';

function safeGetStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or privacy-mode restrictions
  }
}

const AppContext = createContext<AppContextValue | null>(null);

const META_FIRST_RUN = 'firstRunCompleted';
const META_BACKUP_DIR_HANDLE = 'backupDirectoryHandle';
const META_BACKUP_FOLDER_NAME = 'backupFolderName';
const META_AUTO_BACKUP_ENABLED = 'autoBackupEnabled';
const META_GDT_PROXY_CONFIG = 'gdtProxyConfig';
const META_UI_APPEARANCE = 'uiAppearance';

const DEFAULT_GDT_PROXY_CONFIG: GdtProxyConfig = {
  mode: 'BUILTIN_PROXY',
  customProxyUrl: '',
};

export const AppProvider: React.FC<{ children: React.ReactNode; ownerNamespace?: string }> = ({
  children,
  ownerNamespace = 'LOCAL_GUEST',
}) => {
  const activeCompanyStorageKey = `${ACTIVE_COMPANY_STORAGE_KEY}_${ownerNamespace}`;
  const [loading, setLoading] = useState(true);
  const [companies, setCompanies] = useState<CompanyProfile[]>([]);
  const [activeCompanyId, setActiveCompanyId] = useState<string>('');
  const [dataset, setDataset] = useState<CompanyDataset | null>(null);
  const [navContext, setNavContext] = useState<NavigationTarget>({ view: 'dashboard' });
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [gdtProxyConfig, setGdtProxyConfig] = useState<GdtProxyConfig>(DEFAULT_GDT_PROXY_CONFIG);
  const [uiAppearance, setUiAppearance] = useState<UiAppearanceSettings>(() => loadCachedUiAppearance());
  const [pendingImportPreview, setPendingImportPreview] = useState<ImportPreviewResult | null>(null);
  const [gdtDownloadLock, setGdtDownloadLock] = useState<GdtDownloadLockState | null>(null);
  const [dataVersion, setDataVersion] = useState<number>(0);
  const gdtDownloadLockRef = useRef<GdtDownloadLockState | null>(null);
  const gdtAbortHandlerRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    gdtDownloadLockRef.current = gdtDownloadLock;
  }, [gdtDownloadLock]);

  useEffect(() => {
    applyUiAppearanceToDocument(uiAppearance);
  }, [uiAppearance]);

  // Local folder auto-backup & first-run/exit modal states
  const directoryPickerSupported = useMemo(() => isDirectoryPickerSupported(), []);
  const [showFirstRunModal, setShowFirstRunModal] = useState(false);
  const [showExitModal, setShowExitModal] = useState(false);
  const [backupFolderName, setBackupFolderName] = useState<string | null>(null);
  const [backupPermissionState, setBackupPermissionState] = useState<FolderPermissionState>(
    directoryPickerSupported ? 'unset' : 'unsupported'
  );
  const [autoBackupEnabled, setAutoBackupEnabledState] = useState<boolean>(true);
  const [backupHistory, setBackupHistory] = useState<BackupHistoryEntry[]>([]);
  const [hasUnsavedSessionChanges, setHasUnsavedSessionChanges] = useState<boolean>(false);
  const [lastSessionBackupAt, setLastSessionBackupAt] = useState<string | null>(null);
  const [backupInProgress, setBackupInProgress] = useState<boolean>(false);

  const backupDirHandleRef = useRef<LocalDirectoryHandle | null>(null);
  const sessionBackupFileNameRef = useRef<string>(createSessionBackupFileName());
  const autoBackupTimerRef = useRef<number | null>(null);
  const hasUnsavedRef = useRef<boolean>(false);
  const autoBackupEnabledRef = useRef<boolean>(true);
  const permissionStateRef = useRef<FolderPermissionState>(directoryPickerSupported ? 'unset' : 'unsupported');
  const backupInProgressRef = useRef<boolean>(false);

  useEffect(() => {
    hasUnsavedRef.current = hasUnsavedSessionChanges;
  }, [hasUnsavedSessionChanges]);

  useEffect(() => {
    autoBackupEnabledRef.current = autoBackupEnabled;
  }, [autoBackupEnabled]);

  useEffect(() => {
    permissionStateRef.current = backupPermissionState;
  }, [backupPermissionState]);

  const notify = useCallback((text: string, type: ToastMessage['type'] = 'success') => {
    const id = createId('toast');
    setToasts((prev) => [...prev, { id, type, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const navigate = useCallback(
    (target: NavigationTarget) => {
      if (gdtDownloadLockRef.current?.active) {
        notify(
          'Hệ thống đang tải hóa đơn từ Tổng cục Thuế — không thể chuyển sang tab khác cho đến khi hoàn tất.',
          'error'
        );
        return;
      }
      setNavContext(target);
    },
    [notify]
  );

  const registerGdtAbortHandler = useCallback((fn: (() => void) | null) => {
    gdtAbortHandlerRef.current = fn;
  }, []);

  const triggerGdtAbort = useCallback(() => {
    setGdtDownloadLock((prev) => (prev ? { ...prev, aborting: true } : prev));
    gdtAbortHandlerRef.current?.();
  }, []);

  const refreshBackupHistory = useCallback(async () => {
    const hist = await db.getBackupHistory();
    setBackupHistory(hist);
  }, []);

  const loadForCompany = useCallback(async (companyId: string) => {
    const ds = await db.loadCompanyDataset(companyId);
    setDataset(ds);
  }, []);

  const initApp = useCallback(async () => {
    // Immediately wipe all in-memory business state before switching owner namespace (RAM isolation)
    setLoading(true);
    setCompanies([]);
    setActiveCompanyId('');
    setDataset(null);
    setPendingImportPreview(null);
    setBackupHistory([]);
    setHasUnsavedSessionChanges(false);
    setLastSessionBackupAt(null);
    setShowFirstRunModal(false);

    try {
      await db.setActiveOwnerNamespace(ownerNamespace);
      const list = await db.ensureCompaniesInitialized();
      setCompanies(list);
      const savedId =
        safeGetStorage(activeCompanyStorageKey) ??
        (ownerNamespace === 'LOCAL_GUEST' ? safeGetStorage(ACTIVE_COMPANY_STORAGE_KEY) : null);
      const targetId = list.some((c) => c.id === savedId) ? savedId! : list[0].id;
      setActiveCompanyId(targetId);
      safeSetStorage(activeCompanyStorageKey, targetId);
      await loadForCompany(targetId);

      // Load local backup configuration, saved directory handle, proxy config, UI appearance, and history
      const [firstRunDone, hasBizData, savedHandle, savedFolderName, savedAutoEnabled, hist, savedProxy, savedUi] =
        await Promise.all([
          db.getAppMeta<boolean>(META_FIRST_RUN),
          db.hasExistingBusinessData(),
          db.getAppMeta<LocalDirectoryHandle>(META_BACKUP_DIR_HANDLE),
          db.getAppMeta<string>(META_BACKUP_FOLDER_NAME),
          db.getAppMeta<boolean>(META_AUTO_BACKUP_ENABLED),
          db.getBackupHistory(),
          db.getAppMeta<GdtProxyConfig>(META_GDT_PROXY_CONFIG),
          db.getAppMeta<UiAppearanceSettings>(META_UI_APPEARANCE),
        ]);

      setBackupHistory(hist);
      setAutoBackupEnabledState(savedAutoEnabled !== false);
      if (savedProxy && (savedProxy.mode === 'BUILTIN_PROXY' || savedProxy.mode === 'CUSTOM_PROXY')) {
        setGdtProxyConfig({
          mode: savedProxy.mode,
          customProxyUrl: savedProxy.customProxyUrl || '',
        });
      }
      if (savedUi) {
        const cleanUi = sanitizeUiAppearance(savedUi);
        setUiAppearance(cleanUi);
        saveCachedUiAppearance(cleanUi);
      }

      if (savedHandle && typeof savedHandle === 'object' && savedHandle.kind === 'directory') {
        backupDirHandleRef.current = savedHandle;
        setBackupFolderName(savedHandle.name || savedFolderName || 'Thư mục sao lưu');
        const perm = await checkDirectoryPermission(savedHandle, false);
        setBackupPermissionState(perm);
      } else {
        backupDirHandleRef.current = null;
        setBackupFolderName(null);
        setBackupPermissionState(directoryPickerSupported ? 'unset' : 'unsupported');
      }

      if (!firstRunDone && !hasBizData && ownerNamespace === 'LOCAL_GUEST') {
        setShowFirstRunModal(true);
      } else if (!firstRunDone && hasBizData) {
        await db.setAppMeta(META_FIRST_RUN, true);
      }
    } catch (err) {
      notify(`Lỗi khởi tạo cơ sở dữ liệu cục bộ: ${(err as Error).message}`, 'error');
    } finally {
      setLoading(false);
    }
  }, [activeCompanyStorageKey, directoryPickerSupported, loadForCompany, notify, ownerNamespace]);

  useEffect(() => {
    void initApp();
  }, [initApp]);

  const runSessionBackup = useCallback(
    async (
      trigger: 'EXIT_SESSION' | 'AUTO_SESSION' | 'MANUAL_FOLDER',
      options?: { allowDownloadFallback?: boolean; silent?: boolean; overrideHandle?: LocalDirectoryHandle }
    ): Promise<{ ok: boolean; entry?: BackupHistoryEntry; mode?: 'FOLDER' | 'DOWNLOAD'; error?: string }> => {
      if (backupInProgressRef.current) {
        return { ok: false, error: 'Đang có tiến trình sao lưu khác đang chạy.' };
      }
      backupInProgressRef.current = true;
      setBackupInProgress(true);
      const silent = options?.silent ?? trigger === 'AUTO_SESSION';

      try {
        const payload = await db.exportBackup();
        const companyCount = payload.datasets.length;
        const invoiceCount = payload.datasets.reduce((sum, d) => sum + (d.invoices?.length ?? 0), 0);
        const fileName = sessionBackupFileNameRef.current;

        const handle = options?.overrideHandle ?? backupDirHandleRef.current;
        if (handle) {
          const requestIfNeeded = trigger !== 'AUTO_SESSION';
          const perm = await checkDirectoryPermission(handle, requestIfNeeded);
          setBackupPermissionState(perm);

          if (perm === 'granted') {
            const result = await writeBackupToDirectory({
              handle,
              payload,
              fileName,
              retentionDays: BACKUP_RETENTION_DAYS,
            });

            const nowIso = new Date().toISOString();
            const entry: BackupHistoryEntry = {
              id: createId('bkh'),
              timestamp: nowIso,
              trigger,
              fileName: result.fileName,
              folderName: handle.name,
              fileSizeBytes: result.fileSizeBytes,
              companyCount,
              invoiceCount,
              status: 'SUCCESS',
              prunedOldFilesCount: result.prunedFiles.length,
              prunedFileNames: result.prunedFiles.length > 0 ? result.prunedFiles : undefined,
              note:
                result.prunedFiles.length > 0
                  ? `Tự động xóa ${result.prunedFiles.length} file sao lưu quá 1 năm`
                  : undefined,
            };

            await db.addBackupHistoryEntry(entry);
            await refreshBackupHistory();
            setLastSessionBackupAt(nowIso);
            setHasUnsavedSessionChanges(false);

            if (!silent) {
              const pruneSuffix =
                result.prunedFiles.length > 0
                  ? ` (đã tự xóa ${result.prunedFiles.length} file cũ > 1 năm)`
                  : '';
              notify(`Đã sao lưu vào thư mục "${handle.name}"${pruneSuffix}.`);
            }
            return { ok: true, entry, mode: 'FOLDER' };
          }

          if (!options?.allowDownloadFallback) {
            return {
              ok: false,
              error: 'Cần cấp lại quyền ghi vào thư mục sao lưu đã chọn trên máy tính.',
            };
          }
        }

        if (options?.allowDownloadFallback) {
          const dl = downloadBackupJsonFile(payload, fileName);
          const nowIso = new Date().toISOString();
          const entry: BackupHistoryEntry = {
            id: createId('bkh'),
            timestamp: nowIso,
            trigger: trigger === 'EXIT_SESSION' ? 'EXIT_SESSION' : 'MANUAL_DOWNLOAD',
            fileName: dl.fileName,
            folderName: 'Thư mục tải xuống trình duyệt',
            fileSizeBytes: dl.fileSizeBytes,
            companyCount,
            invoiceCount,
            status: 'SUCCESS',
            prunedOldFilesCount: 0,
            note: 'Tải file sao lưu về máy (chưa gắn thư mục tự động)',
          };
          await db.addBackupHistoryEntry(entry);
          await refreshBackupHistory();
          setLastSessionBackupAt(nowIso);
          setHasUnsavedSessionChanges(false);

          if (!silent) {
            notify(`Đã tải file sao lưu phiên làm việc "${dl.fileName}".`);
          }
          return { ok: true, entry, mode: 'DOWNLOAD' };
        }

        return { ok: false, error: 'Chưa thiết lập thư mục sao lưu cục bộ.' };
      } catch (err) {
        const message = (err as Error)?.message || 'Lỗi không xác định khi sao lưu';
        const failEntry: BackupHistoryEntry = {
          id: createId('bkh'),
          timestamp: new Date().toISOString(),
          trigger,
          fileName: sessionBackupFileNameRef.current,
          folderName: backupDirHandleRef.current?.name,
          fileSizeBytes: 0,
          companyCount: companies.length,
          invoiceCount: 0,
          status: 'FAILED',
          prunedOldFilesCount: 0,
          note: message,
        };
        try {
          await db.addBackupHistoryEntry(failEntry);
          await refreshBackupHistory();
        } catch {
          // ignore secondary error
        }
        if (!silent) {
          notify(`Sao lưu thất bại: ${message}`, 'error');
        }
        return { ok: false, entry: failEntry, error: message };
      } finally {
        backupInProgressRef.current = false;
        setBackupInProgress(false);
      }
    },
    [companies.length, notify, refreshBackupHistory]
  );

  const saveCompanyBackupFiles = useCallback(
    async (params: {
      companyMst: string;
      companyName?: string;
      files: CompanyBackupFileInput[];
      requestPermissionIfNeeded?: boolean;
      customRootHandle?: LocalDirectoryHandle | null;
    }) => {
      if (!isDirectoryPickerSupported()) {
        return { ok: false, savedCount: 0, failedCount: 0, reason: 'UNSUPPORTED' as const };
      }
      const isCustom = Boolean(params.customRootHandle);
      const handle = params.customRootHandle ?? backupDirHandleRef.current;
      if (!handle) {
        return { ok: false, savedCount: 0, failedCount: 0, reason: 'NO_FOLDER' as const };
      }
      try {
        const perm = await checkDirectoryPermission(handle, params.requestPermissionIfNeeded ?? true);
        if (!isCustom) {
          setBackupPermissionState(perm);
        }
        if (perm !== 'granted') {
          return {
            ok: false,
            savedCount: 0,
            failedCount: 0,
            rootFolderName: handle.name,
            reason: 'PERMISSION_DENIED' as const,
          };
        }
        const res = await writeCompanyFilesToBackupDirectory({
          rootHandle: handle,
          companyMst: params.companyMst,
          companyName: params.companyName,
          files: params.files,
        });
        return {
          ok: res.savedCount > 0,
          savedCount: res.savedCount,
          failedCount: res.failedCount,
          rootFolderName: handle.name,
          companyFolderName: res.companyFolderName,
        };
      } catch (err) {
        return {
          ok: false,
          savedCount: 0,
          failedCount: params.files.length,
          rootFolderName: handle.name,
          reason: 'ERROR' as const,
          error: (err as Error)?.message || 'Không thể ghi file vào thư mục sao lưu.',
        };
      }
    },
    []
  );

  const markSessionDirty = useCallback(() => {
    setHasUnsavedSessionChanges(true);
    hasUnsavedRef.current = true;
    setDataVersion((v) => v + 1);

    if (
      autoBackupEnabledRef.current &&
      backupDirHandleRef.current &&
      permissionStateRef.current === 'granted'
    ) {
      if (autoBackupTimerRef.current !== null) {
        window.clearTimeout(autoBackupTimerRef.current);
      }
      autoBackupTimerRef.current = window.setTimeout(() => {
        autoBackupTimerRef.current = null;
        void runSessionBackup('AUTO_SESSION', { silent: true });
      }, 1500);
    }
  }, [runSessionBackup]);

  // Auto-backup on tab hide & warn before closing tab if unsaved changes remain
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (
        document.visibilityState === 'hidden' &&
        hasUnsavedRef.current &&
        autoBackupEnabledRef.current &&
        backupDirHandleRef.current &&
        permissionStateRef.current === 'granted'
      ) {
        void runSessionBackup('AUTO_SESSION', { silent: true });
      }
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (gdtDownloadLockRef.current?.active || hasUnsavedRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      if (autoBackupTimerRef.current !== null) {
        window.clearTimeout(autoBackupTimerRef.current);
      }
    };
  }, [runSessionBackup]);

  const openFirstRunModal = useCallback(() => {
    setShowFirstRunModal(true);
  }, []);

  const completeFirstRun = useCallback(async () => {
    await db.setAppMeta(META_FIRST_RUN, true);
    setShowFirstRunModal(false);
  }, []);

  const openExitModal = useCallback(() => {
    if (gdtDownloadLockRef.current?.active) {
      notify(
        'Hệ thống đang tải hóa đơn từ Tổng cục Thuế — vui lòng không thoát trang hoặc tắt ứng dụng.',
        'error'
      );
      return;
    }
    setShowExitModal(true);
  }, [notify]);

  const closeExitModal = useCallback(() => {
    setShowExitModal(false);
  }, []);

  const selectBackupFolder = useCallback(
    async (runImmediateBackup = true): Promise<boolean> => {
      try {
        const handle = await pickLocalBackupDirectory('readwrite');
        backupDirHandleRef.current = handle;
        setBackupFolderName(handle.name);
        setBackupPermissionState('granted');
        setAutoBackupEnabledState(true);
        await Promise.all([
          db.setAppMeta(META_BACKUP_DIR_HANDLE, handle),
          db.setAppMeta(META_BACKUP_FOLDER_NAME, handle.name),
          db.setAppMeta(META_AUTO_BACKUP_ENABLED, true),
        ]);

        if (runImmediateBackup) {
          const res = await runSessionBackup('MANUAL_FOLDER', { overrideHandle: handle, silent: false });
          return res.ok;
        }
        notify(`Đã chọn thư mục tự động sao lưu "${handle.name}".`);
        return true;
      } catch (err) {
        const name = (err as Error)?.name;
        if (name === 'AbortError') return false;
        notify(`Không thể chọn thư mục sao lưu: ${(err as Error).message}`, 'error');
        return false;
      }
    },
    [notify, runSessionBackup]
  );

  const reconnectBackupFolderPermission = useCallback(
    async (runImmediateBackup = true): Promise<boolean> => {
      const handle = backupDirHandleRef.current;
      if (!handle) {
        return selectBackupFolder(runImmediateBackup);
      }
      const perm = await checkDirectoryPermission(handle, true);
      setBackupPermissionState(perm);
      if (perm === 'granted') {
        if (runImmediateBackup) {
          const res = await runSessionBackup('AUTO_SESSION', { overrideHandle: handle, silent: false });
          return res.ok;
        }
        notify(`Đã kết nối lại thư mục sao lưu "${handle.name}".`);
        return true;
      }
      notify('Trình duyệt chưa được cấp quyền ghi vào thư mục sao lưu.', 'error');
      return false;
    },
    [notify, runSessionBackup, selectBackupFolder]
  );

  const clearBackupFolder = useCallback(async () => {
    backupDirHandleRef.current = null;
    setBackupFolderName(null);
    setBackupPermissionState(directoryPickerSupported ? 'unset' : 'unsupported');
    await Promise.all([
      db.deleteAppMeta(META_BACKUP_DIR_HANDLE),
      db.deleteAppMeta(META_BACKUP_FOLDER_NAME),
    ]);
    notify('Đã gỡ liên kết thư mục sao lưu cục bộ.', 'info');
  }, [directoryPickerSupported, notify]);

  const setAutoBackupEnabled = useCallback(
    async (enabled: boolean) => {
      setAutoBackupEnabledState(enabled);
      await db.setAppMeta(META_AUTO_BACKUP_ENABLED, enabled);
      notify(enabled ? 'Đã bật tự động sao lưu mỗi phiên làm việc.' : 'Đã tạm tắt tự động sao lưu.', 'info');
    },
    [notify]
  );

  const clearBackupHistoryLog = useCallback(async () => {
    await db.clearBackupHistory();
    setBackupHistory([]);
    notify('Đã xóa nhật ký lịch sử sao lưu trên giao diện.', 'info');
  }, [notify]);

  const updateGdtProxyConfig = useCallback(
    async (cfg: GdtProxyConfig, options?: { silent?: boolean; skipDirty?: boolean }) => {
      const normalized: GdtProxyConfig = {
        mode: cfg.mode,
        customProxyUrl: cfg.customProxyUrl.trim().replace(/\/+$/, ''),
      };
      setGdtProxyConfig(normalized);
      await db.setAppMeta(META_GDT_PROXY_CONFIG, normalized);
      if (!options?.skipDirty) {
        markSessionDirty();
      }
      if (!options?.silent) {
        notify('Đã lưu cấu hình cổng trung chuyển Tổng cục Thuế.');
      }
    },
    [markSessionDirty, notify]
  );

  const pushPreviewToImport = useCallback((preview: ImportPreviewResult) => {
    setPendingImportPreview(preview);
    setNavContext({ view: 'import' });
  }, []);

  const consumePendingImportPreview = useCallback(() => {
    setPendingImportPreview(null);
  }, []);

  const refreshDataset = useCallback(async () => {
    const list = await db.ensureCompaniesInitialized();
    setCompanies(list);
    const targetId =
      activeCompanyId && list.some((c) => c.id === activeCompanyId) ? activeCompanyId : list[0]?.id;
    if (targetId) {
      if (targetId !== activeCompanyId) {
        setActiveCompanyId(targetId);
        safeSetStorage(activeCompanyStorageKey, targetId);
      }
      await loadForCompany(targetId);
    }
  }, [activeCompanyId, activeCompanyStorageKey, loadForCompany]);

  const refreshAndMarkDirty = useCallback(async () => {
    await refreshDataset();
    markSessionDirty();
  }, [refreshDataset, markSessionDirty]);

  const saveCompanyGdtAccount = useCallback(
    async (params: { username: string; password: string; pin: string; rememberOnDevice: boolean }) => {
      if (!dataset?.company) return;
      const cleanUser = params.username.trim();
      if (!cleanUser || !params.password) {
        throw new Error('Vui lòng nhập đầy đủ Mã số thuế và Mật khẩu cổng Thuế.');
      }
      const encryptedPassword = await encryptSecretWithPin(params.password, params.pin);
      const nowIso = new Date().toISOString();
      const updatedCompany: CompanyProfile = {
        ...dataset.company,
        gdtSavedAccount: {
          username: cleanUser,
          encryptedPassword,
          savedAt: dataset.company.gdtSavedAccount?.savedAt ?? nowIso,
          updatedAt: nowIso,
        },
      };
      await db.saveCompany(updatedCompany);
      if (params.rememberOnDevice) {
        await saveLocalDevicePassword(updatedCompany.id, cleanUser, params.password);
      } else {
        await clearLocalDevicePassword(updatedCompany.id);
      }
      await refreshAndMarkDirty();
    },
    [dataset, refreshAndMarkDirty]
  );

  const unlockCompanyGdtAccount = useCallback(
    async (pin: string, rememberOnDevice: boolean): Promise<{ username: string; password: string }> => {
      const saved = dataset?.company.gdtSavedAccount;
      if (!dataset?.company || !saved) {
        throw new Error('Doanh nghiệp hiện tại chưa có tài khoản Thuế được lưu.');
      }
      const password = await decryptSecretWithPin(saved.encryptedPassword, pin);
      if (rememberOnDevice) {
        await saveLocalDevicePassword(dataset.company.id, saved.username, password);
      }
      return { username: saved.username, password };
    },
    [dataset]
  );

  const loadSavedCompanyGdtPassword = useCallback(async () => {
    if (!dataset?.company.id) return null;
    return loadLocalDevicePassword(dataset.company.id);
  }, [dataset?.company.id]);

  const removeCompanyGdtAccount = useCallback(async () => {
    if (!dataset?.company) return;
    const { gdtSavedAccount: _removed, ...restCompany } = dataset.company;
    await db.saveCompany(restCompany);
    await clearLocalDevicePassword(dataset.company.id);
    await refreshAndMarkDirty();
    notify('Đã xóa tài khoản Thuế đã lưu khỏi hồ sơ doanh nghiệp.', 'info');
  }, [dataset, refreshAndMarkDirty, notify]);

  const upsertTaxInvoices = useCallback(
    async (records: TaxInvoiceRecord[], silent = false) => {
      if (records.length === 0) return;
      await db.upsertTaxInvoicesBulk(records);
      await refreshAndMarkDirty();
      if (!silent) {
        notify(`Đã lưu ${records.length} hóa đơn thuế vào kho cục bộ.`);
      }
    },
    [refreshAndMarkDirty, notify]
  );

  const upsertTaxInvoicesForCompany = useCallback(
    async (companyId: string, records: TaxInvoiceRecord[]) => {
      if (records.length === 0) return;
      await db.upsertTaxInvoicesBulk(records);
      if (companyId === activeCompanyId) {
        await refreshDataset();
      }
      markSessionDirty();
    },
    [activeCompanyId, refreshDataset, markSessionDirty]
  );

  const removeTaxInvoices = useCallback(
    async (ids: string[]) => {
      if (ids.length === 0) return;
      await db.deleteTaxInvoicesByIds(ids);
      await refreshAndMarkDirty();
      notify(`Đã xóa ${ids.length} hóa đơn khỏi danh sách hóa đơn thuế.`, 'info');
    },
    [refreshAndMarkDirty, notify]
  );

  const clearTaxInvoices = useCallback(async () => {
    if (!activeCompanyId) return;
    await db.clearCompanyTaxInvoices(activeCompanyId);
    await refreshAndMarkDirty();
    notify('Đã xóa toàn bộ danh sách hóa đơn thuế của doanh nghiệp hiện tại.', 'info');
  }, [activeCompanyId, refreshAndMarkDirty, notify]);

  const switchCompany = useCallback(
    async (companyId: string) => {
      if (gdtDownloadLockRef.current?.active) {
        notify(
          'Hệ thống đang tải hóa đơn từ Tổng cục Thuế — không thể đổi doanh nghiệp lúc này.',
          'error'
        );
        return;
      }
      setActiveCompanyId(companyId);
      safeSetStorage(activeCompanyStorageKey, companyId);
      await loadForCompany(companyId);
      notify('Đã chuyển hồ sơ doanh nghiệp.', 'info');
    },
    [activeCompanyStorageKey, loadForCompany, notify]
  );

  const ledger = useMemo<LedgerCalculationResult>(() => {
    if (!dataset) return EMPTY_LEDGER;
    return calculateLedger(dataset);
  }, [dataset]);

  const generateNextProductCode = useCallback(
    (extraExistingCodes?: Set<string>) => {
      const prefix = (dataset?.company.codePrefix || 'HH').toUpperCase().replace(/[^A-Z0-9]/g, '') || 'HH';
      const used = new Set<string>();
      for (const p of dataset?.products ?? []) {
        used.add(p.code.toUpperCase());
      }
      if (extraExistingCodes) {
        extraExistingCodes.forEach((c) => used.add(c.toUpperCase()));
      }
      let num = (dataset?.products.length ?? 0) + 1;
      while (used.has(`${prefix}-${String(num).padStart(4, '0')}`)) {
        num++;
      }
      const code = `${prefix}-${String(num).padStart(4, '0')}`;
      extraExistingCodes?.add(code);
      return code;
    },
    [dataset]
  );

  const createCompany = useCallback(
    async (company: CompanyProfile) => {
      await db.saveCompany(company);
      const list = await db.ensureCompaniesInitialized();
      setCompanies(list);
      setActiveCompanyId(company.id);
      safeSetStorage(activeCompanyStorageKey, company.id);
      await loadForCompany(company.id);
      markSessionDirty();
      notify(`Đã tạo hồ sơ doanh nghiệp "${company.name}".`);
    },
    [activeCompanyStorageKey, loadForCompany, markSessionDirty, notify]
  );

  const updateCompany = useCallback(
    async (company: CompanyProfile) => {
      await db.saveCompany(company);
      await refreshAndMarkDirty();
      notify('Đã cập nhật cấu hình doanh nghiệp.');
    },
    [refreshAndMarkDirty, notify]
  );

  const removeCompany = useCallback(
    async (companyId: string) => {
      if (companies.length <= 1) {
        notify('Cần giữ lại ít nhất một hồ sơ doanh nghiệp.', 'error');
        return;
      }
      await db.deleteCompanyAndData(companyId);
      const list = await db.ensureCompaniesInitialized();
      setCompanies(list);
      const nextId = list[0].id;
      setActiveCompanyId(nextId);
      safeSetStorage(activeCompanyStorageKey, nextId);
      await loadForCompany(nextId);
      markSessionDirty();
      notify('Đã xóa hồ sơ doanh nghiệp và toàn bộ dữ liệu liên quan.', 'info');
    },
    [activeCompanyStorageKey, companies.length, loadForCompany, markSessionDirty, notify]
  );

  const importCompaniesBatch = useCallback(
    async (
      rows: CompanyExcelImportRow[],
      options?: { pinForTaxPasswords?: string; rememberPasswordsOnDevice?: boolean }
    ): Promise<{ createdCount: number; updatedCount: number; encryptedTaxCount: number }> => {
      const existingList = await db.ensureCompaniesInitialized();
      const byMst = new Map<string, CompanyProfile>();
      for (const c of existingList) {
        const cleanMst = normalizeMst(c.mst);
        if (cleanMst) byMst.set(cleanMst, c);
      }

      const pin = (options?.pinForTaxPasswords || '').trim();
      const rememberOnDevice = options?.rememberPasswordsOnDevice !== false;
      const hasAnyTaxPass = rows.some((r) => Boolean(r.gdtPassword));
      if (hasAnyTaxPass && pin.length < 4) {
        throw new Error('Vui lòng nhập mã PIN bảo vệ (tối thiểu 4 ký tự) để mã hóa mật khẩu cổng Thuế.');
      }

      const toSave: CompanyProfile[] = [];
      const deviceCredQueue: { companyId: string; username: string; password: string }[] = [];
      let createdCount = 0;
      let updatedCount = 0;
      let encryptedTaxCount = 0;
      const nowIso = new Date().toISOString();

      for (const row of rows) {
        const cleanMst = normalizeMst(row.mst);
        const existing = cleanMst ? byMst.get(cleanMst) : undefined;
        const preset = INDUSTRY_PRESETS[row.industryType];

        let target: CompanyProfile;
        if (existing) {
          target = {
            ...existing,
            name: row.name || existing.name,
            mst: cleanMst || existing.mst,
            address: row.address || existing.address,
            industryType: row.industryType,
            vatMethod: row.vatMethod,
            vatFilingCycle: row.vatFilingCycle,
            costingMethod: row.costingMethod,
            codePrefix: row.codePrefix || existing.codePrefix,
            referenceLabel: row.referenceLabel || existing.referenceLabel,
            referencePatterns: [...preset.defaultReferencePatterns],
          };
          updatedCount += 1;
        } else {
          target = createDefaultCompany({
            id: createId('comp'),
            name: row.name,
            mst: cleanMst,
            address: row.address,
            industryType: row.industryType,
            vatMethod: row.vatMethod,
            vatFilingCycle: row.vatFilingCycle,
            costingMethod: row.costingMethod,
            codePrefix: row.codePrefix,
            referenceLabel: row.referenceLabel,
            referencePatterns: [...preset.defaultReferencePatterns],
          });
          createdCount += 1;
        }

        if (row.gdtPassword && (row.gdtUsername || target.mst)) {
          const username = row.gdtUsername || target.mst;
          const encryptedPassword = await encryptSecretWithPin(row.gdtPassword, pin);
          target = {
            ...target,
            gdtSavedAccount: {
              username,
              encryptedPassword,
              savedAt: existing?.gdtSavedAccount?.savedAt ?? nowIso,
              updatedAt: nowIso,
            },
          };
          encryptedTaxCount += 1;
          if (rememberOnDevice) {
            deviceCredQueue.push({ companyId: target.id, username, password: row.gdtPassword });
          }
        }

        if (cleanMst) byMst.set(cleanMst, target);
        toSave.push(target);
      }

      await db.saveCompaniesBulk(toSave);
      for (const cred of deviceCredQueue) {
        await saveLocalDevicePassword(cred.companyId, cred.username, cred.password);
      }

      await refreshAndMarkDirty();
      notify(
        `Đã nạp ${rows.length} hồ sơ doanh nghiệp (${createdCount} tạo mới, ${updatedCount} cập nhật${
          encryptedTaxCount > 0 ? `, ${encryptedTaxCount} tài khoản Thuế đã mã hóa` : ''
        }).`
      );
      return { createdCount, updatedCount, encryptedTaxCount };
    },
    [notify, refreshAndMarkDirty]
  );

  const updateUiAppearance = useCallback(
    async (patch: Partial<UiAppearanceSettings>) => {
      const merged = sanitizeUiAppearance({ ...uiAppearance, ...patch });
      setUiAppearance(merged);
      saveCachedUiAppearance(merged);
      await db.setAppMeta(META_UI_APPEARANCE, merged);
      markSessionDirty();
    },
    [markSessionDirty, uiAppearance]
  );

  const resetUiAppearance = useCallback(async () => {
    const def = { ...DEFAULT_UI_APPEARANCE };
    setUiAppearance(def);
    saveCachedUiAppearance(def);
    await db.setAppMeta(META_UI_APPEARANCE, def);
    markSessionDirty();
    notify('Đã khôi phục giao diện và thương hiệu về mặc định.', 'info');
  }, [markSessionDirty, notify]);

  const commitImport = useCallback(
    async (params: {
      batch: ImportBatch;
      invoices: Invoice[];
      lines: InvoiceLine[];
      newProducts: Product[];
      newRules: ClassificationRule[];
    }) => {
      await db.commitImportBatch(params);
      await refreshAndMarkDirty();
      notify(
        `Đã ghi sổ ${params.invoices.length} hóa đơn (${params.lines.length} dòng) từ "${params.batch.fileName}".`
      );
    },
    [refreshAndMarkDirty, notify]
  );

  const cancelImportBatch = useCallback(
    async (batchId: string) => {
      if (!dataset) return;
      const lockedSet = new Set(dataset.closedPeriods.map((c) => c.periodKey));
      const batchInvoices = dataset.invoices.filter((i) => i.batchId === batchId);
      const blocked = batchInvoices.find((i) => lockedSet.has(i.invoiceDate.slice(0, 7)));
      if (blocked) {
        notify(
          `Không thể hủy đợt nhập vì hóa đơn ${blocked.invoiceNo} thuộc kỳ ${blocked.invoiceDate.slice(
            0,
            7
          )} đã khóa sổ.`,
          'error'
        );
        return;
      }
      await db.rollbackImportBatch(batchId);
      await refreshAndMarkDirty();
      notify('Đã hủy đợt nhập và tính lại tồn kho.', 'info');
    },
    [dataset, refreshAndMarkDirty, notify]
  );

  const upsertProduct = useCallback(
    async (product: Product) => {
      await db.saveProduct({
        ...product,
        name: normalizeSpaces(product.name),
        normalizedName: normalizeMatchKey(product.name),
        baseUnit: normalizeUnit(product.baseUnit) || 'Cái',
      });
      await refreshAndMarkDirty();
      notify(`Đã lưu mặt hàng ${product.code}.`);
    },
    [refreshAndMarkDirty, notify]
  );

  const removeProduct = useCallback(
    async (productId: string) => {
      if (!dataset) return;
      const lineCount = dataset.invoiceLines.filter((l) => l.productId === productId).length;
      const obCount = dataset.openingBalances.filter((o) => o.productId === productId).length;
      const adjCount = dataset.stockAdjustments.filter((a) => a.productId === productId).length;
      const totalUsed = lineCount + obCount + adjCount;
      if (totalUsed > 0) {
        notify(
          `Không thể xóa vì mặt hàng đã phát sinh ${totalUsed} chứng từ (${lineCount} dòng hóa đơn, ${obCount} tồn đầu kỳ, ${adjCount} kiểm kê). Hãy dùng chức năng Ghép mã.`,
          'error'
        );
        return;
      }
      await db.deleteProduct(productId);
      await refreshAndMarkDirty();
      notify('Đã xóa mặt hàng khỏi danh mục.', 'info');
    },
    [dataset, refreshAndMarkDirty, notify]
  );

  const updateProductsBatch = useCallback(
    async (
      productIds: string[],
      patch: { baseUnit?: string; minStock?: string; note?: string }
    ): Promise<number> => {
      if (!dataset || productIds.length === 0) return 0;
      const idSet = new Set(productIds);
      const updated: Product[] = [];
      for (const p of dataset.products) {
        if (!idSet.has(p.id)) continue;
        updated.push({
          ...p,
          ...(patch.baseUnit !== undefined && patch.baseUnit.trim()
            ? { baseUnit: normalizeUnit(patch.baseUnit) || p.baseUnit }
            : {}),
          ...(patch.minStock !== undefined ? { minStock: patch.minStock.trim() } : {}),
          ...(patch.note !== undefined ? { note: patch.note.trim() } : {}),
        });
      }
      if (updated.length === 0) return 0;
      await db.saveProductsBulk(updated);
      await refreshAndMarkDirty();
      notify(`Đã cập nhật hàng loạt ${updated.length} mặt hàng.`);
      return updated.length;
    },
    [dataset, notify, refreshAndMarkDirty]
  );

  const removeProductsBatch = useCallback(
    async (productIds: string[]): Promise<{ deletedCount: number; lockedCount: number }> => {
      if (!dataset || productIds.length === 0) {
        return { deletedCount: 0, lockedCount: 0 };
      }
      const lockedSet = new Set<string>();
      for (const l of dataset.invoiceLines) if (l.productId) lockedSet.add(l.productId);
      for (const o of dataset.openingBalances) if (o.productId) lockedSet.add(o.productId);
      for (const a of dataset.stockAdjustments) if (a.productId) lockedSet.add(a.productId);

      const deletableIds: string[] = [];
      let lockedCount = 0;
      for (const id of productIds) {
        if (lockedSet.has(id)) {
          lockedCount += 1;
        } else {
          deletableIds.push(id);
        }
      }

      if (deletableIds.length > 0) {
        await db.deleteProductsBulk(deletableIds);
        await refreshAndMarkDirty();
      }

      if (deletableIds.length > 0 && lockedCount > 0) {
        notify(
          `Đã xóa ${deletableIds.length} mặt hàng chưa phát sinh chứng từ; giữ nguyên ${lockedCount} mặt hàng đã có chứng từ (được khóa bảo vệ).`,
          'info'
        );
      } else if (deletableIds.length > 0) {
        notify(`Đã xóa hàng loạt ${deletableIds.length} mặt hàng khỏi danh mục.`, 'info');
      } else if (lockedCount > 0) {
        notify(
          `Không thể xóa: cả ${lockedCount} mặt hàng đã chọn đều đã có phát sinh chứng từ. Hãy dùng chức năng Ghép mã.`,
          'error'
        );
      }

      return { deletedCount: deletableIds.length, lockedCount };
    },
    [dataset, notify, refreshAndMarkDirty]
  );

  const importProductsBatch = useCallback(
    async (products: Product[], aliases: ProductAlias[]) => {
      if (products.length === 0 && aliases.length === 0) return;
      await db.importProductsAndAliasesBulk(products, aliases);
      await refreshAndMarkDirty();
      notify(
        `Đã nhập khẩu ${products.length} mặt hàng${aliases.length > 0 ? ` và ${aliases.length} tên gọi khác (Alias)` : ''} từ Excel.`
      );
    },
    [notify, refreshAndMarkDirty]
  );

  const mergeProductInto = useCallback(
    async (sourceId: string, targetId: string) => {
      if (!dataset) return;
      await db.mergeProducts(dataset.company.id, sourceId, targetId);
      await refreshAndMarkDirty();
      notify('Đã ghép mã hàng thành công và lưu tên cũ vào danh sách Alias.');
    },
    [dataset, refreshAndMarkDirty, notify]
  );

  const dismissMergeSuggestion = useCallback(
    async (productAId: string, productBId: string) => {
      if (!dataset) return;
      const [a, b] = [productAId, productBId].sort();
      await db.saveDismissedMergePair({
        id: `${dataset.company.id}|${a}|${b}`,
        companyId: dataset.company.id,
        productAId: a,
        productBId: b,
        createdAt: new Date().toISOString(),
      });
      await refreshAndMarkDirty();
      notify('Đã đánh dấu giữ riêng 2 mặt hàng này.', 'info');
    },
    [dataset, refreshAndMarkDirty, notify]
  );

  const addAlias = useCallback(
    async (productId: string, aliasName: string) => {
      if (!dataset) return;
      const clean = normalizeSpaces(aliasName);
      if (!clean) return;
      const alias: ProductAlias = {
        id: createId('alias'),
        companyId: dataset.company.id,
        productId,
        aliasName: clean,
        normalizedAlias: normalizeMatchKey(clean),
        createdAt: new Date().toISOString(),
      };
      await db.saveProductAlias(alias);
      await refreshAndMarkDirty();
      notify('Đã thêm tên gọi khác (Alias).');
    },
    [dataset, refreshAndMarkDirty, notify]
  );

  const removeAlias = useCallback(
    async (aliasId: string) => {
      await db.deleteProductAlias(aliasId);
      await refreshAndMarkDirty();
      notify('Đã xóa Alias.', 'info');
    },
    [refreshAndMarkDirty, notify]
  );

  const upsertUomConversion = useCallback(
    async (conv: UomConversion) => {
      await db.saveUomConversion({
        ...conv,
        fromUnit: normalizeUnit(conv.fromUnit),
      });
      await refreshAndMarkDirty();
      notify('Đã lưu quy đổi đơn vị tính và cập nhật lại sổ kho.');
    },
    [refreshAndMarkDirty, notify]
  );

  const removeUomConversion = useCallback(
    async (id: string) => {
      await db.deleteUomConversion(id);
      await refreshAndMarkDirty();
      notify('Đã xóa quy đổi ĐVT.', 'info');
    },
    [refreshAndMarkDirty, notify]
  );

  const upsertClassificationRule = useCallback(
    async (rule: ClassificationRule) => {
      await db.saveClassificationRule({
        ...rule,
        normalizedKeyword: normalizeMatchKey(rule.sampleName),
        updatedAt: new Date().toISOString(),
      });
      await refreshAndMarkDirty();
      notify('Đã lưu quy tắc phân loại.');
    },
    [refreshAndMarkDirty, notify]
  );

  const removeClassificationRule = useCallback(
    async (id: string) => {
      await db.deleteClassificationRule(id);
      await refreshAndMarkDirty();
      notify('Đã xóa quy tắc phân loại.', 'info');
    },
    [refreshAndMarkDirty, notify]
  );

  const editInvoiceLine = useCallback(
    async (line: InvoiceLine, rememberRule = false) => {
      if (!dataset) return;
      const inv = dataset.invoices.find((i) => i.id === line.invoiceId);
      if (inv && dataset.closedPeriods.some((cp) => cp.periodKey === inv.invoiceDate.slice(0, 7))) {
        notify('Không thể sửa dòng hóa đơn thuộc tháng đã khóa sổ.', 'error');
        return;
      }
      await db.updateInvoiceLine(line);
      if (rememberRule && line.rawItemName) {
        await db.saveClassificationRule({
          id: `${dataset.company.id}|${normalizeMatchKey(line.rawItemName)}`,
          companyId: dataset.company.id,
          normalizedKeyword: normalizeMatchKey(line.rawItemName),
          sampleName: line.rawItemName,
          lineType: line.lineType,
          updatedAt: new Date().toISOString(),
        });
      }
      await refreshAndMarkDirty();
      notify('Đã cập nhật dòng chứng từ.');
    },
    [dataset, refreshAndMarkDirty, notify]
  );

  const upsertOpeningBalance = useCallback(
    async (ob: OpeningBalance) => {
      await db.saveOpeningBalance(ob);
      await refreshAndMarkDirty();
      notify('Đã lưu tồn đầu kỳ.');
    },
    [refreshAndMarkDirty, notify]
  );

  const importOpeningBalances = useCallback(
    async (obs: OpeningBalance[], newProducts: Product[]) => {
      await db.saveOpeningBalancesBulk(obs, newProducts);
      await refreshAndMarkDirty();
      notify(`Đã nhập ${obs.length} dòng tồn đầu kỳ (tạo mới ${newProducts.length} mã hàng).`);
    },
    [refreshAndMarkDirty, notify]
  );

  const removeOpeningBalance = useCallback(
    async (id: string) => {
      await db.deleteOpeningBalance(id);
      await refreshAndMarkDirty();
      notify('Đã xóa dòng tồn đầu kỳ.', 'info');
    },
    [refreshAndMarkDirty, notify]
  );

  const addStockAdjustment = useCallback(
    async (adj: StockAdjustment) => {
      if (!dataset) return;
      if (dataset.closedPeriods.some((cp) => cp.periodKey === adj.adjustmentDate.slice(0, 7))) {
        notify('Ngày điều chỉnh nằm trong tháng đã khóa sổ.', 'error');
        return;
      }
      await db.saveStockAdjustment(adj);
      await refreshAndMarkDirty();
      notify(`Đã lập phiếu điều chỉnh kiểm kê ${adj.voucherNo}.`);
    },
    [dataset, refreshAndMarkDirty, notify]
  );

  const removeStockAdjustment = useCallback(
    async (id: string) => {
      if (!dataset) return;
      const target = dataset.stockAdjustments.find((a) => a.id === id);
      if (target && dataset.closedPeriods.some((cp) => cp.periodKey === target.adjustmentDate.slice(0, 7))) {
        notify('Không thể xóa phiếu kiểm kê thuộc tháng đã khóa sổ.', 'error');
        return;
      }
      await db.deleteStockAdjustment(id);
      await refreshAndMarkDirty();
      notify('Đã xóa phiếu điều chỉnh kiểm kê.', 'info');
    },
    [dataset, refreshAndMarkDirty, notify]
  );

  const changeCostingMethod = useCallback(
    async (method: CostingMethod) => {
      if (!dataset) return;
      await db.saveCompany({ ...dataset.company, costingMethod: method });
      await refreshAndMarkDirty();
      notify('Đã chuyển phương pháp tính giá vốn và cập nhật toàn bộ sổ kho.');
    },
    [dataset, refreshAndMarkDirty, notify]
  );

  const lockPeriod = useCallback(
    async (periodKey: string) => {
      if (!dataset) return;
      const snapshots = computePeriodSnapshots(dataset, ledger, periodKey);
      const closed: ClosedPeriod = {
        id: `${dataset.company.id}|${periodKey}`,
        companyId: dataset.company.id,
        periodKey,
        closedAt: new Date().toISOString(),
        costingMethod: dataset.company.costingMethod,
        snapshots,
      };
      await db.saveClosedPeriod(closed);
      await refreshAndMarkDirty();
      notify(`Đã khóa sổ kỳ ${periodKey} và chốt số dư tồn cuối kỳ.`);
    },
    [dataset, ledger, refreshAndMarkDirty, notify]
  );

  const unlockPeriod = useCallback(
    async (periodKey: string) => {
      if (!dataset) return;
      const sorted = [...dataset.closedPeriods].sort((a, b) => a.periodKey.localeCompare(b.periodKey));
      const latest = sorted[sorted.length - 1];
      if (!latest || latest.periodKey !== periodKey) {
        notify('Chỉ có thể mở khóa từ tháng khóa sổ gần nhất trở về trước.', 'error');
        return;
      }
      await db.deleteClosedPeriod(latest.id);
      await refreshAndMarkDirty();
      notify(`Đã mở khóa kỳ ${periodKey}.`, 'info');
    },
    [dataset, refreshAndMarkDirty, notify]
  );

  const exportJsonBackup = useCallback(
    async (scope: 'SINGLE' | 'ALL') => {
      const payload = await db.exportBackup(scope === 'SINGLE' ? activeCompanyId : undefined);
      const stamp = new Date().toISOString().slice(0, 10);
      const suffix = scope === 'SINGLE' ? (dataset?.company.mst || 'CongTy') : 'ToanBo';
      const fileName = `QuanLyDoanhNghiep_SaoLuu_${suffix}_${stamp}.json`;
      const dl = downloadBackupJsonFile(payload, fileName);

      const invoiceCount = payload.datasets.reduce((sum, d) => sum + (d.invoices?.length ?? 0), 0);
      const nowIso = new Date().toISOString();
      await db.addBackupHistoryEntry({
        id: createId('bkh'),
        timestamp: nowIso,
        trigger: 'MANUAL_DOWNLOAD',
        fileName: dl.fileName,
        folderName: 'Tải về trình duyệt',
        fileSizeBytes: dl.fileSizeBytes,
        companyCount: payload.datasets.length,
        invoiceCount,
        status: 'SUCCESS',
        prunedOldFilesCount: 0,
        note: scope === 'SINGLE' ? `Sao lưu riêng ${dataset?.company.name ?? 'công ty hiện tại'}` : 'Sao lưu toàn bộ doanh nghiệp',
      });
      await refreshBackupHistory();
      if (scope === 'ALL') {
        setLastSessionBackupAt(nowIso);
        setHasUnsavedSessionChanges(false);
      }
      notify('Đã xuất file sao lưu dữ liệu (.json).');
    },
    [activeCompanyId, dataset, notify, refreshBackupHistory]
  );

  const restoreJsonBackup = useCallback(
    async (file: File, replaceAll: boolean) => {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const restoredIds = await db.restoreBackup(parsed, replaceAll);
      await db.setAppMeta(META_FIRST_RUN, true);
      setShowFirstRunModal(false);

      const [restoredProxy, restoredUi] = await Promise.all([
        db.getAppMeta<GdtProxyConfig>(META_GDT_PROXY_CONFIG),
        db.getAppMeta<UiAppearanceSettings>(META_UI_APPEARANCE),
      ]);
      if (restoredProxy && (restoredProxy.mode === 'BUILTIN_PROXY' || restoredProxy.mode === 'CUSTOM_PROXY')) {
        setGdtProxyConfig({
          mode: restoredProxy.mode,
          customProxyUrl: restoredProxy.customProxyUrl || '',
        });
      }
      if (restoredUi) {
        const cleanUi = sanitizeUiAppearance(restoredUi);
        setUiAppearance(cleanUi);
        saveCachedUiAppearance(cleanUi);
      }

      const list = await db.ensureCompaniesInitialized();
      setCompanies(list);
      const nextId = restoredIds[0] && list.some((c) => c.id === restoredIds[0]) ? restoredIds[0] : list[0].id;
      setActiveCompanyId(nextId);
      safeSetStorage(activeCompanyStorageKey, nextId);
      await loadForCompany(nextId);

      const invoiceCount = Array.isArray(parsed?.datasets)
        ? parsed.datasets.reduce((sum: number, d: CompanyDataset) => sum + (d.invoices?.length ?? 0), 0)
        : 0;
      await db.addBackupHistoryEntry({
        id: createId('bkh'),
        timestamp: new Date().toISOString(),
        trigger: 'RESTORE',
        fileName: file.name,
        fileSizeBytes: file.size,
        companyCount: restoredIds.length,
        invoiceCount,
        status: 'SUCCESS',
        prunedOldFilesCount: 0,
        note: replaceAll ? 'Phục hồi thay thế toàn bộ máy' : 'Phục hồi & cập nhật hồ sơ',
      });
      await refreshBackupHistory();
      setHasUnsavedSessionChanges(false);
      setDataVersion((v) => v + 1);

      notify(`Đã phục hồi dữ liệu thành công (${restoredIds.length} hồ sơ doanh nghiệp).`);
    },
    [activeCompanyStorageKey, loadForCompany, notify, refreshBackupHistory]
  );

  const reloadAfterCloudSync = useCallback(
    async (preferredCompanyId?: string) => {
      await db.setAppMeta(META_FIRST_RUN, true);
      setShowFirstRunModal(false);

      const [restoredProxy, restoredUi] = await Promise.all([
        db.getAppMeta<GdtProxyConfig>(META_GDT_PROXY_CONFIG),
        db.getAppMeta<UiAppearanceSettings>(META_UI_APPEARANCE),
      ]);
      if (restoredProxy && (restoredProxy.mode === 'BUILTIN_PROXY' || restoredProxy.mode === 'CUSTOM_PROXY')) {
        setGdtProxyConfig({
          mode: restoredProxy.mode,
          customProxyUrl: restoredProxy.customProxyUrl || '',
        });
      }
      if (restoredUi) {
        const cleanUi = sanitizeUiAppearance(restoredUi);
        setUiAppearance(cleanUi);
        saveCachedUiAppearance(cleanUi);
      }

      const list = await db.ensureCompaniesInitialized();
      setCompanies(list);
      const nextId =
        preferredCompanyId && list.some((c) => c.id === preferredCompanyId)
          ? preferredCompanyId
          : list.some((c) => c.id === activeCompanyId)
          ? activeCompanyId
          : list[0].id;
      setActiveCompanyId(nextId);
      safeSetStorage(activeCompanyStorageKey, nextId);
      await loadForCompany(nextId);
      setHasUnsavedSessionChanges(false);
    },
    [activeCompanyId, activeCompanyStorageKey, loadForCompany]
  );

  return (
    <AppContext.Provider
      value={{
        loading,
        companies,
        activeCompanyId,
        dataset,
        ledger,
        activeView: navContext.view,
        navContext,
        toasts,
        navigate,
        notify,
        dismissToast,
        refreshDataset,
        switchCompany,
        createCompany,
        updateCompany,
        removeCompany,
        importCompaniesBatch,
        uiAppearance,
        updateUiAppearance,
        resetUiAppearance,
        commitImport,
        cancelImportBatch,
        upsertProduct,
        removeProduct,
        updateProductsBatch,
        removeProductsBatch,
        importProductsBatch,
        mergeProductInto,
        dismissMergeSuggestion,
        addAlias,
        removeAlias,
        upsertUomConversion,
        removeUomConversion,
        upsertClassificationRule,
        removeClassificationRule,
        editInvoiceLine,
        upsertOpeningBalance,
        importOpeningBalances,
        removeOpeningBalance,
        addStockAdjustment,
        removeStockAdjustment,
        changeCostingMethod,
        lockPeriod,
        unlockPeriod,
        exportJsonBackup,
        restoreJsonBackup,
        generateNextProductCode,
        directoryPickerSupported,
        showFirstRunModal,
        openFirstRunModal,
        completeFirstRun,
        showExitModal,
        openExitModal,
        closeExitModal,
        backupFolderName,
        backupPermissionState,
        autoBackupEnabled,
        backupHistory,
        hasUnsavedSessionChanges,
        markSessionDirty,
        lastSessionBackupAt,
        backupInProgress,
        selectBackupFolder,
        reconnectBackupFolderPermission,
        clearBackupFolder,
        setAutoBackupEnabled,
        runSessionBackup,
        clearBackupHistoryLog,
        saveCompanyBackupFiles,
        gdtProxyConfig,
        updateGdtProxyConfig,
        saveCompanyGdtAccount,
        unlockCompanyGdtAccount,
        loadSavedCompanyGdtPassword,
        removeCompanyGdtAccount,
        upsertTaxInvoices,
        upsertTaxInvoicesForCompany,
        removeTaxInvoices,
        clearTaxInvoices,
        pendingImportPreview,
        pushPreviewToImport,
        consumePendingImportPreview,
        gdtDownloadLock,
        setGdtDownloadLock,
        registerGdtAbortHandler,
        triggerGdtAbort,
        dataVersion,
        reloadAfterCloudSync,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp phải được sử dụng bên trong AppProvider');
  return ctx;
}
