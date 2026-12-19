import React, { useState } from 'react';
import {
  Clock,
  FolderOutput,
  Loader2,
  Pause,
  Play,
  Square,
  X,
  ArrowUpRight,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  getAutoTriggerLabel,
  useGdtAutoSchedule,
} from '../contexts/GdtAutoScheduleContext';

export const GdtPendingExportBanner: React.FC = () => {
  const { pendingExports, exportProgress, exportAllPendingToFolder } = useGdtAutoSchedule();
  const { navigate } = useApp();
  const [hiddenForSession, setHiddenForSession] = useState(false);

  if (exportProgress?.active) {
    return (
      <div className="mb-3 rounded-lg border border-blue-200 bg-blue-50/80 px-3.5 py-2.5 text-xs text-blue-950 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          <Loader2 className="w-4 h-4 text-blue-600 animate-spin shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="font-medium flex items-center gap-2 flex-wrap">
              <span>
                Đang xuất bộ XML / Excel / PDF A4 ({exportProgress.currentIndex}/{exportProgress.totalCount})
              </span>
              <span aria-hidden="true" className="text-blue-300">·</span>
              <span className="truncate">{exportProgress.currentCompanyName}</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="flex-1 max-w-sm h-1.5 bg-blue-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-blue-600 transition-all duration-200"
                  style={{ width: `${Math.max(4, exportProgress.percent)}%` }}
                />
              </div>
              <span className="text-[11px] font-mono tabular-nums text-blue-700 shrink-0">
                {exportProgress.percent}%
              </span>
              <span className="text-[11px] text-blue-700/80 truncate hidden md:inline">
                {exportProgress.detailText}
              </span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (pendingExports.length === 0 || hiddenForSession) return null;

  const totalInvoices = pendingExports.reduce((sum, item) => sum + item.totalInvoices, 0);
  const companyCount = new Set(pendingExports.map((p) => p.companyId)).size;

  return (
    <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50/90 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-amber-950">
      <div className="flex items-start gap-2.5 min-w-0">
        <FolderOutput className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
        <div className="leading-relaxed">
          <span>
            Đã tải tự động <strong className="font-mono tabular-nums">{totalInvoices}</strong> hóa đơn của{' '}
            <strong className="font-mono tabular-nums">{companyCount}</strong> doanh nghiệp vào kho ứng dụng
          </span>
          <span aria-hidden="true" className="text-amber-400 mx-1.5">·</span>
          <span>Đang chờ cấp quyền thư mục để xuất trọn bộ XML, Excel, Mẫu 04/SS và PDF A4.</span>
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => void exportAllPendingToFolder()}
          className="h-7 px-3 rounded-md bg-slate-900 text-white font-medium hover:bg-slate-800 transition-colors whitespace-nowrap"
        >
          Cấp quyền &amp; Xuất tệp ngay
        </button>
        <button
          type="button"
          onClick={() => navigate({ view: 'tax-invoices', tab: 'BATCH_GDT' })}
          className="h-7 px-2.5 rounded-md border border-amber-300 bg-white text-amber-900 font-medium hover:bg-amber-100/70 transition-colors whitespace-nowrap"
        >
          Chi tiết
        </button>
        <button
          type="button"
          onClick={() => setHiddenForSession(true)}
          className="p-1 rounded-md text-amber-700 hover:bg-amber-200/60"
          title="Để sau"
          aria-label="Tạm ẩn nhắc nhở xuất tệp"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};

export const GdtAutoRunWidget: React.FC = () => {
  const {
    pendingCountdown,
    liveProgress,
    startCountdownNow,
    snoozeCountdown,
    pauseAutoRun,
    resumeAutoRun,
    stopAutoRun,
  } = useGdtAutoSchedule();
  const { navigate } = useApp();

  if (pendingCountdown) {
    return (
      <div
        className="fixed bottom-4 left-4 z-[65] w-[360px] max-w-[calc(100vw-2rem)] bg-white border border-slate-300 rounded-lg shadow-lg p-3.5 text-xs space-y-2.5"
        role="status"
      >
        <div className="flex items-start gap-2.5">
          <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="font-semibold text-slate-900">
              {pendingCountdown.trigger === 'RESUME_INTERRUPTED'
                ? 'Tiếp tục đợt tự tải bị gián đoạn'
                : 'Tự động chạy bù lịch hôm nay'}
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">{pendingCountdown.label}</p>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
          <span className="text-[11px] text-slate-500">
            Tự bắt đầu sau{' '}
            <strong className="font-mono tabular-nums text-slate-900">
              {pendingCountdown.secondsLeft}s
            </strong>
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void snoozeCountdown()}
              className="h-7 px-2.5 rounded-md border border-slate-200 bg-white text-slate-700 font-medium hover:bg-slate-50 whitespace-nowrap"
            >
              {pendingCountdown.trigger === 'RESUME_INTERRUPTED' ? 'Bỏ qua đợt dở' : 'Hoãn hôm nay'}
            </button>
            <button
              type="button"
              onClick={startCountdownNow}
              className="h-7 px-3 rounded-md bg-slate-900 text-white font-medium hover:bg-slate-800 whitespace-nowrap"
            >
              Chạy ngay
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!liveProgress) return null;

  return (
    <div
      className="fixed bottom-4 left-4 z-[65] w-[380px] max-w-[calc(100vw-2rem)] bg-white border border-slate-300 rounded-lg shadow-lg p-3.5 text-xs space-y-2.5"
      role="status"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Loader2
            className={`w-4 h-4 shrink-0 ${
              liveProgress.paused ? 'text-amber-600' : 'text-slate-800 animate-spin'
            }`}
          />
          <div className="min-w-0">
            <div className="font-semibold text-slate-900 truncate">
              {getAutoTriggerLabel(liveProgress.trigger)} · {liveProgress.currentIndex}/{liveProgress.totalCount} DN
            </div>
            <div className="text-[11px] text-slate-500 truncate">
              {liveProgress.currentCompanyName}
              {liveProgress.currentCompanyMst ? ` · ${liveProgress.currentCompanyMst}` : ''}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => navigate({ view: 'tax-invoices', tab: 'BATCH_GDT' })}
          className="inline-flex items-center gap-0.5 text-[11px] font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0"
          title="Mở trang Lịch tự động & Nhật ký"
        >
          Xem
          <ArrowUpRight className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="space-y-1">
        <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
          <div
            className={`h-full transition-all duration-200 ${
              liveProgress.paused ? 'bg-amber-500' : 'bg-slate-900'
            }`}
            style={{ width: `${Math.max(4, liveProgress.overallPercent)}%` }}
          />
        </div>
        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
          <span className="truncate">{liveProgress.paused ? 'Đang tạm dừng giữa các doanh nghiệp' : liveProgress.stageLabel}</span>
          <span className="font-mono tabular-nums font-medium text-slate-900 shrink-0">
            {liveProgress.overallPercent}%
          </span>
        </div>
        <div className="text-[11px] text-slate-400 flex items-center gap-1.5 flex-wrap font-mono tabular-nums">
          <span>{liveProgress.fetchedInvoices} HĐ</span>
          <span aria-hidden="true">·</span>
          <span>Xong {liveProgress.succeededCount}</span>
          {liveProgress.failedCount > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-red-600">Lỗi {liveProgress.failedCount}</span>
            </>
          )}
          {liveProgress.queuedRetryCount > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-amber-700">Chờ thử lại {liveProgress.queuedRetryCount}</span>
            </>
          )}
        </div>
      </div>

      <div className="flex items-center justify-end gap-1.5 pt-1 border-t border-slate-100">
        {liveProgress.paused ? (
          <button
            type="button"
            onClick={resumeAutoRun}
            className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-slate-300 bg-white text-slate-800 font-medium hover:bg-slate-50 whitespace-nowrap"
          >
            <Play className="w-3 h-3" />
            Tiếp tục
          </button>
        ) : (
          <button
            type="button"
            onClick={pauseAutoRun}
            className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-slate-200 bg-white text-slate-700 font-medium hover:bg-slate-50 whitespace-nowrap"
          >
            <Pause className="w-3 h-3" />
            Tạm dừng
          </button>
        )}
        <button
          type="button"
          disabled={liveProgress.aborting}
          onClick={stopAutoRun}
          className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-red-200 bg-white text-red-700 font-medium hover:bg-red-50 disabled:opacity-50 whitespace-nowrap"
        >
          <Square className="w-3 h-3" />
          {liveProgress.aborting ? 'Đang dừng...' : 'Dừng an toàn'}
        </button>
      </div>
    </div>
  );
};
