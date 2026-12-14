import React from 'react';
import {
  BarChart3,
  Building2,
  ClipboardList,
  FileSpreadsheet,
  Landmark,
  LayoutDashboard,
  Lock,
  Package,
  ReceiptText,
  Settings,
} from 'lucide-react';
import { AppView, useApp } from '../context/AppContext';
import { INDUSTRY_PRESETS } from '../utils/industryPresets';

const NAV_ITEMS: { id: AppView; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'dashboard', label: 'Tổng quan kho', icon: LayoutDashboard },
  { id: 'tax-invoices', label: 'Hóa đơn thuế (GDT)', icon: Landmark },
  { id: 'import', label: 'Nhập bảng kê Excel', icon: FileSpreadsheet },
  { id: 'vouchers', label: 'Chứng từ & Theo dõi', icon: ReceiptText },
  { id: 'catalog', label: 'Danh mục & Chuẩn hóa', icon: Package },
  { id: 'operations', label: 'Nghiệp vụ & Khóa sổ', icon: ClipboardList },
  { id: 'reports', label: 'Báo cáo & Xuất Excel', icon: BarChart3 },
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
  const isLocked = Boolean(gdtDownloadLock?.active);
  const activeCompany = dataset?.company;
  const industryPreset = activeCompany ? INDUSTRY_PRESETS[activeCompany.industryType] : null;
  const negativeCount = ledger.negativeAlerts.length;
  const brandTitle = uiAppearance.brandName?.trim() || 'Quản Lý Doanh Nghiệp';

  return (
    <aside className="w-64 shrink-0 bg-white border-r border-slate-200 flex flex-col h-screen sticky top-0 select-none">
      {/* Brand mark */}
      <div className="h-14 px-4 flex items-center gap-2.5 border-b border-slate-200">
        {uiAppearance.logoDataUrl ? (
          <img
            src={uiAppearance.logoDataUrl}
            alt={brandTitle}
            className="max-h-9 max-w-[200px] w-auto object-contain"
          />
        ) : (
          <>
            <img
              src={uiAppearance.iconDataUrl || './favicon.svg'}
              alt={`Biểu tượng ${brandTitle}`}
              className="w-7 h-7 rounded-md shrink-0 object-cover shadow-xs"
            />
            <span className="text-[15px] font-bold tracking-tight text-slate-900 whitespace-nowrap truncate">
              {brandTitle}
            </span>
          </>
        )}
      </div>

      {/* Multi-company & industry selector */}
      <div className="px-4 py-3.5 border-b border-slate-200 bg-slate-50/70">
        <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500 mb-1.5">
          <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span>Hồ sơ doanh nghiệp</span>
        </div>
        <select
          aria-label="Chọn hồ sơ doanh nghiệp"
          value={activeCompanyId}
          disabled={isLocked}
          onChange={(e) => void switchCompany(e.target.value)}
          className="w-full text-xs font-semibold text-slate-900 bg-white border border-slate-300 rounded-md px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 truncate disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        {activeCompany && industryPreset && (
          <div className="mt-2 text-xs text-slate-500 flex items-center gap-1.5 truncate">
            <span className="truncate">{industryPreset.shortLabel}</span>
            <span aria-hidden="true">·</span>
            <span className="num shrink-0">{activeCompany.mst || 'Chưa có MST'}</span>
          </div>
        )}
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-3 py-3 space-y-0.5 overflow-y-auto">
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
              className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-md text-sm font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-slate-900 text-white'
                  : disabledTab
                  ? 'text-slate-400 opacity-50 cursor-not-allowed'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : 'text-slate-400'}`} />
                <span className="truncate">{item.label}</span>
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
      </nav>

      {/* Quiet footer summary */}
      <div className="px-4 py-3 border-t border-slate-200 text-xs text-slate-500">
        <div className="flex items-center justify-between">
          <span>Thuế GTGT</span>
          <span className="font-medium text-slate-700">
            {activeCompany?.vatMethod === 'DIRECT' ? 'Trực tiếp' : 'Khấu trừ'}
          </span>
        </div>
        <div className="flex items-center justify-between mt-1">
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
  );
};
