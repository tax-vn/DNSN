import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  FolderOpen,
  HardDrive,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useAuth } from '../contexts/AuthContext';
import { BackupHistoryEntry, BackupPreviewInfo } from '../types/inventory';
import {
  formatFileSize,
  inspectBackupFile,
  listBackupFilesInDirectory,
  pickLocalBackupDirectory,
} from '../utils/localBackupManager';

function formatDateTimeVi(iso: string): string {
  try {
    return new Date(iso).toLocaleString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const FirstRunModal: React.FC = () => {
  const {
    showFirstRunModal,
    completeFirstRun,
    restoreJsonBackup,
    directoryPickerSupported,
    notify,
  } = useApp();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<BackupPreviewInfo | null>(null);
  const [folderFiles, setFolderFiles] = useState<{ name: string; file: File; timestampMs: number }[]>([]);
  const [scannedFolderName, setScannedFolderName] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);

  if (!showFirstRunModal) return null;

  const handleInspectFile = async (file: File | null) => {
    setErrorMsg(null);
    if (!file) return;
    try {
      const { preview: info } = await inspectBackupFile(file);
      setSelectedFile(file);
      setPreview(info);
    } catch (err) {
      setSelectedFile(null);
      setPreview(null);
      setErrorMsg((err as Error).message);
    }
  };

  const handlePickRestoreFolder = async () => {
    setErrorMsg(null);
    try {
      const dirHandle = await pickLocalBackupDirectory('read');
      const files = await listBackupFilesInDirectory(dirHandle);
      setScannedFolderName(dirHandle.name);
      setFolderFiles(files);
      if (files.length === 0) {
        setErrorMsg(`Không tìm thấy file sao lưu .json nào trong thư mục "${dirHandle.name}".`);
        setSelectedFile(null);
        setPreview(null);
      } else {
        await handleInspectFile(files[0].file);
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setErrorMsg((err as Error).message);
    }
  };

  const handleConfirmRestore = async () => {
    if (!selectedFile) return;
    setRestoring(true);
    setErrorMsg(null);
    try {
      await restoreJsonBackup(selectedFile, true);
    } catch (err) {
      const msg = (err as Error).message;
      setErrorMsg(msg);
      notify(`Lỗi phục hồi dữ liệu: ${msg}`, 'error');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-xl w-full shadow-xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-5 border-b border-slate-200 flex items-start gap-3.5">
          <img
            src="./favicon.svg"
            alt="Logo Quản Lý Doanh Nghiệp"
            className="w-10 h-10 rounded-lg shrink-0 shadow-xs"
          />
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-bold text-slate-900">
              Khởi tạo dữ liệu trên máy tính này
            </h2>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
              Toàn bộ sổ kho và chứng từ được lưu trực tiếp tại máy tính của bạn. Nếu bạn chuyển từ máy cũ sang
              máy mới, hãy chọn file hoặc thư mục sao lưu (<span className="num">.json</span>) để phục hồi ngay.
            </p>
          </div>
        </div>

        {/* Body */}
        <div className="p-6 space-y-4">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json"
            className="hidden"
            onChange={(e) => {
              void handleInspectFile(e.target.files?.[0] ?? null);
              e.target.value = '';
            }}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-3 p-3.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 hover:border-slate-400 text-left transition-colors"
            >
              <div className="w-9 h-9 rounded-md bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                <Upload className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900">Chọn file sao lưu (.json)</div>
                <div className="text-[11px] text-slate-500 mt-0.5">Chọn trực tiếp 1 bản sao lưu từ máy cũ</div>
              </div>
            </button>

            {directoryPickerSupported ? (
              <button
                type="button"
                onClick={() => void handlePickRestoreFolder()}
                className="flex items-center gap-3 p-3.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 hover:border-slate-400 text-left transition-colors"
              >
                <div className="w-9 h-9 rounded-md bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                  <FolderOpen className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900">Chọn thư mục sao lưu cũ</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">Tự lọc các bản sao lưu mới nhất trong thư mục</div>
                </div>
              </button>
            ) : (
              <div className="flex items-center gap-3 p-3.5 rounded-lg border border-slate-200 bg-slate-50 text-left">
                <div className="w-9 h-9 rounded-md bg-slate-200/70 text-slate-500 flex items-center justify-center shrink-0">
                  <HardDrive className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-700">Lưu cục bộ tại máy</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">Không đồng bộ lên máy chủ bên ngoài</div>
                </div>
              </div>
            )}
          </div>

          {/* Folder file list if user picked a folder */}
          {scannedFolderName && folderFiles.length > 0 && (
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-700 flex items-center justify-between">
                <span>
                  Thư mục: <span className="font-semibold text-slate-900">{scannedFolderName}</span>
                </span>
                <span className="text-slate-500 num">{folderFiles.length} file .json</span>
              </div>
              <div className="max-h-36 overflow-y-auto divide-y divide-slate-100">
                {folderFiles.slice(0, 12).map((item) => {
                  const active = selectedFile?.name === item.name;
                  return (
                    <button
                      key={item.name}
                      type="button"
                      onClick={() => void handleInspectFile(item.file)}
                      className={`w-full px-3.5 py-2 text-left text-xs flex items-center justify-between gap-3 transition-colors ${
                        active ? 'bg-blue-50 text-blue-900 font-medium' : 'hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <span className="truncate num">{item.name}</span>
                      <span className="text-[11px] text-slate-500 shrink-0 num">
                        {formatFileSize(item.file.size)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Error banner */}
          {errorMsg && (
            <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Valid backup file preview */}
          {preview && (
            <div className="p-4 rounded-lg border border-blue-200 bg-blue-50/50 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-blue-950 truncate num">{preview.fileName}</span>
                <span className="text-[11px] text-blue-700 num shrink-0">
                  {formatFileSize(preview.fileSizeBytes)}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-xs pt-1">
                <div>
                  <div className="text-[11px] text-slate-500">Ngày sao lưu</div>
                  <div className="font-medium text-slate-900 num mt-0.5">
                    {formatDateTimeVi(preview.exportedAt)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Hồ sơ DN</div>
                  <div className="font-medium text-slate-900 num mt-0.5">{preview.companyCount} doanh nghiệp</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Chứng từ</div>
                  <div className="font-medium text-slate-900 num mt-0.5">{preview.invoiceCount} hóa đơn</div>
                </div>
              </div>
              {preview.companyNames.length > 0 && (
                <div className="text-[11px] text-slate-600 pt-1 border-t border-blue-200/60 truncate">
                  Doanh nghiệp: {preview.companyNames.join(', ')}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={() => void completeFirstRun()}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
          >
            Bắt đầu mới (chưa có file sao lưu)
          </button>

          <button
            type="button"
            disabled={!selectedFile || restoring}
            onClick={() => void handleConfirmRestore()}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Upload className="w-3.5 h-3.5" />
            {restoring ? 'Đang phục hồi dữ liệu...' : 'Phục hồi dữ liệu ngay'}
          </button>
        </div>
      </div>
    </div>
  );
};

export const ExitBackupModal: React.FC = () => {
  const {
    showExitModal,
    closeExitModal,
    directoryPickerSupported,
    backupFolderName,
    backupPermissionState,
    autoBackupEnabled,
    hasUnsavedSessionChanges,
    lastSessionBackupAt,
    backupInProgress,
    backupHistory,
    selectBackupFolder,
    runSessionBackup,
    notify,
  } = useApp();
  const { user, logout, authBusy } = useAuth();

  const [completedEntry, setCompletedEntry] = useState<BackupHistoryEntry | null>(null);
  const [completedMode, setCompletedMode] = useState<'FOLDER' | 'DOWNLOAD' | null>(null);
  const [signedOutOnComplete, setSignedOutOnComplete] = useState(false);
  const [signOutOnExit, setSignOutOnExit] = useState(true);
  const [localError, setLocalError] = useState<string | null>(null);

  if (!showExitModal) return null;

  const handleClose = () => {
    setCompletedEntry(null);
    setCompletedMode(null);
    setSignedOutOnComplete(false);
    setLocalError(null);
    closeExitModal();
  };

  const finalizeOptionalLogout = async () => {
    if (user && signOutOnExit) {
      await logout();
      setSignedOutOnComplete(true);
    }
  };

  const handlePickFolderAndBackup = async () => {
    setLocalError(null);
    const ok = await selectBackupFolder(false);
    if (!ok) return;
    const res = await runSessionBackup('EXIT_SESSION', { allowDownloadFallback: false, silent: false });
    if (res.ok && res.entry) {
      await finalizeOptionalLogout();
      setCompletedEntry(res.entry);
      setCompletedMode(res.mode ?? 'FOLDER');
    } else if (res.error) {
      setLocalError(res.error);
    }
  };

  const handleRunSavedFolderBackup = async () => {
    setLocalError(null);
    const res = await runSessionBackup('EXIT_SESSION', { allowDownloadFallback: false, silent: false });
    if (res.ok && res.entry) {
      await finalizeOptionalLogout();
      setCompletedEntry(res.entry);
      setCompletedMode(res.mode ?? 'FOLDER');
    } else if (res.error) {
      setLocalError(res.error);
    }
  };

  const handleDownloadBackupAndExit = async () => {
    setLocalError(null);
    const res = await runSessionBackup('EXIT_SESSION', { allowDownloadFallback: true, silent: false });
    if (res.ok && res.entry) {
      await finalizeOptionalLogout();
      setCompletedEntry(res.entry);
      setCompletedMode(res.mode ?? 'DOWNLOAD');
    } else if (res.error) {
      setLocalError(res.error);
    }
  };

  const handleExitAndLogoutOnly = async () => {
    setLocalError(null);
    if (user) {
      await logout();
      notify('Đã đăng xuất tài khoản Online và chuyển về chế độ Lưu tại máy.', 'info');
    }
    handleClose();
  };

  const recentEntries = backupHistory.slice(0, 3);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full shadow-xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-md bg-slate-900 text-white flex items-center justify-center shrink-0">
              <LogOut className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Thoát phiên làm việc & Sao lưu</h2>
              <p className="text-[11px] text-slate-500">
                Tự động sao lưu mỗi phiên · Giữ bản sao lưu trong 1 năm (tự xóa file quá 365 ngày)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="p-1 text-slate-400 hover:text-slate-700 rounded"
            aria-label="Đóng"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {completedEntry ? (
            <div className="p-4 rounded-lg border border-emerald-200 bg-emerald-50 space-y-2.5">
              <div className="flex items-center gap-2 text-emerald-900 font-semibold text-sm">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Đã sao lưu phiên làm việc an toàn!</span>
              </div>
              <div className="text-xs text-emerald-900/90 space-y-1">
                <div>
                  File: <span className="num font-medium">{completedEntry.fileName}</span> (
                  <span className="num">{formatFileSize(completedEntry.fileSizeBytes)}</span>)
                </div>
                {completedEntry.folderName && (
                  <div>
                    Vị trí lưu: <span className="font-medium">{completedEntry.folderName}</span>
                  </div>
                )}
                {completedMode === 'FOLDER' && (
                  <div>
                    Tự động sao lưu cho các phiên sau đã sẵn sàng.
                    {completedEntry.prunedOldFilesCount > 0 ? (
                      <span className="font-medium text-emerald-800">
                        {' '}
                        Đã tự động xóa {completedEntry.prunedOldFilesCount} file sao lưu cũ quá 1 năm khỏi thư mục.
                      </span>
                    ) : (
                      <span> Không có file sao lưu nào quá 1 năm cần xóa.</span>
                    )}
                  </div>
                )}
              </div>
              <div className="pt-2 border-t border-emerald-200/80 text-xs text-emerald-800 space-y-1">
                {signedOutOnComplete && (
                  <div className="font-semibold text-emerald-900">
                    Đã đăng xuất tài khoản Online an toàn — trình duyệt sẽ không tự đăng nhập lại khi mở lại trang.
                  </div>
                )}
                <div>Bạn có thể đóng tab hoặc cửa sổ trình duyệt ngay bây giờ mà không lo mất dữ liệu.</div>
              </div>
            </div>
          ) : (
            <>
              {/* Folder configuration summary */}
              {backupFolderName ? (
                <div className="p-4 rounded-lg border border-slate-200 bg-slate-50 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                      <FolderOpen className="w-4 h-4 text-blue-700 shrink-0" />
                      <span>Thư mục sao lưu đã gắn: {backupFolderName}</span>
                    </div>
                    <span
                      className={`text-[11px] font-medium ${
                        backupPermissionState === 'granted' ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {backupPermissionState === 'granted' ? 'Sẵn sàng tự động' : 'Cần xác nhận ghi'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Hệ thống sẽ ghi bản sao lưu phiên này vào thư mục <span className="font-medium">{backupFolderName}</span>,
                    ghi nhật ký lịch sử và tự động xóa các file sao lưu cũ hơn 365 ngày trong thư mục.
                  </p>
                  {lastSessionBackupAt && !hasUnsavedSessionChanges && (
                    <div className="text-[11px] text-emerald-700 flex items-center gap-1.5 pt-1">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>
                        Phiên này đã được sao lưu gần nhất lúc {formatDateTimeVi(lastSessionBackupAt)} và chưa có
                        thay đổi mới.
                      </span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-4 rounded-lg border border-blue-200 bg-blue-50/50 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-blue-950">
                    <FolderOpen className="w-4 h-4 text-blue-700 shrink-0" />
                    <span>Chọn đường dẫn thư mục sao lưu cho phiên làm việc mới</span>
                  </div>
                  <p className="text-xs text-slate-700 leading-relaxed">
                    Đây là lần đầu bạn thoát ứng dụng trên máy này. Hãy chọn một thư mục trên ổ đĩa (ví dụ:{' '}
                    <span className="num">D:\SaoLuu_QuanLyDoanhNghiep</span>) — ứng dụng sẽ ghi nhớ đường dẫn để tự
                    động sao lưu các phiên sau và tự xóa các file cũ quá 1 năm.
                  </p>
                </div>
              )}

              {user && (
                <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={signOutOnExit}
                    onChange={(e) => setSignOutOnExit(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-slate-900"
                  />
                  <span>
                    Đăng xuất tài khoản Online (<strong className="text-slate-900">{user.email}</strong>) sau khi sao lưu
                    để hệ thống không tự động đăng nhập lại ở phiên sau.
                  </span>
                </label>
              )}

              {localError && (
                <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{localError}</span>
                </div>
              )}

              {/* Action buttons */}
              <div className="space-y-2.5">
                {directoryPickerSupported ? (
                  backupFolderName ? (
                    <div className="flex flex-col sm:flex-row gap-2.5">
                      <button
                        type="button"
                        disabled={backupInProgress}
                        onClick={() => void handleRunSavedFolderBackup()}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${backupInProgress ? 'animate-spin' : ''}`} />
                        {backupInProgress ? 'Đang sao lưu...' : 'Sao lưu vào thư mục & Hoàn tất thoát'}
                      </button>
                      <button
                        type="button"
                        disabled={backupInProgress}
                        onClick={() => void handlePickFolderAndBackup()}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                      >
                        <FolderOpen className="w-3.5 h-3.5 text-slate-500" />
                        Đổi thư mục
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-col sm:flex-row gap-2.5">
                      <button
                        type="button"
                        disabled={backupInProgress}
                        onClick={() => void handlePickFolderAndBackup()}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        {backupInProgress ? 'Đang sao lưu...' : 'Chọn thư mục sao lưu & Kích hoạt Auto'}
                      </button>
                      <button
                        type="button"
                        disabled={backupInProgress}
                        onClick={() => void handleDownloadBackupAndExit()}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                      >
                        <Download className="w-3.5 h-3.5 text-slate-500" />
                        Tải file .json
                      </button>
                    </div>
                  )
                ) : (
                  <div className="space-y-2">
                    <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md p-2.5">
                      Trình duyệt hiện tại chưa hỗ trợ ghi trực tiếp vào thư mục (hãy dùng Chrome hoặc Edge mở trực
                      tiếp trang để dùng tự động lưu vào thư mục và tự xóa file quá 1 năm). Bạn vẫn có thể tải file
                      sao lưu phiên ngay bên dưới.
                    </div>
                    <button
                      type="button"
                      disabled={backupInProgress}
                      onClick={() => void handleDownloadBackupAndExit()}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {backupInProgress ? 'Đang tạo file sao lưu...' : 'Tải file sao lưu phiên làm việc (.json)'}
                    </button>
                  </div>
                )}
              </div>
            </>
          )}

          {/* Compact recent history preview */}
          {recentEntries.length > 0 && (
            <div className="pt-3 border-t border-slate-200 space-y-2">
              <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  Lịch sử sao lưu gần nhất
                </span>
                <span>Auto: {autoBackupEnabled ? 'Bật (365 ngày)' : 'Tắt'}</span>
              </div>
              <div className="space-y-1.5">
                {recentEntries.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 text-[11px] text-slate-600 bg-slate-50 px-2.5 py-1.5 rounded border border-slate-100"
                  >
                    <span className="truncate num text-slate-800">{item.fileName}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      {item.prunedOldFilesCount > 0 && (
                        <span className="inline-flex items-center gap-0.5 text-amber-700" title="Đã tự xóa file quá 1 năm">
                          <Trash2 className="w-3 h-3" />
                          <span className="num">-{item.prunedOldFilesCount}</span>
                        </span>
                      )}
                      <span className="num text-slate-500">{formatDateTimeVi(item.timestamp)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
          <button
            type="button"
            disabled={backupInProgress || authBusy}
            onClick={handleClose}
            className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50"
          >
            {completedEntry ? 'Tiếp tục làm việc' : 'Quay lại ứng dụng'}
          </button>
          <div className="flex items-center gap-2">
            {!completedEntry && user && (
              <button
                type="button"
                disabled={backupInProgress || authBusy}
                onClick={() => void handleExitAndLogoutOnly()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 disabled:opacity-50"
              >
                <LogOut className="w-3.5 h-3.5" />
                {authBusy ? 'Đang đăng xuất...' : 'Thoát & Đăng xuất ngay'}
              </button>
            )}
            {completedEntry && (
              <button
                type="button"
                onClick={() => {
                  handleClose();
                  window.close();
                }}
                className="px-3.5 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-100 border border-emerald-200 rounded-md hover:bg-emerald-200/70"
              >
                Đóng cửa sổ
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
