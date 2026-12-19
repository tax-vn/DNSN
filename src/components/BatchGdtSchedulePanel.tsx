import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FolderOutput,
  KeyRound,
  Play,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  getAutoTriggerLabel,
  RETRY_BACKOFF_MINUTES,
  useGdtAutoSchedule,
} from '../contexts/GdtAutoScheduleContext';
import { GdtAutoScheduleConfig } from '../types/inventory';
import { loadLocalDevicePassword } from '../utils/credentialVault';
import { formatDisplayDate, todayIso } from '../utils/normalize';

const WEEKDAY_OPTIONS: { day: number; label: string }[] = [
  { day: 1, label: 'T2' },
  { day: 2, label: 'T3' },
  { day: 3, label: 'T4' },
  { day: 4, label: 'T5' },
  { day: 5, label: 'T6' },
  { day: 6, label: 'T7' },
  { day: 0, label: 'CN' },
];

function formatCountdown(targetMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  if (hrs > 0) {
    return `${hrs}g ${String(mins).padStart(2, '0')}p`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatDateTimeShort(iso: string): string {
  try {
    const dt = new Date(iso);
    const dd = String(dt.getDate()).padStart(2, '0');
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    const hh = String(dt.getHours()).padStart(2, '0');
    const mi = String(dt.getMinutes()).padStart(2, '0');
    return `${dd}/${mm} ${hh}:${mi}`;
  } catch {
    return iso;
  }
}

function formatNextRun(ms: number | null): string {
  if (!ms) return 'Chưa kích hoạt';
  const dt = new Date(ms);
  const today = new Date();
  const isToday =
    dt.getFullYear() === today.getFullYear() &&
    dt.getMonth() === today.getMonth() &&
    dt.getDate() === today.getDate();
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  const isTomorrow =
    dt.getFullYear() === tomorrow.getFullYear() &&
    dt.getMonth() === tomorrow.getMonth() &&
    dt.getDate() === tomorrow.getDate();
  const hh = String(dt.getHours()).padStart(2, '0');
  const mi = String(dt.getMinutes()).padStart(2, '0');
  if (isToday) {
    return ms <= Date.now() + 30000 ? 'Sắp chạy ngay' : `Hôm nay lúc ${hh}:${mi}`;
  }
  if (isTomorrow) return `Ngày mai lúc ${hh}:${mi}`;
  const dd = String(dt.getDate()).padStart(2, '0');
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm} lúc ${hh}:${mi}`;
}

function getErrorCategoryLabel(cat?: string): string {
  switch (cat) {
    case 'CAPTCHA':
      return 'Lỗi Captcha';
    case 'TIMEOUT':
      return 'Quá thời gian / Treo';
    case 'CREDENTIALS':
      return 'Sai / Thiếu mật khẩu';
    case 'NETWORK':
      return 'Lỗi mạng / Cổng Thuế';
    default:
      return 'Lỗi khác';
  }
}

export const BatchGdtSchedulePanel: React.FC = () => {
  const { companies, notify } = useApp();
  const {
    loaded,
    config,
    scheduleState,
    retryQueue,
    pendingExports,
    runHistory,
    nextRunAtMs,
    liveProgress,
    exportProgress,
    saveConfig,
    runNow,
    retryQueueItemNow,
    cancelRetryQueueItem,
    clearRetryQueue,
    resetCompanyCheckpoint,
    clearRunHistory,
    exportAllPendingToFolder,
    dismissPendingExport,
    requestNotificationPermission,
  } = useGdtAutoSchedule();

  const [draft, setDraft] = useState<GdtAutoScheduleConfig>(config);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deviceReadyMap, setDeviceReadyMap] = useState<Record<string, boolean>>({});
  const [searchTerm, setSearchTerm] = useState('');
  const [listFilter, setListFilter] = useState<'ALL' | 'SELECTED' | 'READY'>('ALL');
  const [editingCheckpointId, setEditingCheckpointId] = useState<string | null>(null);
  const [checkpointDateInput, setCheckpointDateInput] = useState('');
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | 'unsupported'>(() => {
    if (typeof window === 'undefined' || typeof Notification === 'undefined') return 'unsupported';
    return Notification.permission;
  });

  // Sync draft when persisted config loads
  useEffect(() => {
    if (loaded && !dirty) {
      setDraft(config);
    }
  }, [config, dirty, loaded]);

  // Live 1s clock strictly when retry queue has pending items
  useEffect(() => {
    if (retryQueue.length === 0) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [retryQueue.length]);

  // Check which companies already have device-remembered GDT passwords
  const refreshDeviceReady = useCallback(async () => {
    const entries = await Promise.all(
      companies.map(async (c) => {
        const cred = await loadLocalDevicePassword(c.id);
        return [c.id, Boolean(cred?.password)] as const;
      })
    );
    const map: Record<string, boolean> = {};
    for (const [id, ready] of entries) {
      map[id] = ready;
    }
    setDeviceReadyMap(map);
  }, [companies]);

  useEffect(() => {
    void refreshDeviceReady();
  }, [refreshDeviceReady]);

  const updateDraft = (patch: Partial<GdtAutoScheduleConfig>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
    setDirty(true);
  };

  const toggleWeekday = (day: number) => {
    setDraft((prev) => {
      const exists = prev.daysOfWeek.includes(day);
      const next = exists
        ? prev.daysOfWeek.filter((d) => d !== day)
        : [...prev.daysOfWeek, day].sort((a, b) => a - b);
      return { ...prev, daysOfWeek: next };
    });
    setDirty(true);
  };

  const toggleCompany = (id: string) => {
    setDraft((prev) => {
      const exists = prev.companyIds.includes(id);
      const next = exists ? prev.companyIds.filter((x) => x !== id) : [...prev.companyIds, id];
      return { ...prev, companyIds: next };
    });
    setDirty(true);
  };

  const selectAllDeviceReady = () => {
    const ids = companies.filter((c) => deviceReadyMap[c.id]).map((c) => c.id);
    updateDraft({ companyIds: ids });
  };

  const clearSelectedCompanies = () => {
    updateDraft({ companyIds: [] });
  };

  const handleSave = async () => {
    if (draft.daysOfWeek.length === 0) {
      notify('Vui lòng chọn ít nhất 1 ngày trong tuần để chạy lịch tự động.', 'error');
      return;
    }
    if (!draft.includeStandard && !draft.includeSco) {
      notify('Vui lòng chọn ít nhất 1 nguồn hóa đơn (Thông thường hoặc Máy tính tiền).', 'error');
      return;
    }
    if (draft.enabled && draft.companyIds.length === 0) {
      notify('Vui lòng chọn ít nhất 1 doanh nghiệp cố định trước khi bật lịch tự động.', 'error');
      return;
    }
    setSaving(true);
    try {
      await saveConfig(draft);
      setDirty(false);
    } finally {
      setSaving(false);
    }
  };

  const handleRunTestNow = async () => {
    if (dirty) {
      await saveConfig(draft);
      setDirty(false);
    }
    void runNow('MANUAL_TEST', { companyIdsOverride: draft.companyIds });
  };

  const handleEnableNotifications = async () => {
    const res = await requestNotificationPermission();
    setNotifPerm(res);
    if (res === 'granted') {
      updateDraft({ desktopNotifications: true });
      notify('Đã cấp quyền thông báo màn hình Windows.');
    } else if (res === 'denied') {
      notify('Trình duyệt đang chặn thông báo. Bạn có thể bật lại trong cài đặt quyền của trang.', 'info');
    } else {
      notify('Trình duyệt hiện tại không hỗ trợ thông báo màn hình.', 'info');
    }
  };

  const filteredCompanies = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return companies.filter((c) => {
      if (q) {
        const hitName = c.name.toLowerCase().includes(q);
        const hitMst = (c.mst || '').toLowerCase().includes(q);
        if (!hitName && !hitMst) return false;
      }
      if (listFilter === 'SELECTED') return draft.companyIds.includes(c.id);
      if (listFilter === 'READY') return Boolean(deviceReadyMap[c.id]);
      return true;
    });
  }, [companies, deviceReadyMap, draft.companyIds, listFilter, searchTerm]);

  const selectedCount = draft.companyIds.length;
  const selectedReadyCount = draft.companyIds.filter((id) => deviceReadyMap[id]).length;
  const selectedMissingCount = selectedCount - selectedReadyCount;
  const isBusy = Boolean(liveProgress || exportProgress?.active);
  const backoffSummary = RETRY_BACKOFF_MINUTES.slice(0, draft.maxRetryRounds)
    .map((m) => (m >= 60 ? `${m / 60} giờ` : `${m} phút`))
    .join(' → ');

  return (
    <div className="space-y-4">
      {/* 1. Schedule Header & Controls */}
      <div className="border border-slate-200/90 rounded-lg bg-white divide-y divide-slate-200/80">
        <div className="px-4 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-slate-50/50">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-3 flex-wrap">
              <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={draft.enabled}
                  onChange={(e) => updateDraft({ enabled: e.target.checked })}
                  className="rounded border-slate-300 text-slate-900 w-4 h-4"
                />
                <span className="text-sm font-semibold text-slate-900">
                  Bật lịch tự động tải hóa đơn hằng ngày
                </span>
              </label>
              <span
                className={`text-xs font-medium ${
                  draft.enabled ? 'text-emerald-700' : 'text-slate-500'
                }`}
              >
                {draft.enabled ? 'Đang kích hoạt' : 'Đang tắt'}
              </span>
            </div>
            <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>
                Lần chạy kế tiếp:{' '}
                <strong className="font-mono tabular-nums text-slate-800">
                  {dirty ? 'Lưu để cập nhật' : formatNextRun(nextRunAtMs)}
                </strong>
              </span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span>
                Đã chọn <strong className="font-mono tabular-nums text-slate-800">{selectedCount}</strong> DN cố định
              </span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span>Tự quét nối tiếp từ lần thành công gần nhất đến hôm nay</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              disabled={isBusy || selectedCount === 0}
              onClick={() => void handleRunTestNow()}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              Chạy thử lịch ngay
            </button>
            <button
              type="button"
              disabled={saving || !dirty}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-45 whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Đang lưu...' : dirty ? 'Lưu lịch tự động' : 'Đã lưu'}
            </button>
          </div>
        </div>

        {/* 2. Time, Weekdays, Scope & Resilience Policy */}
        <div className="p-4 grid grid-cols-1 xl:grid-cols-12 gap-4 text-xs">
          {/* Left column: Schedule & Scope */}
          <div className="xl:col-span-6 space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Giờ chạy cố định (giờ máy tính)
                </label>
                <div className="relative">
                  <input
                    type="time"
                    value={draft.runTime}
                    onChange={(e) => updateDraft({ runTime: e.target.value })}
                    className="w-full h-9 px-2.5 text-xs font-mono tabular-nums text-slate-900 bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/10"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Chiều hóa đơn quét tự động
                </label>
                <select
                  value={draft.fetchScope}
                  onChange={(e) =>
                    updateDraft({ fetchScope: e.target.value as GdtAutoScheduleConfig['fetchScope'] })
                  }
                  className="w-full h-9 px-2.5 text-xs font-medium text-slate-900 bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/10"
                >
                  <option value="BOTH">Cả Mua vào &amp; Bán ra</option>
                  <option value="PURCHASE">Chỉ hóa đơn Mua vào</option>
                  <option value="SALE">Chỉ hóa đơn Bán ra</option>
                </select>
              </div>
            </div>

            <div>
              <span className="block text-[11px] font-medium text-slate-500 mb-1.5">
                Các ngày trong tuần tự động chạy
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {WEEKDAY_OPTIONS.map((w) => {
                  const active = draft.daysOfWeek.includes(w.day);
                  return (
                    <button
                      key={w.day}
                      type="button"
                      onClick={() => toggleWeekday(w.day)}
                      className={`h-8 min-w-[40px] px-2.5 rounded-md text-xs font-medium border transition-colors ${
                        active
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {w.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-0.5">
              <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={draft.includeStandard}
                  onChange={(e) => updateDraft({ includeStandard: e.target.checked })}
                  className="rounded border-slate-300 text-slate-900"
                />
                <span>HĐ điện tử thông thường</span>
              </label>
              <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={draft.includeSco}
                  onChange={(e) => updateDraft({ includeSco: e.target.checked })}
                  className="rounded border-slate-300 text-slate-900"
                />
                <span>HĐ máy tính tiền (POS)</span>
              </label>
              <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer select-none">
                <span>DN mới quét lùi:</span>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={draft.initialLookbackDays}
                  onChange={(e) =>
                    updateDraft({ initialLookbackDays: Math.max(1, Math.min(60, Number(e.target.value) || 7)) })
                  }
                  className="w-14 h-7 px-2 text-xs font-mono tabular-nums text-center border border-slate-200 rounded-md"
                />
                <span>ngày</span>
              </label>
            </div>
          </div>

          {/* Right column: Anti-hang Watchdog, Retry Policy & Windows alerts */}
          <div className="xl:col-span-6 space-y-2.5 xl:border-l xl:border-slate-100 xl:pl-4">
            <label className="flex items-start gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={draft.catchUpOnStartup}
                onChange={(e) => updateDraft({ catchUpOnStartup: e.target.checked })}
                className="rounded border-slate-300 text-slate-900 mt-0.5"
              />
              <span className="leading-relaxed text-slate-700">
                <strong className="font-medium text-slate-900">Tự chạy bù khi mở máy trễ giờ hẹn</strong>{' '}
                — đếm ngược 15 giây khi khởi động cùng Windows và cho phép bấm hoãn nếu cần.
              </span>
            </label>

            <label className="flex items-start gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={draft.autoRetryEnabled}
                onChange={(e) => updateDraft({ autoRetryEnabled: e.target.checked })}
                className="rounded border-slate-300 text-slate-900 mt-0.5"
              />
              <div className="space-y-1 text-slate-700 leading-relaxed">
                <div>
                  <strong className="font-medium text-slate-900">
                    Tự động tải lại khi lỗi Captcha / quá giờ / lỗi mạng
                  </strong>{' '}
                  — bỏ qua ngay để chạy tiếp DN khác, sau đó thử lại theo nhịp{' '}
                  <span className="font-mono tabular-nums text-slate-900">{backoffSummary}</span> (dừng trước 21:00; lỗi sai mật khẩu không tự thử lại để tránh khóa tài khoản).
                </div>
                {draft.autoRetryEnabled && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-slate-600">
                    <label className="inline-flex items-center gap-1.5">
                      <span>Số vòng tối đa/ngày:</span>
                      <select
                        value={draft.maxRetryRounds}
                        onChange={(e) => updateDraft({ maxRetryRounds: Number(e.target.value) })}
                        className="h-7 px-2 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-md text-slate-900"
                      >
                        <option value={1}>1 vòng (15 phút)</option>
                        <option value={2}>2 vòng (15p → 45p)</option>
                        <option value={3}>3 vòng (15p → 45p → 2 giờ)</option>
                      </select>
                    </label>
                    <label className="inline-flex items-center gap-1.5">
                      <span>Tự ngắt nếu treo quá:</span>
                      <input
                        type="number"
                        min={30}
                        max={300}
                        step={15}
                        value={draft.stallTimeoutSeconds}
                        onChange={(e) =>
                          updateDraft({
                            stallTimeoutSeconds: Math.max(30, Math.min(300, Number(e.target.value) || 90)),
                          })
                        }
                        className="w-16 h-7 px-2 text-xs font-mono tabular-nums text-center border border-slate-200 rounded-md text-slate-900"
                      />
                      <span>giây</span>
                    </label>
                  </div>
                )}
              </div>
            </label>

            <div className="flex items-start justify-between gap-2 pt-0.5">
              <label className="flex items-start gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={draft.desktopNotifications}
                  onChange={(e) => updateDraft({ desktopNotifications: e.target.checked })}
                  className="rounded border-slate-300 text-slate-900 mt-0.5"
                />
                <span className="leading-relaxed text-slate-700">
                  <strong className="font-medium text-slate-900">Thông báo màn hình Windows</strong>{' '}
                  khi hoàn tất hoặc có hóa đơn chờ xuất tệp.
                </span>
              </label>
              {notifPerm !== 'granted' && notifPerm !== 'unsupported' && (
                <button
                  type="button"
                  onClick={() => void handleEnableNotifications()}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-slate-200 bg-white text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <Bell className="w-3 h-3" />
                  Cấp quyền
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 3. Pending Folder Export Queue (when auto-run saved into app DB while folder permission was locked) */}
      {pendingExports.length > 0 && (
        <div className="border border-amber-200 rounded-lg bg-amber-50/50 overflow-hidden">
          <div className="px-4 py-2.5 border-b border-amber-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-950">
              <FolderOutput className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                Đang chờ cấp quyền xuất tệp ra thư mục ({pendingExports.length} gói đã tải sẵn vào kho ứng dụng)
              </span>
            </div>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void exportAllPendingToFolder()}
              className="h-7 px-3 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap self-start sm:self-auto"
            >
              Cấp quyền &amp; Xuất tất cả ngay
            </button>
          </div>
          <div className="divide-y divide-amber-200/60 bg-white/70">
            {pendingExports.map((item) => (
              <div
                key={item.id}
                className="px-4 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-medium text-slate-900 truncate">{item.companyName}</div>
                  <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                    {item.companyMst} · {formatDisplayDate(item.fromDate)} → {formatDisplayDate(item.toDate)} ·{' '}
                    {item.totalInvoices} HĐ · {item.xmlCount} XML gốc
                    {item.notice04Count > 0 ? ` · ${item.notice04Count} Mẫu 04/SS` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void dismissPendingExport(item.id)}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-slate-500 hover:text-slate-900 rounded self-start sm:self-auto"
                  title="Bỏ nhắc nhở gói này (hóa đơn vẫn nằm an toàn trong kho ứng dụng)"
                >
                  <X className="w-3.5 h-3.5" />
                  Bỏ nhắc
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4. Backoff Auto-Retry Queue */}
      {retryQueue.length > 0 && (
        <div className="border border-slate-200 rounded-lg bg-white overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50/70 border-b border-slate-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
              <Clock className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                Hàng đợi tự động tải lại trong ngày ({retryQueue.length} hồ sơ lỗi tạm thời)
              </span>
            </div>
            <button
              type="button"
              onClick={() => void clearRetryQueue()}
              className="text-[11px] font-medium text-slate-500 hover:text-slate-900 whitespace-nowrap"
            >
              Xóa hàng đợi
            </button>
          </div>
          <div className="divide-y divide-slate-100">
            {retryQueue.map((item) => (
              <div
                key={item.companyId}
                className="px-4 py-2.5 flex flex-col md:flex-row md:items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="font-medium text-slate-900 flex flex-wrap items-center gap-x-2">
                    <span className="truncate">{item.companyName}</span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-500">{item.companyMst}</span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="text-[11px] font-medium text-amber-700">
                      {getErrorCategoryLabel(item.errorCategory)}
                    </span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="text-[11px] font-mono tabular-nums text-slate-600">
                      Vòng {item.attemptRound}/{item.maxRounds}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 truncate" title={item.errorMessage}>
                    {item.errorMessage}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[11px] font-mono tabular-nums text-slate-700">
                    Tự chạy sau {formatCountdown(item.nextRetryAt, nowMs)}
                  </span>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void retryQueueItemNow(item.companyId)}
                    className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-slate-300 bg-white text-[11px] font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Thử ngay
                  </button>
                  <button
                    type="button"
                    onClick={() => void cancelRetryQueueItem(item.companyId)}
                    className="h-7 px-2 rounded-md text-[11px] text-slate-500 hover:text-red-700 hover:bg-red-50 whitespace-nowrap"
                  >
                    Hủy
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 5. Fixed Company Selection & Per-Company Checkpoints */}
      <div className="border border-slate-200/90 rounded-lg bg-white overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200/80 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 bg-slate-50/50">
          <div className="space-y-0.5">
            <h3 className="text-xs font-semibold text-slate-900">
              Danh sách doanh nghiệp áp dụng lịch cố định
            </h3>
            <p className="text-[11px] text-slate-500">
              Chỉ các hồ sơ đã nhớ mật khẩu trên máy mới tự chạy không cần PIN.
              {selectedMissingCount > 0 && (
                <span className="text-amber-700 font-medium">
                  {' '}Có {selectedMissingCount} hồ sơ đã chọn nhưng chưa lưu mật khẩu trên thiết bị này.
                </span>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Tìm tên / MST..."
                className="h-8 w-44 pl-8 pr-2.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/10"
              />
            </div>
            <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-md text-[11px]">
              {(
                [
                  ['ALL', 'Tất cả'],
                  ['SELECTED', 'Đã chọn'],
                  ['READY', 'Sẵn sàng máy'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setListFilter(mode)}
                  className={`px-2 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                    listFilter === mode ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={selectAllDeviceReady}
              className="h-8 px-2.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap"
            >
              Chọn tất cả sẵn sàng
            </button>
            <button
              type="button"
              onClick={clearSelectedCompanies}
              className="h-8 px-2 text-[11px] font-medium text-slate-500 hover:text-slate-900 whitespace-nowrap"
            >
              Bỏ chọn
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/40 text-[11px] font-semibold text-slate-500">
                <th className="py-2 pl-4 pr-2 w-10">Chọn</th>
                <th className="py-2 px-3">Doanh nghiệp &amp; MST</th>
                <th className="py-2 px-3 w-48">Mật khẩu trên máy</th>
                <th className="py-2 px-3 w-52">Mốc thành công gần nhất</th>
                <th className="py-2 px-3">Lần chạy gần nhất</th>
                <th className="py-2 pl-2 pr-4 text-right w-36">Điều chỉnh mốc</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredCompanies.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-400">
                    Không có hồ sơ doanh nghiệp nào khớp bộ lọc.
                  </td>
                </tr>
              ) : (
                filteredCompanies.map((c) => {
                  const checked = draft.companyIds.includes(c.id);
                  const deviceReady = Boolean(deviceReadyMap[c.id]);
                  const cp = scheduleState.companyCheckpoints[c.id];
                  const isEditing = editingCheckpointId === c.id;

                  return (
                    <tr
                      key={c.id}
                      className={`hover:bg-slate-50/60 transition-colors ${
                        checked ? 'bg-slate-50/40' : ''
                      }`}
                    >
                      <td className="py-2.5 pl-4 pr-2 align-middle">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCompany(c.id)}
                          aria-label={`Thêm ${c.name} vào lịch tự động`}
                          className="rounded border-slate-300 text-slate-900"
                        />
                      </td>
                      <td className="py-2.5 px-3 align-middle min-w-[200px]">
                        <div className="font-medium text-slate-900 truncate max-w-[280px]" title={c.name}>
                          {c.name}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500">
                          {c.mst || 'Chưa có MST'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 align-middle">
                        {deviceReady ? (
                          <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            Đã nhớ trên máy
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-amber-700">
                            <KeyRound className="w-3.5 h-3.5 shrink-0" />
                            Chưa nhớ trên máy
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 align-middle">
                        {isEditing ? (
                          <div className="flex items-center gap-1">
                            <input
                              type="date"
                              value={checkpointDateInput}
                              max={todayIso()}
                              onChange={(e) => setCheckpointDateInput(e.target.value)}
                              className="h-7 px-1.5 text-[11px] font-mono tabular-nums border border-slate-300 rounded"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                void resetCompanyCheckpoint(c.id, checkpointDateInput || null);
                                setEditingCheckpointId(null);
                              }}
                              className="h-7 px-2 rounded bg-slate-900 text-white text-[11px] font-medium"
                            >
                              Lưu
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingCheckpointId(null)}
                              className="h-7 px-1.5 text-[11px] text-slate-500 hover:text-slate-800"
                            >
                              Hủy
                            </button>
                          </div>
                        ) : cp?.lastSuccessDate ? (
                          <span className="font-mono tabular-nums text-slate-800">
                            {formatDisplayDate(cp.lastSuccessDate)}
                          </span>
                        ) : (
                          <span className="text-slate-400">
                            Mặc định lùi {draft.initialLookbackDays} ngày
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 align-middle min-w-[200px]">
                        {!cp ? (
                          <span className="text-slate-400">Chưa có lịch sử tự chạy</span>
                        ) : cp.lastStatus === 'DONE' ? (
                          <span className="text-emerald-700">
                            Thành công · <span className="font-mono tabular-nums">{formatDateTimeShort(cp.lastAttemptAt)}</span>
                            {typeof cp.lastInvoiceCount === 'number' && (
                              <span className="font-mono tabular-nums text-slate-500"> · {cp.lastInvoiceCount} HĐ</span>
                            )}
                          </span>
                        ) : (
                          <div className="space-y-0.5">
                            <span className="text-red-700 font-medium inline-flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              {getErrorCategoryLabel(cp.lastErrorCategory)} ·{' '}
                              <span className="font-mono tabular-nums font-normal">
                                {formatDateTimeShort(cp.lastAttemptAt)}
                              </span>
                            </span>
                            {cp.lastError && (
                              <div className="text-[11px] text-slate-500 truncate max-w-[280px]" title={cp.lastError}>
                                {cp.lastError}
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 pl-2 pr-4 align-middle text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCheckpointId(c.id);
                              setCheckpointDateInput(cp?.lastSuccessDate || todayIso());
                            }}
                            className="px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded whitespace-nowrap"
                          >
                            Sửa mốc
                          </button>
                          {cp?.lastSuccessDate && (
                            <button
                              type="button"
                              onClick={() => void resetCompanyCheckpoint(c.id, null)}
                              className="px-1.5 py-1 text-[11px] text-slate-400 hover:text-red-600 rounded"
                              title="Xóa mốc ngày để quét lại từ mặc định"
                            >
                              Đặt lại
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 6. Auto-Run History Log */}
      <div className="border border-slate-200/90 rounded-lg bg-white overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200/80 flex items-center justify-between gap-2 bg-slate-50/50">
          <div className="flex items-center gap-2">
            <CalendarClock className="w-4 h-4 text-slate-500 shrink-0" />
            <h3 className="text-xs font-semibold text-slate-900">
              Nhật ký các đợt tải tự động ({runHistory.length})
            </h3>
          </div>
          {runHistory.length > 0 && (
            <button
              type="button"
              onClick={() => void clearRunHistory()}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-red-700 whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Xóa nhật ký
            </button>
          )}
        </div>

        {runHistory.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">
            Chưa có đợt tải tự động nào được ghi nhận. Bạn có thể bấm{' '}
            <strong className="text-slate-600">&ldquo;Chạy thử lịch ngay&rdquo;</strong> để kiểm tra hoạt động.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {runHistory.map((entry) => {
              const isOpen = expandedRunId === entry.id;
              const failedIds = entry.details
                .filter((d) => d.status === 'ERROR' || d.status === 'MISSING_CREDS')
                .map((d) => d.companyId);

              return (
                <div key={entry.id} className="text-xs">
                  <div className="px-4 py-2.5 flex flex-col md:flex-row md:items-center justify-between gap-2 hover:bg-slate-50/60">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                      <span className="font-mono tabular-nums font-medium text-slate-900">
                        {formatDateTimeShort(entry.startedAt)}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="text-slate-700">{getAutoTriggerLabel(entry.trigger)}</span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="text-emerald-700 font-mono tabular-nums">
                        Xong {entry.succeededCount}/{entry.totalCompanies}
                      </span>
                      {entry.failedCount > 0 && (
                        <>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span className="text-red-700 font-mono tabular-nums">Lỗi {entry.failedCount}</span>
                        </>
                      )}
                      {entry.queuedRetryCount > 0 && (
                        <>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span className="text-amber-700 font-mono tabular-nums">
                            Chờ thử lại {entry.queuedRetryCount}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="font-mono tabular-nums text-slate-600">{entry.totalInvoices} HĐ</span>
                      {entry.pendingExportCount > 0 && (
                        <>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span className="text-amber-700">Chờ xuất thư mục</span>
                        </>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {failedIds.length > 0 && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void runNow('MANUAL_TEST', { companyIdsOverride: failedIds })}
                          className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-amber-300 bg-amber-50 text-[11px] font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50 whitespace-nowrap"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Chạy lại {failedIds.length} lỗi
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setExpandedRunId(isOpen ? null : entry.id)}
                        className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-medium text-slate-600 hover:bg-slate-100 whitespace-nowrap"
                      >
                        {isOpen ? 'Thu gọn' : 'Chi tiết'}
                        {isOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>

                  {isOpen && (
                    <div className="px-4 pb-3 pt-1 bg-slate-50/50 border-t border-slate-100 overflow-x-auto">
                      <table className="w-full text-left border-collapse text-[11px]">
                        <thead>
                          <tr className="text-slate-500 border-b border-slate-200/70">
                            <th className="py-1.5 pr-3 font-medium">Doanh nghiệp</th>
                            <th className="py-1.5 px-2 font-medium">Khoảng ngày</th>
                            <th className="py-1.5 px-2 font-medium">Trạng thái</th>
                            <th className="py-1.5 px-2 font-medium text-right">Kết quả</th>
                            <th className="py-1.5 pl-2 font-medium">Lưu trữ / Ghi chú</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/50">
                          {entry.details.map((d) => (
                            <tr key={`${entry.id}-${d.companyId}`}>
                              <td className="py-1.5 pr-3 text-slate-800">
                                <span className="font-medium">{d.companyName}</span>{' '}
                                <span className="font-mono tabular-nums text-slate-400">{d.companyMst}</span>
                              </td>
                              <td className="py-1.5 px-2 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                                {formatDisplayDate(d.fromDate)} → {formatDisplayDate(d.toDate)}
                              </td>
                              <td className="py-1.5 px-2 whitespace-nowrap">
                                {d.status === 'DONE' ? (
                                  <span className="text-emerald-700 inline-flex items-center gap-1 font-medium">
                                    <CheckCircle2 className="w-3 h-3" />
                                    Hoàn tất
                                  </span>
                                ) : d.status === 'ERROR' || d.status === 'MISSING_CREDS' ? (
                                  <span className="text-red-700 inline-flex items-center gap-1 font-medium">
                                    <XCircle className="w-3 h-3" />
                                    {getErrorCategoryLabel(d.errorCategory)}
                                    {d.queuedForRetry ? ' (sẽ thử lại)' : ''}
                                  </span>
                                ) : (
                                  <span className="text-slate-500">Đã bỏ qua</span>
                                )}
                              </td>
                              <td className="py-1.5 px-2 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                                {d.invoiceCount} HĐ · {d.xmlCount} XML
                              </td>
                              <td className="py-1.5 pl-2 text-slate-500 max-w-[280px] truncate" title={d.errorMessage || ''}>
                                {d.errorMessage
                                  ? d.errorMessage
                                  : d.savedVia === 'FOLDER'
                                  ? 'Đã ghi trực tiếp vào thư mục'
                                  : d.savedVia === 'APP_PENDING_EXPORT'
                                  ? 'Đã lưu kho app — chờ cấp quyền xuất tệp'
                                  : d.savedVia === 'EMPTY'
                                  ? 'Không phát sinh hóa đơn'
                                  : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
