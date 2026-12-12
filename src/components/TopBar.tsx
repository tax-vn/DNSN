import React from 'react';
import { Download, FileSpreadsheet } from 'lucide-react';
import { AppView, useApp } from '../context/AppContext';

const VIEW_TITLES: Record<AppView, string> = {
  dashboard: 'Tổng quan kho',
  import: 'Nhập bảng kê Excel',
  vouchers: 'Chứng từ & Theo dõi',
  catalog: 'Danh mục & Chuẩn hóa',
  operations: 'Nghiệp vụ kho & Khóa sổ',
  reports: 'Báo cáo & Xuất Excel',
  settings: 'Doanh nghiệp & Sao lưu',
};

export const TopBar: React.FC = () => {
  const { activeView, dataset, navigate, exportJsonBackup } = useApp();

  return (
    <header className="h-14 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-8 sticky top-0 z-20">
      <div className="flex items-center gap-2 text-sm min-w-0">
        <span className="text-slate-400 truncate max-w-[260px]">
          {dataset?.company.name ?? 'Quản Lý Doanh Nghiệp'}
        </span>
        <span className="text-slate-300" aria-hidden="true">
          /
        </span>
        <h1 className="font-semibold text-slate-900 whitespace-nowrap truncate">
          {VIEW_TITLES[activeView]}
        </h1>
      </div>

      <div className="flex items-center gap-2.5 shrink-0">
        <button
          type="button"
          onClick={() => void exportJsonBackup('SINGLE')}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5 text-slate-500" />
          Sao lưu JSON
        </button>
        <button
          type="button"
          onClick={() => navigate({ view: 'import' })}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
        >
          <FileSpreadsheet className="w-3.5 h-3.5" />
          Nhập bảng kê Excel
        </button>
      </div>
    </header>
  );
};
