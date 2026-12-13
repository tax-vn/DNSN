import { BackupPayload, BackupPreviewInfo } from '../types/inventory';

export const BACKUP_RETENTION_DAYS = 365;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const MANAGED_BACKUP_FILE_RE = /^(QuanLyDoanhNghiep|SoKhoViet)_.*\.json$/i;
const EMBEDDED_DATE_RE = /(\d{4})-(\d{2})-(\d{2})(?:_(\d{2})(\d{2})(\d{2}))?/;

export type FolderPermissionState = 'granted' | 'prompt' | 'denied' | 'unset' | 'unsupported';

export interface LocalFileHandle {
  kind: 'file';
  name: string;
  getFile: () => Promise<File>;
  createWritable: () => Promise<{
    write: (data: string | Blob | Uint8Array | ArrayBuffer) => Promise<void>;
    close: () => Promise<void>;
  }>;
}

export interface LocalDirectoryHandle {
  kind: 'directory';
  name: string;
  queryPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'prompt' | 'denied'>;
  requestPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'prompt' | 'denied'>;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<LocalFileHandle>;
  getDirectoryHandle?: (name: string, options?: { create?: boolean }) => Promise<LocalDirectoryHandle>;
  removeEntry: (name: string) => Promise<void>;
  entries: () => AsyncIterableIterator<[string, LocalFileHandle | LocalDirectoryHandle]>;
}

interface WindowWithFsApi extends Window {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: 'read' | 'readwrite';
    startIn?: 'desktop' | 'documents' | 'downloads';
  }) => Promise<LocalDirectoryHandle>;
}

export function isDirectoryPickerSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as WindowWithFsApi;
  if (typeof w.showDirectoryPicker !== 'function') return false;
  // Cross-origin iframes cannot invoke File System Access API
  try {
    if (window.self !== window.top) {
      // Accessing window.top.location throws in cross-origin iframe
      void window.top?.location.href;
    }
  } catch {
    return false;
  }
  return true;
}

export async function pickLocalBackupDirectory(mode: 'read' | 'readwrite' = 'readwrite'): Promise<LocalDirectoryHandle> {
  const w = window as WindowWithFsApi;
  if (typeof w.showDirectoryPicker !== 'function') {
    throw new Error('Trình duyệt hiện tại chưa hỗ trợ chọn thư mục cục bộ. Hãy dùng Chrome hoặc Microsoft Edge.');
  }
  return w.showDirectoryPicker({
    id: 'qldn-backup-folder',
    mode,
    startIn: 'documents',
  });
}

export async function checkDirectoryPermission(
  handle: LocalDirectoryHandle | null,
  requestIfNeeded = false
): Promise<FolderPermissionState> {
  if (!isDirectoryPickerSupported()) return 'unsupported';
  if (!handle) return 'unset';
  try {
    if (typeof handle.queryPermission === 'function') {
      const current = await handle.queryPermission({ mode: 'readwrite' });
      if (current === 'granted') return 'granted';
      if (requestIfNeeded && typeof handle.requestPermission === 'function') {
        const next = await handle.requestPermission({ mode: 'readwrite' });
        return next;
      }
      return current;
    }
    return 'granted';
  } catch {
    return 'prompt';
  }
}

export function formatBackupTimestampForFile(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const y = date.getFullYear();
  const m = pad(date.getMonth() + 1);
  const d = pad(date.getDate());
  const hh = pad(date.getHours());
  const mm = pad(date.getMinutes());
  const ss = pad(date.getSeconds());
  return `${y}-${m}-${d}_${hh}${mm}${ss}`;
}

export function createSessionBackupFileName(date = new Date()): string {
  return `QuanLyDoanhNghiep_Phien_${formatBackupTimestampForFile(date)}.json`;
}

function extractFileTimestampMs(fileName: string, fallbackLastModified: number): number {
  const match = fileName.match(EMBEDDED_DATE_RE);
  if (match) {
    const [, y, m, d, hh = '00', mm = '00', ss = '00'] = match;
    const parsed = new Date(
      Number(y),
      Number(m) - 1,
      Number(d),
      Number(hh),
      Number(mm),
      Number(ss)
    ).getTime();
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallbackLastModified;
}

export async function pruneExpiredBackupsInDirectory(
  handle: LocalDirectoryHandle,
  retentionDays = BACKUP_RETENTION_DAYS,
  protectFileName?: string
): Promise<string[]> {
  const cutoffMs = Date.now() - retentionDays * ONE_DAY_MS;
  const pruned: string[] = [];

  for await (const [name, entry] of handle.entries()) {
    if (entry.kind !== 'file') continue;
    if (protectFileName && name === protectFileName) continue;
    if (!MANAGED_BACKUP_FILE_RE.test(name)) continue;

    try {
      const file = await entry.getFile();
      const fileMs = extractFileTimestampMs(name, file.lastModified);
      if (fileMs < cutoffMs) {
        await handle.removeEntry(name);
        pruned.push(name);
      }
    } catch {
      // Skip files that cannot be read/deleted
    }
  }

  return pruned;
}

export async function writeBackupToDirectory(params: {
  handle: LocalDirectoryHandle;
  payload: BackupPayload;
  fileName: string;
  retentionDays?: number;
}): Promise<{ fileName: string; fileSizeBytes: number; prunedFiles: string[] }> {
  const { handle, payload, fileName, retentionDays = BACKUP_RETENTION_DAYS } = params;
  const jsonText = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonText], { type: 'application/json' });

  const fileHandle = await handle.getFileHandle(fileName, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(blob);
  await writable.close();

  const prunedFiles = await pruneExpiredBackupsInDirectory(handle, retentionDays, fileName);

  return {
    fileName,
    fileSizeBytes: blob.size,
    prunedFiles,
  };
}

export function sanitizeCompanyFolderName(companyMst: string, fallbackName?: string): string {
  const cleanMst = (companyMst || '').trim().replace(/[^A-Za-z0-9-]/g, '');
  if (cleanMst) return cleanMst;
  const cleanFallback = (fallbackName || '')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, '_')
    .slice(0, 48);
  return cleanFallback || 'DoanhNghiep';
}

export interface CompanyBackupFileInput {
  subFolder?: string; // e.g. 'XML_MuaVao', 'XML_BanRa', 'BangKe_Excel'
  fileName: string;
  data: string | Blob | Uint8Array | ArrayBuffer;
}

/**
 * Automatically creates `<BackupRoot>/<MST_DN>/<subFolder>/` inside the user's linked backup directory
 * and writes each file (XML invoices, detailed Bangke Excel workbooks, etc.).
 */
export async function writeCompanyFilesToBackupDirectory(params: {
  rootHandle: LocalDirectoryHandle;
  companyMst: string;
  companyName?: string;
  files: CompanyBackupFileInput[];
}): Promise<{
  companyFolderName: string;
  savedCount: number;
  failedCount: number;
  savedPaths: string[];
}> {
  const { rootHandle, companyMst, companyName, files } = params;
  if (typeof rootHandle.getDirectoryHandle !== 'function') {
    throw new Error('Trình duyệt hiện tại chưa hỗ trợ tạo thư mục con trong thư mục sao lưu.');
  }

  const companyFolderName = sanitizeCompanyFolderName(companyMst, companyName);
  const companyDir = await rootHandle.getDirectoryHandle(companyFolderName, { create: true });

  const subDirCache = new Map<string, LocalDirectoryHandle>();
  const getTargetDir = async (subFolder?: string): Promise<LocalDirectoryHandle> => {
    const cleanSub = (subFolder || '')
      .split('/')
      .map((s) => s.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, ''))
      .filter(Boolean);
    if (cleanSub.length === 0) return companyDir;

    const cacheKey = cleanSub.join('/');
    const cached = subDirCache.get(cacheKey);
    if (cached) return cached;

    let current = companyDir;
    for (const seg of cleanSub) {
      if (typeof current.getDirectoryHandle !== 'function') {
        throw new Error('Không thể tạo thư mục con trong thư mục sao lưu.');
      }
      current = await current.getDirectoryHandle(seg, { create: true });
    }
    subDirCache.set(cacheKey, current);
    return current;
  };

  let savedCount = 0;
  let failedCount = 0;
  const savedPaths: string[] = [];

  for (const item of files) {
    const safeFileName = item.fileName.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
    if (!safeFileName) {
      failedCount++;
      continue;
    }
    try {
      const targetDir = await getTargetDir(item.subFolder);
      const fileHandle = await targetDir.getFileHandle(safeFileName, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(item.data);
      await writable.close();
      savedCount++;
      savedPaths.push(
        item.subFolder
          ? `${companyFolderName}/${item.subFolder}/${safeFileName}`
          : `${companyFolderName}/${safeFileName}`
      );
    } catch {
      failedCount++;
    }
  }

  return { companyFolderName, savedCount, failedCount, savedPaths };
}

export function downloadBackupJsonFile(
  payload: BackupPayload,
  fileName: string
): { fileName: string; fileSizeBytes: number } {
  const jsonText = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonText], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return { fileName, fileSizeBytes: blob.size };
}

export async function listBackupFilesInDirectory(
  handle: LocalDirectoryHandle
): Promise<{ name: string; file: File; timestampMs: number }[]> {
  const results: { name: string; file: File; timestampMs: number }[] = [];
  for await (const [name, entry] of handle.entries()) {
    if (entry.kind !== 'file') continue;
    if (!name.toLowerCase().endsWith('.json')) continue;
    try {
      const file = await entry.getFile();
      const timestampMs = extractFileTimestampMs(name, file.lastModified);
      results.push({ name, file, timestampMs });
    } catch {
      // Ignore unreadable file
    }
  }
  return results.sort((a, b) => b.timestampMs - a.timestampMs);
}

export async function inspectBackupFile(file: File): Promise<{
  payload: BackupPayload;
  preview: BackupPreviewInfo;
}> {
  const text = await file.text();
  let parsed: BackupPayload;
  try {
    parsed = JSON.parse(text) as BackupPayload;
  } catch {
    throw new Error('File không phải định dạng JSON hợp lệ.');
  }

  if (
    !parsed ||
    (parsed.appName !== 'QuanLyDoanhNghiep' && parsed.appName !== 'SoKhoViet') ||
    !Array.isArray(parsed.datasets)
  ) {
    throw new Error('File sao lưu không đúng định dạng của Quản Lý Doanh Nghiệp (.json).');
  }

  const companyNames = parsed.datasets
    .map((d) => d.company?.name)
    .filter((n): n is string => Boolean(n));
  const invoiceCount = parsed.datasets.reduce((sum, d) => sum + (d.invoices?.length ?? 0), 0);

  return {
    payload: parsed,
    preview: {
      fileName: file.name,
      exportedAt: parsed.exportedAt || new Date(file.lastModified).toISOString(),
      scope: parsed.scope || 'ALL_COMPANIES',
      companyCount: parsed.datasets.length,
      companyNames,
      invoiceCount,
      fileSizeBytes: file.size,
    },
  };
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
