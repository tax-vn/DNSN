import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import * as db from '../db/indexedDb';
import {
  BatchCompanyProgress,
  BatchGdtAuthError,
  BatchGdtStallError,
  exportSavedInvoicesToFolder,
  runFullCompanyGdtPipeline,
  sleepAbortable,
} from '../engines/gdtBatchRunner';
import {
  CompanyProfile,
  GdtAutoRetryErrorCategory,
  GdtAutoRunCompanyDetail,
  GdtAutoRunHistoryEntry,
  GdtAutoScheduleConfig,
  GdtAutoScheduleState,
  GdtAutoTriggerType,
  GdtPendingExportItem,
  GdtRetryQueueItem,
} from '../types/inventory';
import { loadLocalDevicePassword } from '../utils/credentialVault';
import { createId, todayIso } from '../utils/normalize';

const META_AUTO_CONFIG = 'gdtAutoScheduleConfig';
const META_AUTO_STATE = 'gdtAutoScheduleState';
const META_RETRY_QUEUE = 'gdtRetryQueue';
const META_PENDING_EXPORTS = 'gdtPendingExports';
const META_RUN_HISTORY = 'gdtAutoRunHistory';

// Retry backoff intervals in minutes for rounds 1, 2, 3 (no retry after 21:00 local time)
export const RETRY_BACKOFF_MINUTES = [15, 45, 120] as const;
const RETRY_CUTOFF_HOUR = 21;
const MAX_HISTORY_ENTRIES = 30;
const COUNTDOWN_SECONDS = 15;

export const DEFAULT_AUTO_SCHEDULE_CONFIG: GdtAutoScheduleConfig = {
  enabled: false,
  runTime: '08:00',
  daysOfWeek: [1, 2, 3, 4, 5, 6], // Mon..Sat
  companyIds: [],
  fetchScope: 'BOTH',
  includeStandard: true,
  includeSco: false,
  initialLookbackDays: 7,
  catchUpOnStartup: true,
  autoRetryEnabled: true,
  maxRetryRounds: 3,
  stallTimeoutSeconds: 90,
  desktopNotifications: true,
};

export interface AutoRunLiveProgress {
  trigger: GdtAutoTriggerType;
  startedAtMs: number;
  paused: boolean;
  aborting: boolean;
  currentIndex: number;
  totalCount: number;
  currentCompanyName: string;
  currentCompanyMst: string;
  currentFromDate: string;
  currentToDate: string;
  stageLabel: string;
  detailText: string;
  companyPercent: number;
  overallPercent: number;
  succeededCount: number;
  failedCount: number;
  queuedRetryCount: number;
  fetchedInvoices: number;
}

export interface PendingCountdownState {
  trigger: 'CATCH_UP' | 'RESUME_INTERRUPTED';
  secondsLeft: number;
  companyCount: number;
  label: string;
}

export interface PendingExportProgress {
  active: boolean;
  currentIndex: number;
  totalCount: number;
  currentCompanyName: string;
  detailText: string;
  percent: number;
}

interface GdtAutoScheduleContextValue {
  loaded: boolean;
  config: GdtAutoScheduleConfig;
  scheduleState: GdtAutoScheduleState;
  retryQueue: GdtRetryQueueItem[];
  pendingExports: GdtPendingExportItem[];
  runHistory: GdtAutoRunHistoryEntry[];
  nextRunAtMs: number | null;
  liveProgress: AutoRunLiveProgress | null;
  pendingCountdown: PendingCountdownState | null;
  exportProgress: PendingExportProgress | null;
  saveConfig: (next: GdtAutoScheduleConfig) => Promise<void>;
  runNow: (
    trigger?: GdtAutoTriggerType,
    options?: {
      companyIdsOverride?: string[];
      retryRoundByCompany?: Record<string, number>;
      fromDateOverride?: string;
    }
  ) => Promise<void>;
  pauseAutoRun: () => void;
  resumeAutoRun: () => void;
  stopAutoRun: () => void;
  startCountdownNow: () => void;
  snoozeCountdown: () => Promise<void>;
  retryQueueItemNow: (companyId: string) => Promise<void>;
  cancelRetryQueueItem: (companyId: string) => Promise<void>;
  clearRetryQueue: () => Promise<void>;
  resetCompanyCheckpoint: (companyId: string, newDateIso?: string | null) => Promise<void>;
  clearRunHistory: () => Promise<void>;
  exportAllPendingToFolder: () => Promise<void>;
  dismissPendingExport: (id: string) => Promise<void>;
  clearPendingExports: () => Promise<void>;
  requestNotificationPermission: () => Promise<NotificationPermission | 'unsupported'>;
  refreshScheduleData: () => Promise<void>;
}

const GdtAutoScheduleContext = createContext<GdtAutoScheduleContextValue | null>(null);

function subtractDaysIso(dateIso: string, days: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  dt.setDate(dt.getDate() - days);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function getCurrentHHmm(date = new Date()): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function parseRunTimeToMinutes(runTime: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec((runTime || '').trim());
  if (!match) return 8 * 60;
  const h = Math.min(23, Math.max(0, Number(match[1])));
  const m = Math.min(59, Math.max(0, Number(match[2])));
  return h * 60 + m;
}

function computeNextScheduledTimestamp(cfg: GdtAutoScheduleConfig, state: GdtAutoScheduleState): number | null {
  if (!cfg.enabled || cfg.daysOfWeek.length === 0 || cfg.companyIds.length === 0) return null;
  const daySet = new Set(cfg.daysOfWeek);
  const [hStr, mStr] = (cfg.runTime || '08:00').split(':');
  const hh = Math.min(23, Math.max(0, Number(hStr) || 8));
  const mm = Math.min(59, Math.max(0, Number(mStr) || 0));
  const now = new Date();
  const todayKey = todayIso();

  for (let offset = 0; offset <= 7; offset++) {
    const candidate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, hh, mm, 0, 0);
    if (!daySet.has(candidate.getDay())) continue;
    if (offset === 0) {
      if (state.lastTriggeredDate === todayKey || state.snoozedDate === todayKey) continue;
      if (candidate.getTime() <= now.getTime()) {
        if (cfg.catchUpOnStartup) return now.getTime();
        continue;
      }
    }
    return candidate.getTime();
  }
  return null;
}

function sendDesktopNotification(enabled: boolean, title: string, body: string): void {
  if (!enabled) return;
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return;
  if (Notification.permission !== 'granted') return;
  try {
    new Notification(title, {
      body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: 'qldn-gdt-auto',
    });
  } catch {
    // Ignore notification restrictions in embedded iframes
  }
}

function classifyTransientError(err: unknown): GdtAutoRetryErrorCategory | 'CREDENTIALS' {
  if (err instanceof BatchGdtStallError) {
    return 'TIMEOUT';
  }
  if (err instanceof BatchGdtAuthError) {
    if (err.category === 'CREDENTIALS') return 'CREDENTIALS';
    if (err.category === 'CAPTCHA') return 'CAPTCHA';
    return 'NETWORK';
  }
  const msg = String((err as Error)?.message || '').toLowerCase();
  if (
    msg.includes('mật khẩu') ||
    msg.includes('mat khau') ||
    msg.includes('khóa tài khoản') ||
    msg.includes('khoa tai khoan') ||
    msg.includes('không đúng tên đăng nhập') ||
    msg.includes('invalid credential')
  ) {
    return 'CREDENTIALS';
  }
  if (msg.includes('captcha') || msg.includes('mã xác nhận')) {
    return 'CAPTCHA';
  }
  if (msg.includes('timeout') || msg.includes('đứng yên') || msg.includes('quá thời gian')) {
    return 'TIMEOUT';
  }
  return 'NETWORK';
}

export function getAutoTriggerLabel(trigger: GdtAutoTriggerType): string {
  switch (trigger) {
    case 'SCHEDULED':
      return 'Đúng giờ hẹn';
    case 'CATCH_UP':
      return 'Chạy bù khi mở máy';
    case 'AUTO_RETRY':
      return 'Tự tải lại lỗi';
    case 'RESUME_INTERRUPTED':
      return 'Tiếp tục đợt dở';
    case 'MANUAL_TEST':
    default:
      return 'Chạy thử thủ công';
  }
}

export const GdtAutoScheduleProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    loading: appLoading,
    companies,
    gdtProxyConfig,
    directoryPickerSupported,
    backupFolderName,
    backupPermissionState,
    selectBackupFolder,
    reconnectBackupFolderPermission,
    saveCompanyBackupFiles,
    upsertTaxInvoicesForCompany,
    gdtDownloadLock,
    notify,
  } = useApp();

  const [loaded, setLoaded] = useState(false);
  const [config, setConfig] = useState<GdtAutoScheduleConfig>(DEFAULT_AUTO_SCHEDULE_CONFIG);
  const [scheduleState, setScheduleState] = useState<GdtAutoScheduleState>({ companyCheckpoints: {} });
  const [retryQueue, setRetryQueue] = useState<GdtRetryQueueItem[]>([]);
  const [pendingExports, setPendingExports] = useState<GdtPendingExportItem[]>([]);
  const [runHistory, setRunHistory] = useState<GdtAutoRunHistoryEntry[]>([]);

  const [liveProgress, setLiveProgress] = useState<AutoRunLiveProgress | null>(null);
  const [pendingCountdown, setPendingCountdown] = useState<PendingCountdownState | null>(null);
  const [exportProgress, setExportProgress] = useState<PendingExportProgress | null>(null);

  // Refs for stable timer/loop reads
  const configRef = useRef(config);
  const stateRef = useRef(scheduleState);
  const retryQueueRef = useRef(retryQueue);
  const pendingExportsRef = useRef(pendingExports);
  const runHistoryRef = useRef(runHistory);
  const companiesRef = useRef(companies);
  const proxyRef = useRef(gdtProxyConfig);
  const backupFolderNameRef = useRef(backupFolderName);
  const backupPermRef = useRef(backupPermissionState);
  const manualLockRef = useRef(Boolean(gdtDownloadLock?.active));

  const runningRef = useRef(false);
  const pausedRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const countdownActionRef = useRef<(() => void) | null>(null);
  const interruptedCheckedRef = useRef(false);
  const exportingRef = useRef(false);

  useEffect(() => {
    configRef.current = config;
  }, [config]);
  useEffect(() => {
    stateRef.current = scheduleState;
  }, [scheduleState]);
  useEffect(() => {
    retryQueueRef.current = retryQueue;
  }, [retryQueue]);
  useEffect(() => {
    pendingExportsRef.current = pendingExports;
  }, [pendingExports]);
  useEffect(() => {
    runHistoryRef.current = runHistory;
  }, [runHistory]);
  useEffect(() => {
    companiesRef.current = companies;
  }, [companies]);
  useEffect(() => {
    proxyRef.current = gdtProxyConfig;
  }, [gdtProxyConfig]);
  useEffect(() => {
    backupFolderNameRef.current = backupFolderName;
  }, [backupFolderName]);
  useEffect(() => {
    backupPermRef.current = backupPermissionState;
  }, [backupPermissionState]);
  useEffect(() => {
    manualLockRef.current = Boolean(gdtDownloadLock?.active);
  }, [gdtDownloadLock?.active]);

  const persistState = useCallback(async (next: GdtAutoScheduleState) => {
    stateRef.current = next;
    setScheduleState(next);
    await db.setAppMeta(META_AUTO_STATE, next);
  }, []);

  const persistRetryQueue = useCallback(async (next: GdtRetryQueueItem[]) => {
    retryQueueRef.current = next;
    setRetryQueue(next);
    await db.setAppMeta(META_RETRY_QUEUE, next);
  }, []);

  const persistPendingExports = useCallback(async (next: GdtPendingExportItem[]) => {
    pendingExportsRef.current = next;
    setPendingExports(next);
    await db.setAppMeta(META_PENDING_EXPORTS, next);
  }, []);

  const persistHistory = useCallback(async (next: GdtAutoRunHistoryEntry[]) => {
    const trimmed = next.slice(0, MAX_HISTORY_ENTRIES);
    runHistoryRef.current = trimmed;
    setRunHistory(trimmed);
    await db.setAppMeta(META_RUN_HISTORY, trimmed);
  }, []);

  const refreshScheduleData = useCallback(async () => {
    const [rawCfg, rawState, rawQueue, rawPending, rawHist] = await Promise.all([
      db.getAppMeta<Partial<GdtAutoScheduleConfig>>(META_AUTO_CONFIG),
      db.getAppMeta<GdtAutoScheduleState>(META_AUTO_STATE),
      db.getAppMeta<GdtRetryQueueItem[]>(META_RETRY_QUEUE),
      db.getAppMeta<GdtPendingExportItem[]>(META_PENDING_EXPORTS),
      db.getAppMeta<GdtAutoRunHistoryEntry[]>(META_RUN_HISTORY),
    ]);

    const mergedCfg: GdtAutoScheduleConfig = {
      ...DEFAULT_AUTO_SCHEDULE_CONFIG,
      ...(rawCfg || {}),
      daysOfWeek: Array.isArray(rawCfg?.daysOfWeek) ? rawCfg.daysOfWeek : DEFAULT_AUTO_SCHEDULE_CONFIG.daysOfWeek,
      companyIds: Array.isArray(rawCfg?.companyIds) ? rawCfg.companyIds : [],
      stallTimeoutSeconds:
        typeof rawCfg?.stallTimeoutSeconds === 'number' && rawCfg.stallTimeoutSeconds >= 30
          ? Math.min(300, Math.round(rawCfg.stallTimeoutSeconds))
          : 90,
      maxRetryRounds:
        typeof rawCfg?.maxRetryRounds === 'number' && rawCfg.maxRetryRounds >= 1
          ? Math.min(3, Math.round(rawCfg.maxRetryRounds))
          : 3,
      initialLookbackDays:
        typeof rawCfg?.initialLookbackDays === 'number' && rawCfg.initialLookbackDays >= 1
          ? Math.min(60, Math.round(rawCfg.initialLookbackDays))
          : 7,
    };

    const today = todayIso();
    const cleanedQueue = Array.isArray(rawQueue) ? rawQueue.filter((q) => q.dateKey === today) : [];
    const safeState: GdtAutoScheduleState = {
      lastTriggeredDate: rawState?.lastTriggeredDate,
      snoozedDate: rawState?.snoozedDate,
      companyCheckpoints: rawState?.companyCheckpoints || {},
      inProgressRun: rawState?.inProgressRun || null,
    };
    const safePending = Array.isArray(rawPending) ? rawPending : [];
    const safeHist = Array.isArray(rawHist) ? rawHist : [];

    setConfig(mergedCfg);
    setScheduleState(safeState);
    setRetryQueue(cleanedQueue);
    setPendingExports(safePending);
    setRunHistory(safeHist);
    configRef.current = mergedCfg;
    stateRef.current = safeState;
    retryQueueRef.current = cleanedQueue;
    pendingExportsRef.current = safePending;
    runHistoryRef.current = safeHist;

    if (Array.isArray(rawQueue) && cleanedQueue.length !== rawQueue.length) {
      await db.setAppMeta(META_RETRY_QUEUE, cleanedQueue);
    }

    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!appLoading) {
      void refreshScheduleData();
    }
  }, [appLoading, refreshScheduleData]);

  const saveConfig = useCallback(async (next: GdtAutoScheduleConfig) => {
    const clean: GdtAutoScheduleConfig = {
      ...next,
      runTime: /^\d{2}:\d{2}$/.test(next.runTime) ? next.runTime : '08:00',
      daysOfWeek: Array.from(new Set(next.daysOfWeek.filter((d) => d >= 0 && d <= 6))).sort((a, b) => a - b),
      companyIds: Array.from(new Set(next.companyIds)),
      initialLookbackDays: Math.min(60, Math.max(1, Math.round(next.initialLookbackDays || 7))),
      maxRetryRounds: Math.min(3, Math.max(1, Math.round(next.maxRetryRounds || 3))),
      stallTimeoutSeconds: Math.min(300, Math.max(30, Math.round(next.stallTimeoutSeconds || 90))),
    };
    configRef.current = clean;
    setConfig(clean);
    await db.setAppMeta(META_AUTO_CONFIG, clean);
    notify('Đã lưu cấu hình lịch tự động tải hóa đơn GDT.');
  }, [notify]);

  const pauseAutoRun = useCallback(() => {
    pausedRef.current = true;
    setLiveProgress((prev) => (prev ? { ...prev, paused: true } : prev));
  }, []);

  const resumeAutoRun = useCallback(() => {
    pausedRef.current = false;
    setLiveProgress((prev) => (prev ? { ...prev, paused: false } : prev));
  }, []);

  const stopAutoRun = useCallback(() => {
    pausedRef.current = false;
    setLiveProgress((prev) => (prev ? { ...prev, paused: false, aborting: true } : prev));
    abortControllerRef.current?.abort();
  }, []);

  const runNow = useCallback(
    async (
      trigger: GdtAutoTriggerType = 'MANUAL_TEST',
      options?: {
        companyIdsOverride?: string[];
        retryRoundByCompany?: Record<string, number>;
        fromDateOverride?: string;
      }
    ) => {
      if (runningRef.current || manualLockRef.current || exportingRef.current) {
        if (trigger === 'MANUAL_TEST') {
          notify('Đang có một tiến trình tải hoặc xuất hóa đơn khác chạy.', 'info');
        }
        return;
      }

      const cfg = configRef.current;
      const targetIds = options?.companyIdsOverride ?? cfg.companyIds;
      const targetCompanies: CompanyProfile[] = targetIds
        .map((id) => companiesRef.current.find((c) => c.id === id))
        .filter((c): c is CompanyProfile => Boolean(c));

      if (targetCompanies.length === 0) {
        if (trigger === 'MANUAL_TEST') {
          notify('Chưa có hồ sơ doanh nghiệp nào được chọn trong lịch tự động.', 'error');
        }
        return;
      }

      if (!cfg.includeStandard && !cfg.includeSco) {
        notify('Vui lòng bật ít nhất 1 nguồn hóa đơn (Thông thường hoặc Máy tính tiền).', 'error');
        return;
      }

      runningRef.current = true;
      pausedRef.current = false;
      const controller = new AbortController();
      abortControllerRef.current = controller;

      const today = todayIso();
      const startedAtIso = new Date().toISOString();
      const startedAtMs = Date.now();
      const runId = createId('gdtauto');

      // Mark scheduled/catch-up date as triggered immediately so it never double-fires on the same day
      const shouldStampDate = trigger === 'SCHEDULED' || trigger === 'CATCH_UP';
      const completedCompanyIds: string[] = [];

      await persistState({
        ...stateRef.current,
        lastTriggeredDate: shouldStampDate ? today : stateRef.current.lastTriggeredDate,
        inProgressRun: {
          runId,
          trigger,
          startedAt: startedAtIso,
          dateKey: today,
          targetCompanyIds: targetCompanies.map((c) => c.id),
          completedCompanyIds: [],
          remainingCompanyIds: targetCompanies.map((c) => c.id),
        },
      });

      const details: GdtAutoRunCompanyDetail[] = [];
      let succeededCount = 0;
      let failedCount = 0;
      let skippedCount = 0;
      let queuedRetryCount = 0;
      let totalInvoices = 0;
      let pendingExportAdded = 0;

      // Read-only permission check (never prompts inside unattended auto-run)
      const folderReadyNow =
        directoryPickerSupported &&
        Boolean(backupFolderNameRef.current) &&
        backupPermRef.current === 'granted';

      try {
        for (let idx = 0; idx < targetCompanies.length; idx++) {
          const company = targetCompanies[idx];
          const checkpoint = stateRef.current.companyCheckpoints[company.id];
          const fromDate =
            options?.fromDateOverride ||
            (checkpoint?.lastSuccessDate && checkpoint.lastSuccessDate <= today
              ? checkpoint.lastSuccessDate
              : subtractDaysIso(today, Math.max(1, cfg.initialLookbackDays)));
          const toDate = today;
          const retryRound = options?.retryRoundByCompany?.[company.id];

          // Respect pause cleanly between companies
          while (pausedRef.current && !controller.signal.aborted) {
            await sleepAbortable(350, controller.signal);
          }

          if (controller.signal.aborted) {
            skippedCount++;
            details.push({
              companyId: company.id,
              companyName: company.name,
              companyMst: company.mst,
              fromDate,
              toDate,
              status: 'SKIPPED',
              retryRound,
              invoiceCount: 0,
              xmlCount: 0,
              excelCount: 0,
              pdfCount: 0,
              savedVia: 'NONE',
              durationMs: 0,
            });
            continue;
          }

          // Polite gap between consecutive companies to avoid GDT rate limits
          if (idx > 0) {
            setLiveProgress({
              trigger,
              startedAtMs,
              paused: pausedRef.current,
              aborting: false,
              currentIndex: idx + 1,
              totalCount: targetCompanies.length,
              currentCompanyName: company.name,
              currentCompanyMst: company.mst,
              currentFromDate: fromDate,
              currentToDate: toDate,
              stageLabel: 'Giãn nhịp an toàn trước khi kết nối...',
              detailText: `MST ${company.mst} · ${fromDate} → ${toDate}`,
              companyPercent: 1,
              overallPercent: Math.round((idx / targetCompanies.length) * 100),
              succeededCount,
              failedCount,
              queuedRetryCount,
              fetchedInvoices: totalInvoices,
            });
            await sleepAbortable(1800, controller.signal);
            if (controller.signal.aborted) {
              skippedCount++;
              continue;
            }
          }

          // Update inProgressRun checkpoint before processing this company
          await persistState({
            ...stateRef.current,
            inProgressRun: {
              runId,
              trigger,
              startedAt: startedAtIso,
              dateKey: today,
              targetCompanyIds: targetCompanies.map((c) => c.id),
              completedCompanyIds: [...completedCompanyIds],
              remainingCompanyIds: targetCompanies.slice(idx).map((c) => c.id),
            },
          });

          // Load device-remembered password (works after Windows reboot without PIN!)
          const deviceCred = await loadLocalDevicePassword(company.id);
          if (!deviceCred?.password) {
            failedCount++;
            details.push({
              companyId: company.id,
              companyName: company.name,
              companyMst: company.mst,
              fromDate,
              toDate,
              status: 'MISSING_CREDS',
              errorCategory: 'CREDENTIALS',
              errorMessage: 'Chưa lưu mật khẩu GDT trên thiết bị này. Vui lòng mở khóa và bật "Nhớ trên máy".',
              retryRound,
              invoiceCount: 0,
              xmlCount: 0,
              excelCount: 0,
              pdfCount: 0,
              savedVia: 'NONE',
              durationMs: 0,
            });
            // Remove from retry queue because missing creds cannot succeed automatically
            const nextQueue = retryQueueRef.current.filter((q) => q.companyId !== company.id);
            if (nextQueue.length !== retryQueueRef.current.length) {
              await persistRetryQueue(nextQueue);
            }
            await persistState({
              ...stateRef.current,
              companyCheckpoints: {
                ...stateRef.current.companyCheckpoints,
                [company.id]: {
                  lastSuccessDate: checkpoint?.lastSuccessDate || '',
                  lastAttemptAt: new Date().toISOString(),
                  lastStatus: 'ERROR',
                  lastError: 'Chưa nhớ mật khẩu GDT trên thiết bị này',
                  lastErrorCategory: 'CREDENTIALS',
                },
              },
            });
            completedCompanyIds.push(company.id);
            continue;
          }

          const companyWeight = 100 / targetCompanies.length;
          const basePercent = idx * companyWeight;

          setLiveProgress({
            trigger,
            startedAtMs,
            paused: pausedRef.current,
            aborting: false,
            currentIndex: idx + 1,
            totalCount: targetCompanies.length,
            currentCompanyName: company.name,
            currentCompanyMst: company.mst,
            currentFromDate: fromDate,
            currentToDate: toDate,
            stageLabel: 'Khởi tạo kết nối GDT...',
            detailText: `Kỳ ${fromDate} → ${toDate}`,
            companyPercent: 2,
            overallPercent: Math.round(basePercent),
            succeededCount,
            failedCount,
            queuedRetryCount,
            fetchedInvoices: totalInvoices,
          });

          try {
            const result = await runFullCompanyGdtPipeline({
              company,
              credentials: deviceCred,
              proxyConfig: proxyRef.current,
              fromDate,
              toDate,
              fetchScope: cfg.fetchScope,
              includeStandard: cfg.includeStandard,
              includeSco: cfg.includeSco,
              saveIndexToAppDb: true,
              folderReady: folderReadyNow,
              deferFilesWhenNoFolder: true,
              stallTimeoutSeconds: cfg.stallTimeoutSeconds,
              writeFolderBatch: async (comp, files) => {
                const res = await saveCompanyBackupFiles({
                  companyMst: comp.mst,
                  companyName: comp.name,
                  files,
                  requestPermissionIfNeeded: false,
                });
                return {
                  ok: res.ok,
                  savedCount: res.savedCount,
                  folderDisplay:
                    res.rootFolderName && res.companyFolderName
                      ? `${res.rootFolderName}/${res.companyFolderName}`
                      : '',
                };
              },
              saveRecordsForCompany: async (cid, records) => {
                await upsertTaxInvoicesForCompany(cid, records);
              },
              signal: controller.signal,
              onProgress: (p: BatchCompanyProgress) => {
                setLiveProgress({
                  trigger,
                  startedAtMs,
                  paused: pausedRef.current,
                  aborting: controller.signal.aborted,
                  currentIndex: idx + 1,
                  totalCount: targetCompanies.length,
                  currentCompanyName: company.name,
                  currentCompanyMst: company.mst,
                  currentFromDate: fromDate,
                  currentToDate: toDate,
                  stageLabel: p.stageLabel,
                  detailText: p.detailText,
                  companyPercent: p.percent,
                  overallPercent: Math.min(99, Math.max(1, Math.round(basePercent + (p.percent / 100) * companyWeight))),
                  succeededCount,
                  failedCount,
                  queuedRetryCount,
                  fetchedInvoices: totalInvoices + p.fetchedInvoices,
                });
              },
            });

            if (result.aborted) {
              skippedCount++;
              details.push({
                companyId: company.id,
                companyName: company.name,
                companyMst: company.mst,
                fromDate,
                toDate,
                status: 'SKIPPED',
                retryRound,
                invoiceCount: result.totalInvoices,
                xmlCount: result.xmlCount,
                excelCount: result.excelCount,
                pdfCount: result.pdfCount,
                savedVia: result.savedVia === 'FOLDER' ? 'FOLDER' : 'NONE',
                durationMs: result.durationMs,
              });
              continue;
            }

            succeededCount++;
            totalInvoices += result.totalInvoices;
            completedCompanyIds.push(company.id);

            // Queue pending export ONLY if invoices were fetched and folder wasn't writable
            if (result.savedVia === 'APP_PENDING_EXPORT' && result.invoiceKeys.length > 0) {
              pendingExportAdded++;
              const existingIdx = pendingExportsRef.current.findIndex(
                (pe) => pe.companyId === company.id && pe.fromDate === fromDate && pe.toDate === toDate
              );
              const nextPending = [...pendingExportsRef.current];
              if (existingIdx >= 0) {
                const prevItem = nextPending[existingIdx];
                const mergedKeys = Array.from(new Set([...prevItem.invoiceKeys, ...result.invoiceKeys]));
                nextPending[existingIdx] = {
                  ...prevItem,
                  invoiceKeys: mergedKeys,
                  totalInvoices: mergedKeys.length,
                  xmlCount: Math.max(prevItem.xmlCount, result.xmlCount),
                  notice04Count: Math.max(prevItem.notice04Count, result.notice04Count),
                  createdAt: new Date().toISOString(),
                };
              } else {
                nextPending.push({
                  id: createId('pexp'),
                  companyId: company.id,
                  companyMst: company.mst,
                  companyName: company.name,
                  fromDate,
                  toDate,
                  createdAt: new Date().toISOString(),
                  invoiceKeys: result.invoiceKeys,
                  totalInvoices: result.totalInvoices,
                  xmlCount: result.xmlCount,
                  notice04Count: result.notice04Count,
                });
              }
              await persistPendingExports(nextPending);
            }

            // Advance checkpoint for this company ONLY on clean success
            await persistState({
              ...stateRef.current,
              companyCheckpoints: {
                ...stateRef.current.companyCheckpoints,
                [company.id]: {
                  lastSuccessDate: toDate,
                  lastAttemptAt: new Date().toISOString(),
                  lastStatus: 'DONE',
                  lastInvoiceCount: result.totalInvoices,
                },
              },
            });

            // Clear any queued retry for this company
            if (retryQueueRef.current.some((q) => q.companyId === company.id)) {
              await persistRetryQueue(retryQueueRef.current.filter((q) => q.companyId !== company.id));
            }

            details.push({
              companyId: company.id,
              companyName: company.name,
              companyMst: company.mst,
              fromDate,
              toDate,
              status: 'DONE',
              retryRound,
              invoiceCount: result.totalInvoices,
              xmlCount: result.xmlCount,
              excelCount: result.excelCount,
              pdfCount: result.pdfCount,
              savedVia:
                result.savedVia === 'FOLDER'
                  ? 'FOLDER'
                  : result.savedVia === 'APP_PENDING_EXPORT'
                  ? 'APP_PENDING_EXPORT'
                  : 'EMPTY',
              durationMs: result.durationMs,
            });
          } catch (err) {
            if (controller.signal.aborted) {
              skippedCount++;
              details.push({
                companyId: company.id,
                companyName: company.name,
                companyMst: company.mst,
                fromDate,
                toDate,
                status: 'SKIPPED',
                retryRound,
                invoiceCount: 0,
                xmlCount: 0,
                excelCount: 0,
                pdfCount: 0,
                savedVia: 'NONE',
                durationMs: 0,
              });
              continue;
            }

            failedCount++;
            completedCompanyIds.push(company.id);
            const category = classifyTransientError(err);
            const msg = (err as Error)?.message || 'Lỗi không xác định khi tải hóa đơn tự động.';

            // Decide whether to schedule a same-day backoff retry
            const prevRound = retryRound ?? 0;
            const nextRound = prevRound + 1;
            const nowDt = new Date();
            let queued = false;

            if (
              cfg.autoRetryEnabled &&
              category !== 'CREDENTIALS' &&
              nextRound <= cfg.maxRetryRounds &&
              nowDt.getHours() < RETRY_CUTOFF_HOUR
            ) {
              const delayMinutes = RETRY_BACKOFF_MINUTES[nextRound - 1] ?? 120;
              const nextRetryAt = Date.now() + delayMinutes * 60 * 1000;
              const nextRetryDt = new Date(nextRetryAt);
              if (nextRetryDt.getHours() < RETRY_CUTOFF_HOUR) {
                queued = true;
                queuedRetryCount++;
                const retryItem: GdtRetryQueueItem = {
                  companyId: company.id,
                  companyName: company.name,
                  companyMst: company.mst,
                  errorCategory: category,
                  errorMessage: msg,
                  attemptRound: nextRound,
                  maxRounds: cfg.maxRetryRounds,
                  nextRetryAt,
                  dateKey: today,
                  fromDate,
                  toDate,
                  updatedAt: new Date().toISOString(),
                };
                const filtered = retryQueueRef.current.filter((q) => q.companyId !== company.id);
                await persistRetryQueue([...filtered, retryItem]);
              }
            } else if (retryQueueRef.current.some((q) => q.companyId === company.id)) {
              // Remove exhausted / credential-error entries from queue
              await persistRetryQueue(retryQueueRef.current.filter((q) => q.companyId !== company.id));
            }

            // CRITICAL: Preserve previous lastSuccessDate so tomorrow catches up automatically!
            await persistState({
              ...stateRef.current,
              companyCheckpoints: {
                ...stateRef.current.companyCheckpoints,
                [company.id]: {
                  lastSuccessDate: checkpoint?.lastSuccessDate || '',
                  lastAttemptAt: new Date().toISOString(),
                  lastStatus: 'ERROR',
                  lastError: msg,
                  lastErrorCategory: category,
                },
              },
            });

            details.push({
              companyId: company.id,
              companyName: company.name,
              companyMst: company.mst,
              fromDate,
              toDate,
              status: 'ERROR',
              errorCategory: category,
              errorMessage: msg,
              retryRound,
              queuedForRetry: queued,
              invoiceCount: 0,
              xmlCount: 0,
              excelCount: 0,
              pdfCount: 0,
              savedVia: 'NONE',
              durationMs: 0,
            });
          }
        }
      } finally {
        const wasAborted = controller.signal.aborted;
        runningRef.current = false;
        pausedRef.current = false;
        abortControllerRef.current = null;
        setLiveProgress(null);

        // Clear inProgressRun marker after run concludes or user explicitly aborts
        await persistState({
          ...stateRef.current,
          inProgressRun: null,
        });

        const entry: GdtAutoRunHistoryEntry = {
          id: runId,
          trigger,
          startedAt: startedAtIso,
          completedAt: new Date().toISOString(),
          dateKey: today,
          aborted: wasAborted,
          totalCompanies: targetCompanies.length,
          succeededCount,
          failedCount,
          skippedCount,
          queuedRetryCount,
          totalInvoices,
          pendingExportCount: pendingExportAdded,
          details,
        };
        await persistHistory([entry, ...runHistoryRef.current]);

        const triggerText = getAutoTriggerLabel(trigger);
        if (wasAborted) {
          notify(
            `Đã dừng đợt tự tải (${triggerText}): hoàn tất ${succeededCount}/${targetCompanies.length} hồ sơ (${totalInvoices} HĐ).`,
            'info'
          );
        } else if (failedCount > 0) {
          const retryNote =
            queuedRetryCount > 0
              ? ` Đã xếp lịch tự thử lại ${queuedRetryCount} hồ sơ lỗi tạm thời.`
              : '';
          notify(
            `[${triggerText}] Xong ${succeededCount}/${targetCompanies.length} hồ sơ (${totalInvoices} HĐ), ${failedCount} hồ sơ lỗi.${retryNote}`,
            'info'
          );
          sendDesktopNotification(
            cfg.desktopNotifications,
            `Tải hóa đơn tự động (${succeededCount}/${targetCompanies.length})`,
            `Đã lưu ${totalInvoices} hóa đơn. Có ${failedCount} hồ sơ lỗi.${retryNote}`
          );
        } else if (pendingExportAdded > 0) {
          notify(
            `[${triggerText}] Đã tải ${totalInvoices} HĐ của ${succeededCount} doanh nghiệp vào kho. Bấm "Cấp quyền & Xuất tệp ngay" trên thanh nhắc để lưu ra thư mục.`
          );
          sendDesktopNotification(
            cfg.desktopNotifications,
            'Đã tải xong hóa đơn — chờ xuất tệp',
            `Đã lưu ${totalInvoices} hóa đơn (${succeededCount} DN) vào kho. Mở ứng dụng để cấp quyền ghi thư mục.`
          );
        } else {
          notify(`[${triggerText}] Hoàn tất tải tự động ${succeededCount} doanh nghiệp (${totalInvoices} hóa đơn).`);
          sendDesktopNotification(
            cfg.desktopNotifications,
            'Hoàn tất tải hóa đơn tự động',
            `${succeededCount} doanh nghiệp · ${totalInvoices} hóa đơn đã được cập nhật.`
          );
        }
      }
    },
    [
      directoryPickerSupported,
      notify,
      persistHistory,
      persistPendingExports,
      persistRetryQueue,
      persistState,
      saveCompanyBackupFiles,
      upsertTaxInvoicesForCompany,
    ]
  );

  // Start gentle 15s countdown for startup catch-up or interrupted run recovery
  const launchCountdown = useCallback(
    (
      trigger: 'CATCH_UP' | 'RESUME_INTERRUPTED',
      companyCount: number,
      label: string,
      action: () => void
    ) => {
      countdownActionRef.current = action;
      setPendingCountdown({
        trigger,
        secondsLeft: COUNTDOWN_SECONDS,
        companyCount,
        label,
      });
    },
    []
  );

  const startCountdownNow = useCallback(() => {
    const fn = countdownActionRef.current;
    countdownActionRef.current = null;
    setPendingCountdown(null);
    if (fn) fn();
  }, []);

  const snoozeCountdown = useCallback(async () => {
    const current = pendingCountdown;
    countdownActionRef.current = null;
    setPendingCountdown(null);
    if (!current) return;
    if (current.trigger === 'RESUME_INTERRUPTED') {
      await persistState({ ...stateRef.current, inProgressRun: null });
      notify('Đã bỏ qua đợt chạy dở trước đó.', 'info');
    } else {
      await persistState({ ...stateRef.current, snoozedDate: todayIso() });
      notify('Đã hoãn lịch tự động trong hôm nay. Sáng mai hệ thống sẽ tự chạy bù.', 'info');
    }
  }, [notify, pendingCountdown, persistState]);

  // Countdown tick (1s)
  useEffect(() => {
    if (!pendingCountdown) return;
    if (pendingCountdown.secondsLeft <= 0) {
      startCountdownNow();
      return;
    }
    const id = window.setTimeout(() => {
      setPendingCountdown((prev) => (prev ? { ...prev, secondsLeft: prev.secondsLeft - 1 } : null));
    }, 1000);
    return () => window.clearTimeout(id);
  }, [pendingCountdown, startCountdownNow]);

  // Global background scheduler loop (checks every 20 seconds regardless of active view)
  useEffect(() => {
    if (!loaded || appLoading) return;

    const evaluate = () => {
      if (runningRef.current || manualLockRef.current || exportingRef.current || pendingCountdown) {
        return;
      }
      const cfg = configRef.current;
      const st = stateRef.current;
      const today = todayIso();
      const now = new Date();

      // Priority 1: Recover interrupted run from unexpected Windows/browser restart today
      if (!interruptedCheckedRef.current) {
        interruptedCheckedRef.current = true;
        if (st.inProgressRun && st.inProgressRun.remainingCompanyIds.length > 0) {
          if (st.inProgressRun.dateKey === today) {
            const remaining = st.inProgressRun.remainingCompanyIds.filter((id) =>
              companiesRef.current.some((c) => c.id === id)
            );
            if (remaining.length > 0) {
              launchCountdown(
                'RESUME_INTERRUPTED',
                remaining.length,
                `Phát hiện đợt tự tải bị gián đoạn trước đó (còn ${remaining.length} doanh nghiệp chưa chạy).`,
                () => {
                  void runNow('RESUME_INTERRUPTED', { companyIdsOverride: remaining });
                }
              );
              return;
            }
          }
          // Old day's interrupted marker can be cleared safely (today's schedule will catch up)
          void persistState({ ...st, inProgressRun: null });
        }
      }

      if (!cfg.enabled || cfg.companyIds.length === 0) return;

      // Priority 2: Scheduled daily run or startup catch-up
      const dayAllowed = cfg.daysOfWeek.includes(now.getDay());
      const alreadyDoneToday = st.lastTriggeredDate === today || st.snoozedDate === today;
      const nowMinutes = now.getHours() * 60 + now.getMinutes();
      const scheduledMinutes = parseRunTimeToMinutes(cfg.runTime);

      if (dayAllowed && !alreadyDoneToday && nowMinutes >= scheduledMinutes) {
        const diffMinutes = nowMinutes - scheduledMinutes;
        if (diffMinutes <= 3) {
          void runNow('SCHEDULED');
          return;
        }
        if (cfg.catchUpOnStartup) {
          launchCountdown(
            'CATCH_UP',
            cfg.companyIds.length,
            `Đã qua giờ hẹn ${cfg.runTime} hôm nay — chuẩn bị tự chạy bù ${cfg.companyIds.length} doanh nghiệp.`,
            () => {
              void runNow('CATCH_UP');
            }
          );
          return;
        }
      }

      // Priority 3: Due transient retry queue items (backoff 15m -> 45m -> 2h, before 21:00)
      if (cfg.autoRetryEnabled && now.getHours() < RETRY_CUTOFF_HOUR && retryQueueRef.current.length > 0) {
        const due = retryQueueRef.current.filter(
          (q) => q.dateKey === today && Date.now() >= q.nextRetryAt
        );
        if (due.length > 0) {
          const retryRoundMap: Record<string, number> = {};
          for (const item of due) {
            retryRoundMap[item.companyId] = item.attemptRound;
          }
          void runNow('AUTO_RETRY', {
            companyIdsOverride: due.map((d) => d.companyId),
            retryRoundByCompany: retryRoundMap,
          });
        }
      }
    };

    const initialTimer = window.setTimeout(evaluate, 1200);
    const intervalId = window.setInterval(evaluate, 20000);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
    };
  }, [appLoading, launchCountdown, loaded, pendingCountdown, persistState, runNow]);

  const retryQueueItemNow = useCallback(
    async (companyId: string) => {
      const item = retryQueueRef.current.find((q) => q.companyId === companyId);
      if (!item) return;
      await runNow('AUTO_RETRY', {
        companyIdsOverride: [companyId],
        retryRoundByCompany: { [companyId]: item.attemptRound },
        fromDateOverride: item.fromDate,
      });
    },
    [runNow]
  );

  const cancelRetryQueueItem = useCallback(
    async (companyId: string) => {
      await persistRetryQueue(retryQueueRef.current.filter((q) => q.companyId !== companyId));
      notify('Đã hủy lịch tự động thử lại cho hồ sơ này.', 'info');
    },
    [notify, persistRetryQueue]
  );

  const clearRetryQueue = useCallback(async () => {
    await persistRetryQueue([]);
    notify('Đã xóa toàn bộ hàng đợi tự thử lại.', 'info');
  }, [notify, persistRetryQueue]);

  const resetCompanyCheckpoint = useCallback(
    async (companyId: string, newDateIso?: string | null) => {
      const nextCheckpoints = { ...stateRef.current.companyCheckpoints };
      if (!newDateIso) {
        delete nextCheckpoints[companyId];
      } else {
        nextCheckpoints[companyId] = {
          ...(nextCheckpoints[companyId] || {
            lastAttemptAt: new Date().toISOString(),
            lastStatus: 'DONE',
          }),
          lastSuccessDate: newDateIso,
        };
      }
      await persistState({ ...stateRef.current, companyCheckpoints: nextCheckpoints });
      notify(
        newDateIso
          ? `Đã cập nhật mốc quét tiếp theo từ ngày ${newDateIso}.`
          : 'Đã xóa mốc ngày — lần chạy tới sẽ quét lại theo số ngày mặc định.',
        'info'
      );
    },
    [notify, persistState]
  );

  const clearRunHistory = useCallback(async () => {
    await persistHistory([]);
    notify('Đã xóa nhật ký các đợt tự tải.', 'info');
  }, [notify, persistHistory]);

  const exportAllPendingToFolder = useCallback(async () => {
    if (exportingRef.current || runningRef.current) {
      notify('Đang có tiến trình tải hoặc xuất tệp khác chạy.', 'info');
      return;
    }
    const items = [...pendingExportsRef.current];
    if (items.length === 0) return;

    if (!directoryPickerSupported) {
      notify('Trình duyệt hiện tại không hỗ trợ ghi trực tiếp vào thư mục cục bộ. Hãy dùng Chrome hoặc Microsoft Edge.', 'error');
      return;
    }

    // Request/verify folder permission inside this user click gesture
    let granted = false;
    if (backupFolderNameRef.current) {
      granted =
        backupPermRef.current === 'granted'
          ? true
          : await reconnectBackupFolderPermission(false);
    } else {
      granted = await selectBackupFolder(false);
    }
    if (!granted) {
      notify('Chưa được cấp quyền ghi thư mục. Vui lòng xác nhận quyền để xuất tệp.', 'error');
      return;
    }

    exportingRef.current = true;
    const remaining: GdtPendingExportItem[] = [];
    let totalFilesWritten = 0;
    let exportedGroups = 0;

    try {
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        setExportProgress({
          active: true,
          currentIndex: i + 1,
          totalCount: items.length,
          currentCompanyName: item.companyName,
          detailText: `Đang đọc dữ liệu ${item.totalInvoices} hóa đơn từ kho ứng dụng...`,
          percent: Math.round((i / items.length) * 100),
        });

        try {
          const records = await db.getTaxInvoicesByCompanyAndKeys(item.companyId, item.invoiceKeys);
          if (records.length === 0) {
            exportedGroups++;
            continue;
          }
          const res = await exportSavedInvoicesToFolder({
            companyMst: item.companyMst,
            companyName: item.companyName,
            fromDate: item.fromDate,
            toDate: item.toDate,
            records,
            writeFolderBatch: async (files) => {
              const wr = await saveCompanyBackupFiles({
                companyMst: item.companyMst,
                companyName: item.companyName,
                files,
                requestPermissionIfNeeded: false,
              });
              return {
                ok: wr.ok,
                savedCount: wr.savedCount,
                folderDisplay:
                  wr.rootFolderName && wr.companyFolderName
                    ? `${wr.rootFolderName}/${wr.companyFolderName}`
                    : '',
              };
            },
            onProgress: (detailText, pct) => {
              setExportProgress({
                active: true,
                currentIndex: i + 1,
                totalCount: items.length,
                currentCompanyName: item.companyName,
                detailText,
                percent: Math.min(99, Math.round(((i + pct / 100) / items.length) * 100)),
              });
            },
          });

          if (res.savedCount > 0) {
            totalFilesWritten += res.savedCount;
            exportedGroups++;
          } else {
            remaining.push(item);
          }
        } catch {
          remaining.push(item);
        }
      }
    } finally {
      exportingRef.current = false;
      setExportProgress(null);
      await persistPendingExports(remaining);

      if (remaining.length === 0) {
        notify(`Đã xuất trọn bộ ${totalFilesWritten} tệp (${exportedGroups} doanh nghiệp) vào thư mục chỉ định.`);
      } else {
        notify(
          `Đã xuất ${exportedGroups}/${items.length} doanh nghiệp (${totalFilesWritten} tệp). Còn ${remaining.length} gói chưa ghi được — hãy kiểm tra quyền thư mục.`,
          'info'
        );
      }
    }
  }, [
    directoryPickerSupported,
    notify,
    persistPendingExports,
    reconnectBackupFolderPermission,
    saveCompanyBackupFiles,
    selectBackupFolder,
  ]);

  const dismissPendingExport = useCallback(
    async (id: string) => {
      await persistPendingExports(pendingExportsRef.current.filter((p) => p.id !== id));
    },
    [persistPendingExports]
  );

  const clearPendingExports = useCallback(async () => {
    await persistPendingExports([]);
    notify('Đã dọn danh sách nhắc xuất tệp chờ.', 'info');
  }, [notify, persistPendingExports]);

  const requestNotificationPermission = useCallback(async (): Promise<NotificationPermission | 'unsupported'> => {
    if (typeof window === 'undefined' || typeof Notification === 'undefined') {
      return 'unsupported';
    }
    if (Notification.permission === 'granted') return 'granted';
    try {
      const res = await Notification.requestPermission();
      return res;
    } catch {
      return 'denied';
    }
  }, []);

  const nextRunAtMs = useMemo(
    () => computeNextScheduledTimestamp(config, scheduleState),
    [config, scheduleState]
  );

  const value: GdtAutoScheduleContextValue = {
    loaded,
    config,
    scheduleState,
    retryQueue,
    pendingExports,
    runHistory,
    nextRunAtMs,
    liveProgress,
    pendingCountdown,
    exportProgress,
    saveConfig,
    runNow,
    pauseAutoRun,
    resumeAutoRun,
    stopAutoRun,
    startCountdownNow,
    snoozeCountdown,
    retryQueueItemNow,
    cancelRetryQueueItem,
    clearRetryQueue,
    resetCompanyCheckpoint,
    clearRunHistory,
    exportAllPendingToFolder,
    dismissPendingExport,
    clearPendingExports,
    requestNotificationPermission,
    refreshScheduleData,
  };

  return (
    <GdtAutoScheduleContext.Provider value={value}>
      {children}
    </GdtAutoScheduleContext.Provider>
  );
};

export function useGdtAutoSchedule(): GdtAutoScheduleContextValue {
  const ctx = useContext(GdtAutoScheduleContext);
  if (!ctx) {
    throw new Error('useGdtAutoSchedule phải được sử dụng bên trong GdtAutoScheduleProvider');
  }
  return ctx;
}
