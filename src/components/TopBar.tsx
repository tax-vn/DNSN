import React, { useState } from 'react';
import { BookOpen, Download, FileSpreadsheet, FolderCheck, LogOut } from 'lucide-react';
import { AppView, useApp } from '../context/AppContext';
import { UserGuideModal } from './UserGuideModal';

const VIEW_TITLES: Record<AppView, string> = {
  dashboard: 'Tổng quan kho',
  'tax-invoices': 'Hóa đơn thuế (GDT)',
  import: 'Nhập bảng kê Excel',
  vouchers: 'Chứng từ & Theo dõi',
  catalog: 'Danh mục & Chuẩn hóa',
  operations: 'Nghiệp vụ kho & Khóa sổ',
  reports: 'Báo cáo & Xuất Excel',
  settings: 'Doanh nghiệp & Sao lưu',
};

export const TopBar: React.FC = () => {
  const {
    activeView,
    dataset,
    navigate,
    exportJsonBackup,
    openExitModal,
    backupFolderName,
    backupPermissionState,
    autoBackupEnabled,
    reconnectBackupFolderPermission,
    gdtDownloadLock,
  } = useApp();
  const [showGuide, setShowGuide] = useState(false);
  const isLocked = Boolean(gdtDownloadLock?.active);

  const needsReconnect =
    Boolean(backupFolderName) && autoBackupEnabled && backupPermissionState === 'prompt';

  return (
    <>
      <header className="h-14 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-6 sticky top-0 z-20">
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

        <div className="flex items-center gap-2 shrink-0">
          {needsReconnect && !isLocked && (
            <button
              type="button"
              onClick={() => void reconnectBackupFolderPermission(true)}
              title={`Bật lại quyền ghi tự động vào thư mục "${backupFolderName}" cho phiên làm việc này`}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-md hover:bg-amber-100 transition-colors whitespace-nowrap shrink-0"
            >
              <FolderCheck className="w-3.5 h-3.5 text-amber-700" />
              Bật Auto sao lưu ({backupFolderName})
            </button>
          )}
          <button
            type="button"
            disabled={isLocked}
            onClick={() => setShowGuide(true)}
            title="Xem tài liệu hướng dẫn sử dụng, tải file hướng dẫn hoặc in PDF A4"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <BookOpen className="w-3.5 h-3.5" />
            Hướng dẫn
          </button>
          <button
            type="button"
            disabled={isLocked}
            onClick={() => void exportJsonBackup('SINGLE')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Download className="w-3.5 h-3.5 text-slate-500" />
            Sao lưu JSON
          </button>
          <button
            type="button"
            disabled={isLocked}
            onClick={() => navigate({ view: 'import' })}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Nhập bảng kê Excel
          </button>
          <button
            type="button"
            disabled={isLocked}
            onClick={openExitModal}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <LogOut className="w-3.5 h-3.5" />
            Thoát &amp; Sao lưu
          </button>
        </div>
      </header>
      <UserGuideModal open={showGuide} onClose={() => setShowGuide(false)} />
    </>
  );
};
