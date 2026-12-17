import {
  collection,
  deleteDoc,
  doc,
  documentId,
  DocumentData,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  Query,
  QueryDocumentSnapshot,
  QuerySnapshot,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../../../firebase/config';
import { handleFirestoreError, OperationType } from '../../../firebase/errors';
import {
  ALLOWED_COSTING_METHODS,
  ALLOWED_INDUSTRY_TYPES,
  ALLOWED_VAT_CYCLES,
  ALLOWED_VAT_METHODS,
  toSafeFirestoreId,
} from '../../../firebase/validators';
import {
  CloudUsageSnapshot,
  IStorageRepositories,
  InvoiceIndexRecord,
  LightweightDefaultSettings,
  LocalFileRef,
  LocalProfileRecord,
  LocalStorageSummary,
  StorageEntityRecord,
  SummaryMetricRecord,
} from '../types';
import { assertNumbersOnlyPayload, estimateFirestoreDocBytes } from './numbersOnlyGuard';

const PAGE_LIMIT = 400;
const WRITE_BATCH_LIMIT = 300;

function tsToIso(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (typeof val === 'string') return val;
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'object' && 'toDate' in (val as Record<string, unknown>)) {
    try {
      return (val as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return new Date().toISOString();
    }
  }
  return new Date().toISOString();
}

function clampStr(v: unknown, max: number, fallback = ''): string {
  const s = typeof v === 'string' ? v.trim() : fallback;
  return s.length > max ? s.slice(0, max) : s;
}

function safeNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function sanitizeSettings(raw?: LightweightDefaultSettings): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!raw) return out;
  if (raw.activeEntityId) out.activeEntityId = clampStr(raw.activeEntityId, 128);
  if (raw.bgColor) out.bgColor = clampStr(raw.bgColor, 20);
  if (raw.fontFamily) out.fontFamily = clampStr(raw.fontFamily, 40);
  if (typeof raw.fontSizePx === 'number' && Number.isFinite(raw.fontSizePx)) {
    out.fontSizePx = Math.max(10, Math.min(24, Math.round(raw.fontSizePx)));
  }
  if (raw.brandName) out.brandName = clampStr(raw.brandName, 100);
  if (raw.gdtProxyMode === 'BUILTIN_PROXY' || raw.gdtProxyMode === 'CUSTOM_PROXY') {
    out.gdtProxyMode = raw.gdtProxyMode;
  }
  if (typeof raw.gdtCustomProxyUrl === 'string') {
    out.gdtCustomProxyUrl = clampStr(raw.gdtCustomProxyUrl, 500);
  }
  return out;
}

function sanitizeEntityPayload(uid: string, entity: StorageEntityRecord): {
  docId: string;
  data: Record<string, unknown>;
} {
  const docId = toSafeFirestoreId(entity.id, 'ent');
  const nganhNghe = ALLOWED_INDUSTRY_TYPES.includes(entity.nganhNghe) ? entity.nganhNghe : 'CUSTOM';
  const patterns = (Array.isArray(entity.referencePatterns) ? entity.referencePatterns : [])
    .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
    .slice(0, 30)
    .map((p) => p.trim().slice(0, 200));

  const data: Record<string, unknown> = {
    id: docId,
    ownerUid: uid,
    mst: clampStr(entity.mst, 32),
    tenDonVi: clampStr(entity.tenDonVi || 'Doanh nghiệp', 300, 'Doanh nghiệp'),
    diaChi: clampStr(entity.diaChi, 500),
    cheDoKeToan: clampStr(entity.cheDoKeToan || 'TT200/TT133', 64, 'TT200/TT133'),
    nganhNghe,
    vatMethod:
      entity.vatMethod && ALLOWED_VAT_METHODS.includes(entity.vatMethod)
        ? entity.vatMethod
        : 'DEDUCTION',
    vatFilingCycle:
      entity.vatFilingCycle && ALLOWED_VAT_CYCLES.includes(entity.vatFilingCycle)
        ? entity.vatFilingCycle
        : 'QUARTERLY',
    costingMethod:
      entity.costingMethod && ALLOWED_COSTING_METHODS.includes(entity.costingMethod)
        ? entity.costingMethod
        : 'WEIGHTED_END',
    codePrefix: clampStr(entity.codePrefix || 'HH', 20, 'HH'),
    referenceLabel: clampStr(entity.referenceLabel || 'Đối tượng', 120, 'Đối tượng'),
    referencePatterns: patterns,
  };
  assertNumbersOnlyPayload(data, `entity:${docId}`);
  return { docId, data };
}

function sanitizeSummaryPayload(uid: string, metric: SummaryMetricRecord): {
  docId: string;
  data: Record<string, unknown>;
} {
  const entityId = toSafeFirestoreId(metric.entityId, 'ent');
  const periodKey = clampStr(metric.periodKey || '2026-01', 32, '2026-01');
  const docId = toSafeFirestoreId(metric.id || `${entityId}_${periodKey}`, 'sum');
  const data: Record<string, unknown> = {
    id: docId,
    ownerUid: uid,
    entityId,
    periodKey,
    tongDoanhThu: safeNum(metric.tongDoanhThu),
    tongChiPhi: safeNum(metric.tongChiPhi),
    tongThueGTGT_DauVao: safeNum(metric.tongThueGTGT_DauVao),
    tongThueGTGT_DauRa: safeNum(metric.tongThueGTGT_DauRa),
    soLuongHDMua: Math.max(0, Math.floor(safeNum(metric.soLuongHDMua))),
    soLuongHDBan: Math.max(0, Math.floor(safeNum(metric.soLuongHDBan))),
    congNoPhaiThu: safeNum(metric.congNoPhaiThu),
    congNoPhaiTra: safeNum(metric.congNoPhaiTra),
    trangThaiKhoaKy: Boolean(metric.trangThaiKhoaKy),
  };
  assertNumbersOnlyPayload(data, `summary:${docId}`);
  return { docId, data };
}

function sanitizeLocalFileRef(ref?: LocalFileRef | null): LocalFileRef | null {
  if (!ref) return null;
  const allowedTypes = ['xml', 'pdf', 'zip', 'xlsx', 'csv', 'image'] as const;
  const ft = allowedTypes.includes(ref.fileType) ? ref.fileType : 'xml';
  return {
    fileName: clampStr(ref.fileName, 260, 'invoice.xml'),
    fileSize: Math.max(0, Math.floor(safeNum(ref.fileSize))),
    fileType: ft,
    sha256Hash: clampStr(ref.sha256Hash, 128),
  };
}

function sanitizeInvoiceIndexPayload(uid: string, item: InvoiceIndexRecord): {
  docId: string;
  data: Record<string, unknown>;
} {
  const entityId = toSafeFirestoreId(item.entityId, 'ent');
  const docId = toSafeFirestoreId(item.id || item.invoiceKey, 'inv');
  const ref = sanitizeLocalFileRef(item.localFileRef);
  const data: Record<string, unknown> = {
    id: docId,
    ownerUid: uid,
    entityId,
    invoiceKey: clampStr(item.invoiceKey || docId, 180, docId),
    loai: item.loai === 'SALE' ? 'SALE' : 'PURCHASE',
    kyHieu: clampStr(item.kyHieu, 40),
    soHoaDon: clampStr(item.soHoaDon, 40),
    ngayLap: clampStr(item.ngayLap, 32),
    mstDoiTac: clampStr(item.mstDoiTac, 32),
    tenDoiTac: clampStr(item.tenDoiTac, 300),
    tienChuaThue: safeNum(item.tienChuaThue),
    tienThue: safeNum(item.tienThue),
    tongTienThanhToan: safeNum(item.tongTienThanhToan),
    trangThai: clampStr(item.trangThai || 'NEW', 40, 'NEW'),
    ...(ref ? { localFileRef: ref } : {}),
  };
  assertNumbersOnlyPayload(data, `invoiceIndex:${docId}`);
  return { docId, data };
}

async function listSubcollectionPaginated(
  uid: string,
  subName: 'entities' | 'summaryMetrics' | 'invoiceIndexes'
): Promise<QueryDocumentSnapshot<DocumentData>[]> {
  const path = `users/${uid}/${subName}`;
  const out: QueryDocumentSnapshot<DocumentData>[] = [];
  let cursor: QueryDocumentSnapshot<DocumentData> | null = null;

  while (true) {
    try {
      const q: Query<DocumentData> = cursor
        ? query(
            collection(db, 'users', uid, subName),
            where('ownerUid', '==', uid),
            orderBy(documentId()),
            startAfter(cursor),
            limit(PAGE_LIMIT)
          )
        : query(
            collection(db, 'users', uid, subName),
            where('ownerUid', '==', uid),
            orderBy(documentId()),
            limit(PAGE_LIMIT)
          );
      const snap: QuerySnapshot<DocumentData> = await getDocs(q);
      out.push(...snap.docs);
      if (snap.docs.length < PAGE_LIMIT) break;
      cursor = snap.docs[snap.docs.length - 1];
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }
  return out;
}

/**
 * Stream 2 (CLOUD_HYBRID) Repositories:
 * - Strictly isolated to `users/{uid}/...`
 * - Enforces `assertNumbersOnlyPayload` on EVERY write (zero raw files on Cloud)
 * - Never calls `list` on `/users` or `/allowedUsers`
 */
export function createCloudRepositories(params: {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string | null;
}): IStorageRepositories {
  const { uid, email, displayName, photoURL } = params;

  return {
    mode: 'CLOUD_HYBRID',
    ownerUid: uid,

    profileRepo: {
      async getProfile(): Promise<LocalProfileRecord | null> {
        const path = `users/${uid}`;
        try {
          const snap = await getDoc(doc(db, 'users', uid));
          if (!snap.exists()) return null;
          const d = snap.data();
          return {
            ownerUid: uid,
            displayName: String(d.displayName || displayName || email),
            phone: String(d.phone || ''),
            defaultSettings: (d.defaultSettings || {}) as LightweightDefaultSettings,
            updatedAt: tsToIso(d.updatedAt),
          };
        } catch (error) {
          handleFirestoreError(error, OperationType.GET, path);
        }
      },

      async saveProfile(patch: Partial<LocalProfileRecord>): Promise<void> {
        const path = `users/${uid}`;
        const userRef = doc(db, 'users', uid);
        let snap;
        try {
          snap = await getDoc(userRef);
        } catch (error) {
          handleFirestoreError(error, OperationType.GET, path);
        }

        const safeSettings = sanitizeSettings(patch.defaultSettings);

        if (!snap.exists()) {
          const nowIso = new Date().toISOString();
          const createPayload: Record<string, unknown> = {
            uid,
            email: clampStr(email.toLowerCase(), 320),
            displayName: clampStr(patch.displayName || displayName || email, 200),
            phone: clampStr(patch.phone || '', 40),
            ...(photoURL ? { photoURL: clampStr(photoURL, 1000) } : {}),
            defaultSettings: safeSettings,
            localStorageSummary: {
              fileCount: 0,
              totalBytes: 0,
              lastReportedAt: nowIso,
            },
            usageSnapshot: {
              entityCount: 0,
              summaryCount: 0,
              invoiceIndexCount: 0,
              estimatedBytes: 0,
              updatedAt: nowIso,
            },
          };
          assertNumbersOnlyPayload(createPayload, 'users:create');
          try {
            await setDoc(userRef, {
              ...createPayload,
              createdAt: serverTimestamp(),
              lastLoginAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } catch (error) {
            handleFirestoreError(error, OperationType.CREATE, path);
          }
        } else {
          const existing = snap.data();
          const updatePayload: Record<string, unknown> = {
            displayName: clampStr(patch.displayName ?? existing.displayName ?? displayName, 200),
            phone: clampStr(patch.phone ?? existing.phone ?? '', 40),
            defaultSettings: {
              ...(existing.defaultSettings || {}),
              ...safeSettings,
            },
          };
          assertNumbersOnlyPayload(updatePayload, 'users:updateProfile');
          try {
            await updateDoc(userRef, {
              ...updatePayload,
              updatedAt: serverTimestamp(),
            });
          } catch (error) {
            handleFirestoreError(error, OperationType.UPDATE, path);
          }
        }
      },

      async updateLocalSummary(summary: LocalStorageSummary): Promise<void> {
        const path = `users/${uid}`;
        const safeSummary: LocalStorageSummary = {
          fileCount: Math.max(0, Math.floor(safeNum(summary.fileCount))),
          totalBytes: Math.max(0, Math.floor(safeNum(summary.totalBytes))),
          lastReportedAt: clampStr(summary.lastReportedAt || new Date().toISOString(), 64),
        };
        const payload = { localStorageSummary: safeSummary };
        assertNumbersOnlyPayload(payload, 'users:updateLocalSummary');
        try {
          await updateDoc(doc(db, 'users', uid), {
            ...payload,
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      },

      async updateUsageSnapshot(snapshot: CloudUsageSnapshot): Promise<void> {
        const path = `users/${uid}`;
        const safeSnap: CloudUsageSnapshot = {
          entityCount: Math.max(0, Math.floor(safeNum(snapshot.entityCount))),
          summaryCount: Math.max(0, Math.floor(safeNum(snapshot.summaryCount))),
          invoiceIndexCount: Math.max(0, Math.floor(safeNum(snapshot.invoiceIndexCount))),
          estimatedBytes: Math.max(0, Math.floor(safeNum(snapshot.estimatedBytes))),
          updatedAt: clampStr(snapshot.updatedAt || new Date().toISOString(), 64),
        };
        const payload = { usageSnapshot: safeSnap };
        assertNumbersOnlyPayload(payload, 'users:updateUsageSnapshot');
        try {
          await updateDoc(doc(db, 'users', uid), {
            ...payload,
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      },
    },

    entityRepo: {
      async listEntities(): Promise<StorageEntityRecord[]> {
        const docs = await listSubcollectionPaginated(uid, 'entities');
        return docs.map((d) => {
          const x = d.data();
          return {
            id: String(x.id || d.id),
            ownerUid: uid,
            mst: String(x.mst || ''),
            tenDonVi: String(x.tenDonVi || 'Doanh nghiệp'),
            diaChi: String(x.diaChi || ''),
            cheDoKeToan: String(x.cheDoKeToan || 'TT200/TT133'),
            nganhNghe: (x.nganhNghe || 'CUSTOM') as StorageEntityRecord['nganhNghe'],
            vatMethod: x.vatMethod as StorageEntityRecord['vatMethod'],
            vatFilingCycle: x.vatFilingCycle as StorageEntityRecord['vatFilingCycle'],
            costingMethod: x.costingMethod as StorageEntityRecord['costingMethod'],
            codePrefix: x.codePrefix ? String(x.codePrefix) : undefined,
            referenceLabel: x.referenceLabel ? String(x.referenceLabel) : undefined,
            referencePatterns: Array.isArray(x.referencePatterns)
              ? x.referencePatterns.map((p: unknown) => String(p))
              : undefined,
            createdAt: tsToIso(x.createdAt),
            updatedAt: tsToIso(x.updatedAt),
          };
        });
      },

      async upsertEntity(entity: StorageEntityRecord): Promise<void> {
        const { docId, data } = sanitizeEntityPayload(uid, entity);
        const path = `users/${uid}/entities/${docId}`;
        const ref = doc(db, 'users', uid, 'entities', docId);
        let existing;
        try {
          existing = await getDoc(ref);
        } catch (error) {
          handleFirestoreError(error, OperationType.GET, path);
        }
        if (!existing.exists()) {
          try {
            await setDoc(ref, { ...data, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
          } catch (error) {
            handleFirestoreError(error, OperationType.CREATE, path);
          }
        } else {
          const { id: _id, ownerUid: _owner, ...mutable } = data;
          try {
            await updateDoc(ref, { ...mutable, updatedAt: serverTimestamp() });
          } catch (error) {
            handleFirestoreError(error, OperationType.UPDATE, path);
          }
        }
      },

      async upsertEntitiesBatch(entities: StorageEntityRecord[]): Promise<void> {
        if (entities.length === 0) return;
        const existingDocs = await listSubcollectionPaginated(uid, 'entities');
        const existingSet = new Set(existingDocs.map((d) => d.id));
        const path = `users/${uid}/entities`;

        for (let i = 0; i < entities.length; i += WRITE_BATCH_LIMIT) {
          const chunk = entities.slice(i, i + WRITE_BATCH_LIMIT);
          const batch = writeBatch(db);
          for (const ent of chunk) {
            const { docId, data } = sanitizeEntityPayload(uid, ent);
            const ref = doc(db, 'users', uid, 'entities', docId);
            if (!existingSet.has(docId)) {
              batch.set(ref, { ...data, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
              existingSet.add(docId);
            } else {
              const { id: _id, ownerUid: _owner, ...mutable } = data;
              batch.update(ref, { ...mutable, updatedAt: serverTimestamp() });
            }
          }
          try {
            await batch.commit();
          } catch (error) {
            handleFirestoreError(error, OperationType.WRITE, path);
          }
        }
      },

      async deleteEntity(entityId: string): Promise<void> {
        const docId = toSafeFirestoreId(entityId, 'ent');
        const path = `users/${uid}/entities/${docId}`;
        try {
          await deleteDoc(doc(db, 'users', uid, 'entities', docId));
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, path);
        }
      },
    },

    summaryRepo: {
      async listSummaries(entityId?: string): Promise<SummaryMetricRecord[]> {
        const docs = await listSubcollectionPaginated(uid, 'summaryMetrics');
        const safeEntityId = entityId ? toSafeFirestoreId(entityId, 'ent') : null;
        return docs
          .map((d) => {
            const x = d.data();
            return {
              id: String(x.id || d.id),
              ownerUid: uid,
              entityId: String(x.entityId || ''),
              periodKey: String(x.periodKey || ''),
              tongDoanhThu: safeNum(x.tongDoanhThu),
              tongChiPhi: safeNum(x.tongChiPhi),
              tongThueGTGT_DauVao: safeNum(x.tongThueGTGT_DauVao),
              tongThueGTGT_DauRa: safeNum(x.tongThueGTGT_DauRa),
              soLuongHDMua: Math.floor(safeNum(x.soLuongHDMua)),
              soLuongHDBan: Math.floor(safeNum(x.soLuongHDBan)),
              congNoPhaiThu: safeNum(x.congNoPhaiThu),
              congNoPhaiTra: safeNum(x.congNoPhaiTra),
              trangThaiKhoaKy: Boolean(x.trangThaiKhoaKy),
              updatedAt: tsToIso(x.updatedAt),
            };
          })
          .filter((r) => (!safeEntityId ? true : r.entityId === safeEntityId));
      },

      async upsertSummary(metric: SummaryMetricRecord): Promise<void> {
        const { docId, data } = sanitizeSummaryPayload(uid, metric);
        const path = `users/${uid}/summaryMetrics/${docId}`;
        const ref = doc(db, 'users', uid, 'summaryMetrics', docId);
        let existing;
        try {
          existing = await getDoc(ref);
        } catch (error) {
          handleFirestoreError(error, OperationType.GET, path);
        }
        if (!existing.exists()) {
          try {
            await setDoc(ref, { ...data, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
          } catch (error) {
            handleFirestoreError(error, OperationType.CREATE, path);
          }
        } else {
          const { id: _id, ownerUid: _o, entityId: _e, periodKey: _p, ...mutable } = data;
          try {
            await updateDoc(ref, { ...mutable, updatedAt: serverTimestamp() });
          } catch (error) {
            handleFirestoreError(error, OperationType.UPDATE, path);
          }
        }
      },

      async upsertSummariesBatch(metrics: SummaryMetricRecord[]): Promise<void> {
        if (metrics.length === 0) return;
        const existingDocs = await listSubcollectionPaginated(uid, 'summaryMetrics');
        const existingSet = new Set(existingDocs.map((d) => d.id));
        const path = `users/${uid}/summaryMetrics`;

        for (let i = 0; i < metrics.length; i += WRITE_BATCH_LIMIT) {
          const chunk = metrics.slice(i, i + WRITE_BATCH_LIMIT);
          const batch = writeBatch(db);
          for (const m of chunk) {
            const { docId, data } = sanitizeSummaryPayload(uid, m);
            const ref = doc(db, 'users', uid, 'summaryMetrics', docId);
            if (!existingSet.has(docId)) {
              batch.set(ref, { ...data, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
              existingSet.add(docId);
            } else {
              const { id: _id, ownerUid: _o, entityId: _e, periodKey: _p, ...mutable } = data;
              batch.update(ref, { ...mutable, updatedAt: serverTimestamp() });
            }
          }
          try {
            await batch.commit();
          } catch (error) {
            handleFirestoreError(error, OperationType.WRITE, path);
          }
        }
      },

      async deleteSummary(id: string): Promise<void> {
        const docId = toSafeFirestoreId(id, 'sum');
        const path = `users/${uid}/summaryMetrics/${docId}`;
        try {
          await deleteDoc(doc(db, 'users', uid, 'summaryMetrics', docId));
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, path);
        }
      },
    },

    invoiceIndexRepo: {
      async listInvoiceIndexes(entityId?: string): Promise<InvoiceIndexRecord[]> {
        const docs = await listSubcollectionPaginated(uid, 'invoiceIndexes');
        const safeEntityId = entityId ? toSafeFirestoreId(entityId, 'ent') : null;
        return docs
          .map((d) => {
            const x = d.data();
            return {
              id: String(x.id || d.id),
              ownerUid: uid,
              entityId: String(x.entityId || ''),
              invoiceKey: String(x.invoiceKey || ''),
              loai: (x.loai === 'SALE' ? 'SALE' : 'PURCHASE') as 'PURCHASE' | 'SALE',
              kyHieu: String(x.kyHieu || ''),
              soHoaDon: String(x.soHoaDon || ''),
              ngayLap: String(x.ngayLap || ''),
              mstDoiTac: String(x.mstDoiTac || ''),
              tenDoiTac: String(x.tenDoiTac || ''),
              tienChuaThue: safeNum(x.tienChuaThue),
              tienThue: safeNum(x.tienThue),
              tongTienThanhToan: safeNum(x.tongTienThanhToan),
              trangThai: String(x.trangThai || 'NEW'),
              localFileRef: (x.localFileRef as LocalFileRef | null | undefined) ?? null,
              updatedAt: tsToIso(x.updatedAt),
            };
          })
          .filter((r) => (!safeEntityId ? true : r.entityId === safeEntityId));
      },

      async upsertInvoiceIndex(item: InvoiceIndexRecord): Promise<void> {
        const { docId, data } = sanitizeInvoiceIndexPayload(uid, item);
        const path = `users/${uid}/invoiceIndexes/${docId}`;
        const ref = doc(db, 'users', uid, 'invoiceIndexes', docId);
        let existing;
        try {
          existing = await getDoc(ref);
        } catch (error) {
          handleFirestoreError(error, OperationType.GET, path);
        }
        if (!existing.exists()) {
          try {
            await setDoc(ref, { ...data, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
          } catch (error) {
            handleFirestoreError(error, OperationType.CREATE, path);
          }
        } else {
          const { id: _id, ownerUid: _o, entityId: _e, invoiceKey: _k, ...mutable } = data;
          try {
            await updateDoc(ref, { ...mutable, updatedAt: serverTimestamp() });
          } catch (error) {
            handleFirestoreError(error, OperationType.UPDATE, path);
          }
        }
      },

      async upsertInvoiceIndexesBatch(items: InvoiceIndexRecord[]): Promise<void> {
        if (items.length === 0) return;
        const existingDocs = await listSubcollectionPaginated(uid, 'invoiceIndexes');
        const existingSet = new Set(existingDocs.map((d) => d.id));
        const path = `users/${uid}/invoiceIndexes`;

        for (let i = 0; i < items.length; i += WRITE_BATCH_LIMIT) {
          const chunk = items.slice(i, i + WRITE_BATCH_LIMIT);
          const batch = writeBatch(db);
          for (const it of chunk) {
            const { docId, data } = sanitizeInvoiceIndexPayload(uid, it);
            const ref = doc(db, 'users', uid, 'invoiceIndexes', docId);
            if (!existingSet.has(docId)) {
              batch.set(ref, { ...data, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
              existingSet.add(docId);
            } else {
              const { id: _id, ownerUid: _o, entityId: _e, invoiceKey: _k, ...mutable } = data;
              batch.update(ref, { ...mutable, updatedAt: serverTimestamp() });
            }
          }
          try {
            await batch.commit();
          } catch (error) {
            handleFirestoreError(error, OperationType.WRITE, path);
          }
        }
      },

      async deleteInvoiceIndex(id: string): Promise<void> {
        const docId = toSafeFirestoreId(id, 'inv');
        const path = `users/${uid}/invoiceIndexes/${docId}`;
        try {
          await deleteDoc(doc(db, 'users', uid, 'invoiceIndexes', docId));
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, path);
        }
      },
    },
  };
}

/**
 * Helper to compute lightweight Cloud usage snapshot for a synced dataset without extra reads.
 */
export function computeLocalPreparedCloudUsage(params: {
  entities: StorageEntityRecord[];
  summaries: SummaryMetricRecord[];
  invoiceIndexes: InvoiceIndexRecord[];
}): CloudUsageSnapshot {
  let bytes = 0;
  for (const e of params.entities) bytes += estimateFirestoreDocBytes(e as unknown as Record<string, unknown>);
  for (const s of params.summaries) bytes += estimateFirestoreDocBytes(s as unknown as Record<string, unknown>);
  for (const i of params.invoiceIndexes) bytes += estimateFirestoreDocBytes(i as unknown as Record<string, unknown>);
  return {
    entityCount: params.entities.length,
    summaryCount: params.summaries.length,
    invoiceIndexCount: params.invoiceIndexes.length,
    estimatedBytes: bytes,
    updatedAt: new Date().toISOString(),
  };
}
