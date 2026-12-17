import {
  IStorageRepositories,
  InvoiceIndexRecord,
  LOCAL_GUEST_UID,
  LocalProfileRecord,
  StorageEntityRecord,
  SummaryMetricRecord,
} from '../types';
import { localDexieDb } from './localDb';

/**
 * Stream 1 (LOCAL_ALL) Repositories: 100% local IndexedDB via Dexie.
 * Zero Firebase network calls; strictly scoped by ownerUid (defaults to 'LOCAL_GUEST').
 */
export function createLocalRepositories(ownerUid = LOCAL_GUEST_UID): IStorageRepositories {
  return {
    mode: 'LOCAL_ALL',
    ownerUid,

    profileRepo: {
      async getProfile(): Promise<LocalProfileRecord | null> {
        const row = await localDexieDb.localProfiles.get(ownerUid);
        return row ?? null;
      },
      async saveProfile(patch: Partial<LocalProfileRecord>): Promise<void> {
        const existing = await localDexieDb.localProfiles.get(ownerUid);
        const merged: LocalProfileRecord = {
          ownerUid,
          displayName: patch.displayName ?? existing?.displayName ?? 'Khách (Lưu tại máy)',
          phone: patch.phone ?? existing?.phone ?? '',
          defaultSettings: {
            ...(existing?.defaultSettings ?? {}),
            ...(patch.defaultSettings ?? {}),
          },
          updatedAt: new Date().toISOString(),
        };
        await localDexieDb.localProfiles.put(merged);
      },
    },

    entityRepo: {
      async listEntities(): Promise<StorageEntityRecord[]> {
        return localDexieDb.entities.where('ownerUid').equals(ownerUid).toArray();
      },
      async upsertEntity(entity: StorageEntityRecord): Promise<void> {
        await localDexieDb.entities.put({
          ...entity,
          ownerUid,
          updatedAt: new Date().toISOString(),
        });
      },
      async upsertEntitiesBatch(
        entities: StorageEntityRecord[],
        options?: { pruneMissing?: boolean }
      ): Promise<{ deletedCount: number }> {
        const pruneMissing = Boolean(options?.pruneMissing);
        const now = new Date().toISOString();
        if (entities.length > 0) {
          await localDexieDb.entities.bulkPut(
            entities.map((e) => ({
              ...e,
              ownerUid,
              updatedAt: e.updatedAt || now,
            }))
          );
        }
        let deletedCount = 0;
        if (pruneMissing) {
          const incomingIds = new Set(entities.map((e) => e.id));
          const existing = await localDexieDb.entities.where('ownerUid').equals(ownerUid).toArray();
          const staleIds = existing.filter((e) => !incomingIds.has(e.id)).map((e) => e.id);
          if (staleIds.length > 0) {
            await localDexieDb.entities.bulkDelete(staleIds);
            deletedCount = staleIds.length;
          }
        }
        return { deletedCount };
      },
      async deleteEntity(entityId: string): Promise<void> {
        const existing = await localDexieDb.entities.get(entityId);
        if (existing && existing.ownerUid === ownerUid) {
          await localDexieDb.entities.delete(entityId);
        }
      },
    },

    summaryRepo: {
      async listSummaries(entityId?: string): Promise<SummaryMetricRecord[]> {
        const all = await localDexieDb.summaryMetrics.where('ownerUid').equals(ownerUid).toArray();
        return entityId ? all.filter((m) => m.entityId === entityId) : all;
      },
      async upsertSummary(metric: SummaryMetricRecord): Promise<void> {
        await localDexieDb.summaryMetrics.put({
          ...metric,
          ownerUid,
          updatedAt: new Date().toISOString(),
        });
      },
      async upsertSummariesBatch(metrics: SummaryMetricRecord[]): Promise<void> {
        if (metrics.length === 0) return;
        const now = new Date().toISOString();
        await localDexieDb.summaryMetrics.bulkPut(
          metrics.map((m) => ({
            ...m,
            ownerUid,
            updatedAt: m.updatedAt || now,
          }))
        );
      },
      async deleteSummary(id: string): Promise<void> {
        const existing = await localDexieDb.summaryMetrics.get(id);
        if (existing && existing.ownerUid === ownerUid) {
          await localDexieDb.summaryMetrics.delete(id);
        }
      },
    },

    invoiceIndexRepo: {
      async listInvoiceIndexes(entityId?: string): Promise<InvoiceIndexRecord[]> {
        if (entityId) {
          return localDexieDb.invoiceIndexes
            .where('[ownerUid+entityId]')
            .equals([ownerUid, entityId])
            .toArray();
        }
        return localDexieDb.invoiceIndexes.where('ownerUid').equals(ownerUid).toArray();
      },
      async upsertInvoiceIndex(item: InvoiceIndexRecord): Promise<void> {
        await localDexieDb.invoiceIndexes.put({
          ...item,
          ownerUid,
          updatedAt: new Date().toISOString(),
        });
      },
      async upsertInvoiceIndexesBatch(items: InvoiceIndexRecord[]): Promise<void> {
        if (items.length === 0) return;
        const now = new Date().toISOString();
        await localDexieDb.invoiceIndexes.bulkPut(
          items.map((i) => ({
            ...i,
            ownerUid,
            updatedAt: i.updatedAt || now,
          }))
        );
      },
      async deleteInvoiceIndex(id: string): Promise<void> {
        const existing = await localDexieDb.invoiceIndexes.get(id);
        if (existing && existing.ownerUid === ownerUid) {
          await localDexieDb.invoiceIndexes.delete(id);
        }
      },
    },
  };
}
