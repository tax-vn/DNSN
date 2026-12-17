import Dexie, { Table } from 'dexie';
import {
  InvoiceIndexRecord,
  LocalInvoiceFileRecord,
  LocalProfileRecord,
  StorageEntityRecord,
  SummaryMetricRecord,
} from '../types';

/**
 * Unified Dual-Mode IndexedDB Database via Dexie.
 * - Stream 1 (LOCAL_ALL): stores all profiles, entities, summary metrics, invoice indexes AND raw invoice files under ownerUid = 'LOCAL_GUEST'.
 * - Stream 2 (CLOUD_HYBRID): stores 100% of raw invoice files locally in `localInvoiceFiles` isolated strictly by `ownerUid = user.uid`.
 */
export class DualModeLocalDatabase extends Dexie {
  localProfiles!: Table<LocalProfileRecord, string>;
  entities!: Table<StorageEntityRecord, string>;
  summaryMetrics!: Table<SummaryMetricRecord, string>;
  invoiceIndexes!: Table<InvoiceIndexRecord, string>;
  localInvoiceFiles!: Table<LocalInvoiceFileRecord, string>;

  constructor() {
    super('QuanLyDoanhNghiepDualDB');
    this.version(1).stores({
      localProfiles: 'ownerUid, displayName, phone, updatedAt',
      entities: 'id, ownerUid, [ownerUid+mst], mst, tenDonVi, diaChi, cheDoKeToan, nganhNghe, createdAt, updatedAt',
      summaryMetrics: 'id, ownerUid, [ownerUid+entityId+periodKey], entityId, periodKey, trangThaiKhoaKy, updatedAt',
      invoiceIndexes: 'id, ownerUid, [ownerUid+entityId], [ownerUid+invoiceKey], entityId, invoiceKey, loai, ngayLap, trangThai, updatedAt',
      localInvoiceFiles: 'id, ownerUid, [ownerUid+invoiceKey], [ownerUid+sha256Hash], entityId, invoiceKey, sha256Hash, fileName, fileType, fileSize, storedAt',
    });
  }
}

export const localDexieDb = new DualModeLocalDatabase();
