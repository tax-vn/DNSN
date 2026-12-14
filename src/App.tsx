import React from 'react';
import { X } from 'lucide-react';
import { AppProvider, useApp } from './context/AppContext';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { DashboardView } from './views/DashboardView';
import { ImportView } from './views/ImportView';
import { VouchersView } from './views/VouchersView';
import { CatalogView } from './views/CatalogView';
import { WarehouseOpsView } from './views/WarehouseOpsView';
import { ReportsView } from './views/ReportsView';
import { SettingsView } from './views/SettingsView';
import { TaxInvoicesView } from './views/TaxInvoicesView';
import { ExitBackupModal, FirstRunModal } from './components/BackupModals';

const WorkspaceShell: React.FC = () => {
  const { loading, activeView, toasts, dismissToast } = useApp();

  return (
    <div className="min-h-screen flex bg-[var(--app-bg)] text-slate-900">
      <Sidebar />

      <div className="flex-1 min-w-0 flex flex-col">
        <TopBar />

        <main className="flex-1 p-6 max-w-[1440px] w-full mx-auto">
          {loading ? (
            <div className="bg-white border border-slate-200 rounded-lg p-12 text-center text-sm text-slate-500">
              Đang tải cơ sở dữ liệu kho cục bộ...
            </div>
          ) : (
            <>
              {activeView === 'dashboard' && <DashboardView />}
              {activeView === 'tax-invoices' && <TaxInvoicesView />}
              {activeView === 'import' && <ImportView />}
              {activeView === 'vouchers' && <VouchersView />}
              {activeView === 'catalog' && <CatalogView />}
              {activeView === 'operations' && <WarehouseOpsView />}
              {activeView === 'reports' && <ReportsView />}
              {activeView === 'settings' && <SettingsView />}
            </>
          )}
        </main>
      </div>

      {/* First-run restore & Exit session backup modals */}
      <FirstRunModal />
      <ExitBackupModal />

      {/* Toast stack */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-md">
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
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-lg p-6 space-y-3 shadow-sm">
            <h1 className="text-base font-semibold text-slate-900">
              Không thể hiển thị giao diện ứng dụng
            </h1>
            <p className="text-xs text-slate-600 leading-relaxed">
              Đã phát sinh lỗi trong quá trình khởi chạy trên trình duyệt:{' '}
              <span className="font-mono text-red-700">{this.state.message}</span>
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

export default function App() {
  return (
    <AppErrorBoundary>
      <AppProvider>
        <WorkspaceShell />
      </AppProvider>
    </AppErrorBoundary>
  );
}
