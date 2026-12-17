import { createId } from '../../../utils/normalize';
import {
  LocalFileRef,
  LocalInvoiceFileRecord,
  LocalInvoiceFileType,
  LocalStorageSummary,
} from '../types';
import { localDexieDb } from './localDb';

export interface LocalStorageBreakdown extends LocalStorageSummary {
  byType: Record<LocalInvoiceFileType, { count: number; bytes: number }>;
}

async function computeSha256Hex(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', buf);
    const bytes = new Uint8Array(digest);
    return Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback deterministic fingerprint if subtle crypto unavailable
  const bytes = new Uint8Array(buf);
  let h = 2166136261;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 16777619);
  }
  return `fnv_${bytes.length}_${(h >>> 0).toString(16).padStart(8, '0')}`;
}

export function inferLocalFileType(fileName: string, mimeType = ''): LocalInvoiceFileType {
  const lower = fileName.toLowerCase();
  const mime = mimeType.toLowerCase();
  if (lower.endsWith('.xml') || mime.includes('xml')) return 'xml';
  if (lower.endsWith('.pdf') || mime.includes('pdf')) return 'pdf';
  if (lower.endsWith('.zip') || mime.includes('zip')) return 'zip';
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || mime.includes('sheet') || mime.includes('excel')) {
    return 'xlsx';
  }
  if (lower.endsWith('.csv') || mime.includes('csv')) return 'csv';
  return 'image';
}

export const localFileService = {
  /**
   * Saves a raw invoice file (XML/PDF/ZIP/XLSX/CSV/Image) strictly under `ownerUid` in IndexedDB.
   * Deduplicates automatically per `[ownerUid+sha256Hash]` + `invoiceKey`.
   */
  async saveInvoiceFile(params: {
    ownerUid: string;
    entityId: string;
    invoiceKey: string;
    fileName: string;
    fileType?: LocalInvoiceFileType;
    rawBlob: Blob;
    parsedItems?: unknown[];
  }): Promise<{ record: LocalInvoiceFileRecord; ref: LocalFileRef }> {
    const fileType = params.fileType ?? inferLocalFileType(params.fileName, params.rawBlob.type);
    const sha256Hash = await computeSha256Hex(params.rawBlob);

    const existing = await localDexieDb.localInvoiceFiles
      .where('[ownerUid+sha256Hash]')
      .equals([params.ownerUid, sha256Hash])
      .filter((r) => r.invoiceKey === params.invoiceKey)
      .first();

    if (existing) {
      const ref: LocalFileRef = {
        fileName: existing.fileName,
        fileSize: existing.fileSize,
        fileType: existing.fileType,
        sha256Hash: existing.sha256Hash,
      };
      return { record: existing, ref };
    }

    const record: LocalInvoiceFileRecord = {
      id: createId('lfile'),
      ownerUid: params.ownerUid,
      entityId: params.entityId,
      invoiceKey: params.invoiceKey,
      sha256Hash,
      fileName: params.fileName.slice(0, 260),
      fileType,
      fileSize: params.rawBlob.size,
      rawBlob: params.rawBlob,
      ...(params.parsedItems ? { parsedItems: params.parsedItems } : {}),
      storedAt: new Date().toISOString(),
    };

    await localDexieDb.localInvoiceFiles.put(record);

    return {
      record,
      ref: {
        fileName: record.fileName,
        fileSize: record.fileSize,
        fileType: record.fileType,
        sha256Hash: record.sha256Hash,
      },
    };
  },

  async saveRawXmlString(params: {
    ownerUid: string;
    entityId: string;
    invoiceKey: string;
    fileName: string;
    rawXml: string;
    parsedItems?: unknown[];
  }): Promise<{ record: LocalInvoiceFileRecord; ref: LocalFileRef }> {
    const blob = new Blob([params.rawXml], { type: 'application/xml;charset=utf-8' });
    return this.saveInvoiceFile({
      ownerUid: params.ownerUid,
      entityId: params.entityId,
      invoiceKey: params.invoiceKey,
      fileName: params.fileName,
      fileType: 'xml',
      rawBlob: blob,
      parsedItems: params.parsedItems,
    });
  },

  async listFilesByOwner(ownerUid: string): Promise<LocalInvoiceFileRecord[]> {
    return localDexieDb.localInvoiceFiles.where('ownerUid').equals(ownerUid).reverse().sortBy('storedAt');
  },

  async getFilesByInvoiceKey(ownerUid: string, invoiceKey: string): Promise<LocalInvoiceFileRecord[]> {
    return localDexieDb.localInvoiceFiles
      .where('[ownerUid+invoiceKey]')
      .equals([ownerUid, invoiceKey])
      .toArray();
  },

  async deleteFile(ownerUid: string, fileId: string): Promise<boolean> {
    const existing = await localDexieDb.localInvoiceFiles.get(fileId);
    if (!existing || existing.ownerUid !== ownerUid) return false;
    await localDexieDb.localInvoiceFiles.delete(fileId);
    return true;
  },

  async clearOwnerFiles(ownerUid: string): Promise<number> {
    const keys = await localDexieDb.localInvoiceFiles
      .where('ownerUid')
      .equals(ownerUid)
      .primaryKeys();
    if (keys.length === 0) return 0;
    await localDexieDb.localInvoiceFiles.bulkDelete(keys);
    return keys.length;
  },

  /**
   * Returns ONLY 3 ultra-light fields safe to send to Cloud Firestore (no filenames or file contents).
   */
  async getLocalStorageSummary(ownerUid: string): Promise<LocalStorageSummary> {
    const files = await localDexieDb.localInvoiceFiles.where('ownerUid').equals(ownerUid).toArray();
    let totalBytes = 0;
    for (const f of files) {
      totalBytes += Number(f.fileSize || 0);
    }
    return {
      fileCount: files.length,
      totalBytes,
      lastReportedAt: new Date().toISOString(),
    };
  },

  async getLocalStorageBreakdown(ownerUid: string): Promise<LocalStorageBreakdown> {
    const files = await localDexieDb.localInvoiceFiles.where('ownerUid').equals(ownerUid).toArray();
    const byType: Record<LocalInvoiceFileType, { count: number; bytes: number }> = {
      xml: { count: 0, bytes: 0 },
      pdf: { count: 0, bytes: 0 },
      zip: { count: 0, bytes: 0 },
      xlsx: { count: 0, bytes: 0 },
      csv: { count: 0, bytes: 0 },
      image: { count: 0, bytes: 0 },
    };
    let totalBytes = 0;
    for (const f of files) {
      const sz = Number(f.fileSize || 0);
      totalBytes += sz;
      const bucket = byType[f.fileType] ?? byType.image;
      bucket.count += 1;
      bucket.bytes += sz;
    }
    return {
      fileCount: files.length,
      totalBytes,
      lastReportedAt: new Date().toISOString(),
      byType,
    };
  },

  /**
   * Copies local invoice files from one ownerUid (e.g. LOCAL_GUEST) to another (e.g. user.uid) during migration.
   * Never deletes source guest files unless explicitly requested.
   */
  async copyFilesBetweenOwners(fromOwnerUid: string, toOwnerUid: string): Promise<number> {
    if (fromOwnerUid === toOwnerUid) return 0;
    const sourceFiles = await localDexieDb.localInvoiceFiles
      .where('ownerUid')
      .equals(fromOwnerUid)
      .toArray();
    let copied = 0;
    for (const src of sourceFiles) {
      const dup = await localDexieDb.localInvoiceFiles
        .where('[ownerUid+sha256Hash]')
        .equals([toOwnerUid, src.sha256Hash])
        .filter((r) => r.invoiceKey === src.invoiceKey)
        .first();
      if (dup) continue;
      await localDexieDb.localInvoiceFiles.put({
        ...src,
        id: createId('lfile'),
        ownerUid: toOwnerUid,
      });
      copied += 1;
    }
    return copied;
  },
};
