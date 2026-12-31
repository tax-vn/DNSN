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
  writeBatch,
} from 'firebase/firestore';
import { db } from '../../../firebase/config';
import { handleFirestoreError, OperationType } from '../../../firebase/errors';
import { sanitizeGdtSavedAccount } from '../cloud/cloudRepositories';
import { estimateFirestoreDocBytes } from '../cloud/numbersOnlyGuard';
import {
  AllowedUserRecord,
  CloudUserDoc,
  InvoiceIndexRecord,
  PRIMARY_ADMIN_EMAIL,
  StorageEntityRecord,
  SummaryMetricRecord,
} from '../types';
import { GdtSavedAccount } from '../../../types/inventory';

const PAGE_LIMIT = 400;
const DELETE_BATCH_LIMIT = 300;

function tsToIsoOrNull(val: unknown): string | null {
  if (!val) return null;
  if (typeof val === 'string') return val;
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'object' && 'toDate' in (val as Record<string, unknown>)) {
    try {
      return (val as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return null;
    }
  }
  return null;
}

export function normalizeAllowedEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidEmailSyntax(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/**
 * Admin-only service for Stream 2 (`CLOUD_HYBRID`):
 * - Manages `allowedUsers/{emailLower}` with hardcoded protection for `thongbao.khaithue@gmail.com`.
 * - Lists `/users`, inspects/exports/cleans per-email cloud records.
 */
export const adminService = {
  async listAllowedUsers(): Promise<AllowedUserRecord[]> {
    const path = 'allowedUsers';
    try {
      const q = query(collection(db, 'allowedUsers'), limit(300));
      const snap = await getDocs(q);
      const list: AllowedUserRecord[] = snap.docs.map((d) => {
        const x = d.data();
        return {
          email: String(x.email || d.id).toLowerCase(),
          uid: x.uid ? String(x.uid) : null,
          displayName: String(x.displayName || ''),
          photoURL: String(x.photoURL || ''),
          role: x.role === 'admin' ? 'admin' : 'member',
          active: Boolean(x.active),
          aiEnabled: x.role === 'admin' ? true : x.aiEnabled === true,
          note: String(x.note || ''),
          quotaLimitMB: Number(x.quotaLimitMB || 50),
          addedBy: String(x.addedBy || ''),
          createdAt: tsToIsoOrNull(x.createdAt) || '',
          lastLoginAt: tsToIsoOrNull(x.lastLoginAt),
          updatedAt: tsToIsoOrNull(x.updatedAt) || '',
        };
      });
      return list.sort((a, b) => {
        if (a.email === PRIMARY_ADMIN_EMAIL) return -1;
        if (b.email === PRIMARY_ADMIN_EMAIL) return 1;
        if (a.role !== b.role) return a.role === 'admin' ? -1 : 1;
        return a.email.localeCompare(b.email);
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async upsertAllowedUser(params: {
    email: string;
    role: 'admin' | 'member';
    active: boolean;
    aiEnabled?: boolean;
    note: string;
    quotaLimitMB: number;
    addedBy: string;
  }): Promise<void> {
    const emailLower = normalizeAllowedEmail(params.email);
    if (!isValidEmailSyntax(emailLower)) {
      throw new Error('Địa chỉ email không hợp lệ.');
    }

    const isPrimary = emailLower === PRIMARY_ADMIN_EMAIL;
    const safeRole: 'admin' | 'member' = isPrimary ? 'admin' : params.role;
    const safeActive = isPrimary ? true : Boolean(params.active);
    const safeAiEnabled = safeRole === 'admin' ? true : Boolean(params.aiEnabled);
    const safeNote = (params.note || '').trim().slice(0, 300);
    const safeQuota = Math.max(1, Math.min(10240, Number(params.quotaLimitMB) || 50));

    const path = `allowedUsers/${emailLower}`;
    const ref = doc(db, 'allowedUsers', emailLower);
    let existing;
    try {
      existing = await getDoc(ref);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }

    if (!existing.exists()) {
      try {
        await setDoc(ref, {
          email: emailLower,
          uid: null,
          displayName: '',
          photoURL: '',
          role: safeRole,
          active: safeActive,
          aiEnabled: safeAiEnabled,
          note: safeNote,
          quotaLimitMB: safeQuota,
          addedBy: normalizeAllowedEmail(params.addedBy) || PRIMARY_ADMIN_EMAIL,
          createdAt: serverTimestamp(),
          lastLoginAt: null,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    } else {
      try {
        await updateDoc(ref, {
          role: safeRole,
          active: safeActive,
          aiEnabled: safeAiEnabled,
          note: safeNote,
          quotaLimitMB: safeQuota,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    }
  },

  async toggleAllowedUserActive(email: string, nextActive: boolean): Promise<void> {
    const emailLower = normalizeAllowedEmail(email);
    if (emailLower === PRIMARY_ADMIN_EMAIL && !nextActive) {
      throw new Error('Không thể khóa tài khoản Quản trị viên chính tối cao (thongbao.khaithue@gmail.com).');
    }
    const path = `allowedUsers/${emailLower}`;
    try {
      await updateDoc(doc(db, 'allowedUsers', emailLower), {
        active: nextActive,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async toggleAllowedUserAi(email: string, nextAiEnabled: boolean): Promise<void> {
    const emailLower = normalizeAllowedEmail(email);
    if (emailLower === PRIMARY_ADMIN_EMAIL && !nextAiEnabled) {
      throw new Error('Không thể tắt quyền AI của Quản trị viên chính tối cao (thongbao.khaithue@gmail.com).');
    }
    const path = `allowedUsers/${emailLower}`;
    try {
      await updateDoc(doc(db, 'allowedUsers', emailLower), {
        aiEnabled: Boolean(nextAiEnabled),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async deleteAllowedUser(email: string): Promise<void> {
    const emailLower = normalizeAllowedEmail(email);
    if (emailLower === PRIMARY_ADMIN_EMAIL) {
      throw new Error('Không thể xóa Quản trị viên chính tối cao (thongbao.khaithue@gmail.com).');
    }
    const path = `allowedUsers/${emailLower}`;
    try {
      await deleteDoc(doc(db, 'allowedUsers', emailLower));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  },

  async listCloudUsers(): Promise<CloudUserDoc[]> {
    const path = 'users';
    try {
      const q = query(collection(db, 'users'), limit(300));
      const snap = await getDocs(q);
      return snap.docs.map((d) => {
        const x = d.data();
        const lss = (x.localStorageSummary || {}) as Record<string, unknown>;
        const us = (x.usageSnapshot || {}) as Record<string, unknown>;
        return {
          uid: String(x.uid || d.id),
          email: String(x.email || '').toLowerCase(),
          displayName: String(x.displayName || ''),
          phone: String(x.phone || ''),
          photoURL: String(x.photoURL || ''),
          defaultSettings: (x.defaultSettings || {}) as CloudUserDoc['defaultSettings'],
          localStorageSummary: {
            fileCount: Number(lss.fileCount || 0),
            totalBytes: Number(lss.totalBytes || 0),
            lastReportedAt: String(lss.lastReportedAt || ''),
          },
          usageSnapshot: {
            entityCount: Number(us.entityCount || 0),
            summaryCount: Number(us.summaryCount || 0),
            invoiceIndexCount: Number(us.invoiceIndexCount || 0),
            estimatedBytes: Number(us.estimatedBytes || 0),
            updatedAt: String(us.updatedAt || ''),
          },
          createdAt: tsToIsoOrNull(x.createdAt) || '',
          lastLoginAt: tsToIsoOrNull(x.lastLoginAt) || '',
          updatedAt: tsToIsoOrNull(x.updatedAt) || '',
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async listUserSubcollectionDocs(
    uid: string,
    subName: 'entities' | 'summaryMetrics' | 'invoiceIndexes'
  ): Promise<QueryDocumentSnapshot<DocumentData>[]> {
    const path = `users/${uid}/${subName}`;
    const all: QueryDocumentSnapshot<DocumentData>[] = [];
    let cursor: QueryDocumentSnapshot<DocumentData> | null = null;

    while (true) {
      try {
        const q: Query<DocumentData> = cursor
          ? query(
              collection(db, 'users', uid, subName),
              orderBy(documentId()),
              startAfter(cursor),
              limit(PAGE_LIMIT)
            )
          : query(collection(db, 'users', uid, subName), orderBy(documentId()), limit(PAGE_LIMIT));
        const snap: QuerySnapshot<DocumentData> = await getDocs(q);
        all.push(...snap.docs);
        if (snap.docs.length < PAGE_LIMIT) break;
        cursor = snap.docs[snap.docs.length - 1];
      } catch (error) {
        handleFirestoreError(error, OperationType.LIST, path);
      }
    }
    return all;
  },

  async inspectUserCloudData(uid: string): Promise<{
    user: CloudUserDoc | null;
    entities: StorageEntityRecord[];
    summaries: SummaryMetricRecord[];
    invoiceIndexes: InvoiceIndexRecord[];
  }> {
    const userPath = `users/${uid}`;
    let userSnap;
    try {
      userSnap = await getDoc(doc(db, 'users', uid));
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, userPath);
    }

    if (!userSnap.exists()) {
      return { user: null, entities: [], summaries: [], invoiceIndexes: [] };
    }

    const [entityDocs, summaryDocs, indexDocs] = await Promise.all([
      this.listUserSubcollectionDocs(uid, 'entities'),
      this.listUserSubcollectionDocs(uid, 'summaryMetrics'),
      this.listUserSubcollectionDocs(uid, 'invoiceIndexes'),
    ]);

    const x = userSnap.data();
    const lss = (x.localStorageSummary || {}) as Record<string, unknown>;
    const us = (x.usageSnapshot || {}) as Record<string, unknown>;
    const user: CloudUserDoc = {
      uid: String(x.uid || uid),
      email: String(x.email || '').toLowerCase(),
      displayName: String(x.displayName || ''),
      phone: String(x.phone || ''),
      photoURL: String(x.photoURL || ''),
      defaultSettings: (x.defaultSettings || {}) as CloudUserDoc['defaultSettings'],
      localStorageSummary: {
        fileCount: Number(lss.fileCount || 0),
        totalBytes: Number(lss.totalBytes || 0),
        lastReportedAt: String(lss.lastReportedAt || ''),
      },
      usageSnapshot: {
        entityCount: Number(us.entityCount || 0),
        summaryCount: Number(us.summaryCount || 0),
        invoiceIndexCount: Number(us.invoiceIndexCount || 0),
        estimatedBytes: Number(us.estimatedBytes || 0),
        updatedAt: String(us.updatedAt || ''),
      },
      createdAt: tsToIsoOrNull(x.createdAt) || '',
      lastLoginAt: tsToIsoOrNull(x.lastLoginAt) || '',
      updatedAt: tsToIsoOrNull(x.updatedAt) || '',
    };

    const entities: StorageEntityRecord[] = entityDocs.map((d) => {
      const e = d.data();
      return {
        id: String(e.id || d.id),
        ownerUid: uid,
        mst: String(e.mst || ''),
        tenDonVi: String(e.tenDonVi || ''),
        diaChi: String(e.diaChi || ''),
        cheDoKeToan: String(e.cheDoKeToan || ''),
        nganhNghe: (e.nganhNghe || 'CUSTOM') as StorageEntityRecord['nganhNghe'],
        gdtSavedAccount: sanitizeGdtSavedAccount(e.gdtSavedAccount as GdtSavedAccount | null | undefined),
        createdAt: tsToIsoOrNull(e.createdAt) || '',
        updatedAt: tsToIsoOrNull(e.updatedAt) || '',
      };
    });

    const summaries: SummaryMetricRecord[] = summaryDocs.map((d) => {
      const s = d.data();
      return {
        id: String(s.id || d.id),
        ownerUid: uid,
        entityId: String(s.entityId || ''),
        periodKey: String(s.periodKey || ''),
        tongDoanhThu: Number(s.tongDoanhThu || 0),
        tongChiPhi: Number(s.tongChiPhi || 0),
        tongThueGTGT_DauVao: Number(s.tongThueGTGT_DauVao || 0),
        tongThueGTGT_DauRa: Number(s.tongThueGTGT_DauRa || 0),
        soLuongHDMua: Number(s.soLuongHDMua || 0),
        soLuongHDBan: Number(s.soLuongHDBan || 0),
        congNoPhaiThu: Number(s.congNoPhaiThu || 0),
        congNoPhaiTra: Number(s.congNoPhaiTra || 0),
        trangThaiKhoaKy: Boolean(s.trangThaiKhoaKy),
        updatedAt: tsToIsoOrNull(s.updatedAt) || '',
      };
    });

    const invoiceIndexes: InvoiceIndexRecord[] = indexDocs.map((d) => {
      const inv = d.data();
      return {
        id: String(inv.id || d.id),
        ownerUid: uid,
        entityId: String(inv.entityId || ''),
        invoiceKey: String(inv.invoiceKey || ''),
        loai: inv.loai === 'SALE' ? 'SALE' : 'PURCHASE',
        kyHieu: String(inv.kyHieu || ''),
        soHoaDon: String(inv.soHoaDon || ''),
        ngayLap: String(inv.ngayLap || ''),
        mstDoiTac: String(inv.mstDoiTac || ''),
        tenDoiTac: String(inv.tenDoiTac || ''),
        tienChuaThue: Number(inv.tienChuaThue || 0),
        tienThue: Number(inv.tienThue || 0),
        tongTienThanhToan: Number(inv.tongTienThanhToan || 0),
        trangThai: String(inv.trangThai || ''),
        localFileRef: (inv.localFileRef as InvoiceIndexRecord['localFileRef']) ?? null,
        updatedAt: tsToIsoOrNull(inv.updatedAt) || '',
      };
    });

    return { user, entities, summaries, invoiceIndexes };
  },

  async cleanupUserCloudSubcollections(
    uid: string,
    targets: ('entities' | 'summaryMetrics' | 'invoiceIndexes')[] = [
      'invoiceIndexes',
      'summaryMetrics',
      'entities',
    ]
  ): Promise<{ deletedDocs: number }> {
    let deletedDocs = 0;
    for (const sub of targets) {
      const docs = await this.listUserSubcollectionDocs(uid, sub);
      const path = `users/${uid}/${sub}`;
      for (let i = 0; i < docs.length; i += DELETE_BATCH_LIMIT) {
        const chunk = docs.slice(i, i + DELETE_BATCH_LIMIT);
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

    // Refresh usageSnapshot with accurate remaining counts & bytes after cleanup
    const [remEnt, remSum, remIdx] = await Promise.all([
      this.listUserSubcollectionDocs(uid, 'entities'),
      this.listUserSubcollectionDocs(uid, 'summaryMetrics'),
      this.listUserSubcollectionDocs(uid, 'invoiceIndexes'),
    ]);

    let remBytes = 0;
    for (const d of remEnt) remBytes += estimateFirestoreDocBytes(d.data());
    for (const d of remSum) remBytes += estimateFirestoreDocBytes(d.data());
    for (const d of remIdx) remBytes += estimateFirestoreDocBytes(d.data());

    const userPath = `users/${uid}`;
    try {
      await updateDoc(doc(db, 'users', uid), {
        usageSnapshot: {
          entityCount: remEnt.length,
          summaryCount: remSum.length,
          invoiceIndexCount: remIdx.length,
          estimatedBytes: remBytes,
          updatedAt: new Date().toISOString(),
        },
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, userPath);
    }

    return { deletedDocs };
  },
};
