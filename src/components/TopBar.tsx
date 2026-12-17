import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpFromLine,
  BookOpen,
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  Crown,
  Database,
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
    appMode,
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

  const [showGuide, setShowGuide] = useState(false);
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
    <>
      <header className="h-14 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-4 sticky top-0 z-20">
        <div className="flex items-center gap-2 text-sm min-w-0">
          <span className="text-slate-400 truncate max-w-[200px]">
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

          {/* Local IndexedDB Storage Manager button */}
          <button
            type="button"
            disabled={isLocked}
            onClick={openLocalStorageModal}
            title="Quản lý kho lưu trữ cục bộ IndexedDB, file hóa đơn gốc & dữ liệu mẫu"
            className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-md hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {appMode === 'LOCAL_ALL' ? (
              <Database className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <HardDrive className="w-3.5 h-3.5 text-slate-600" />
            )}
            <span className="hidden xl:inline">
              {appMode === 'LOCAL_ALL' ? 'Lưu tại máy' : 'Kho file máy'}
            </span>
            {localBreakdown.fileCount > 0 && (
              <span className="num text-[11px] font-semibold text-slate-600">
                ({localBreakdown.fileCount})
              </span>
            )}
          </button>

          {/* Admin Dashboard Button — strictly visible ONLY when userRole === 'admin' */}
          {userRole === 'admin' && (
            <button
              type="button"
              disabled={isLocked}
              onClick={openAdminModal}
              title="Quản trị Hệ thống Luồng 2: Cấp quyền email, đo dung lượng và quản lý dữ liệu Cloud"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded-md hover:bg-amber-100 transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Shield className="w-3.5 h-3.5 text-amber-600" />
              Quản trị Hệ thống
            </button>
          )}

          {/* Dual-Mode Online Account Control */}
          <div className="relative" ref={cloudMenuRef}>
            {!authReady ? (
              <div className="inline-flex items-center gap-1.5 px-3 py-2 text-xs text-slate-400 bg-slate-50 border border-slate-200 rounded-md">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ...
              </div>
            ) : pendingVerificationUser ? (
              <button
                type="button"
                disabled={isLocked}
                onClick={openAuthModal}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded-md hover:bg-amber-100 whitespace-nowrap shrink-0"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                Xác thực Email
              </button>
            ) : !user ? (
              <button
                type="button"
                disabled={isLocked || authBusy}
                onClick={openAuthModal}
                title="Đăng nhập Online bằng Email được cấp phép (Luồng 2) — số liệu nhẹ đồng bộ Cloud, file gốc vẫn giữ 100% tại máy"
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-md hover:bg-indigo-100 transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <LogIn className="w-3.5 h-3.5" />
                Đăng nhập Online (Email)
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={isLocked}
                  onClick={() => setShowCloudMenu((v) => !v)}
                  title={`Online (Luồng 2): ${user.email || user.displayName || ''}`}
                  className={`inline-flex items-center gap-2 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed ${
                    syncStatus === 'error'
                      ? 'bg-red-50 border-red-200 text-red-800 hover:bg-red-100'
                      : 'bg-white border-indigo-200 text-slate-800 hover:bg-indigo-50/40'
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
                </button>

                {showCloudMenu && (
                  <div className="absolute right-0 mt-1.5 w-80 bg-white border border-slate-200 rounded-xl shadow-xl p-3.5 space-y-2.5 z-40 text-xs">
                    <div className="pb-2.5 border-b border-slate-100 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 truncate">
                          {user.displayName || 'Tài khoản Online'}
                        </span>
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-semibold shrink-0">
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
                          Cloud: <strong className="num text-slate-700">{cloudUsage?.entityCount ?? 0} ĐV</strong> ·{' '}
                          <strong className="num text-slate-700">{localBreakdown.fileCount} file máy</strong>
                        </span>
                        <span className="num text-slate-600">{formatShortSyncTime(lastSyncedAt)}</span>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <button
                        type="button"
                        disabled={isCloudBusy}
                        onClick={() => {
                          setShowCloudMenu(false);
                          void syncWorkspaceToActiveRepos({ silent: false });
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50"
                      >
                        <CloudUpload className="w-3.5 h-3.5 shrink-0" />
                        Đồng bộ số liệu nhẹ lên Cloud
                      </button>

                      <button
                        type="button"
                        disabled={isCloudBusy}
                        onClick={() => {
                          setShowCloudMenu(false);
                          void pullEntitiesFromCloud();
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left font-medium text-blue-800 bg-blue-50 border border-blue-200 hover:bg-blue-100 disabled:opacity-50"
                      >
                        <CloudDownload className="w-3.5 h-3.5 shrink-0" />
                        Tải danh sách đơn vị từ Cloud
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
                        className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 disabled:opacity-50"
                      >
                        <ArrowUpFromLine className="w-3.5 h-3.5 shrink-0" />
                        Chuyển dữ liệu Lưu tại máy lên tài khoản này
                      </button>

                      {userRole === 'admin' && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowCloudMenu(false);
                            openAdminModal();
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left font-semibold text-amber-900 bg-amber-50 border border-amber-200 hover:bg-amber-100"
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
