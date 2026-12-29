import React, { Suspense, lazy, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, FolderOpen, HardDrive, Loader2, Lock, Square, X } from 'lucide-react';
import { AppProvider, GdtPipelineStage, useApp } from './context/AppContext';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { StorageProvider, useStorage } from './contexts/StorageContext';
import { LOCAL_GUEST_UID } from './services/storage/types';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { OfflineIndicator } from './components/PWAInstallButton';
import { GdtAutoRunWidget, GdtPendingExportBanner } from './components/GdtAutoScheduleBanners';
import { GdtAutoScheduleProvider } from './contexts/GdtAutoScheduleContext';
import { DashboardView } from './views/DashboardView';
import { ExitBackupModal, FirstRunModal } from './components/BackupModals';

const AuthModal = lazy(() =>
  import('./components/AuthModal').then((m) => ({ default: m.AuthModal }))
);
const LocalStorageModal = lazy(() =>
  import('./components/LocalStorageModal').then((m) => ({ default: m.LocalStorageModal }))
);
const AdminDashboardModal = lazy(() =>
  import('./components/AdminDashboardModal').then((m) => ({ default: m.AdminDashboardModal }))
);
const ImportView = lazy(() =>
  import('./views/ImportView').then((m) => ({ default: m.ImportView }))
);
const VouchersView = lazy(() =>
  import('./views/VouchersView').then((m) => ({ default: m.VouchersView }))
);
const CatalogView = lazy(() =>
  import('./views/CatalogView').then((m) => ({ default: m.CatalogView }))
);
const WarehouseOpsView = lazy(() =>
  import('./views/WarehouseOpsView').then((m) => ({ default: m.WarehouseOpsView }))
);
const ReportsView = lazy(() =>
  import('./views/ReportsView').then((m) => ({ default: m.ReportsView }))
);
const SettingsView = lazy(() =>
  import('./views/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const TaxInvoicesView = lazy(() =>
  import('./views/TaxInvoicesView').then((m) => ({ default: m.TaxInvoicesView }))
);
const PayrollView = lazy(() =>
  import('./views/PayrollView').then((m) => ({ default: m.PayrollView }))
);

const ViewLoadingFallback: React.FC = () => (
  <div className="bg-white border border-slate-200 rounded-lg p-10 flex items-center justify-center gap-2 text-xs text-slate-500">
    <Loader2 className="w-4 h-4 animate-spin text-slate-400" />
    <span>Đang tải phân hệ...</span>
  </div>
);

const GDT_PIPELINE_STEPS: { stage: GdtPipelineStage; label: string }[] = [
  { stage: 'LIST', label: 'Tải danh sách hóa đơn Mua vào & Bán ra từ cổng GDT' },
  { stage: 'DETAILS', label: 'Tải chi tiết từng dòng hàng hóa / dịch vụ của hóa đơn' },
  { stage: 'XML', label: 'Tải toàn bộ file XML gốc từ cổng Tổng cục Thuế' },
  { stage: 'EXCEL', label: 'Tải bảng kê Excel gốc GDT & tạo bảng kê Excel chi tiết' },
  { stage: 'PDF_A4', label: 'Tự động xuất PDF A4 (Chữ ký số) & lưu vào thư mục lưu trữ' },
];

const STAGE_ORDER: Record<GdtPipelineStage, number> = {
  LIST: 0,
  DETAILS: 1,
  XML: 2,
  EXCEL: 3,
  PDF_A4: 4,
  ARCHIVE: 4,
};

const GdtDownloadLockOverlay: React.FC = () => {
  const { gdtDownloadLock, triggerGdtAbort } = useApp();
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (!gdtDownloadLock?.active) {
      setElapsedSec(0);
      return;
    }
    const update = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - gdtDownloadLock.startedAtMs) / 1000)));
    };
    update();
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [gdtDownloadLock?.active, gdtDownloadLock?.startedAtMs]);

  if (!gdtDownloadLock?.active) return null;

  const currentIdx = STAGE_ORDER[gdtDownloadLock.stage] ?? 0;
  const mins = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
  const secs = String(elapsedSec % 60).padStart(2, '0');

  return (
    <div
      className="fixed inset-0 z-[60] bg-slate-950/75 backdrop-blur-[2px] flex items-center justify-center p-4 select-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gdt-lock-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl max-w-xl w-full shadow-2xl overflow-hidden">
        {/* High-Visibility Do-Not-Exit Warning Header */}
        <div className="px-5 py-4 bg-red-600 text-white flex items-start gap-3">
          <AlertTriangle className="w-6 h-6 shrink-0 mt-0.5" />
          <div className="space-y-1 min-w-0">
            <h2 id="gdt-lock-title" className="text-sm font-bold tracking-tight">
              CẢNH BÁO: HỆ THỐNG ĐANG TẢI HÓA ĐƠN TỪ TỔNG CỤC THUẾ
            </h2>
            <p className="text-xs text-red-50 leading-relaxed">
              Vui lòng <strong>KHÔNG thoát trang</strong>, <strong>KHÔNG tải lại (F5)</strong>,{' '}
              <strong>KHÔNG tắt ứng dụng</strong> và <strong>KHÔNG chuyển sang các tab khác</strong> cho đến khi quá
              trình tải và lưu hồ sơ hoàn tất.
            </p>
          </div>
        </div>

        {/* Live Progress Content */}
        <div className="p-5 space-y-4 text-xs">
          {/* Active Stage Banner & Elapsed Time */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 font-semibold text-slate-900 min-w-0">
              <Loader2 className="w-4 h-4 text-blue-600 animate-spin shrink-0" />
              <span className="truncate">{gdtDownloadLock.stageLabel}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0 text-[11px] text-slate-500 num">
              <span>{gdtDownloadLock.fetchedInvoices} HĐ</span>
              <span aria-hidden="true">·</span>
              <span>
                {mins}:{secs}
              </span>
            </div>
          </div>

          {/* Progress Bar */}
          <div className="space-y-1.5">
            <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden border border-slate-200/70">
              <div
                className="h-full bg-blue-600 transition-all duration-200"
                style={{ width: `${Math.min(100, Math.max(4, gdtDownloadLock.percent))}%` }}
              />
            </div>
            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
              <span className="truncate">{gdtDownloadLock.detailText}</span>
              <span className="num font-semibold text-slate-900 shrink-0">
                {gdtDownloadLock.totalCount > 0
                  ? `${gdtDownloadLock.currentCount}/${gdtDownloadLock.totalCount} (${gdtDownloadLock.percent}%)`
                  : `${gdtDownloadLock.percent}%`}
              </span>
            </div>
          </div>

          {/* Optional Rate-Limit / Retry Status Note */}
          {gdtDownloadLock.statusNote && (
            <div className="px-3 py-2 rounded-lg border border-amber-200 bg-amber-50 text-[11px] text-amber-900 flex items-start gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
              <span className="leading-relaxed">{gdtDownloadLock.statusNote}</span>
            </div>
          )}

          {/* 5-Stage Automatic Pipeline Checklist */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2">
            <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-slate-400" />
              Quy trình tải &amp; lưu trữ tự động (đang khóa chuyển tab)
            </div>
            <ul className="space-y-1.5">
              {GDT_PIPELINE_STEPS.map((step, idx) => {
                const isDone = idx < currentIdx;
                const isCurrent = idx === currentIdx;
                return (
                  <li
                    key={step.stage}
                    className={`flex items-center gap-2 text-xs ${
                      isDone
                        ? 'text-emerald-700 font-medium'
                        : isCurrent
                        ? 'text-blue-900 font-semibold'
                        : 'text-slate-400'
                    }`}
                  >
                    {isDone ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : isCurrent ? (
                      <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin shrink-0" />
                    ) : (
                      <span className="w-3.5 h-3.5 rounded-full border border-slate-300 inline-block shrink-0" />
                    )}
                    <span>{step.label}</span>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Destination Folder Info */}
          <div className="px-3 py-2 rounded-lg border border-slate-200 bg-white flex items-center gap-2 text-[11px] text-slate-600">
            <FolderOpen className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span className="truncate">
              Nơi lưu trữ: <strong className="num text-slate-900">{gdtDownloadLock.destinationLabel}</strong>
            </span>
          </div>
        </div>

        {/* Footer with Safe Abort */}
        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
          <span className="text-[11px] text-slate-500">
            Các hóa đơn đã tải trước đó được lưu an toàn tự động.
          </span>
          <button
            type="button"
            disabled={gdtDownloadLock.aborting}
            onClick={triggerGdtAbort}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-300 rounded-md hover:bg-red-50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Square className="w-3 h-3" />
            {gdtDownloadLock.aborting ? 'Đang dừng & lưu...' : 'Dừng tải (Lưu phần đã tải)'}
          </button>
        </div>
      </div>
    </div>
  );
};

const WorkspaceShell: React.FC = () => {
  const { loading, activeView, toasts, dismissToast, exportJsonBackup } = useApp();
  const {
    userRole,
    showBackupReminder,
    backupReminderReason,
    dismissBackupReminder,
    openLocalStorageModal,
    authModalOpen,
    localStorageModalOpen,
    adminModalOpen,
  } = useStorage();

  return (
    <div className="min-h-screen flex bg-[var(--app-bg)] text-slate-900">
      <Sidebar />

      <div className="flex-1 min-w-0 flex flex-col">
        <TopBar />

        <main className="flex-1 p-3.5 lg:p-4 w-full">
          <GdtPendingExportBanner />
          {showBackupReminder && (
            <div className="mb-3 rounded-lg border border-amber-200/90 bg-amber-50/80 px-3.5 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-amber-900">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span className="leading-relaxed">{backupReminderReason}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void exportJsonBackup('ALL')}
                  className="h-7 px-3 rounded-md bg-amber-700 text-white font-medium hover:bg-amber-800 transition-colors"
                >
                  Sao lưu JSON ngay
                </button>
                <button
                  type="button"
                  onClick={openLocalStorageModal}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-amber-300 bg-white text-amber-900 font-medium hover:bg-amber-100/70 transition-colors"
                >
                  <HardDrive className="w-3.5 h-3.5" />
                  Kho máy
                </button>
                <button
                  type="button"
                  onClick={dismissBackupReminder}
                  className="p-1 rounded-md text-amber-700 hover:bg-amber-200/60"
                  title="Tạm ẩn hôm nay"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {loading ? (
            <div className="bg-white border border-slate-200 rounded-lg p-12 text-center text-sm text-slate-500">
              Đang tải cơ sở dữ liệu kho cục bộ...
            </div>
          ) : (
            <Suspense fallback={<ViewLoadingFallback />}>
              {activeView === 'dashboard' && <DashboardView />}
              {activeView === 'tax-invoices' && <TaxInvoicesView />}
              {activeView === 'import' && <ImportView />}
              {activeView === 'vouchers' && <VouchersView />}
              {activeView === 'catalog' && <CatalogView />}
              {activeView === 'operations' && <WarehouseOpsView />}
              {activeView === 'reports' && <ReportsView />}
              {activeView === 'payroll' && <PayrollView />}
              {activeView === 'settings' && <SettingsView />}
            </Suspense>
          )}
        </main>
      </div>

      {/* Blocking warning modal while downloading GDT invoices */}
      <GdtDownloadLockOverlay />

      {/* First-run restore & Exit session backup modals */}
      <FirstRunModal />
      <ExitBackupModal />

      {/* Dual-Mode Auth, Local Storage, and Admin Modals (lazy-loaded on demand) */}
      <Suspense fallback={null}>
        {authModalOpen && <AuthModal />}
        {localStorageModalOpen && <LocalStorageModal />}
        {userRole === 'admin' && adminModalOpen && <AdminDashboardModal />}
      </Suspense>

      {/* Non-intrusive PWA Offline Connectivity Banner */}
      <OfflineIndicator />

      {/* Non-blocking scheduled GDT auto-run progress & startup catch-up countdown */}
      <GdtAutoRunWidget />

      {/* Toast stack */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-[70] flex flex-col gap-2 max-w-md">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`px-4 py-3 rounded-lg border text-xs font-medium shadow-sm flex items-start justify-between gap-3 ${
                t.type === 'error'
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : t.type === 'info'
                  ? 'bg-slate-900 border-slate-800 text-white'
                  : 'bg-white border-emerald-200 text-emerald-900'
              }`}
            >
              <span className="leading-relaxed">{t.text}</span>
              <button
                type="button"
                onClick={() => dismissToast(t.id)}
                className="opacity-60 hover:opacity-100 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Lỗi không xác định' };
  }

  render() {
    if (this.state.hasError) {
      let displayMessage = this.state.message;
      let isFirestoreErr = false;
      try {
        const parsed = JSON.parse(this.state.message) as {
          error?: string;
          operationType?: string;
          path?: string;
        };
        if (parsed && parsed.operationType && parsed.error) {
          isFirestoreErr = true;
          displayMessage = `Thao tác Firebase (${parsed.operationType} · ${parsed.path || '/'}): ${parsed.error}`;
        }
      } catch {
        // plain error message
      }

      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-lg p-6 space-y-3 shadow-sm">
            <h1 className="text-base font-semibold text-slate-900">
              {isFirestoreErr
                ? 'Không thể hoàn tất thao tác đồng bộ đám mây'
                : 'Không thể hiển thị giao diện ứng dụng'}
            </h1>
            <p className="text-xs text-slate-600 leading-relaxed">
              {isFirestoreErr
                ? 'Hệ thống ghi nhận lỗi quyền truy cập hoặc kết nối Firestore: '
                : 'Đã phát sinh lỗi trong quá trình khởi chạy trên trình duyệt: '}
              <span className="font-mono text-red-700 break-words">{displayMessage}</span>
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800"
            >
              Tải lại trang
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const OwnerScopedApp: React.FC = () => {
  const { user } = useAuth();
  const ownerNamespace = user && user.emailVerified ? user.uid : LOCAL_GUEST_UID;

  return (
    <AppProvider ownerNamespace={ownerNamespace}>
      <GdtAutoScheduleProvider>
        <StorageProvider>
          <WorkspaceShell />
        </StorageProvider>
      </GdtAutoScheduleProvider>
    </AppProvider>
  );
};

export default function App() {
  return (
    <AppErrorBoundary>
      <AuthProvider>
        <OwnerScopedApp />
      </AuthProvider>
    </AppErrorBoundary>
  );
}
