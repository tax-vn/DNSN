import React, { Suspense, lazy, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Building2,
  ClipboardList,
  Database,
  FileSpreadsheet,
  HardDrive,
  Landmark,
  LayoutDashboard,
  Lock,
  Package,
  ReceiptText,
  Settings,
  Shield,
  WalletCards,
} from 'lucide-react';
import { AppView, useApp } from '../context/AppContext';
import { useAuth } from '../contexts/AuthContext';
import { useStorage } from '../contexts/StorageContext';
import { INDUSTRY_PRESETS } from '../utils/industryPresets';
import { PWAInstallButton } from './PWAInstallButton';

const UserGuideModal = lazy(() =>
  import('./UserGuideModal').then((m) => ({ default: m.UserGuideModal }))
);

const NAV_ITEMS: { id: AppView; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'dashboard', label: 'Tổng quan kho', icon: LayoutDashboard },
  { id: 'tax-invoices', label: 'Hóa đơn thuế (GDT)', icon: Landmark },
  { id: 'import', label: 'Nhập bảng kê Excel', icon: FileSpreadsheet },
  { id: 'vouchers', label: 'Chứng từ & Theo dõi', icon: ReceiptText },
  { id: 'catalog', label: 'Danh mục & Chuẩn hóa', icon: Package },
  { id: 'operations', label: 'Nghiệp vụ & Khóa sổ', icon: ClipboardList },
  { id: 'reports', label: 'Báo cáo & Xuất Excel', icon: BarChart3 },
  { id: 'payroll', label: 'Bảng lương & Chấm công', icon: WalletCards },
  { id: 'settings', label: 'Doanh nghiệp & Sao lưu', icon: Settings },
];

export const Sidebar: React.FC = () => {
  const {
    companies,
    activeCompanyId,
    dataset,
    activeView,
    navigate,
    switchCompany,
    ledger,
    uiAppearance,
    gdtDownloadLock,
  } = useApp();
  const { userRole } = useAuth();
  const { appMode, localBreakdown, openLocalStorageModal, openAdminModal } = useStorage();
  const [showGuide, setShowGuide] = useState(false);

  const isLocked = Boolean(gdtDownloadLock?.active);
  const activeCompany = dataset?.company;
  const industryPreset = activeCompany ? INDUSTRY_PRESETS[activeCompany.industryType] : null;
  const negativeCount = ledger.negativeAlerts.length;
  const brandTitle = uiAppearance.brandName?.trim() || 'Quản Lý Doanh Nghiệp';

  return (
    <>
      <aside className="w-fit min-w-[210px] max-w-[320px] shrink-0 bg-white border-r border-slate-200/90 flex flex-col h-screen sticky top-0 select-none">
        {/* Brand mark */}
        <div className="min-h-14 px-3.5 py-2 flex items-center gap-2 border-b border-slate-200/80 shrink-0">
          {uiAppearance.logoDataUrl ? (
            <img
              src={uiAppearance.logoDataUrl}
              alt={brandTitle}
              className="max-h-9 max-w-[220px] w-auto object-contain"
            />
          ) : (
            <>
              <img
                src={uiAppearance.iconDataUrl || './favicon.svg'}
                alt={`Biểu tượng ${brandTitle}`}
                className="w-7 h-7 rounded-lg shrink-0 object-cover ring-1 ring-slate-900/5"
              />
              <span className="text-[15px] font-bold tracking-tight text-slate-900 leading-snug whitespace-nowrap max-w-[250px] truncate">
                {brandTitle}
              </span>
            </>
          )}
        </div>

        {/* Multi-company & industry selector (w-0 min-w-full keeps long <option> names from inflating w-fit) */}
        <div className="w-0 min-w-full px-3.5 py-3 border-b border-slate-200/80 bg-slate-50/60 shrink-0">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 mb-1.5 whitespace-nowrap">
            <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span>Hồ sơ doanh nghiệp</span>
          </div>
          <select
            aria-label="Chọn hồ sơ doanh nghiệp"
            value={activeCompanyId}
            disabled={isLocked}
            onChange={(e) => void switchCompany(e.target.value)}
            className="w-full h-8 text-xs font-semibold text-slate-900 bg-white border border-slate-200 rounded-md px-2 focus:outline-none focus:ring-2 focus:ring-slate-900/10 focus:border-slate-400 truncate disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          {activeCompany && industryPreset && (
            <div className="mt-1.5 text-[11px] text-slate-500 flex items-center gap-1.5 truncate">
              <span className="truncate">{industryPreset.shortLabel}</span>
              <span aria-hidden="true" className="text-slate-300 shrink-0">
                ·
              </span>
              <span className="num shrink-0 text-slate-600">{activeCompany.mst || 'Chưa có MST'}</span>
            </div>
          )}
        </div>

        {/* Navigation (drives intrinsic sidebar width to fit menu labels cleanly on 1 line) */}
        <nav className="flex-1 px-2.5 py-3 overflow-y-auto overflow-x-hidden flex flex-col justify-between gap-4">
          <div className="space-y-0.5">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeView === item.id;
              const showAlertCount = item.id === 'operations' && negativeCount > 0;
              const disabledTab = isLocked && !isActive;
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={disabledTab}
                  title={disabledTab ? 'Đang tải hóa đơn từ Tổng cục Thuế — không thể chuyển tab' : undefined}
                  onClick={() => navigate({ view: item.id })}
                  className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-lg text-[13px] font-medium transition-colors text-left leading-snug whitespace-nowrap ${
                    isActive
                      ? 'bg-slate-900 text-white shadow-xs'
                      : disabledTab
                      ? 'text-slate-400 opacity-50 cursor-not-allowed'
                      : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : 'text-slate-400'}`} />
                    <span className="whitespace-nowrap">{item.label}</span>
                  </span>
                  {disabledTab ? (
                    <Lock className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                  ) : (
                    showAlertCount && (
                      <span
                        className={`num text-xs font-semibold shrink-0 ${
                          isActive ? 'text-red-300' : 'text-red-600'
                        }`}
                      >
                        {negativeCount}
                      </span>
                    )
                  )}
                </button>
              );
            })}
          </div>

          {/* System & Utilities group */}
          <div className="pt-3 border-t border-slate-100 space-y-0.5">
            <div className="px-2.5 pb-1 text-[11px] font-medium text-slate-400 whitespace-nowrap">
              Hệ thống &amp; Tài liệu
            </div>
            <button
              type="button"
              disabled={isLocked}
              onClick={openLocalStorageModal}
              title="Quản lý kho lưu trữ cục bộ IndexedDB, file hóa đơn gốc & dữ liệu mẫu"
              className="w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-lg text-[13px] font-medium text-slate-600 hover:bg-slate-100/80 hover:text-slate-900 transition-colors text-left leading-snug whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <span className="flex items-center gap-2.5">
                {appMode === 'LOCAL_ALL' ? (
                  <Database className="w-4 h-4 shrink-0 text-emerald-600" />
                ) : (
                  <HardDrive className="w-4 h-4 shrink-0 text-slate-400" />
                )}
                <span className="whitespace-nowrap">
                  {appMode === 'LOCAL_ALL' ? 'Kho lưu tại máy' : 'Kho file gốc máy'}
                </span>
              </span>
              {localBreakdown.fileCount > 0 && (
                <span className="num text-[11px] font-semibold text-slate-500 shrink-0">
                  {localBreakdown.fileCount}
                </span>
              )}
            </button>

            {userRole === 'admin' && (
              <button
                type="button"
                disabled={isLocked}
                onClick={openAdminModal}
                title="Quản trị Hệ thống Luồng 2: Cấp quyền email, đo dung lượng và quản lý dữ liệu Cloud"
                className="w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-lg text-[13px] font-medium text-slate-700 hover:bg-amber-50/80 hover:text-amber-900 transition-colors text-left leading-snug whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <span className="flex items-center gap-2.5">
                  <Shield className="w-4 h-4 shrink-0 text-amber-600" />
                  <span className="whitespace-nowrap">Quản trị Hệ thống</span>
                </span>
              </button>
            )}

            <button
              type="button"
              disabled={isLocked}
              onClick={() => setShowGuide(true)}
              title="Xem tài liệu hướng dẫn sử dụng, tải file hướng dẫn hoặc in PDF A4"
              className="w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-lg text-[13px] font-medium text-slate-600 hover:bg-slate-100/80 hover:text-slate-900 transition-colors text-left leading-snug whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <span className="flex items-center gap-2.5">
                <BookOpen className="w-4 h-4 shrink-0 text-slate-400" />
                <span className="whitespace-nowrap">Hướng dẫn sử dụng</span>
              </span>
            </button>

            <PWAInstallButton variant="sidebar" disabled={isLocked} />
          </div>
        </nav>

        {/* Quiet footer summary */}
        <div className="w-0 min-w-full px-3.5 py-3 border-t border-slate-200/80 bg-slate-50/40 text-xs text-slate-500 shrink-0">
          <div className="flex items-center justify-between gap-2 whitespace-nowrap">
            <span>Thuế GTGT</span>
            <span className="font-medium text-slate-700">
              {activeCompany?.vatMethod === 'DIRECT' ? 'Trực tiếp' : 'Khấu trừ'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 mt-1 whitespace-nowrap">
            <span>Giá vốn</span>
            <span className="font-medium text-slate-700">
              {activeCompany?.costingMethod === 'FIFO'
                ? 'FIFO'
                : activeCompany?.costingMethod === 'WEIGHTED_MOVING'
                ? 'BQ tức thời'
                : 'BQ cuối tháng'}
            </span>
          </div>
        </div>
      </aside>
      {showGuide && (
        <Suspense fallback={null}>
          <UserGuideModal open={showGuide} onClose={() => setShowGuide(false)} />
        </Suspense>
      )}
    </>
  );
};
