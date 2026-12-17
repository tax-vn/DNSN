import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import * as localSoKhoDb from '../db/indexedDb';
import { getFirestoreQuotaUpgradeUrl, isFirestoreQuotaError } from '../firebase/errors';
import { toSafeFirestoreId } from '../firebase/validators';
import {
  computeLocalPreparedCloudUsage,
  createCloudRepositories,
  purgeOwnLegacyCloudInvoiceData,
} from '../services/storage/cloud/cloudRepositories';
import { localFileService, LocalStorageBreakdown } from '../services/storage/local/localFileService';
import { createLocalRepositories } from '../services/storage/local/localRepositories';
import {
  AppMode,
  CloudUsageSnapshot,
  InvoiceIndexRecord,
  IStorageRepositories,
  LOCAL_GUEST_UID,
  LocalFileRef,
  StorageEntityRecord,
  SummaryMetricRecord,
  UserRole,
} from '../services/storage/types';
import { CompanyDataset, CompanyProfile, Invoice, InvoiceLine, Product, TaxInvoiceRecord } from '../types/inventory';
import { D } from '../utils/decimal';
import { createDefaultCompany } from '../utils/industryPresets';
import { createId, makeInvoiceUniqueKey, normalizeMatchKey, todayIso } from '../utils/normalize';
import { useAuth } from './AuthContext';

export type DualSyncStatus = 'idle' | 'syncing' | 'synced' | 'error';

interface StorageContextValue {
  appMode: AppMode;
  activeOwnerUid: string;
  userRole: UserRole;
  isPrimaryAdmin: boolean;
  repos: IStorageRepositories;
  syncStatus: DualSyncStatus;
  lastSyncedAt: string | null;
  syncError: string | null;
  quotaUpgradeUrl: string | null;
  localBreakdown: LocalStorageBreakdown;
  cloudUsage: CloudUsageSnapshot | null;
  // Backup & Incognito reminder (Stream 1)
  showBackupReminder: boolean;
  backupReminderReason: string;
  dismissBackupReminder: () => void;
  // Actions
  refreshLocalBreakdown: () => Promise<LocalStorageBreakdown>;
  syncWorkspaceToActiveRepos: (options?: { silent?: boolean }) => Promise<boolean>;
  pullEntitiesFromCloud: (options?: { silent?: boolean }) => Promise<number>;
  seedSampleDemoData: () => Promise<void>;
  // Dual-Mode UI Modal controls
  authModalOpen: boolean;
  openAuthModal: () => void;
  closeAuthModal: () => void;
  localStorageModalOpen: boolean;
  openLocalStorageModal: () => void;
  closeLocalStorageModal: () => void;
  adminModalOpen: boolean;
  openAdminModal: () => void;
  closeAdminModal: () => void;
}

const StorageContext = createContext<StorageContextValue | null>(null);

const EMPTY_BREAKDOWN: LocalStorageBreakdown = {
  fileCount: 0,
  totalBytes: 0,
  lastReportedAt: '',
  byType: {
    xml: { count: 0, bytes: 0 },
    pdf: { count: 0, bytes: 0 },
    zip: { count: 0, bytes: 0 },
    xlsx: { count: 0, bytes: 0 },
    csv: { count: 0, bytes: 0 },
    image: { count: 0, bytes: 0 },
  },
};

const DISMISSED_REMINDER_KEY = 'qdn_dismissed_backup_reminder_date';

function buildEntityRecord(ownerUid: string, company: CompanyProfile): StorageEntityRecord {
  return {
    id: toSafeFirestoreId(company.id, 'ent'),
    ownerUid,
    mst: company.mst || '',
    tenDonVi: company.name || 'Doanh nghiệp',
    diaChi: company.address || '',
    cheDoKeToan: company.vatMethod === 'DIRECT' ? 'TT88/Trực tiếp' : 'TT200/TT133',
    nganhNghe: company.industryType || 'CUSTOM',
    vatMethod: company.vatMethod,
    vatFilingCycle: company.vatFilingCycle || 'QUARTERLY',
    vatOpeningDeductible: company.vatOpeningDeductible || '',
    costingMethod: company.costingMethod || 'WEIGHTED_END',
    codePrefix: company.codePrefix || 'HH',
    referenceLabel: company.referenceLabel || 'Đối tượng',
    referencePatterns: company.referencePatterns || [],
    gdtSavedAccount: company.gdtSavedAccount ?? null,
    createdAt: company.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function isUntouchedDefaultWorkspace(backup: { datasets: CompanyDataset[] }): boolean {
  if (backup.datasets.length !== 1) return false;
  const ds = backup.datasets[0];
  if (ds.company.id !== 'comp_default') return false;
  return (
    !ds.company.gdtSavedAccount &&
    ds.invoices.length === 0 &&
    (ds.taxInvoices?.length ?? 0) === 0 &&
    ds.products.length === 0 &&
    ds.openingBalances.length === 0 &&
    ds.stockAdjustments.length === 0
  );
}

function buildSummariesFromDataset(ownerUid: string, ds: CompanyDataset): SummaryMetricRecord[] {
  const entityId = toSafeFirestoreId(ds.company.id, 'ent');
  const closedSet = new Set((ds.closedPeriods ?? []).map((c) => c.periodKey));
  const map = new Map<string, SummaryMetricRecord>();

  const ensurePeriod = (periodKey: string): SummaryMetricRecord => {
    const existing = map.get(periodKey);
    if (existing) return existing;
    const rec: SummaryMetricRecord = {
      id: toSafeFirestoreId(`${entityId}_${periodKey}`, 'sum'),
      ownerUid,
      entityId,
      periodKey,
      tongDoanhThu: 0,
      tongChiPhi: 0,
      tongThueGTGT_DauVao: 0,
      tongThueGTGT_DauRa: 0,
      soLuongHDMua: 0,
      soLuongHDBan: 0,
      congNoPhaiThu: 0,
      congNoPhaiTra: 0,
      trangThaiKhoaKy: closedSet.has(periodKey),
      updatedAt: new Date().toISOString(),
    };
    map.set(periodKey, rec);
    return rec;
  };

  // Prefer recorded ledger invoices; fall back to non-cancelled taxInvoices for periods without recorded vouchers
  const recordedKeys = new Set<string>();
  for (const inv of ds.invoices ?? []) {
    const periodKey = (inv.invoiceDate || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(periodKey)) continue;
    recordedKeys.add(inv.uniqueKey);
    const m = ensurePeriod(periodKey);
    const amt = Number(D(inv.totalAmount || '0').toFixed(2));
    const tax = Number(D(inv.totalTax || '0').toFixed(2));
    if (inv.type === 'SALE') {
      m.tongDoanhThu += amt;
      m.tongThueGTGT_DauRa += tax;
      m.soLuongHDBan += 1;
      m.congNoPhaiThu += amt + tax;
    } else {
      m.tongChiPhi += amt;
      m.tongThueGTGT_DauVao += tax;
      m.soLuongHDMua += 1;
      m.congNoPhaiTra += amt + tax;
    }
  }

  for (const ti of ds.taxInvoices ?? []) {
    if (ti.gdtStatus === 'CANCELLED' || recordedKeys.has(ti.uniqueKey)) continue;
    const periodKey = (ti.invoiceDate || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(periodKey)) continue;
    const m = ensurePeriod(periodKey);
    const amt = Number(D(ti.totalAmount || '0').toFixed(2));
    const tax = Number(D(ti.totalTax || '0').toFixed(2));
    if (ti.type === 'SALE') {
      m.tongDoanhThu += amt;
      m.tongThueGTGT_DauRa += tax;
      m.soLuongHDBan += 1;
    } else {
      m.tongChiPhi += amt;
      m.tongThueGTGT_DauVao += tax;
      m.soLuongHDMua += 1;
    }
  }

  for (const cp of ds.closedPeriods ?? []) {
    ensurePeriod(cp.periodKey).trangThaiKhoaKy = true;
  }

  return Array.from(map.values());
}

/**
 * Extracts lightweight numbers-only InvoiceIndex records AND archives raw XML locally in Dexie localInvoiceFiles.
 * Raw XML NEVER leaves the browser!
 */
async function buildIndexesAndArchiveLocalFiles(
  ownerUid: string,
  ds: CompanyDataset
): Promise<InvoiceIndexRecord[]> {
  const entityId = toSafeFirestoreId(ds.company.id, 'ent');
  const byKey = new Map<string, InvoiceIndexRecord>();
  const now = new Date().toISOString();

  for (const ti of ds.taxInvoices ?? []) {
    let localFileRef: LocalFileRef | null = null;
    if (ti.rawXml && ti.rawXml.trim().startsWith('<')) {
      const safeName = `${ti.serialNo || 'HD'}_${ti.invoiceNo || ti.id}.xml`.replace(/[^a-zA-Z0-9._-]/g, '_');
      const saved = await localFileService.saveRawXmlString({
        ownerUid,
        entityId,
        invoiceKey: ti.uniqueKey,
        fileName: safeName,
        rawXml: ti.rawXml,
        parsedItems: ti.lines,
      });
      localFileRef = saved.ref;
    }

    const amt = Number(D(ti.totalAmount || '0').toFixed(2));
    const tax = Number(D(ti.totalTax || '0').toFixed(2));
    const pay = Number(D(ti.totalPayment || '0').toFixed(2)) || amt + tax;

    byKey.set(ti.uniqueKey, {
      id: toSafeFirestoreId(`ti_${ti.id}`, 'inv'),
      ownerUid,
      entityId,
      invoiceKey: ti.uniqueKey,
      loai: ti.type === 'SALE' ? 'SALE' : 'PURCHASE',
      kyHieu: ti.serialNo || '',
      soHoaDon: ti.invoiceNo || '',
      ngayLap: ti.invoiceDate || '',
      mstDoiTac: ti.partnerMst || '',
      tenDoiTac: ti.partnerName || ti.buyerPersonName || '',
      tienChuaThue: amt,
      tienThue: tax,
      tongTienThanhToan: pay,
      trangThai: ti.gdtStatus || 'NEW',
      localFileRef,
      updatedAt: now,
    });
  }

  for (const inv of ds.invoices ?? []) {
    if (byKey.has(inv.uniqueKey)) continue;
    const amt = Number(D(inv.totalAmount || '0').toFixed(2));
    const tax = Number(D(inv.totalTax || '0').toFixed(2));
    byKey.set(inv.uniqueKey, {
      id: toSafeFirestoreId(`inv_${inv.id}`, 'inv'),
      ownerUid,
      entityId,
      invoiceKey: inv.uniqueKey,
      loai: inv.type === 'SALE' ? 'SALE' : 'PURCHASE',
      kyHieu: inv.serialNo || '',
      soHoaDon: inv.invoiceNo || '',
      ngayLap: inv.invoiceDate || '',
      mstDoiTac: inv.partnerMst || '',
      tenDoiTac: inv.partnerName || '',
      tienChuaThue: amt,
      tienThue: tax,
      tongTienThanhToan: amt + tax,
      trangThai: 'RECORDED',
      localFileRef: null,
      updatedAt: now,
    });
  }

  return Array.from(byKey.values());
}

export const StorageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, userRole, isPrimaryAdmin, authReady } = useAuth();
  const {
    loading: appLoading,
    activeCompanyId,
    companies,
    dataset,
    backupHistory,
    dataVersion,
    uiAppearance,
    gdtProxyConfig,
    updateGdtProxyConfig,
    gdtDownloadLock,
    notify,
    refreshDataset,
    commitImport,
    createCompany,
  } = useApp();

  const appMode: AppMode = user && user.emailVerified ? 'CLOUD_HYBRID' : 'LOCAL_ALL';
  const activeOwnerUid = appMode === 'CLOUD_HYBRID' && user ? user.uid : LOCAL_GUEST_UID;

  const repos: IStorageRepositories = useMemo(() => {
    if (appMode === 'CLOUD_HYBRID' && user) {
      return createCloudRepositories({
        uid: user.uid,
        email: user.email || '',
        displayName: user.displayName || user.email || 'Người dùng',
        photoURL: user.photoURL,
      });
    }
    return createLocalRepositories(LOCAL_GUEST_UID);
  }, [appMode, user]);

  const [syncStatus, setSyncStatus] = useState<DualSyncStatus>('idle');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [quotaUpgradeUrl, setQuotaUpgradeUrl] = useState<string | null>(null);
  const [localBreakdown, setLocalBreakdown] = useState<LocalStorageBreakdown>(EMPTY_BREAKDOWN);
  const [cloudUsage, setCloudUsage] = useState<CloudUsageSnapshot | null>(null);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [localStorageModalOpen, setLocalStorageModalOpen] = useState(false);
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [reminderDismissed, setReminderDismissed] = useState(() => {
    try {
      return window.localStorage.getItem(DISMISSED_REMINDER_KEY) === todayIso();
    } catch {
      return false;
    }
  });

  const syncBusyRef = useRef(false);
  const resyncRequestedRef = useRef(false);
  const pendingSyncWhileLockedRef = useRef(false);
  const debounceRef = useRef<number | null>(null);
  const hydratedUidRef = useRef<string | null>(null);
  const legacyPurgedUidRef = useRef<string | null>(null);
  const gdtLockedRef = useRef(Boolean(gdtDownloadLock?.active));

  // Reset transient cloud/local breakdown state when switching ownerUid
  useEffect(() => {
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    resyncRequestedRef.current = false;
    pendingSyncWhileLockedRef.current = false;
    hydratedUidRef.current = null;
    legacyPurgedUidRef.current = null;
    setSyncStatus('idle');
    setLastSyncedAt(null);
    setSyncError(null);
    setQuotaUpgradeUrl(null);
    setCloudUsage(null);
    if (userRole !== 'admin') {
      setAdminModalOpen(false);
    }
  }, [activeOwnerUid, userRole]);

  const refreshLocalBreakdown = useCallback(async (): Promise<LocalStorageBreakdown> => {
    const bd = await localFileService.getLocalStorageBreakdown(activeOwnerUid);
    setLocalBreakdown(bd);
    return bd;
  }, [activeOwnerUid]);

  useEffect(() => {
    void refreshLocalBreakdown();
  }, [refreshLocalBreakdown, dataVersion]);

  /**
   * Mirrors current workspace data into active repositories:
   * - Stream 1 (LOCAL_ALL): writes to Dexie (`ownerUid = 'LOCAL_GUEST'`), zero Firebase calls.
   * - Stream 2 (CLOUD_HYBRID): syncs ONLY company configurations, encrypted GDT accounts & proxy settings to Firestore
   *   (pruning deleted companies so they never come back on pull!), keeps 100% of invoice files, invoice indexes,
   *   and period summaries strictly local in Dexie.
   */
  const syncWorkspaceToActiveRepos = useCallback(
    async (options?: { silent?: boolean }): Promise<boolean> => {
      if (syncBusyRef.current) {
        // Never drop a pending deletion/edit while another sync is in flight
        resyncRequestedRef.current = true;
        return false;
      }
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      syncBusyRef.current = true;
      setSyncStatus('syncing');
      setSyncError(null);
      setQuotaUpgradeUrl(null);

      try {
        const backup = await localSoKhoDb.exportBackup();
        const isBlankDefault = isUntouchedDefaultWorkspace(backup);
        const entityRecords: StorageEntityRecord[] = [];
        const summaryRecords: SummaryMetricRecord[] = [];
        const invoiceIndexes: InvoiceIndexRecord[] = [];

        for (const ds of backup.datasets) {
          entityRecords.push(buildEntityRecord(activeOwnerUid, ds.company));
          summaryRecords.push(...buildSummariesFromDataset(activeOwnerUid, ds));
          const idxs = await buildIndexesAndArchiveLocalFiles(activeOwnerUid, ds);
          invoiceIndexes.push(...idxs);
        }

        // 1. Ensure profile doc exists first (Master Gate in CLOUD_HYBRID) — saves account & GDT proxy settings
        await repos.profileRepo.saveProfile({
          displayName:
            appMode === 'CLOUD_HYBRID'
              ? user?.displayName || user?.email || 'Người dùng'
              : 'Khách (Lưu tại máy)',
          defaultSettings: {
            activeEntityId: activeCompanyId ? toSafeFirestoreId(activeCompanyId, 'ent') : '',
            bgColor: uiAppearance.bgColor,
            fontFamily: uiAppearance.fontFamily,
            fontSizePx: uiAppearance.fontSizePx,
            brandName: uiAppearance.brandName,
            gdtProxyMode: gdtProxyConfig.mode,
            gdtCustomProxyUrl: gdtProxyConfig.customProxyUrl,
          },
        });

        // 2. Push company configurations & encrypted GDT accounts to active repo
        //    Prune deleted companies from Cloud/Dexie whenever workspace has real data (not a fresh blank device)
        const { deletedCount } = await repos.entityRepo.upsertEntitiesBatch(entityRecords, {
          pruneMissing: !isBlankDefault,
        });

        // 3. Keep 100% of period summaries & invoice indexes strictly LOCAL in IndexedDB (Dexie) in BOTH streams
        await repos.summaryRepo.upsertSummariesBatch(summaryRecords);
        await repos.invoiceIndexRepo.upsertInvoiceIndexesBatch(invoiceIndexes);

        // 4. Automatically purge any leftover legacy invoiceIndexes / summaryMetrics on Cloud once per session (and on manual sync)
        let purgedLegacy = 0;
        if (
          appMode === 'CLOUD_HYBRID' &&
          user &&
          (!options?.silent || legacyPurgedUidRef.current !== user.uid)
        ) {
          const purgeRes = await purgeOwnLegacyCloudInvoiceData(user.uid);
          purgedLegacy = purgeRes.deletedDocs;
          legacyPurgedUidRef.current = user.uid;
        }

        // 5. Report lightweight local storage summary & Cloud config usage snapshot (entities only!)
        const bd = await refreshLocalBreakdown();
        const usage = computeLocalPreparedCloudUsage({
          entities: entityRecords,
        });
        setCloudUsage(usage);

        if (repos.profileRepo.updateLocalSummary) {
          await repos.profileRepo.updateLocalSummary({
            fileCount: bd.fileCount,
            totalBytes: bd.totalBytes,
            lastReportedAt: bd.lastReportedAt,
          });
        }
        if (repos.profileRepo.updateUsageSnapshot) {
          await repos.profileRepo.updateUsageSnapshot(usage);
        }

        const nowIso = new Date().toISOString();
        setLastSyncedAt(nowIso);
        setSyncStatus('synced');

        if (!options?.silent) {
          const gdtCount = entityRecords.filter((e) => Boolean(e.gdtSavedAccount)).length;
          const cleanupNotes: string[] = [];
          if (deletedCount > 0) cleanupNotes.push(`đã xóa ${deletedCount} ĐV cũ khỏi Cloud`);
          if (purgedLegacy > 0) cleanupNotes.push(`đã dọn ${purgedLegacy} chỉ mục/kỳ cũ`);
          notify(
            appMode === 'CLOUD_HYBRID'
              ? `Đã đồng bộ ${entityRecords.length} cấu hình doanh nghiệp & ${gdtCount} tài khoản Thuế GDT lên Cloud${
                  cleanupNotes.length > 0 ? ` (${cleanupNotes.join(', ')})` : ''
                }. Toàn bộ file & chỉ mục hóa đơn lưu 100% tại máy.`
              : `Đã cập nhật kho cục bộ IndexedDB (${entityRecords.length} đơn vị, ${bd.fileCount} file gốc).`
          );
        }
        return true;
      } catch (err) {
        const msg = isFirestoreQuotaError(err)
          ? 'Đã vượt hạn mức miễn phí trong ngày của Firestore (sẽ đặt lại vào ngày hôm sau theo giờ Pacific).'
          : err instanceof Error
          ? err.message
          : 'Không thể đồng bộ dữ liệu.';
        setSyncError(msg);
        setQuotaUpgradeUrl(isFirestoreQuotaError(err) ? getFirestoreQuotaUpgradeUrl() : null);
        setSyncStatus('error');
        if (!options?.silent) {
          notify(msg, 'error');
        }
        return false;
      } finally {
        syncBusyRef.current = false;
        if (resyncRequestedRef.current && !gdtLockedRef.current) {
          resyncRequestedRef.current = false;
          debounceRef.current = window.setTimeout(() => {
            debounceRef.current = null;
            if (!gdtLockedRef.current) {
              void syncWorkspaceToActiveRepos({ silent: true });
            }
          }, 400);
        }
      }
    },
    [
      activeCompanyId,
      activeOwnerUid,
      appMode,
      gdtProxyConfig.customProxyUrl,
      gdtProxyConfig.mode,
      notify,
      refreshLocalBreakdown,
      repos,
      uiAppearance.bgColor,
      uiAppearance.brandName,
      uiAppearance.fontFamily,
      uiAppearance.fontSizePx,
      user,
    ]
  );

  // Track GDT download lock and automatically flush any change that happened while downloading
  useEffect(() => {
    const locked = Boolean(gdtDownloadLock?.active);
    gdtLockedRef.current = locked;
    if (!locked && pendingSyncWhileLockedRef.current && authReady && !appLoading) {
      pendingSyncWhileLockedRef.current = false;
      void syncWorkspaceToActiveRepos({ silent: true });
    }
  }, [appLoading, authReady, gdtDownloadLock?.active, syncWorkspaceToActiveRepos]);

  // Fast debounced background auto-sync on any data/company/GDT/settings change (1.2s)
  useEffect(() => {
    if (!authReady || appLoading || dataVersion <= 0) return;
    if (gdtLockedRef.current) {
      pendingSyncWhileLockedRef.current = true;
      return;
    }
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
    }
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null;
      if (gdtLockedRef.current) {
        pendingSyncWhileLockedRef.current = true;
        return;
      }
      void syncWorkspaceToActiveRepos({ silent: true });
    }, 1200);
    return () => {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
      }
    };
  }, [appLoading, authReady, dataVersion, syncWorkspaceToActiveRepos]);

  // Flush pending auto-sync immediately when tab hides, and retry automatically when network returns online
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && debounceRef.current !== null && !gdtLockedRef.current) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
        void syncWorkspaceToActiveRepos({ silent: true });
      }
    };
    const handleOnline = () => {
      if (appMode === 'CLOUD_HYBRID' && user && !gdtLockedRef.current && (syncStatus === 'error' || resyncRequestedRef.current)) {
        resyncRequestedRef.current = false;
        void syncWorkspaceToActiveRepos({ silent: true });
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
    };
  }, [appMode, syncStatus, syncWorkspaceToActiveRepos, user]);

  /**
   * Pulls company configurations, encrypted GDT login accounts, and proxy settings from Cloud (Stream 2).
   * Invoice files, indexes, and ledger data remain strictly local on each machine.
   */
  const pullEntitiesFromCloud = useCallback(
    async (options?: { silent?: boolean }): Promise<number> => {
      if (appMode !== 'CLOUD_HYBRID' || !user) {
        if (!options?.silent) {
          notify('Vui lòng đăng nhập Online (Luồng 2) để tải cấu hình doanh nghiệp & tài khoản Thuế từ Cloud.', 'error');
        }
        return 0;
      }

      // If the user just deleted/edited a company locally (< 1.2s ago), flush that change to Cloud FIRST
      // so stale deleted companies on Cloud can never be pulled back by a race condition!
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
        await syncWorkspaceToActiveRepos({ silent: true });
      }
      // Wait briefly if an auto-sync is currently committing to Cloud
      let waitLoops = 0;
      while (syncBusyRef.current && waitLoops < 30) {
        await new Promise((r) => window.setTimeout(r, 150));
        waitLoops += 1;
      }

      setSyncStatus('syncing');
      setSyncError(null);
      try {
        const [cloudProfile, cloudEntities] = await Promise.all([
          repos.profileRepo.getProfile(),
          repos.entityRepo.listEntities(),
        ]);

        // Restore GDT Proxy / Worker configuration if present on Cloud (without triggering echo-sync)
        const ds = cloudProfile?.defaultSettings;
        if (ds && (ds.gdtProxyMode === 'BUILTIN_PROXY' || ds.gdtProxyMode === 'CUSTOM_PROXY')) {
          await updateGdtProxyConfig(
            {
              mode: ds.gdtProxyMode,
              customProxyUrl: ds.gdtCustomProxyUrl || '',
            },
            { silent: true, skipDirty: true }
          );
        }

        const usage = computeLocalPreparedCloudUsage({
          entities: cloudEntities,
        });
        setCloudUsage(usage);

        if (cloudEntities.length === 0) {
          setSyncStatus('synced');
          if (!options?.silent) {
            notify('Chưa có cấu hình doanh nghiệp nào được lưu trên Cloud cho tài khoản này.', 'info');
          }
          return 0;
        }

        const localBackup = await localSoKhoDb.exportBackup();
        const hadUntouchedDefault = isUntouchedDefaultWorkspace(localBackup);
        const existingCompanies = await localSoKhoDb.ensureCompaniesInitialized();
        const existingById = new Map(existingCompanies.map((c) => [c.id, c]));
        const toSave: CompanyProfile[] = [];
        let restoredGdtCount = 0;

        for (const ce of cloudEntities) {
          const existing = existingById.get(ce.id);
          const restoredGdt = ce.gdtSavedAccount ?? existing?.gdtSavedAccount;
          if (ce.gdtSavedAccount) restoredGdtCount += 1;

          const merged: CompanyProfile = existing
            ? {
                ...existing,
                name: ce.tenDonVi || existing.name,
                mst: ce.mst || existing.mst,
                address: ce.diaChi || existing.address,
                industryType: ce.nganhNghe || existing.industryType,
                vatMethod: ce.vatMethod || existing.vatMethod,
                vatFilingCycle: ce.vatFilingCycle || existing.vatFilingCycle,
                vatOpeningDeductible: ce.vatOpeningDeductible ?? existing.vatOpeningDeductible,
                costingMethod: ce.costingMethod || existing.costingMethod,
                codePrefix: ce.codePrefix || existing.codePrefix,
                referenceLabel: ce.referenceLabel || existing.referenceLabel,
                referencePatterns:
                  ce.referencePatterns && ce.referencePatterns.length > 0
                    ? ce.referencePatterns
                    : existing.referencePatterns,
                ...(restoredGdt ? { gdtSavedAccount: restoredGdt } : {}),
              }
            : {
                ...createDefaultCompany({
                  id: ce.id,
                  name: ce.tenDonVi,
                  mst: ce.mst,
                  address: ce.diaChi,
                  industryType: ce.nganhNghe,
                  vatMethod: ce.vatMethod || 'DEDUCTION',
                  vatFilingCycle: ce.vatFilingCycle || 'QUARTERLY',
                  vatOpeningDeductible: ce.vatOpeningDeductible,
                  costingMethod: ce.costingMethod || 'WEIGHTED_END',
                  codePrefix: ce.codePrefix,
                  referenceLabel: ce.referenceLabel,
                  referencePatterns: ce.referencePatterns,
                }),
                ...(restoredGdt ? { gdtSavedAccount: restoredGdt } : {}),
              };
          toSave.push(merged);
        }

        await localSoKhoDb.saveCompaniesBulk(toSave);

        // If this machine only had the empty auto-seeded placeholder company, remove it after restoring real Cloud companies
        const cloudHasDefaultId = cloudEntities.some((ce) => ce.id === 'comp_default');
        if (hadUntouchedDefault && !cloudHasDefaultId) {
          await localSoKhoDb.deleteCompanyAndData('comp_default');
        }

        await refreshDataset();
        setSyncStatus('synced');
        setLastSyncedAt(new Date().toISOString());
        if (!options?.silent) {
          notify(
            `Đã tải ${toSave.length} cấu hình doanh nghiệp & ${restoredGdtCount} tài khoản Thuế GDT từ Cloud (file & chỉ mục hóa đơn luôn lưu cục bộ tại máy).`
          );
        }
        return toSave.length;
      } catch (err) {
        const msg = isFirestoreQuotaError(err)
          ? 'Đã vượt hạn mức miễn phí trong ngày của Firestore.'
          : err instanceof Error
          ? err.message
          : 'Không thể tải cấu hình từ Cloud.';
        setSyncError(msg);
        setQuotaUpgradeUrl(isFirestoreQuotaError(err) ? getFirestoreQuotaUpgradeUrl() : null);
        setSyncStatus('error');
        if (!options?.silent) {
          notify(msg, 'error');
        }
        return 0;
      }
    },
    [appMode, notify, refreshDataset, repos, syncWorkspaceToActiveRepos, updateGdtProxyConfig, user]
  );

  // Initial Cloud hydration on login:
  // 1) Fetch Cloud profile + entities with transient offline retry and immediately show accurate count & last sync time.
  // 2) On a fresh/blank device (untouched comp_default), auto-pull company configs & GDT accounts from Cloud.
  // 3) If Cloud is still empty while local workspace already has real companies, auto-push them to Cloud.
  useEffect(() => {
    if (!authReady || appLoading || appMode !== 'CLOUD_HYBRID' || !user) return;
    if (hydratedUidRef.current === user.uid) return;
    hydratedUidRef.current = user.uid;

    let cancelled = false;
    void (async () => {
      const fetchCloudState = async () => {
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            return await Promise.all([
              localSoKhoDb.exportBackup(),
              repos.profileRepo.getProfile(),
              repos.entityRepo.listEntities(),
            ]);
          } catch (err) {
            const msg = err instanceof Error ? err.message.toLowerCase() : '';
            const isTransient = msg.includes('offline') || msg.includes('unavailable') || msg.includes('network');
            if (isTransient && attempt === 0 && !cancelled) {
              await new Promise((r) => window.setTimeout(r, 800));
              continue;
            }
            throw err;
          }
        }
        return null;
      };

      try {
        const fetched = await fetchCloudState();
        if (cancelled || !fetched) return;
        const [localBackup, cloudProfile, cloudEntities] = fetched;

        setCloudUsage(computeLocalPreparedCloudUsage({ entities: cloudEntities }));

        const timestamps = [
          cloudProfile?.updatedAt,
          ...cloudEntities.map((e) => e.updatedAt),
        ].filter((t): t is string => Boolean(t));
        if (timestamps.length > 0) {
          timestamps.sort((a, b) => b.localeCompare(a));
          setLastSyncedAt(timestamps[0]);
          setSyncStatus('synced');
        }

        const localIsUntouchedDefault = isUntouchedDefaultWorkspace(localBackup);
        if (localIsUntouchedDefault && cloudEntities.length > 0) {
          const count = await pullEntitiesFromCloud({ silent: true });
          if (!cancelled && count > 0) {
            notify(`Đã tự động đồng bộ ${count} cấu hình doanh nghiệp & TK Thuế từ Cloud về máy này.`);
          }
        } else if (!localIsUntouchedDefault && cloudEntities.length === 0) {
          await syncWorkspaceToActiveRepos({ silent: true });
        }
      } catch {
        // Allow retry if initial hydration hit a transient offline state
        if (!cancelled) {
          hydratedUidRef.current = null;
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [appLoading, appMode, authReady, notify, pullEntitiesFromCloud, repos, syncWorkspaceToActiveRepos, user]);

  /**
   * Creates realistic Vietnamese sample company + invoices + products + local XML file for Stream 1 trial.
   */
  const seedSampleDemoData = useCallback(async () => {
    const sampleCompany = createDefaultCompany({
      id: createId('comp'),
      name: 'CÔNG TY TNHH THƯƠNG MẠI MẪU MINH ANH',
      mst: '0318889991',
      address: 'Số 128 Nguyễn Thị Minh Khai, Quận 3, TP. Hồ Chí Minh',
      industryType: 'TRADE',
      vatMethod: 'DEDUCTION',
      vatFilingCycle: 'QUARTERLY',
      costingMethod: 'WEIGHTED_END',
      codePrefix: 'MA',
      referenceLabel: 'Đơn hàng / Dự án',
    });

    await createCompany(sampleCompany);
    const today = todayIso();
    const batchId = createId('batch');
    const p1Id = createId('prod');
    const p2Id = createId('prod');

    const newProducts: Product[] = [
      {
        id: p1Id,
        companyId: sampleCompany.id,
        code: 'MA-0001',
        name: 'Giấy in A4 Double A 80gsm (Ram 500 tờ)',
        normalizedName: normalizeMatchKey('Giấy in A4 Double A 80gsm (Ram 500 tờ)'),
        baseUnit: 'Ram',
        minStock: '10',
        note: 'Hàng mẫu dùng thử',
        createdAt: new Date().toISOString(),
      },
      {
        id: p2Id,
        companyId: sampleCompany.id,
        code: 'MA-0002',
        name: 'Mực in laser Canon 337 chính hãng',
        normalizedName: normalizeMatchKey('Mực in laser Canon 337 chính hãng'),
        baseUnit: 'Hộp',
        minStock: '3',
        note: 'Hàng mẫu dùng thử',
        createdAt: new Date().toISOString(),
      },
    ];

    const invBuyId = createId('inv');
    const invSellId = createId('inv');
    const buyKey = makeInvoiceUniqueKey(sampleCompany.id, 'PURCHASE', '0101234567', 'C26TMA', '0000102');
    const sellKey = makeInvoiceUniqueKey(sampleCompany.id, 'SALE', '0319998882', 'C26TMA', '0000018');

    const invoices: Invoice[] = [
      {
        id: invBuyId,
        companyId: sampleCompany.id,
        batchId,
        type: 'PURCHASE',
        uniqueKey: buyKey,
        templateCode: '1',
        serialNo: 'C26TMA',
        invoiceNo: '0000102',
        invoiceDate: today,
        partnerName: 'CÔNG TY CP PHÂN PHỐI VĂN PHÒNG PHẨM SÀI GÒN',
        partnerMst: '0101234567',
        totalAmount: '12500000',
        totalTax: '1000000',
        lineCount: 2,
      },
      {
        id: invSellId,
        companyId: sampleCompany.id,
        batchId,
        type: 'SALE',
        uniqueKey: sellKey,
        templateCode: '1',
        serialNo: 'C26TMA',
        invoiceNo: '0000018',
        invoiceDate: today,
        partnerName: 'NGUYỄN VĂN AN (Khách lẻ cá nhân)',
        partnerMst: '',
        totalAmount: '8200000',
        totalTax: '656000',
        lineCount: 2,
      },
    ];

    const lines: InvoiceLine[] = [
      {
        id: createId('line'),
        companyId: sampleCompany.id,
        invoiceId: invBuyId,
        batchId,
        lineIndex: 1,
        rawItemCode: 'DA-A4',
        rawItemName: 'Giấy in A4 Double A 80gsm (Ram 500 tờ)',
        rawUnit: 'Ram',
        normalizedUnit: 'Ram',
        quantity: '100',
        unitPrice: '75000',
        amount: '7500000',
        taxRate: '8',
        taxAmount: '600000',
        nature: 'Hàng hóa, dịch vụ',
        lineType: 'INVENTORY',
        natureEffect: 'NORMAL',
        referenceTag: 'DH-2026-01',
        productId: p1Id,
      },
      {
        id: createId('line'),
        companyId: sampleCompany.id,
        invoiceId: invBuyId,
        batchId,
        lineIndex: 2,
        rawItemCode: 'CN-337',
        rawItemName: 'Mực in laser Canon 337 chính hãng',
        rawUnit: 'Hộp',
        normalizedUnit: 'Hộp',
        quantity: '10',
        unitPrice: '500000',
        amount: '5000000',
        taxRate: '8',
        taxAmount: '400000',
        nature: 'Hàng hóa, dịch vụ',
        lineType: 'INVENTORY',
        natureEffect: 'NORMAL',
        referenceTag: 'DH-2026-01',
        productId: p2Id,
      },
      {
        id: createId('line'),
        companyId: sampleCompany.id,
        invoiceId: invSellId,
        batchId,
        lineIndex: 1,
        rawItemCode: 'DA-A4',
        rawItemName: 'Giấy in A4 Double A 80gsm (Ram 500 tờ)',
        rawUnit: 'Ram',
        normalizedUnit: 'Ram',
        quantity: '60',
        unitPrice: '90000',
        amount: '5400000',
        taxRate: '8',
        taxAmount: '432000',
        nature: 'Hàng hóa, dịch vụ',
        lineType: 'INVENTORY',
        natureEffect: 'NORMAL',
        referenceTag: 'DH-2026-01',
        productId: p1Id,
      },
      {
        id: createId('line'),
        companyId: sampleCompany.id,
        invoiceId: invSellId,
        batchId,
        lineIndex: 2,
        rawItemCode: 'CN-337',
        rawItemName: 'Mực in laser Canon 337 chính hãng',
        rawUnit: 'Hộp',
        normalizedUnit: 'Hộp',
        quantity: '4',
        unitPrice: '700000',
        amount: '2800000',
        taxRate: '8',
        taxAmount: '224000',
        nature: 'Hàng hóa, dịch vụ',
        lineType: 'INVENTORY',
        natureEffect: 'NORMAL',
        referenceTag: 'DH-2026-01',
        productId: p2Id,
      },
    ];

    await commitImport({
      batch: {
        id: batchId,
        companyId: sampleCompany.id,
        type: 'PURCHASE',
        fileName: 'DuLieuMau_DungThu.xlsx',
        importedAt: new Date().toISOString(),
        invoiceCount: invoices.length,
        lineCount: lines.length,
        totalAmount: '20700000',
        totalTax: '1656000',
        status: 'ACTIVE',
      },
      invoices,
      lines,
      newProducts,
      newRules: [],
    });

    const sampleXml = `<?xml version="1.0" encoding="UTF-8"?><HDon><DLHDon><TTChung><THDon>HÓA ĐƠN GIÁ TRỊ GIA TĂNG</THDon><KHMSHDon>1</KHMSHDon><KHHDon>C26TMA</KHHDon><SHDon>0000018</SHDon><NLap>${today}</NLap><DVTTe>VND</DVTTe><HTTToan>TM/CK</HTTToan></TTChung><NDHDon><NBan><Ten>${sampleCompany.name}</Ten><MST>${sampleCompany.mst}</MST></NBan><NMua><HVTNMHang>NGUYỄN VĂN AN</HVTNMHang></NMua><TToan><TgTCThue>8200000</TgTCThue><TgTThue>656000</TgTThue><TgTTTBSo>8856000</TgTTTBSo></TToan></NDHDon></DLHDon></HDon>`;

    const demoTaxInvoice: TaxInvoiceRecord = {
      id: createId('tax'),
      companyId: sampleCompany.id,
      uniqueKey: sellKey,
      type: 'SALE',
      source: 'XML_UPLOAD',
      invoiceTitle: 'HÓA ĐƠN GIÁ TRỊ GIA TĂNG',
      templateCode: '1',
      serialNo: 'C26TMA',
      invoiceNo: '0000018',
      invoiceDate: today,
      paymentMethod: 'TM/CK',
      currencyCode: 'VND',
      sellerMst: sampleCompany.mst,
      sellerName: sampleCompany.name,
      sellerAddress: sampleCompany.address,
      buyerMst: '',
      buyerName: 'NGUYỄN VĂN AN',
      buyerPersonName: 'NGUYỄN VĂN AN',
      partnerMst: '',
      partnerName: 'NGUYỄN VĂN AN',
      totalAmount: '8200000',
      totalTax: '656000',
      totalPayment: '8856000',
      gdtStatus: 'NEW',
      hasDetailLines: true,
      lines: [
        {
          lineNo: 1,
          itemCode: 'DA-A4',
          itemName: 'Giấy in A4 Double A 80gsm (Ram 500 tờ)',
          unit: 'Ram',
          quantity: '60',
          unitPrice: '90000',
          amount: '5400000',
          taxRate: '8',
          taxAmount: '432000',
          nature: 'Hàng hóa, dịch vụ',
        },
        {
          lineNo: 2,
          itemCode: 'CN-337',
          itemName: 'Mực in laser Canon 337 chính hãng',
          unit: 'Hộp',
          quantity: '4',
          unitPrice: '700000',
          amount: '2800000',
          taxRate: '8',
          taxAmount: '224000',
          nature: 'Hàng hóa, dịch vụ',
        },
      ],
      rawXml: sampleXml,
      fetchedAt: new Date().toISOString(),
    };

    await localSoKhoDb.upsertTaxInvoicesBulk([demoTaxInvoice]);
    await localFileService.saveRawXmlString({
      ownerUid: activeOwnerUid,
      entityId: toSafeFirestoreId(sampleCompany.id, 'ent'),
      invoiceKey: sellKey,
      fileName: 'C26TMA_0000018_Mau.xml',
      rawXml: sampleXml,
      parsedItems: demoTaxInvoice.lines,
    });
    await refreshDataset();
    await refreshLocalBreakdown();
    notify('Đã tạo bộ dữ liệu mẫu dùng thử (1 công ty, 2 mặt hàng, 2 hóa đơn & 1 file XML mẫu).');
  }, [activeOwnerUid, commitImport, createCompany, notify, refreshDataset, refreshLocalBreakdown]);

  // Gentle Stream 1 backup & Incognito reminder: >= 20 unsaved invoices OR >= 7 days since last backup
  const { showBackupReminder, backupReminderReason } = useMemo(() => {
    if (appMode !== 'LOCAL_ALL' || reminderDismissed) {
      return { showBackupReminder: false, backupReminderReason: '' };
    }
    const invoiceCount = (dataset?.invoices?.length ?? 0) + (dataset?.taxInvoices?.length ?? 0);
    const lastSuccess = backupHistory.find((h) => h.status === 'SUCCESS');
    if (invoiceCount >= 20 && !lastSuccess) {
      return {
        showBackupReminder: true,
        backupReminderReason: `Bạn đang có ${invoiceCount} hóa đơn lưu cục bộ tại trình duyệt nhưng chưa sao lưu JSON. Tránh dùng chế độ Ẩn danh (Incognito) và hãy sao lưu định kỳ để an toàn dữ liệu.`,
      };
    }
    if (lastSuccess && invoiceCount > 0) {
      const daysSince = Math.floor(
        (Date.now() - new Date(lastSuccess.timestamp).getTime()) / (1000 * 60 * 60 * 24)
      );
      if (daysSince >= 7) {
        return {
          showBackupReminder: true,
          backupReminderReason: `Đã ${daysSince} ngày kể từ lần sao lưu cục bộ gần nhất. Khuyến nghị sao lưu file JSON hoặc đăng nhập Online (Luồng 2) để đồng bộ số liệu.`,
        };
      }
      if (invoiceCount - lastSuccess.invoiceCount >= 20) {
        return {
          showBackupReminder: true,
          backupReminderReason: `Bạn có thêm ${invoiceCount - lastSuccess.invoiceCount} hóa đơn mới chưa sao lưu kể từ lần sao lưu gần nhất. Hãy sao lưu định kỳ để tránh mất dữ liệu trình duyệt.`,
        };
      }
    }
    return { showBackupReminder: false, backupReminderReason: '' };
  }, [appMode, backupHistory, dataset?.invoices?.length, dataset?.taxInvoices?.length, reminderDismissed]);

  const dismissBackupReminder = useCallback(() => {
    setReminderDismissed(true);
    try {
      window.localStorage.setItem(DISMISSED_REMINDER_KEY, todayIso());
    } catch {
      // ignore
    }
  }, []);

  // Avoid unused var warnings while keeping companies tracked
  void companies;

  return (
    <StorageContext.Provider
      value={{
        appMode,
        activeOwnerUid,
        userRole,
        isPrimaryAdmin,
        repos,
        syncStatus,
        lastSyncedAt,
        syncError,
        quotaUpgradeUrl,
        localBreakdown,
        cloudUsage,
        showBackupReminder,
        backupReminderReason,
        dismissBackupReminder,
        refreshLocalBreakdown,
        syncWorkspaceToActiveRepos,
        pullEntitiesFromCloud,
        seedSampleDemoData,
        authModalOpen,
        openAuthModal: () => setAuthModalOpen(true),
        closeAuthModal: () => setAuthModalOpen(false),
        localStorageModalOpen,
        openLocalStorageModal: () => setLocalStorageModalOpen(true),
        closeLocalStorageModal: () => setLocalStorageModalOpen(false),
        adminModalOpen,
        openAdminModal: () => {
          if (userRole === 'admin') setAdminModalOpen(true);
        },
        closeAdminModal: () => setAdminModalOpen(false),
      }}
    >
      {children}
    </StorageContext.Provider>
  );
};

export function useStorage(): StorageContextValue {
  const ctx = useContext(StorageContext);
  if (!ctx) throw new Error('useStorage phải được sử dụng bên trong StorageProvider');
  return ctx;
}
