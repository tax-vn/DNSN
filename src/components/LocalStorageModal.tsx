import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowUpFromLine,
  Cloud,
  Database,
  Download,
  FileCode2,
  FileSpreadsheet,
  FileText,
  HardDrive,
  Image as ImageIcon,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useAuth } from '../contexts/AuthContext';
import { useStorage } from '../contexts/StorageContext';
import * as localSoKhoDb from '../db/indexedDb';
import { localFileService } from '../services/storage/local/localFileService';
import { LOCAL_GUEST_UID, LocalInvoiceFileRecord, LocalInvoiceFileType } from '../services/storage/types';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

const FILE_TYPE_META: Record<
  LocalInvoiceFileType,
  { label: string; color: string; icon: React.ComponentType<{ className?: string }> }
> = {
  xml: { label: 'XML', color: 'text-indigo-700 bg-indigo-50 border-indigo-200', icon: FileCode2 },
  pdf: { label: 'PDF', color: 'text-rose-700 bg-rose-50 border-rose-200', icon: FileText },
  zip: { label: 'ZIP', color: 'text-amber-700 bg-amber-50 border-amber-200', icon: Archive },
  xlsx: { label: 'Excel', color: 'text-emerald-700 bg-emerald-50 border-emerald-200', icon: FileSpreadsheet },
  csv: { label: 'CSV', color: 'text-teal-700 bg-teal-50 border-teal-200', icon: FileSpreadsheet },
  image: { label: 'Ảnh', color: 'text-sky-700 bg-sky-50 border-sky-200', icon: ImageIcon },
};

export const LocalStorageModal: React.FC = () => {
  const { user } = useAuth();
  const { exportJsonBackup, refreshDataset, notify } = useApp();
  const {
    appMode,
    activeOwnerUid,
    repos,
    localBreakdown,
    cloudUsage,
    isMigrating,
    localStorageModalOpen,
    closeLocalStorageModal,
    refreshLocalBreakdown,
    migrateGuestDataToCloud,
    seedSampleDemoData,
    openAuthModal,
  } = useStorage();

  const [files, setFiles] = useState<LocalInvoiceFileRecord[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | LocalInvoiceFileType>('ALL');
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [guestFileCount, setGuestFileCount] = useState(0);

  const loadFiles = useCallback(async () => {
    setLoadingFiles(true);
    try {
      const [list, guestSummary] = await Promise.all([
        localFileService.listFilesByOwner(activeOwnerUid),
        appMode === 'CLOUD_HYBRID'
          ? localFileService.getLocalStorageSummary(LOCAL_GUEST_UID)
          : Promise.resolve({ fileCount: 0, totalBytes: 0, lastReportedAt: '' }),
      ]);
      setFiles(list);
      setGuestFileCount(guestSummary.fileCount);
      await refreshLocalBreakdown();
    } finally {
      setLoadingFiles(false);
    }
  }, [activeOwnerUid, appMode, refreshLocalBreakdown]);

  useEffect(() => {
    if (localStorageModalOpen) {
      setConfirmClearAll(false);
      void loadFiles();
    }
  }, [loadFiles, localStorageModalOpen]);

  const filteredFiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return files.filter((f) => {
      if (typeFilter !== 'ALL' && f.fileType !== typeFilter) return false;
      if (!q) return true;
      return (
        f.fileName.toLowerCase().includes(q) ||
        f.invoiceKey.toLowerCase().includes(q) ||
        f.fileType.toLowerCase().includes(q)
      );
    });
  }, [files, search, typeFilter]);

  if (!localStorageModalOpen) return null;

  const handleDownloadFile = (record: LocalInvoiceFileRecord) => {
    try {
      const url = URL.createObjectURL(record.rawBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = record.fileName || `file.${record.fileType}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      notify('Không thể tải file từ kho IndexedDB.', 'error');
    }
  };

  const handleDeleteOne = async (fileId: string) => {
    const target = files.find((f) => f.id === fileId);
    const ok = await localFileService.deleteFile(activeOwnerUid, fileId);
    if (ok) {
      if (target && target.fileType === 'xml' && target.invoiceKey) {
        await localSoKhoDb.clearTaxInvoiceRawXmlByKey(target.invoiceKey);
        await refreshDataset();
      }
      setFiles((prev) => prev.filter((f) => f.id !== fileId));
      const bd = await refreshLocalBreakdown();
      if (repos.profileRepo.updateLocalSummary) {
        void repos.profileRepo
          .updateLocalSummary({
            fileCount: bd.fileCount,
            totalBytes: bd.totalBytes,
            lastReportedAt: bd.lastReportedAt,
          })
          .catch(() => {});
      }
      notify('Đã xóa vĩnh viễn file khỏi kho lưu trữ cục bộ.');
    }
  };

  const handleClearAll = async () => {
    const [removed, strippedXml] = await Promise.all([
      localFileService.clearOwnerFiles(activeOwnerUid),
      localSoKhoDb.clearAllTaxInvoiceRawXml(),
    ]);
    await refreshDataset();
    setConfirmClearAll(false);
    setFiles([]);
    const bd = await refreshLocalBreakdown();
    if (repos.profileRepo.updateLocalSummary) {
      void repos.profileRepo
        .updateLocalSummary({
          fileCount: bd.fileCount,
          totalBytes: bd.totalBytes,
          lastReportedAt: bd.lastReportedAt,
        })
        .catch(() => {});
    }
    notify(
      `Đã dọn sạch ${removed} file gốc${
        strippedXml > 0 ? ` & gỡ ${strippedXml} bản XML nhúng` : ''
      } khỏi trình duyệt (số liệu hóa đơn & hạch toán vẫn giữ nguyên).`
    );
  };

  const handleSeedDemo = async () => {
    setSeeding(true);
    try {
      await seedSampleDemoData();
      await loadFiles();
    } finally {
      setSeeding(false);
    }
  };

  const handleMigrateGuest = async () => {
    try {
      await migrateGuestDataToCloud();
      await loadFiles();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Không thể chuyển dữ liệu cục bộ.', 'error');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isMigrating && !seeding) closeLocalStorageModal();
      }}
    >
      <div className="w-full max-w-4xl rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[88vh]">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-6 py-4 border-b border-slate-200 bg-slate-50 shrink-0">
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center text-white shrink-0 ${
                appMode === 'CLOUD_HYBRID' ? 'bg-indigo-600' : 'bg-emerald-600'
              }`}
            >
              <HardDrive className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Kho lưu trữ cục bộ & Quản lý file gốc (IndexedDB)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {appMode === 'CLOUD_HYBRID'
                  ? `Luồng 2 (Online: ${user?.email}) — Cloud chỉ lưu cấu hình ĐV & TK tải hóa đơn; 100% file & chỉ mục HĐ giữ tại máy này`
                  : 'Luồng 1 (Lưu tại máy · LOCAL_GUEST) — 100% cấu hình, chỉ mục & file hóa đơn gốc lưu trực tiếp trên trình duyệt'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeLocalStorageModal}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5 overflow-y-auto flex-1">
          {/* Summary cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Chế độ đang dùng</span>
                {appMode === 'CLOUD_HYBRID' ? (
                  <Cloud className="w-4 h-4 text-indigo-600" />
                ) : (
                  <Database className="w-4 h-4 text-emerald-600" />
                )}
              </div>
              <div className="mt-1.5 text-sm font-bold text-slate-900">
                {appMode === 'CLOUD_HYBRID' ? 'Luồng 2 · Online (Cloud Hybrid)' : 'Luồng 1 · Lưu tại máy (Local)'}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 truncate">
                Phiên cô lập: <span className="font-mono">{activeOwnerUid}</span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Kho file hóa đơn gốc tại máy</span>
                <HardDrive className="w-4 h-4 text-slate-600" />
              </div>
              <div className="mt-1.5 text-sm font-bold text-slate-900 tabular-nums">
                {localBreakdown.fileCount.toLocaleString('vi-VN')} file · {formatBytes(localBreakdown.totalBytes)}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                Không gửi file lên Cloud — cô lập theo tài khoản
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Cấu hình ĐV &amp; TK Thuế (Cloud)</span>
                <Cloud className="w-4 h-4 text-sky-600" />
              </div>
              <div className="mt-1.5 text-sm font-bold text-slate-900 tabular-nums">
                {cloudUsage
                  ? `${cloudUsage.entityCount} ĐV (${formatBytes(cloudUsage.estimatedBytes)})`
                  : 'Tự động cập nhật khi làm việc'}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                {appMode === 'CLOUD_HYBRID'
                  ? 'Chỉ đồng bộ cấu hình DN & TK cổng Thuế (HĐ lưu 100% tại máy)'
                  : 'Chỉ lưu cục bộ trên trình duyệt này'}
              </div>
            </div>
          </div>

          {/* Stream 1 Incognito warning & Quick actions */}
          <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-900 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold">Khuyến nghị bảo vệ dữ liệu cục bộ trên trình duyệt</p>
              <p className="text-amber-800 leading-relaxed">
                Không sử dụng trình duyệt ở chế độ <strong>Ẩn danh (Incognito)</strong> hoặc xóa dữ liệu trang web khi chưa sao lưu. Khi đăng xuất ở Luồng 2, file gốc của bạn vẫn được giữ nguyên an toàn tại máy này và ẩn hoàn toàn khỏi người dùng khác.
              </p>
            </div>
          </div>

          {/* Action bar */}
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void exportJsonBackup('ALL')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
              Sao lưu toàn bộ ra file JSON
            </button>

            <button
              type="button"
              disabled={seeding}
              onClick={() => void handleSeedDemo()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-300 bg-emerald-50 text-emerald-800 text-xs font-semibold hover:bg-emerald-100 disabled:opacity-60"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {seeding ? 'Đang tạo dữ liệu mẫu...' : 'Tạo dữ liệu mẫu dùng thử'}
            </button>

            {appMode === 'LOCAL_ALL' ? (
              <button
                type="button"
                onClick={() => {
                  closeLocalStorageModal();
                  openAuthModal();
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-indigo-300 bg-indigo-50 text-indigo-700 text-xs font-semibold hover:bg-indigo-100"
              >
                <Cloud className="w-3.5 h-3.5" />
                Đăng nhập Online (Email) để đồng bộ cấu hình &amp; TK Thuế
              </button>
            ) : (
              <button
                type="button"
                disabled={isMigrating}
                onClick={() => void handleMigrateGuest()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-indigo-300 bg-indigo-50 text-indigo-700 text-xs font-semibold hover:bg-indigo-100 disabled:opacity-60"
                title="Sao chép dữ liệu từ Luồng 1 (Khách) sang tài khoản Online hiện tại"
              >
                <ArrowUpFromLine className="w-3.5 h-3.5" />
                {isMigrating
                  ? 'Đang chuyển dữ liệu...'
                  : `Chuyển dữ liệu cục bộ lên tài khoản Online${
                      guestFileCount > 0 ? ` (${guestFileCount} file gốc)` : ''
                    }`}
              </button>
            )}

            <button
              type="button"
              disabled={loadingFiles}
              onClick={() => void loadFiles()}
              className="ml-auto inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-600 text-xs font-medium hover:bg-slate-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingFiles ? 'animate-spin' : ''}`} />
              Làm mới
            </button>
          </div>

          {/* Breakdown chips by fileType */}
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
            {(Object.keys(FILE_TYPE_META) as LocalInvoiceFileType[]).map((ft) => {
              const meta = FILE_TYPE_META[ft];
              const stat = localBreakdown.byType[ft];
              const Icon = meta.icon;
              const active = typeFilter === ft;
              return (
                <button
                  key={ft}
                  type="button"
                  onClick={() => setTypeFilter(active ? 'ALL' : ft)}
                  className={`rounded-xl border px-2.5 py-2 text-left transition-all ${
                    active
                      ? 'border-indigo-500 ring-2 ring-indigo-200 bg-indigo-50/60'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-slate-700">{meta.label}</span>
                    <Icon className="w-3.5 h-3.5 text-slate-400" />
                  </div>
                  <div className="mt-1 text-xs font-bold text-slate-900 tabular-nums">{stat.count} file</div>
                  <div className="text-[10px] text-slate-500 tabular-nums">{formatBytes(stat.bytes)}</div>
                </button>
              );
            })}
          </div>

          {/* File list */}
          <div className="rounded-xl border border-slate-200 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-slate-50 border-b border-slate-200">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Tìm theo tên file hoặc mã hóa đơn..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {files.length > 0 && !confirmClearAll && (
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-rose-600 hover:bg-rose-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Dọn kho file gốc
                </button>
              )}

              {confirmClearAll && (
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-rose-700 font-medium">Xóa toàn bộ {files.length} file gốc tại máy?</span>
                  <button
                    type="button"
                    onClick={() => void handleClearAll()}
                    className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-semibold hover:bg-rose-700"
                  >
                    Xác nhận xóa
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearAll(false)}
                    className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-slate-700"
                  >
                    Hủy
                  </button>
                </div>
              )}
            </div>

            {filteredFiles.length === 0 ? (
              <div className="py-10 px-4 text-center text-xs text-slate-500">
                {loadingFiles
                  ? 'Đang đọc kho file IndexedDB...'
                  : 'Chưa có file hóa đơn gốc nào được lưu trong phiên này. Khi bạn tải hóa đơn XML từ cổng thuế hoặc nạp dữ liệu mẫu, file gốc sẽ tự động được lưu an toàn tại đây.'}
              </div>
            ) : (
              <div className="overflow-x-auto max-h-64 overflow-y-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 sticky top-0">
                    <tr>
                      <th className="text-left font-medium px-3.5 py-2">Tên file</th>
                      <th className="text-left font-medium px-3 py-2">Loại</th>
                      <th className="text-right font-medium px-3 py-2">Dung lượng</th>
                      <th className="text-left font-medium px-3 py-2">Lưu lúc</th>
                      <th className="text-right font-medium px-3.5 py-2">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredFiles.map((f) => {
                      const meta = FILE_TYPE_META[f.fileType] ?? FILE_TYPE_META.image;
                      return (
                        <tr key={f.id} className="hover:bg-slate-50">
                          <td className="px-3.5 py-2 font-medium text-slate-800 max-w-[260px] truncate" title={f.fileName}>
                            {f.fileName}
                          </td>
                          <td className="px-3 py-2">
                            <span className={`inline-flex px-2 py-0.5 rounded border text-[10px] font-semibold ${meta.color}`}>
                              {meta.label}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                            {formatBytes(f.fileSize)}
                          </td>
                          <td className="px-3 py-2 text-slate-500 tabular-nums whitespace-nowrap">
                            {f.storedAt ? new Date(f.storedAt).toLocaleString('vi-VN') : '—'}
                          </td>
                          <td className="px-3.5 py-2 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => handleDownloadFile(f)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-indigo-600 hover:bg-indigo-50 font-medium mr-1"
                              title="Tải file xuống máy"
                            >
                              <Download className="w-3.5 h-3.5" />
                              Tải
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteOne(f.id)}
                              className="inline-flex items-center p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                              title="Xóa file khỏi kho cục bộ"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
