import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Building2,
  Calendar,
  CalendarClock,
  CheckCircle2,
  FolderCheck,
  FolderOpen,
  KeyRound,
  Layers,
  Lock,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Square,
  Unlock,
  XCircle,
} from 'lucide-react';
import { GdtDownloadLockState, GdtPipelineStage, useApp } from '../context/AppContext';
import { useGdtAutoSchedule } from '../contexts/GdtAutoScheduleContext';
import { BatchGdtSchedulePanel } from './BatchGdtSchedulePanel';
import * as db from '../db/indexedDb';
import {
  BatchCompanyProgress,
  BatchCompanyRunResult,
  BatchFetchScope,
  runFullCompanyGdtPipeline,
  sleepAbortable,
} from '../engines/gdtBatchRunner';
import { CompanyProfile } from '../types/inventory';
import {
  decryptSecretWithPin,
  loadLocalDevicePassword,
  saveLocalDevicePassword,
} from '../utils/credentialVault';
import { splitDateRangeIntoChunks } from '../utils/gdtClient';
import {
  checkDirectoryPermission,
  FolderPermissionState,
  LocalDirectoryHandle,
  pickLocalBackupDirectory,
  sanitizeCompanyFolderName,
} from '../utils/localBackupManager';
import {
  formatDisplayDate,
  getMonthDateRange,
  getQuarterDateRange,
  todayIso,
} from '../utils/normalize';

type FetchPeriodMode = 'MONTH' | 'QUARTER' | 'YEAR' | 'CUSTOM';
type CompanyCredStatus = 'READY_DEVICE' | 'READY_SESSION' | 'LOCKED_PIN' | 'MISSING';
type TaskRunStatus = 'IDLE' | 'QUEUED' | 'RUNNING' | 'DONE' | 'ERROR' | 'SKIPPED';
type FilterMode = 'ALL' | 'READY' | 'LOCKED_PIN' | 'MISSING' | 'ERROR';

interface CompanyTaskState {
  status: TaskRunStatus;
  stageLabel?: string;
  detailText?: string;
  percent: number;
  result?: BatchCompanyRunResult;
  errorMessage?: string;
}

interface BatchGdtDownloadPanelProps {
  proxyStatus: {
    checked: boolean;
    ok: boolean;
    outdatedWorker?: boolean;
    message: string;
  };
  onOpenProxyModal: () => void;
}

function mapStageToGlobalLock(stage: BatchCompanyProgress['stage']): GdtPipelineStage {
  switch (stage) {
    case 'AUTH':
    case 'LIST':
      return 'LIST';
    case 'DETAILS':
      return 'DETAILS';
    case 'XML':
      return 'XML';
    case 'EXCEL':
      return 'EXCEL';
    case 'PDF_A4':
      return 'PDF_A4';
    case 'ARCHIVE':
    default:
      return 'ARCHIVE';
  }
}

export const BatchGdtDownloadPanel: React.FC<BatchGdtDownloadPanelProps> = ({
  proxyStatus,
  onOpenProxyModal,
}) => {
  const {
    companies,
    activeCompanyId,
    switchCompany,
    gdtProxyConfig,
    directoryPickerSupported,
    backupFolderName,
    backupPermissionState,
    reconnectBackupFolderPermission,
    saveCompanyBackupFiles,
    upsertTaxInvoicesForCompany,
    setGdtDownloadLock,
    registerGdtAbortHandler,
    notify,
  } = useApp();
  const { config: autoScheduleConfig, retryQueue, pendingExports } = useGdtAutoSchedule();
  const [panelMode, setPanelMode] = useState<'MANUAL' | 'SCHEDULE'>('MANUAL');

  // Period & scope settings (default: current month, full 5-step bundle)
  const now = useMemo(() => new Date(), []);
  const [periodMode, setPeriodMode] = useState<FetchPeriodMode>('MONTH');
  const [selectedYear, setSelectedYear] = useState<number>(now.getFullYear());
  const [selectedMonth, setSelectedMonth] = useState<number>(now.getMonth() + 1);
  const [selectedQuarter, setSelectedQuarter] = useState<number>(Math.floor(now.getMonth() / 3) + 1);
  const [fromDate, setFromDate] = useState<string>(() => {
    const r = getMonthDateRange(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);
    return r.from;
  });
  const [toDate, setToDate] = useState<string>(() => {
    const r = getMonthDateRange(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);
    return r.to;
  });
  const [fetchScope, setFetchScope] = useState<BatchFetchScope>('BOTH');
  const [includeStandard, setIncludeStandard] = useState<boolean>(true);
  const [includeSco, setIncludeSco] = useState<boolean>(false);
  const [saveIndexToAppDb, setSaveIndexToAppDb] = useState<boolean>(true);

  // Target designated folder state (can use a dedicated picked folder OR fallback to app's linked backup folder)
  const [customDirHandle, setCustomDirHandle] = useState<LocalDirectoryHandle | null>(null);
  const [customDirPerm, setCustomDirPerm] = useState<FolderPermissionState>('unset');

  // Credentials map (strictly kept in React memory; never serialized to localStorage)
  const [deviceCreds, setDeviceCreds] = useState<Record<string, { username: string; password: string }>>({});
  const [sessionCreds, setSessionCreds] = useState<Record<string, { username: string; password: string }>>({});
  const [invoiceCounts, setInvoiceCounts] = useState<Record<string, number>>({});
  const [loadingMeta, setLoadingMeta] = useState<boolean>(true);

  // Batch PIN unlock
  const [sharedPin, setSharedPin] = useState<string>('');
  const [rememberUnlockedOnDevice, setRememberUnlockedOnDevice] = useState<boolean>(true);
  const [unlockingAll, setUnlockingAll] = useState<boolean>(false);

  // Per-row inline unlock / temporary password popover
  const [inlineEditCompanyId, setInlineEditCompanyId] = useState<string | null>(null);
  const [inlinePinOrPass, setInlinePinOrPass] = useState<string>('');
  const [inlineUsername, setInlineUsername] = useState<string>('');
  const [inlineBusy, setInlineBusy] = useState<boolean>(false);

  // Selection & filtering
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [filterMode, setFilterMode] = useState<FilterMode>('ALL');

  // Batch execution state
  const [running, setRunning] = useState<boolean>(false);
  const [paused, setPaused] = useState<boolean>(false);
  const [activeBatchCompanyId, setActiveBatchCompanyId] = useState<string | null>(null);
  const [queueOrder, setQueueOrder] = useState<string[]>([]);
  const [taskStates, setTaskStates] = useState<Record<string, CompanyTaskState>>({});
  const [runSummary, setRunSummary] = useState<{
    completedAt: string;
    total: number;
    succeeded: number;
    failed: number;
    skipped: number;
    totalInvoices: number;
    totalFiles: number;
    aborted: boolean;
  } | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const pausedRef = useRef<boolean>(false);
  const initializedSelectionRef = useRef<boolean>(false);

  // Sync date range whenever period dropdowns change
  useEffect(() => {
    if (periodMode === 'MONTH') {
      const r = getMonthDateRange(`${selectedYear}-${String(selectedMonth).padStart(2, '0')}`);
      setFromDate(r.from);
      setToDate(r.to);
    } else if (periodMode === 'QUARTER') {
      const r = getQuarterDateRange(selectedYear, selectedQuarter);
      setFromDate(r.from);
      setToDate(r.to);
    } else if (periodMode === 'YEAR') {
      setFromDate(`${selectedYear}-01-01`);
      setToDate(`${selectedYear}-12-31`);
    }
  }, [periodMode, selectedYear, selectedMonth, selectedQuarter]);

  // Load device-remembered GDT passwords & stored invoice counts for all companies
  const refreshCompaniesMeta = useCallback(async () => {
    setLoadingMeta(true);
    try {
      const [counts, credEntries] = await Promise.all([
        db.getTaxInvoiceCountsByCompany(),
        Promise.all(
          companies.map(async (c) => {
            const cred = await loadLocalDevicePassword(c.id);
            return [c.id, cred] as const;
          })
        ),
      ]);
      setInvoiceCounts(counts);
      const nextDeviceCreds: Record<string, { username: string; password: string }> = {};
      for (const [cid, cred] of credEntries) {
        if (cred && cred.password) {
          nextDeviceCreds[cid] = cred;
        }
      }
      setDeviceCreds(nextDeviceCreds);

      // On first load, auto-select all ready companies
      if (!initializedSelectionRef.current) {
        initializedSelectionRef.current = true;
        const readySet = new Set<string>();
        for (const c of companies) {
          if (nextDeviceCreds[c.id]) {
            readySet.add(c.id);
          }
        }
        setSelectedIds(readySet);
      }
    } finally {
      setLoadingMeta(false);
    }
  }, [companies]);

  useEffect(() => {
    void refreshCompaniesMeta();
  }, [refreshCompaniesMeta]);

  const getCompanyCredStatus = useCallback(
    (c: CompanyProfile): CompanyCredStatus => {
      if (sessionCreds[c.id]?.password) return 'READY_SESSION';
      if (deviceCreds[c.id]?.password) return 'READY_DEVICE';
      if (c.gdtSavedAccount?.encryptedPassword) return 'LOCKED_PIN';
      return 'MISSING';
    },
    [deviceCreds, sessionCreds]
  );

  const getEffectiveCredentials = useCallback(
    (c: CompanyProfile): { username: string; password: string } | null => {
      if (sessionCreds[c.id]?.password) return sessionCreds[c.id];
      if (deviceCreds[c.id]?.password) return deviceCreds[c.id];
      return null;
    },
    [deviceCreds, sessionCreds]
  );

  // Derived stats
  const statusCounts = useMemo(() => {
    let ready = 0;
    let lockedPin = 0;
    let missing = 0;
    let errorCount = 0;
    for (const c of companies) {
      const st = getCompanyCredStatus(c);
      if (st === 'READY_DEVICE' || st === 'READY_SESSION') ready++;
      else if (st === 'LOCKED_PIN') lockedPin++;
      else missing++;
      if (taskStates[c.id]?.status === 'ERROR') errorCount++;
    }
    return { ready, lockedPin, missing, errorCount };
  }, [companies, getCompanyCredStatus, taskStates]);

  const filteredCompanies = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return companies.filter((c) => {
      if (q) {
        const matchName = c.name.toLowerCase().includes(q);
        const matchMst = (c.mst || '').toLowerCase().includes(q);
        if (!matchName && !matchMst) return false;
      }
      const credSt = getCompanyCredStatus(c);
      if (filterMode === 'READY') return credSt === 'READY_DEVICE' || credSt === 'READY_SESSION';
      if (filterMode === 'LOCKED_PIN') return credSt === 'LOCKED_PIN';
      if (filterMode === 'MISSING') return credSt === 'MISSING';
      if (filterMode === 'ERROR') return taskStates[c.id]?.status === 'ERROR';
      return true;
    });
  }, [companies, searchTerm, filterMode, getCompanyCredStatus, taskStates]);

  const selectedReadyCompanies = useMemo(
    () => companies.filter((c) => selectedIds.has(c.id) && Boolean(getEffectiveCredentials(c))),
    [companies, selectedIds, getEffectiveCredentials]
  );

  const failedCompanyIds = useMemo(
    () => companies.filter((c) => taskStates[c.id]?.status === 'ERROR').map((c) => c.id),
    [companies, taskStates]
  );

  const plannedChunks = useMemo(() => splitDateRangeIntoChunks(fromDate, toDate), [fromDate, toDate]);

  // Effective folder display
  const effectiveFolderName = customDirHandle?.name ?? backupFolderName;
  const effectiveFolderGranted = customDirHandle
    ? customDirPerm === 'granted'
    : Boolean(backupFolderName && backupPermissionState === 'granted');

  // Folder picker handler
  const handlePickTargetFolder = async () => {
    if (!directoryPickerSupported) {
      notify(
        'Trình duyệt hiện tại không hỗ trợ chọn thư mục cục bộ. Hệ thống sẽ tự động tải tệp .zip chuẩn cấu trúc cho từng doanh nghiệp.',
        'info'
      );
      return;
    }
    try {
      const handle = await pickLocalBackupDirectory('readwrite');
      const perm = await checkDirectoryPermission(handle, true);
      setCustomDirHandle(handle);
      setCustomDirPerm(perm);
      if (perm === 'granted') {
        notify(`Đã chọn thư mục đích lưu hóa đơn hàng loạt: "${handle.name}".`);
      } else {
        notify('Chưa được cấp quyền ghi vào thư mục vừa chọn.', 'error');
      }
    } catch (err) {
      const e = err as Error & { name?: string };
      if (e?.name === 'AbortError') return;
      notify(e?.message || 'Không thể mở hộp thoại chọn thư mục.', 'error');
    }
  };

  // Batch unlock with shared PIN
  const handleUnlockAllWithSharedPin = async (e: React.FormEvent) => {
    e.preventDefault();
    const pin = sharedPin.trim();
    if (!pin) {
      notify('Vui lòng nhập Mã PIN chung để mở khóa các hồ sơ.', 'error');
      return;
    }
    const lockedTargets = companies.filter((c) => getCompanyCredStatus(c) === 'LOCKED_PIN');
    if (lockedTargets.length === 0) {
      notify('Tất cả hồ sơ đã lưu mật khẩu đều đã được mở khóa sẵn.', 'info');
      return;
    }

    setUnlockingAll(true);
    let unlockedCount = 0;
    let failedCount = 0;
    const newlyUnlocked: Record<string, { username: string; password: string }> = {};

    try {
      for (const c of lockedTargets) {
        const saved = c.gdtSavedAccount;
        if (!saved?.encryptedPassword) continue;
        try {
          const password = await decryptSecretWithPin(saved.encryptedPassword, pin);
          const user = saved.username || c.mst;
          newlyUnlocked[c.id] = { username: user, password };
          if (rememberUnlockedOnDevice) {
            await saveLocalDevicePassword(c.id, user, password);
          }
          unlockedCount++;
        } catch {
          failedCount++;
        }
      }

      if (unlockedCount > 0) {
        setSessionCreds((prev) => ({ ...prev, ...newlyUnlocked }));
        if (rememberUnlockedOnDevice) {
          setDeviceCreds((prev) => ({ ...prev, ...newlyUnlocked }));
        }
        setSelectedIds((prev) => {
          const next = new Set(prev);
          Object.keys(newlyUnlocked).forEach((id) => next.add(id));
          return next;
        });
        setSharedPin('');
        notify(
          failedCount > 0
            ? `Đã mở khóa ${unlockedCount} hồ sơ bằng Mã PIN chung (${failedCount} hồ sơ dùng PIN khác — có thể mở khóa riêng từng dòng).`
            : `Đã mở khóa thành công toàn bộ ${unlockedCount} hồ sơ và tự động tích chọn.`
        );
      } else {
        notify('Mã PIN không khớp với bất kỳ hồ sơ đang khóa nào. Vui lòng kiểm tra lại.', 'error');
      }
    } finally {
      setUnlockingAll(false);
    }
  };

  // Per-row unlock PIN or temporary password entry
  const handleOpenInlineUnlock = (c: CompanyProfile) => {
    setInlineEditCompanyId(c.id);
    setInlineUsername(c.gdtSavedAccount?.username || c.mst || '');
    setInlinePinOrPass('');
  };

  const handleConfirmInlineUnlock = async (c: CompanyProfile) => {
    const val = inlinePinOrPass.trim();
    if (!val) {
      notify('Vui lòng nhập thông tin cần thiết.', 'error');
      return;
    }
    const st = getCompanyCredStatus(c);
    setInlineBusy(true);
    try {
      if (st === 'LOCKED_PIN' && c.gdtSavedAccount?.encryptedPassword) {
        const password = await decryptSecretWithPin(c.gdtSavedAccount.encryptedPassword, val);
        const user = c.gdtSavedAccount.username || c.mst;
        setSessionCreds((prev) => ({ ...prev, [c.id]: { username: user, password } }));
        if (rememberUnlockedOnDevice) {
          await saveLocalDevicePassword(c.id, user, password);
          setDeviceCreds((prev) => ({ ...prev, [c.id]: { username: user, password } }));
        }
        setSelectedIds((prev) => new Set(prev).add(c.id));
        setInlineEditCompanyId(null);
        setInlinePinOrPass('');
        notify(`Đã mở khóa tài khoản GDT cho ${c.name}.`);
      } else {
        const user = inlineUsername.trim() || c.mst;
        if (!user) {
          notify('Vui lòng nhập Mã số thuế (tài khoản GDT).', 'error');
          return;
        }
        setSessionCreds((prev) => ({ ...prev, [c.id]: { username: user, password: val } }));
        setSelectedIds((prev) => new Set(prev).add(c.id));
        setInlineEditCompanyId(null);
        setInlinePinOrPass('');
        notify(`Đã nạp mật khẩu tạm trong phiên cho ${c.name} (không lưu lên ổ đĩa).`, 'info');
      }
    } catch (err) {
      notify((err as Error)?.message || 'Mã PIN không chính xác.', 'error');
    } finally {
      setInlineBusy(false);
    }
  };

  // Period quick shortcuts
  const applyQuickPeriod = (preset: 'THIS_MONTH' | 'LAST_MONTH' | 'THIS_QUARTER' | 'THIS_YEAR') => {
    const d = new Date();
    const y = d.getFullYear();
    const m = d.getMonth() + 1;
    if (preset === 'THIS_MONTH') {
      setPeriodMode('MONTH');
      setSelectedYear(y);
      setSelectedMonth(m);
    } else if (preset === 'LAST_MONTH') {
      const prevM = m === 1 ? 12 : m - 1;
      const prevY = m === 1 ? y - 1 : y;
      setPeriodMode('MONTH');
      setSelectedYear(prevY);
      setSelectedMonth(prevM);
    } else if (preset === 'THIS_QUARTER') {
      setPeriodMode('QUARTER');
      setSelectedYear(y);
      setSelectedQuarter(Math.floor((m - 1) / 3) + 1);
    } else {
      setPeriodMode('YEAR');
      setSelectedYear(y);
    }
  };

  // Selection helpers
  const handleSelectAllReady = () => {
    const next = new Set<string>();
    for (const c of companies) {
      if (getEffectiveCredentials(c)) next.add(c.id);
    }
    setSelectedIds(next);
  };

  const handleClearSelection = () => {
    setSelectedIds(new Set());
  };

  const toggleSelectCompany = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Pause / Resume / Abort controls
  const handleTogglePause = () => {
    const next = !pausedRef.current;
    pausedRef.current = next;
    setPaused(next);
    notify(
      next
        ? 'Đã đặt lệnh tạm dừng — hệ thống sẽ nghỉ sau khi hoàn tất doanh nghiệp hiện tại.'
        : 'Đã tiếp tục hàng đợi tải hóa đơn hàng loạt.',
      'info'
    );
  };

  const handleStopBatch = () => {
    pausedRef.current = false;
    setPaused(false);
    setGdtDownloadLock((prev) =>
      prev
        ? {
            ...prev,
            aborting: true,
            statusNote: 'Đang dừng an toàn và giữ nguyên dữ liệu các hồ sơ đã tải xong...',
          }
        : prev
    );
    abortControllerRef.current?.abort();
  };

  // Core batch queue runner
  const executeBatchQueue = async (targetCompanies: CompanyProfile[]) => {
    if (running) return;
    if (!includeStandard && !includeSco) {
      notify('Vui lòng chọn ít nhất 1 nguồn hóa đơn (Thông thường hoặc Máy tính tiền).', 'error');
      return;
    }
    if (plannedChunks.length === 0) {
      notify('Khoảng ngày không hợp lệ (Từ ngày phải nhỏ hơn hoặc bằng Đến ngày).', 'error');
      return;
    }
    if (targetCompanies.length === 0) {
      notify('Chưa có hồ sơ doanh nghiệp nào sẵn sàng được chọn để tải.', 'error');
      return;
    }

    // Ensure destination folder permission right inside this user gesture before starting the loop
    let activeRootHandle: LocalDirectoryHandle | null = customDirHandle;
    let folderReady = false;
    let rootFolderDisplayName = effectiveFolderName || '';

    if (directoryPickerSupported) {
      if (activeRootHandle) {
        const perm = await checkDirectoryPermission(activeRootHandle, true);
        setCustomDirPerm(perm);
        folderReady = perm === 'granted';
        rootFolderDisplayName = activeRootHandle.name;
      } else if (backupFolderName) {
        if (backupPermissionState === 'granted') {
          folderReady = true;
          rootFolderDisplayName = backupFolderName;
        } else {
          folderReady = await reconnectBackupFolderPermission(false);
          rootFolderDisplayName = backupFolderName;
        }
      } else {
        // Prompt user right now to designate a folder (since user wants "Lưu tất cả vào thư mục chỉ định")
        try {
          const picked = await pickLocalBackupDirectory('readwrite');
          const perm = await checkDirectoryPermission(picked, true);
          setCustomDirHandle(picked);
          setCustomDirPerm(perm);
          activeRootHandle = picked;
          folderReady = perm === 'granted';
          rootFolderDisplayName = picked.name;
        } catch (err) {
          const e = err as Error & { name?: string };
          if (e?.name === 'AbortError') {
            notify('Đã hủy chọn thư mục đích. Bạn có thể chọn lại thư mục trước khi bấm bắt đầu.', 'info');
            return;
          }
          folderReady = false;
        }
      }
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    pausedRef.current = false;
    setPaused(false);
    setRunning(true);
    setRunSummary(null);
    setQueueOrder(targetCompanies.map((c) => c.id));

    // Mark queued tasks
    setTaskStates((prev) => {
      const next = { ...prev };
      for (const c of targetCompanies) {
        next[c.id] = {
          status: 'QUEUED',
          stageLabel: 'Đang chờ trong hàng đợi',
          detailText: undefined,
          percent: 0,
          result: undefined,
          errorMessage: undefined,
        };
      }
      return next;
    });

    const startedAtMs = Date.now();
    const destinationSummary = folderReady
      ? `${rootFolderDisplayName}/<MST>/`
      : 'Tải về file .zip chuẩn cấu trúc theo từng MST';

    const updateGlobalLock = (
      patch: Partial<GdtDownloadLockState> &
        Pick<GdtDownloadLockState, 'stage' | 'stageLabel' | 'detailText' | 'percent'>
    ) => {
      setGdtDownloadLock((prev) => ({
        active: true,
        startedAtMs: prev?.startedAtMs ?? startedAtMs,
        destinationLabel: destinationSummary,
        currentCount: patch.currentCount ?? 0,
        totalCount: patch.totalCount ?? targetCompanies.length,
        fetchedInvoices: patch.fetchedInvoices ?? prev?.fetchedInvoices ?? 0,
        aborting: prev?.aborting ?? false,
        ...patch,
      }));
    };

    registerGdtAbortHandler(() => {
      handleStopBatch();
    });

    let succeeded = 0;
    let failed = 0;
    let skipped = 0;
    let cumulativeInvoices = 0;
    let cumulativeFiles = 0;

    try {
      for (let idx = 0; idx < targetCompanies.length; idx++) {
        // Handle pause cleanly between companies
        while (pausedRef.current && !controller.signal.aborted) {
          updateGlobalLock({
            stage: 'LIST',
            stageLabel: `Đang tạm dừng hàng đợi (${idx}/${targetCompanies.length} hồ sơ xong)`,
            detailText: 'Nhấn "Tiếp tục" để chạy doanh nghiệp kế tiếp hoặc "Dừng an toàn" để kết thúc.',
            currentCount: idx,
            totalCount: targetCompanies.length,
            fetchedInvoices: cumulativeInvoices,
            percent: Math.round((idx / targetCompanies.length) * 100),
          });
          await sleepAbortable(350, controller.signal);
        }

        const company = targetCompanies[idx];
        if (controller.signal.aborted) {
          setTaskStates((prev) => ({
            ...prev,
            [company.id]: {
              status: 'SKIPPED',
              stageLabel: 'Đã dừng trước khi chạy',
              percent: 0,
            },
          }));
          skipped++;
          continue;
        }

        const creds = getEffectiveCredentials(company);
        if (!creds) {
          setTaskStates((prev) => ({
            ...prev,
            [company.id]: {
              status: 'ERROR',
              stageLabel: 'Thiếu mật khẩu GDT',
              errorMessage: 'Chưa có mật khẩu cổng Thuế hoặc chưa mở khóa bằng Mã PIN.',
              percent: 0,
            },
          }));
          failed++;
          continue;
        }

        // Polite cooldown between consecutive companies to prevent GDT rate-limit
        if (idx > 0) {
          setTaskStates((prev) => ({
            ...prev,
            [company.id]: {
              status: 'RUNNING',
              stageLabel: 'Giãn nhịp an toàn trước khi đăng nhập...',
              detailText: `Chuẩn bị kết nối MST ${creds.username}`,
              percent: 1,
            },
          }));
          await sleepAbortable(1600, controller.signal);
          if (controller.signal.aborted) {
            setTaskStates((prev) => ({
              ...prev,
              [company.id]: { status: 'SKIPPED', stageLabel: 'Đã dừng an toàn', percent: 0 },
            }));
            skipped++;
            continue;
          }
        }

        setActiveBatchCompanyId(company.id);
        setTaskStates((prev) => ({
          ...prev,
          [company.id]: {
            status: 'RUNNING',
            stageLabel: 'Khởi tạo kết nối GDT...',
            detailText: `MST ${creds.username}`,
            percent: 2,
          },
        }));

        const companyWeight = 100 / targetCompanies.length;
        const basePercent = idx * companyWeight;

        try {
          const result = await runFullCompanyGdtPipeline({
            company,
            credentials: creds,
            proxyConfig: gdtProxyConfig,
            fromDate,
            toDate,
            fetchScope,
            includeStandard,
            includeSco,
            saveIndexToAppDb,
            folderReady,
            stallTimeoutSeconds: 90,
            writeFolderBatch: async (comp, files) => {
              const res = await saveCompanyBackupFiles({
                companyMst: comp.mst,
                companyName: comp.name,
                files,
                requestPermissionIfNeeded: false,
                customRootHandle: activeRootHandle,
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
            onProgress: (p) => {
              setTaskStates((prev) => ({
                ...prev,
                [company.id]: {
                  status: 'RUNNING',
                  stageLabel: p.stageLabel,
                  detailText: p.statusNote || p.detailText,
                  percent: p.percent,
                },
              }));
              updateGlobalLock({
                stage: mapStageToGlobalLock(p.stage),
                stageLabel: `[${idx + 1}/${targetCompanies.length}] ${company.name} · ${p.stageLabel}`,
                detailText: p.detailText,
                statusNote: p.statusNote,
                currentCount: idx + 1,
                totalCount: targetCompanies.length,
                fetchedInvoices: cumulativeInvoices + p.fetchedInvoices,
                percent: Math.min(99, Math.max(1, Math.round(basePercent + (p.percent / 100) * companyWeight))),
              });
            },
          });

          if (result.aborted) {
            cumulativeInvoices += result.totalInvoices;
            cumulativeFiles += result.filesWritten;
            setTaskStates((prev) => ({
              ...prev,
              [company.id]: {
                status: 'SKIPPED',
                stageLabel: `Đã dừng giữa chừng (${result.totalInvoices} HĐ đã lưu)`,
                detailText: result.folderDisplay || undefined,
                percent: 0,
                result,
              },
            }));
            skipped++;
          } else {
            succeeded++;
            cumulativeInvoices += result.totalInvoices;
            cumulativeFiles += result.filesWritten;
            setTaskStates((prev) => ({
              ...prev,
              [company.id]: {
                status: 'DONE',
                stageLabel:
                  result.totalInvoices === 0
                    ? 'Hoàn tất (Không phát sinh HĐ trong kỳ)'
                    : `Hoàn tất · ${result.filesWritten} tệp đã lưu`,
                detailText: result.folderDisplay || undefined,
                percent: 100,
                result,
              },
            }));
          }
        } catch (err) {
          const msg = (err as Error)?.message || 'Lỗi không xác định khi tải hóa đơn GDT.';
          if (controller.signal.aborted) {
            setTaskStates((prev) => ({
              ...prev,
              [company.id]: {
                status: 'SKIPPED',
                stageLabel: 'Đã dừng theo yêu cầu',
                percent: 0,
              },
            }));
            skipped++;
          } else {
            failed++;
            setTaskStates((prev) => ({
              ...prev,
              [company.id]: {
                status: 'ERROR',
                stageLabel: 'Lỗi — đã bỏ qua để chạy tiếp',
                errorMessage: msg,
                percent: 0,
              },
            }));
          }
        }
      }
    } finally {
      const wasAborted = controller.signal.aborted;
      setRunning(false);
      setPaused(false);
      pausedRef.current = false;
      setActiveBatchCompanyId(null);
      setGdtDownloadLock(null);
      registerGdtAbortHandler(null);
      abortControllerRef.current = null;

      setRunSummary({
        completedAt: new Date().toLocaleTimeString('vi-VN', { hour12: false }),
        total: targetCompanies.length,
        succeeded,
        failed,
        skipped,
        totalInvoices: cumulativeInvoices,
        totalFiles: cumulativeFiles,
        aborted: wasAborted,
      });

      void refreshCompaniesMeta();

      if (wasAborted) {
        notify(
          `Đã dừng hàng đợi an toàn: hoàn tất ${succeeded}/${targetCompanies.length} hồ sơ (${cumulativeInvoices} hóa đơn, ${cumulativeFiles} tệp).`,
          'info'
        );
      } else if (failed > 0) {
        notify(
          `Hoàn tất ${succeeded}/${targetCompanies.length} hồ sơ (${cumulativeInvoices} HĐ, ${cumulativeFiles} tệp). Có ${failed} hồ sơ lỗi — bấm "Chạy lại riêng ${failed} hồ sơ lỗi" để tải bổ sung.`,
          'info'
        );
      } else {
        notify(
          `Tải hàng loạt thành công toàn bộ ${succeeded} doanh nghiệp (${cumulativeInvoices} hóa đơn, ${cumulativeFiles} tệp đã lưu).`
        );
      }
    }
  };

  const handleStartBatch = () => {
    void executeBatchQueue(selectedReadyCompanies);
  };

  const handleRetryFailedOnly = () => {
    const failedTargets = companies.filter(
      (c) => taskStates[c.id]?.status === 'ERROR' && Boolean(getEffectiveCredentials(c))
    );
    if (failedTargets.length === 0) {
      notify('Không có hồ sơ lỗi nào sẵn sàng mật khẩu để chạy lại.', 'info');
      return;
    }
    setSelectedIds(new Set(failedTargets.map((c) => c.id)));
    void executeBatchQueue(failedTargets);
  };

  const handleRetrySingleCompany = (c: CompanyProfile) => {
    if (!getEffectiveCredentials(c)) {
      notify(`Hồ sơ "${c.name}" chưa mở khóa mật khẩu GDT.`, 'error');
      return;
    }
    void executeBatchQueue([c]);
  };

  // Live batch progress calculation
  const batchProgressStats = useMemo(() => {
    if (queueOrder.length === 0) {
      return { doneCount: 0, errorCount: 0, totalCount: 0, overallPercent: 0, totalInvoices: 0, totalFiles: 0 };
    }
    let doneCount = 0;
    let errorCount = 0;
    let sumPercent = 0;
    let totalInvoices = 0;
    let totalFiles = 0;

    for (const cid of queueOrder) {
      const st = taskStates[cid];
      if (!st) continue;
      if (st.status === 'DONE') {
        doneCount++;
        sumPercent += 100;
      } else if (st.status === 'ERROR' || st.status === 'SKIPPED') {
        if (st.status === 'ERROR') errorCount++;
        sumPercent += 100;
      } else if (st.status === 'RUNNING') {
        sumPercent += st.percent;
      }
      if (st.result) {
        totalInvoices += st.result.totalInvoices;
        totalFiles += st.result.filesWritten;
      }
    }
    return {
      doneCount,
      errorCount,
      totalCount: queueOrder.length,
      overallPercent: Math.round(sumPercent / queueOrder.length),
      totalInvoices,
      totalFiles,
    };
  }, [queueOrder, taskStates]);

  const years = useMemo(() => {
    const y = now.getFullYear();
    return [y - 3, y - 2, y - 1, y, y + 1];
  }, [now]);

  return (
    <div className="p-4 space-y-3.5">
      {/* Sub-mode switch: Manual Batch vs Daily Auto-Schedule */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-slate-200/80">
        <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
          <button
            type="button"
            onClick={() => setPanelMode('MANUAL')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              panelMode === 'MANUAL'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            Chạy thủ công ngay
          </button>
          <button
            type="button"
            onClick={() => setPanelMode('SCHEDULE')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              panelMode === 'SCHEDULE'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <CalendarClock className="w-3.5 h-3.5" />
            Lịch tự động &amp; Nhật ký
            {autoScheduleConfig.enabled && (
              <span className="text-[11px] font-mono tabular-nums text-emerald-700">
                · {autoScheduleConfig.runTime}
              </span>
            )}
          </button>
        </div>

        <div className="flex items-center gap-2 text-[11px] text-slate-500">
          {pendingExports.length > 0 && (
            <button
              type="button"
              onClick={() => setPanelMode('SCHEDULE')}
              className="text-amber-700 font-medium hover:underline font-mono tabular-nums"
            >
              {pendingExports.length} gói chờ xuất tệp
            </button>
          )}
          {retryQueue.length > 0 && (
            <button
              type="button"
              onClick={() => setPanelMode('SCHEDULE')}
              className="text-amber-700 font-medium hover:underline font-mono tabular-nums"
            >
              {retryQueue.length} chờ tự thử lại
            </button>
          )}
        </div>
      </div>

      {/* Proxy alert if unreachable */}
      {proxyStatus.checked && !proxyStatus.ok && (
        <div className="p-3 rounded-lg border border-amber-200 bg-amber-50 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="text-xs text-amber-900 leading-relaxed flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>{proxyStatus.message}</span>
          </div>
          <button
            type="button"
            onClick={onOpenProxyModal}
            className="px-3 py-1.5 text-xs font-medium text-amber-950 bg-white border border-amber-300 rounded-md hover:bg-amber-100 whitespace-nowrap self-start sm:self-auto"
          >
            {proxyStatus.outdatedWorker ? 'Cập nhật mã Worker v7' : 'Cấu hình Worker / Proxy'}
          </button>
        </div>
      )}

      {panelMode === 'SCHEDULE' ? (
        <BatchGdtSchedulePanel />
      ) : (
        <>
          {/* BLOCK 1: Target Folder & Shared Period Config */}
          <div className="border border-slate-200/90 rounded-lg divide-y divide-slate-200/80 bg-white">
        {/* 1a. Target Directory Selection */}
        <div className="px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-slate-50/50">
          <div className="flex items-start gap-2.5 min-w-0">
            {effectiveFolderGranted ? (
              <FolderCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <FolderOpen className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
            )}
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span>Thư mục chỉ định lưu toàn bộ hóa đơn</span>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
                {directoryPickerSupported ? (
                  effectiveFolderName ? (
                    <span className={effectiveFolderGranted ? 'text-emerald-700 font-mono' : 'text-amber-700 font-mono'}>
                      {effectiveFolderName}/&lt;MST&gt;/
                      {!effectiveFolderGranted && ' (cần cấp lại quyền ghi)'}
                    </span>
                  ) : (
                    <span className="text-amber-700">Chưa chọn thư mục — sẽ hỏi khi bấm Bắt đầu</span>
                  )
                ) : (
                  <span className="text-slate-600">
                    Chế độ tự động tải .zip chuẩn cấu trúc theo từng MST
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                Tự động tách thư mục theo từng MST:{' '}
                <span className="font-mono text-slate-700">
                  &lt;MST&gt;/XML_MuaVao · XML_BanRa · PDF_MuaVao · PDF_BanRa · Mau04_TBSS · BangKe_Excel
                </span>
              </p>
            </div>
          </div>

          {directoryPickerSupported && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={running}
                onClick={() => void handlePickTargetFolder()}
                className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
              >
                <FolderOpen className="w-3.5 h-3.5 text-slate-600" />
                {effectiveFolderName ? 'Đổi thư mục đích...' : 'Chọn thư mục lưu hóa đơn...'}
              </button>
            </div>
          )}
        </div>

        {/* 1b. Shared Period, Direction & Options */}
        <div className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                Kỳ tải chung:
              </span>
              <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-md">
                {(
                  [
                    ['MONTH', 'Theo Tháng'],
                    ['QUARTER', 'Theo Quý'],
                    ['YEAR', 'Theo Năm'],
                    ['CUSTOM', 'Tùy chọn ngày'],
                  ] as [FetchPeriodMode, string][]
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    disabled={running}
                    onClick={() => setPeriodMode(mode)}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                      periodMode === mode
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {periodMode === 'MONTH' && (
                <div className="flex items-center gap-1.5">
                  <select
                    aria-label="Chọn tháng"
                    disabled={running}
                    value={selectedMonth}
                    onChange={(e) => setSelectedMonth(Number(e.target.value))}
                    className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-800"
                  >
                    {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                      <option key={m} value={m}>
                        Tháng {m}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Chọn năm"
                    disabled={running}
                    value={selectedYear}
                    onChange={(e) => setSelectedYear(Number(e.target.value))}
                    className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-800"
                  >
                    {years.map((y) => (
                      <option key={y} value={y}>
                        Năm {y}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {periodMode === 'QUARTER' && (
                <div className="flex items-center gap-1.5">
                  <select
                    aria-label="Chọn quý"
                    disabled={running}
                    value={selectedQuarter}
                    onChange={(e) => setSelectedQuarter(Number(e.target.value))}
                    className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-800"
                  >
                    {[1, 2, 3, 4].map((q) => (
                      <option key={q} value={q}>
                        Quý {q}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Chọn năm"
                    disabled={running}
                    value={selectedYear}
                    onChange={(e) => setSelectedYear(Number(e.target.value))}
                    className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-800"
                  >
                    {years.map((y) => (
                      <option key={y} value={y}>
                        Năm {y}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {periodMode === 'YEAR' && (
                <select
                  aria-label="Chọn năm"
                  disabled={running}
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(Number(e.target.value))}
                  className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-800"
                >
                  {years.map((y) => (
                    <option key={y} value={y}>
                      Năm {y}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  ['THIS_MONTH', 'Tháng này'],
                  ['LAST_MONTH', 'Tháng trước'],
                  ['THIS_QUARTER', 'Quý này'],
                  ['THIS_YEAR', 'Năm nay'],
                ] as const
              ).map(([preset, label]) => (
                <button
                  key={preset}
                  type="button"
                  disabled={running}
                  onClick={() => applyQuickPeriod(preset)}
                  className="px-2 py-1 text-[11px] font-medium text-slate-600 bg-slate-100 hover:bg-slate-200/80 rounded transition-colors whitespace-nowrap disabled:opacity-50"
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Chiều hóa đơn tải về</label>
              <select
                disabled={running}
                value={fetchScope}
                onChange={(e) => setFetchScope(e.target.value as BatchFetchScope)}
                className="w-full h-9 px-2.5 text-xs font-medium text-slate-900 bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/10"
              >
                <option value="BOTH">Cả Mua vào &amp; Bán ra</option>
                <option value="PURCHASE">Chỉ hóa đơn Mua vào</option>
                <option value="SALE">Chỉ hóa đơn Bán ra</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Từ ngày</label>
              <input
                type="date"
                disabled={running}
                value={fromDate}
                max={toDate || todayIso()}
                onChange={(e) => {
                  setPeriodMode('CUSTOM');
                  setFromDate(e.target.value);
                }}
                className="w-full h-9 px-2.5 text-xs font-mono text-slate-900 bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/10"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Đến ngày</label>
              <input
                type="date"
                disabled={running}
                value={toDate}
                min={fromDate}
                onChange={(e) => {
                  setPeriodMode('CUSTOM');
                  setToDate(e.target.value);
                }}
                className="w-full h-9 px-2.5 text-xs font-mono text-slate-900 bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/10"
              />
            </div>
          </div>

          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2 pt-1 text-xs">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
              <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  disabled={running}
                  checked={includeStandard}
                  onChange={(e) => setIncludeStandard(e.target.checked)}
                  className="rounded border-slate-300 text-slate-900"
                />
                <span>Hóa đơn điện tử thông thường</span>
              </label>
              <label className="inline-flex items-center gap-1.5 text-slate-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  disabled={running}
                  checked={includeSco}
                  onChange={(e) => setIncludeSco(e.target.checked)}
                  className="rounded border-slate-300 text-slate-900"
                />
                <span>Hóa đơn từ máy tính tiền (POS)</span>
              </label>
              <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  disabled={running}
                  checked={saveIndexToAppDb}
                  onChange={(e) => setSaveIndexToAppDb(e.target.checked)}
                  className="rounded border-slate-300 text-slate-900"
                />
                <span>Đồng thời lưu chỉ mục hóa đơn vào kho ứng dụng</span>
              </label>
            </div>
            <div className="text-[11px] text-slate-500">
              Trọn bộ 5 bước: <span className="font-medium text-slate-700">Chi tiết · XML · Excel GDT · Mẫu 04/SS · PDF A4</span>
            </div>
          </div>
        </div>
      </div>

      {/* BLOCK 2: Batch PIN Unlock Bar (only shown if any company is locked with PIN) */}
      {statusCounts.lockedPin > 0 && (
        <form
          onSubmit={(e) => void handleUnlockAllWithSharedPin(e)}
          className="px-4 py-3 rounded-lg border border-blue-200 bg-blue-50/60 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <KeyRound className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
            <div className="text-xs text-slate-800">
              <span className="font-semibold text-blue-950">
                Có {statusCounts.lockedPin} hồ sơ đang bảo vệ mật khẩu GDT bằng Mã PIN.
              </span>{' '}
              <span className="text-slate-600">
                Nhập Mã PIN chung (nếu bạn nhập hàng loạt từ Excel) để mở khóa đồng loạt trong 1 lần.
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <input
              type="password"
              disabled={running || unlockingAll}
              value={sharedPin}
              onChange={(e) => setSharedPin(e.target.value)}
              placeholder="Nhập Mã PIN chung..."
              className="h-8 w-44 px-2.5 text-xs bg-white border border-blue-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                disabled={running || unlockingAll}
                checked={rememberUnlockedOnDevice}
                onChange={(e) => setRememberUnlockedOnDevice(e.target.checked)}
                className="rounded border-slate-300 text-blue-700"
              />
              <span>Nhớ trên máy này</span>
            </label>
            <button
              type="submit"
              disabled={running || unlockingAll || !sharedPin.trim()}
              className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50 whitespace-nowrap"
            >
              <Unlock className="w-3.5 h-3.5" />
              {unlockingAll ? 'Đang mở khóa...' : `Mở khóa tất cả (${statusCounts.lockedPin})`}
            </button>
          </div>
        </form>
      )}

      {/* BLOCK 3: Live Progress / Run Summary & Queue Action Toolbar */}
      <div className="border border-slate-200/90 rounded-lg bg-white p-3.5 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-semibold text-slate-900">
              Đã chọn <span className="num">{selectedReadyCompanies.length}</span> /{' '}
              <span className="num">{companies.length}</span> hồ sơ sẵn sàng
            </span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span>
              Kỳ <span className="num text-slate-800">{formatDisplayDate(fromDate)} – {formatDisplayDate(toDate)}</span>
            </span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span>
              Sẵn sàng: <span className="num font-semibold text-emerald-700">{statusCounts.ready}</span>
            </span>
            {statusCounts.lockedPin > 0 && (
              <>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
                <span>
                  Cần PIN: <span className="num font-semibold text-amber-700">{statusCounts.lockedPin}</span>
                </span>
              </>
            )}
            {statusCounts.missing > 0 && (
              <>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
                <span>
                  Chưa có MK: <span className="num text-slate-600">{statusCounts.missing}</span>
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {!running ? (
              <>
                {failedCompanyIds.length > 0 && (
                  <button
                    type="button"
                    onClick={handleRetryFailedOnly}
                    className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 hover:bg-amber-100 rounded-md whitespace-nowrap transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Chạy lại riêng {failedCompanyIds.length} hồ sơ lỗi
                  </button>
                )}
                <button
                  type="button"
                  disabled={selectedReadyCompanies.length === 0 || (!includeStandard && !includeSco) || plannedChunks.length === 0}
                  onClick={handleStartBatch}
                  className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md disabled:opacity-40 whitespace-nowrap transition-colors"
                >
                  <Layers className="w-3.5 h-3.5" />
                  Bắt đầu tải hàng loạt ({selectedReadyCompanies.length} hồ sơ)
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleTogglePause}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-md whitespace-nowrap"
                >
                  {paused ? (
                    <>
                      <Play className="w-3.5 h-3.5 text-emerald-700" />
                      Tiếp tục hàng đợi
                    </>
                  ) : (
                    <>
                      <Pause className="w-3.5 h-3.5 text-amber-700" />
                      Tạm dừng sau DN này
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleStopBatch}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md whitespace-nowrap"
                >
                  <Square className="w-3.5 h-3.5" />
                  Dừng an toàn
                </button>
              </>
            )}
          </div>
        </div>

        {/* Live Progress Bar while Running */}
        {running && queueOrder.length > 0 && (
          <div className="pt-2.5 border-t border-slate-100 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="font-medium text-slate-800 flex items-center gap-2 min-w-0">
                <RefreshCw className="w-3.5 h-3.5 text-blue-600 animate-spin shrink-0" />
                <span className="truncate">
                  {paused
                    ? 'Đã đặt lệnh tạm dừng sau doanh nghiệp hiện tại...'
                    : activeBatchCompanyId
                    ? `${companies.find((c) => c.id === activeBatchCompanyId)?.name || ''} — ${
                        taskStates[activeBatchCompanyId]?.stageLabel || 'Đang xử lý...'
                      }`
                    : 'Đang điều phối hàng đợi...'}
                </span>
              </div>
              <div className="num text-xs text-slate-600 shrink-0">
                {batchProgressStats.doneCount + batchProgressStats.errorCount}/{batchProgressStats.totalCount} DN ·{' '}
                <span className="font-semibold text-slate-900">{batchProgressStats.overallPercent}%</span> ·{' '}
                {batchProgressStats.totalInvoices} HĐ · {batchProgressStats.totalFiles} tệp
              </div>
            </div>
            <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-blue-600 transition-all duration-300"
                style={{ width: `${Math.max(2, batchProgressStats.overallPercent)}%` }}
              />
            </div>
          </div>
        )}

        {/* Completion Summary Strip */}
        {!running && runSummary && (
          <div
            className={`pt-2.5 border-t flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
              runSummary.failed > 0 ? 'border-amber-200 text-amber-950' : 'border-emerald-200 text-emerald-950'
            }`}
          >
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {runSummary.failed > 0 ? (
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              )}
              <span className="font-semibold">
                {runSummary.aborted ? 'Đã dừng đợt tải lúc' : 'Hoàn tất đợt tải lúc'} {runSummary.completedAt}
              </span>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span>
                Thành công <span className="num font-semibold text-emerald-700">{runSummary.succeeded}/{runSummary.total}</span> DN
              </span>
              {runSummary.failed > 0 && (
                <>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span>
                    Lỗi <span className="num font-semibold text-red-700">{runSummary.failed}</span> DN
                  </span>
                </>
              )}
              {runSummary.skipped > 0 && (
                <>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span>
                    Bỏ qua <span className="num font-semibold text-slate-700">{runSummary.skipped}</span> DN
                  </span>
                </>
              )}
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span>
                Tổng <span className="num font-semibold">{runSummary.totalInvoices}</span> hóa đơn ·{' '}
                <span className="num font-semibold">{runSummary.totalFiles}</span> tệp đã lưu
              </span>
            </div>
          </div>
        )}
      </div>

      {/* BLOCK 4: Company Selection & Real-Time Queue Table */}
      <div className="border border-slate-200/90 rounded-lg bg-white overflow-hidden">
        {/* Table Toolbar */}
        <div className="px-4 py-2.5 border-b border-slate-200/80 bg-slate-50/50 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Tìm tên doanh nghiệp hoặc MST..."
                className="h-8 w-56 sm:w-64 pl-8 pr-2.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/10"
              />
            </div>

            <div className="flex items-center gap-0.5 p-0.5 bg-slate-200/70 rounded-md">
              {(
                [
                  ['ALL', `Tất cả (${companies.length})`],
                  ['READY', `Sẵn sàng (${statusCounts.ready})`],
                  ['LOCKED_PIN', `Cần PIN (${statusCounts.lockedPin})`],
                  ['MISSING', `Chưa có MK (${statusCounts.missing})`],
                  ...(statusCounts.errorCount > 0 ? [['ERROR', `Lỗi (${statusCounts.errorCount})`]] : []),
                ] as [FilterMode, string][]
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setFilterMode(mode)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                    filterMode === mode
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 text-xs">
            <button
              type="button"
              disabled={running || statusCounts.ready === 0}
              onClick={handleSelectAllReady}
              className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md disabled:opacity-40 whitespace-nowrap"
            >
              Chọn tất cả sẵn sàng ({statusCounts.ready})
            </button>
            <button
              type="button"
              disabled={running || selectedIds.size === 0}
              onClick={handleClearSelection}
              className="px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 disabled:opacity-40 whitespace-nowrap"
            >
              Bỏ chọn
            </button>
          </div>
        </div>

        {/* Company Rows */}
        {loadingMeta ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Đang kiểm tra trạng thái tài khoản Thuế của {companies.length} hồ sơ doanh nghiệp...
          </div>
        ) : companies.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <Building2 className="w-7 h-7 text-slate-300 mx-auto" />
            <div className="text-sm font-semibold text-slate-700">Chưa có hồ sơ doanh nghiệp nào</div>
            <p className="text-xs text-slate-500">
              Hãy thêm hồ sơ hoặc dùng chức năng &ldquo;Nhập hàng loạt từ Excel (có pass)&rdquo; trong mục Doanh nghiệp &amp; Sao lưu.
            </p>
          </div>
        ) : filteredCompanies.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Không tìm thấy hồ sơ doanh nghiệp phù hợp với bộ lọc hiện tại.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 pl-4 pr-2 w-9">
                    <input
                      type="checkbox"
                      aria-label="Chọn tất cả hồ sơ sẵn sàng"
                      disabled={running || statusCounts.ready === 0}
                      checked={
                        statusCounts.ready > 0 && selectedReadyCompanies.length === statusCounts.ready
                      }
                      onChange={(e) => (e.target.checked ? handleSelectAllReady() : handleClearSelection())}
                      className="rounded border-slate-300 text-slate-900"
                    />
                  </th>
                  <th className="py-2.5 px-3">Doanh nghiệp &amp; Mã số thuế</th>
                  <th className="py-2.5 px-3 w-48">Tài khoản GDT</th>
                  <th className="py-2.5 px-3">Tiến độ &amp; Trạng thái chạy</th>
                  <th className="py-2.5 px-3 text-right w-44">Kết quả đợt tải</th>
                  <th className="py-2.5 pl-2 pr-4 text-right w-40">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredCompanies.map((c) => {
                  const credStatus = getCompanyCredStatus(c);
                  const isReady = credStatus === 'READY_DEVICE' || credStatus === 'READY_SESSION';
                  const isSelected = selectedIds.has(c.id) && isReady;
                  const task = taskStates[c.id];
                  const isRunningThis = task?.status === 'RUNNING';
                  const storedCount = invoiceCounts[c.id] ?? 0;
                  const isInlineOpen = inlineEditCompanyId === c.id;
                  const safeFolder = sanitizeCompanyFolderName(c.mst, c.name);

                  return (
                    <React.Fragment key={c.id}>
                      <tr
                        className={`transition-colors ${
                          isRunningThis
                            ? 'bg-blue-50/50'
                            : task?.status === 'ERROR'
                            ? 'bg-red-50/35'
                            : task?.status === 'DONE'
                            ? 'bg-emerald-50/25'
                            : 'hover:bg-slate-50/70'
                        }`}
                      >
                        <td className="py-2.5 pl-4 pr-2 align-middle">
                          <input
                            type="checkbox"
                            aria-label={`Chọn ${c.name}`}
                            disabled={running || !isReady}
                            checked={isSelected}
                            onChange={() => toggleSelectCompany(c.id)}
                            className="rounded border-slate-300 text-slate-900 disabled:opacity-40"
                          />
                        </td>
                        <td className="py-2.5 px-3 align-middle min-w-[220px]">
                          <div className="font-semibold text-slate-900 leading-snug flex items-center gap-1.5">
                            <span className="truncate max-w-[280px]" title={c.name}>
                              {c.name}
                            </span>
                            {c.id === activeCompanyId && (
                              <span className="text-[11px] font-medium text-blue-700 shrink-0">
                                · Đang mở
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-1.5">
                            <span className="num font-medium text-slate-700">{c.mst || 'Chưa có MST'}</span>
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            <span>
                              Kho ứng dụng: <span className="num text-slate-700">{storedCount}</span> HĐ
                            </span>
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            <span className="font-mono text-slate-400">{safeFolder}/</span>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 align-middle">
                          {credStatus === 'READY_DEVICE' && (
                            <div className="text-emerald-700 font-medium flex items-center gap-1.5">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              <span>Sẵn sàng · Đã nhớ máy</span>
                            </div>
                          )}
                          {credStatus === 'READY_SESSION' && (
                            <div className="text-blue-700 font-medium flex items-center gap-1.5">
                              <Unlock className="w-3.5 h-3.5 shrink-0" />
                              <span>Sẵn sàng · Đã mở phiên</span>
                            </div>
                          )}
                          {credStatus === 'LOCKED_PIN' && (
                            <div className="text-amber-700 font-medium flex items-center gap-1.5">
                              <Lock className="w-3.5 h-3.5 shrink-0" />
                              <span>Cần mở khóa Mã PIN</span>
                            </div>
                          )}
                          {credStatus === 'MISSING' && (
                            <div className="text-slate-500 flex items-center gap-1.5">
                              <KeyRound className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                              <span>Chưa lưu mật khẩu GDT</span>
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 align-middle min-w-[230px]">
                          {!task || task.status === 'IDLE' ? (
                            <span className="text-slate-400">Chưa chạy trong phiên này</span>
                          ) : task.status === 'QUEUED' ? (
                            <span className="text-slate-600">Đang chờ đến lượt...</span>
                          ) : task.status === 'RUNNING' ? (
                            <div className="space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-medium text-blue-800 truncate">{task.stageLabel}</span>
                                <span className="num text-[11px] font-semibold text-blue-700 shrink-0">
                                  {task.percent}%
                                </span>
                              </div>
                              <div className="h-1.5 w-full bg-blue-100 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-blue-600 transition-all duration-200"
                                  style={{ width: `${Math.max(4, task.percent)}%` }}
                                />
                              </div>
                              {task.detailText && (
                                <div className="text-[11px] text-slate-500 truncate max-w-[320px]" title={task.detailText}>
                                  {task.detailText}
                                </div>
                              )}
                            </div>
                          ) : task.status === 'DONE' ? (
                            <div>
                              <div className="font-medium text-emerald-700 flex items-center gap-1.5">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>{task.stageLabel}</span>
                              </div>
                              {task.detailText && (
                                <div className="text-[11px] text-slate-500 font-mono truncate max-w-[300px]">
                                  {task.detailText}
                                </div>
                              )}
                            </div>
                          ) : task.status === 'ERROR' ? (
                            <div>
                              <div className="font-medium text-red-700 flex items-center gap-1.5">
                                <XCircle className="w-3.5 h-3.5 shrink-0" />
                                <span>{task.stageLabel || 'Lỗi tải dữ liệu'}</span>
                              </div>
                              {task.errorMessage && (
                                <div
                                  className="text-[11px] text-red-600/90 mt-0.5 line-clamp-2"
                                  title={task.errorMessage}
                                >
                                  {task.errorMessage}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-500">{task.stageLabel || 'Đã bỏ qua'}</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 align-middle text-right">
                          {task?.result ? (
                            <div className="space-y-0.5">
                              <div className="num text-xs font-semibold text-slate-900">
                                Mua {task.result.purchaseCount} · Bán {task.result.saleCount}
                              </div>
                              <div className="num text-[11px] text-slate-500">
                                {task.result.xmlCount} XML · {task.result.excelCount} Excel · {task.result.pdfCount} PDF
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                        <td className="py-2.5 pl-2 pr-4 align-middle text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {!running && (credStatus === 'LOCKED_PIN' || credStatus === 'MISSING') && (
                              <button
                                type="button"
                                onClick={() =>
                                  isInlineOpen ? setInlineEditCompanyId(null) : handleOpenInlineUnlock(c)
                                }
                                className="px-2 py-1 text-[11px] font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded border border-blue-200 whitespace-nowrap"
                              >
                                {credStatus === 'LOCKED_PIN' ? 'Nhập PIN' : 'Nhập MK tạm'}
                              </button>
                            )}
                            {!running && isReady && task?.status === 'ERROR' && (
                              <button
                                type="button"
                                onClick={() => handleRetrySingleCompany(c)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-amber-900 bg-amber-50 hover:bg-amber-100 rounded border border-amber-300 whitespace-nowrap"
                              >
                                <RotateCcw className="w-3 h-3" />
                                Chạy lại
                              </button>
                            )}
                            {!running && (
                              <button
                                type="button"
                                onClick={() => void switchCompany(c.id)}
                                title="Chuyển sang xem chi tiết hồ sơ doanh nghiệp này"
                                className="inline-flex items-center gap-0.5 px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded whitespace-nowrap"
                              >
                                Xem
                                <ArrowUpRight className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>

                      {/* Inline per-row PIN unlock / temp password form */}
                      {isInlineOpen && !running && (
                        <tr className="bg-slate-50/90">
                          <td colSpan={6} className="px-4 py-2.5">
                            <div className="flex flex-wrap items-center gap-2">
                              {credStatus === 'MISSING' && (
                                <input
                                  type="text"
                                  value={inlineUsername}
                                  onChange={(e) => setInlineUsername(e.target.value)}
                                  placeholder="MST tài khoản GDT..."
                                  className="h-8 w-40 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                                />
                              )}
                              <input
                                type="password"
                                autoFocus
                                value={inlinePinOrPass}
                                onChange={(e) => setInlinePinOrPass(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    void handleConfirmInlineUnlock(c);
                                  }
                                }}
                                placeholder={
                                  credStatus === 'LOCKED_PIN'
                                    ? `Nhập Mã PIN riêng của ${c.mst || c.name}...`
                                    : `Nhập mật khẩu cổng Thuế tạm cho ${c.mst || c.name}...`
                                }
                                className="h-8 w-64 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
                              />
                              <button
                                type="button"
                                disabled={inlineBusy || !inlinePinOrPass.trim()}
                                onClick={() => void handleConfirmInlineUnlock(c)}
                                className="h-8 px-3 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md disabled:opacity-50"
                              >
                                {inlineBusy ? 'Đang xử lý...' : 'Xác nhận'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setInlineEditCompanyId(null);
                                  setInlinePinOrPass('');
                                }}
                                className="h-8 px-2.5 text-xs font-medium text-slate-600 hover:text-slate-900"
                              >
                                Hủy
                              </button>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
        </>
      )}
    </div>
  );
};
