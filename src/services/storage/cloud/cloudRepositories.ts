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
import { GdtSavedAccount } from '../../../types/inventory';
import { createLocalRepositories } from '../local/localRepositories';
import {
  CloudUsageSnapshot,
  IStorageRepositories,
  LightweightDefaultSettings,
  LocalProfileRecord,
  LocalStorageSummary,
  StorageEntityRecord,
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

export function sanitizeGdtSavedAccount(raw?: GdtSavedAccount | null): GdtSavedAccount | null {
  if (!raw || typeof raw !== 'object') return null;
  const username = clampStr(raw.username, 64);
  const ep = raw.encryptedPassword;
  if (
    !username ||
    !ep ||
    ep.version !== 1 ||
    ep.alg !== 'AES-GCM' ||
    ep.kdf !== 'PBKDF2-SHA256' ||
    !ep.saltB64 ||
    !ep.ivB64 ||
    !ep.ciphertextB64
  ) {
    return null;
  }
  const saltB64 = clampStr(ep.saltB64, 128);
  const ivB64 = clampStr(ep.ivB64, 128);
  const ciphertextB64 = clampStr(ep.ciphertextB64, 2048);
  if (!saltB64 || !ivB64 || !ciphertextB64) return null;

  const iterations = Math.max(10000, Math.min(1000000, Math.floor(safeNum(ep.iterations || 150000))));
  return {
    username,
    encryptedPassword: {
      version: 1,
      alg: 'AES-GCM',
      kdf: 'PBKDF2-SHA256',
      iterations,
      saltB64,
      ivB64,
      ciphertextB64,
    },
    savedAt: clampStr(raw.savedAt || new Date().toISOString(), 64),
    updatedAt: clampStr(raw.updatedAt || new Date().toISOString(), 64),
  };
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
  const safeGdtAccount = sanitizeGdtSavedAccount(entity.gdtSavedAccount);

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
    vatOpeningDeductible: clampStr(entity.vatOpeningDeductible || '', 32),
    costingMethod:
      entity.costingMethod && ALLOWED_COSTING_METHODS.includes(entity.costingMethod)
        ? entity.costingMethod
        : 'WEIGHTED_END',
    codePrefix: clampStr(entity.codePrefix || 'HH', 20, 'HH'),
    referenceLabel: clampStr(entity.referenceLabel || 'Đối tượng', 120, 'Đối tượng'),
    referencePatterns: patterns,
    gdtSavedAccount: safeGdtAccount,
  };
  assertNumbersOnlyPayload(data, `entity:${docId}`);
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
 * Deletes any legacy summaryMetrics / invoiceIndexes docs previously stored on Cloud
 * for the signed-in owner while keeping `users/{uid}` and `users/{uid}/entities` intact.
 */
export async function purgeOwnLegacyCloudInvoiceData(uid: string): Promise<{ deletedDocs: number }> {
  let deletedDocs = 0;
  for (const sub of ['invoiceIndexes', 'summaryMetrics'] as const) {
    const docs = await listSubcollectionPaginated(uid, sub);
    const path = `users/${uid}/${sub}`;
    for (let i = 0; i < docs.length; i += WRITE_BATCH_LIMIT) {
      const chunk = docs.slice(i, i + WRITE_BATCH_LIMIT);
      const batch = writeBatch(db);
      for (const d of chunk) {
        batch.delete(d.ref);
        deletedDocs += 1;
      }
      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    }
  }
  return { deletedDocs };
}

/**
 * Stream 2 (CLOUD_HYBRID) Repositories — Config & GDT Credentials Only Policy:
 * - Cloud Firestore stores ONLY:
 *   1. `users/{uid}`: account profile, system/GDT proxy settings, lightweight usage counters
 *   2. `users/{uid}/entities/{entityId}`: company configuration + encrypted GDT login account (`gdtSavedAccount`)
 * - 100% of invoice files, invoice indexes (`invoiceIndexes`), and period summaries (`summaryMetrics`)
 *   stay strictly local in browser IndexedDB (Dexie, isolated by `ownerUid = uid`) and NEVER touch Cloud.
 */
export function createCloudRepositories(params: {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string | null;
}): IStorageRepositories {
  const { uid, email, displayName, photoURL } = params;
  const localScopedRepos = createLocalRepositories(uid);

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
            vatOpeningDeductible: x.vatOpeningDeductible ? String(x.vatOpeningDeductible) : undefined,
            costingMethod: x.costingMethod as StorageEntityRecord['costingMethod'],
            codePrefix: x.codePrefix ? String(x.codePrefix) : undefined,
            referenceLabel: x.referenceLabel ? String(x.referenceLabel) : undefined,
            referencePatterns: Array.isArray(x.referencePatterns)
              ? x.referencePatterns.map((p: unknown) => String(p))
              : undefined,
            gdtSavedAccount: sanitizeGdtSavedAccount(x.gdtSavedAccount as GdtSavedAccount | null | undefined),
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

      async upsertEntitiesBatch(
        entities: StorageEntityRecord[],
        options?: { pruneMissing?: boolean }
      ): Promise<{ deletedCount: number }> {
        const pruneMissing = Boolean(options?.pruneMissing);
        if (entities.length === 0 && !pruneMissing) return { deletedCount: 0 };

        const existingDocs = await listSubcollectionPaginated(uid, 'entities');
        const existingSet = new Set(existingDocs.map((d) => d.id));
        const incomingIds = new Set(entities.map((e) => toSafeFirestoreId(e.id, 'ent')));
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

        let deletedCount = 0;
        if (pruneMissing) {
          const staleDocs = existingDocs.filter((d) => !incomingIds.has(d.id));
          for (let i = 0; i < staleDocs.length; i += WRITE_BATCH_LIMIT) {
            const chunk = staleDocs.slice(i, i + WRITE_BATCH_LIMIT);
            const batch = writeBatch(db);
            for (const stale of chunk) {
              batch.delete(stale.ref);
              deletedCount += 1;
            }
            try {
              await batch.commit();
            } catch (error) {
              handleFirestoreError(error, OperationType.DELETE, path);
            }
          }
        }

        return { deletedCount };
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

    // Strictly local IndexedDB repositories (isolated by ownerUid = uid) — ZERO Cloud uploads!
    summaryRepo: localScopedRepos.summaryRepo,
    invoiceIndexRepo: localScopedRepos.invoiceIndexRepo,
  };
}

/**
 * Helper to compute lightweight Cloud usage snapshot (entities + GDT configs ONLY).
 */
export function computeLocalPreparedCloudUsage(params: {
  entities: StorageEntityRecord[];
}): CloudUsageSnapshot {
  let bytes = 0;
  for (const e of params.entities) bytes += estimateFirestoreDocBytes(e as unknown as Record<string, unknown>);
  return {
    entityCount: params.entities.length,
    summaryCount: 0,
    invoiceIndexCount: 0,
    estimatedBytes: bytes,
    updatedAt: new Date().toISOString(),
  };
}
