import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpFromLine,
  CheckCircle2,
  ChevronDown,
  Cloud,
  CloudDownload,
  CloudUpload,
  Crown,
  Download,
  FileSpreadsheet,
  FolderCheck,
  HardDrive,
  Loader2,
  LogIn,
  LogOut,
  Settings,
  Shield,
} from 'lucide-react';
import { AppView, useApp } from '../context/AppContext';
import { useAuth } from '../contexts/AuthContext';
import { useStorage } from '../contexts/StorageContext';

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

function formatShortSyncTime(iso: string | null): string {
  if (!iso) return 'Chưa đồng bộ';
  try {
    return new Date(iso).toLocaleString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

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
    notify,
  } = useApp();
  const { authReady, user, pendingVerificationUser, userRole, isPrimaryAdmin, authBusy, logout } = useAuth();
  const {
    syncStatus,
    lastSyncedAt,
    localBreakdown,
    cloudUsage,
    isMigrating,
    syncWorkspaceToActiveRepos,
    pullEntitiesFromCloud,
    migrateGuestDataToCloud,
    openAuthModal,
    openLocalStorageModal,
    openAdminModal,
  } = useStorage();

  const [showCloudMenu, setShowCloudMenu] = useState(false);
  const cloudMenuRef = useRef<HTMLDivElement | null>(null);
  const isLocked = Boolean(gdtDownloadLock?.active);

  const needsReconnect =
    Boolean(backupFolderName) && autoBackupEnabled && backupPermissionState === 'prompt';

  useEffect(() => {
    if (!showCloudMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (cloudMenuRef.current && !cloudMenuRef.current.contains(e.target as Node)) {
        setShowCloudMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showCloudMenu]);

  const isCloudBusy = syncStatus === 'syncing' || isMigrating;

  return (
    <header className="h-14 bg-white border-b border-slate-200/90 px-5 lg:px-6 flex items-center justify-between gap-4 sticky top-0 z-20">
      {/* Left: Crisp Breadcrumb */}
      <div className="flex items-center gap-2 text-sm min-w-0">
        <span className="text-slate-400 truncate max-w-[220px] hidden sm:inline">
          {dataset?.company.name ?? 'Quản Lý Doanh Nghiệp'}
        </span>
        <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
          /
        </span>
        <h1 className="text-[15px] font-semibold text-slate-900 whitespace-nowrap truncate">
          {VIEW_TITLES[activeView]}
        </h1>
      </div>

      {/* Right: Calm, disciplined action group */}
      <div className="flex items-center gap-2 shrink-0">
        {needsReconnect && !isLocked && (
          <button
            type="button"
            onClick={() => void reconnectBackupFolderPermission(true)}
            title={`Bật lại quyền ghi tự động vào thư mục "${backupFolderName}" cho phiên làm việc này`}
            className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-md hover:bg-amber-100 transition-colors whitespace-nowrap shrink-0"
          >
            <FolderCheck className="w-3.5 h-3.5 text-amber-700" />
            Bật Auto sao lưu ({backupFolderName})
          </button>
        )}

        <button
          type="button"
          disabled={isLocked}
          onClick={() => void exportJsonBackup('SINGLE')}
          title="Xuất file sao lưu JSON cho doanh nghiệp đang mở"
          className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 hover:border-slate-300 transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <Download className="w-3.5 h-3.5 text-slate-500" />
          <span className="hidden md:inline">Sao lưu JSON</span>
        </button>

        <button
          type="button"
          disabled={isLocked}
          onClick={() => navigate({ view: 'import' })}
          className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <FileSpreadsheet className="w-3.5 h-3.5" />
          Nhập bảng kê Excel
        </button>

        <span className="h-5 w-px bg-slate-200 mx-0.5 hidden sm:block" aria-hidden="true" />

        {/* Dual-Mode Online Account Control */}
        <div className="relative" ref={cloudMenuRef}>
          {!authReady ? (
            <div className="inline-flex items-center gap-1.5 h-8 px-3 text-xs text-slate-400 bg-slate-50 border border-slate-200 rounded-md">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ...
            </div>
          ) : pendingVerificationUser ? (
            <button
              type="button"
              disabled={isLocked}
              onClick={openAuthModal}
              className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-300 rounded-md hover:bg-amber-100 whitespace-nowrap shrink-0"
            >
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
              Xác thực Email
            </button>
          ) : !user ? (
            <button
              type="button"
              disabled={isLocked || authBusy}
              onClick={openAuthModal}
              title="Đăng nhập Online bằng Email được cấp phép (Luồng 2) — Cloud chỉ lưu cấu hình doanh nghiệp & TK tải hóa đơn; file & chỉ mục HĐ giữ 100% tại máy"
              className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 hover:border-slate-300 transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <LogIn className="w-3.5 h-3.5 text-indigo-600" />
              Đăng nhập Online
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={isLocked}
                onClick={() => setShowCloudMenu((v) => !v)}
                title={`Online (Luồng 2): ${user.email || user.displayName || ''}`}
                className={`inline-flex items-center gap-2 h-8 px-2.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed ${
                  syncStatus === 'error'
                    ? 'bg-red-50 border-red-200 text-red-800 hover:bg-red-100'
                    : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50 hover:border-slate-300'
                }`}
              >
                {user.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={user.displayName || 'Avatar'}
                    referrerPolicy="no-referrer"
                    className="w-5 h-5 rounded-full object-cover border border-slate-200"
                  />
                ) : (
                  <Cloud className="w-3.5 h-3.5 text-indigo-600" />
                )}
                <span className="max-w-[115px] truncate hidden sm:inline">
                  {isCloudBusy
                    ? 'Đang đồng bộ...'
                    : user.displayName?.split(' ').slice(-1)[0] || user.email?.split('@')[0] || 'Online'}
                </span>
                {isCloudBusy ? (
                  <Loader2 className="w-3.5 h-3.5 text-indigo-600 animate-spin shrink-0" />
                ) : syncStatus === 'error' ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                )}
                <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
              </button>

              {showCloudMenu && (
                <div className="absolute right-0 mt-1.5 w-80 bg-white border border-slate-200 rounded-xl shadow-lg p-3.5 space-y-2.5 z-40 text-xs">
                  <div className="pb-2.5 border-b border-slate-100 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 truncate">
                        {user.displayName || 'Tài khoản Online'}
                      </span>
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-semibold shrink-0">
                        {isPrimaryAdmin ? (
                          <>
                            <Crown className="w-3 h-3 text-amber-500" /> Primary Admin
                          </>
                        ) : userRole === 'admin' ? (
                          'Admin'
                        ) : (
                          'Thành viên'
                        )}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">{user.email}</div>
                    <div className="text-[11px] text-slate-500 pt-1 flex items-center justify-between">
                      <span>
                        Cloud: <strong className="num text-slate-700">{cloudUsage?.entityCount ?? 0} ĐV &amp; TK Thuế</strong> ·{' '}
                        <strong className="num text-slate-700">{localBreakdown.fileCount} file máy</strong>
                      </span>
                      <span className="num text-slate-500">{formatShortSyncTime(lastSyncedAt)}</span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <button
                      type="button"
                      disabled={isCloudBusy}
                      onClick={() => {
                        setShowCloudMenu(false);
                        void syncWorkspaceToActiveRepos({ silent: false });
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 transition-colors"
                    >
                      <CloudUpload className="w-3.5 h-3.5 shrink-0" />
                      Đồng bộ cấu hình ĐV &amp; TK Thuế lên Cloud
                    </button>

                    <button
                      type="button"
                      disabled={isCloudBusy}
                      onClick={() => {
                        setShowCloudMenu(false);
                        void pullEntitiesFromCloud();
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition-colors"
                    >
                      <CloudDownload className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                      Tải cấu hình ĐV &amp; TK Thuế từ Cloud
                    </button>

                    <button
                      type="button"
                      disabled={isCloudBusy}
                      onClick={() => {
                        setShowCloudMenu(false);
                        void migrateGuestDataToCloud().catch((err) =>
                          notify(err instanceof Error ? err.message : 'Lỗi chuyển dữ liệu cục bộ.', 'error')
                        );
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition-colors"
                    >
                      <ArrowUpFromLine className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                      Chuyển dữ liệu Lưu tại máy lên tài khoản này
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowCloudMenu(false);
                        openLocalStorageModal();
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left font-medium text-slate-700 hover:bg-slate-100 transition-colors"
                    >
                      <HardDrive className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                      Quản lý kho file gốc tại máy
                    </button>

                    {userRole === 'admin' && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowCloudMenu(false);
                          openAdminModal();
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left font-semibold text-amber-900 bg-amber-50/80 hover:bg-amber-100/80 transition-colors"
                      >
                        <Shield className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                        Mở Quản trị Hệ thống &amp; Đo dung lượng
                      </button>
                    )}
                  </div>

                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowCloudMenu(false);
                        navigate({ view: 'settings' });
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900"
                    >
                      <Settings className="w-3.5 h-3.5" />
                      Cài đặt
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowCloudMenu(false);
                        void logout();
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-red-600 hover:text-red-700"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Đăng xuất (Về Lưu tại máy)
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <button
          type="button"
          disabled={isLocked}
          onClick={openExitModal}
          title="Thoát phiên làm việc & Sao lưu dữ liệu an toàn"
          className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-medium text-slate-600 bg-transparent border border-transparent rounded-md hover:text-red-700 hover:bg-red-50 hover:border-red-200/80 transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">Thoát</span>
        </button>
      </div>
    </header>
  );
};
