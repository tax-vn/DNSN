import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db } from '../../../firebase/config';
import { handleFirestoreError, OperationType } from '../../../firebase/errors';
import { estimateFirestoreDocBytes } from '../cloud/numbersOnlyGuard';
import { AllowedUserRecord, CloudUserDoc, EmailUsageMeterRow } from '../types';
import { adminService } from './adminService';

export interface UsageMeterSummary {
  rows: EmailUsageMeterRow[];
  totals: {
    allowedCount: number;
    activeCount: number;
    signedInCount: number;
    totalEntities: number;
    totalSummaries: number;
    totalInvoiceIndexes: number;
    totalEstimatedCloudBytes: number;
    totalLocalFiles: number;
    totalLocalBytes: number;
  };
}

/**
 * Admin Usage Meter Service:
 * Computes per-email Cloud Firestore storage footprint + user-reported local file summary.
 * Fast mode uses cached `usageSnapshot` on `/users/{uid}` (1 list read on allowedUsers + 1 list read on users).
 * Deep recount mode scans subcollections for a specific uid and persists the refreshed `usageSnapshot`.
 */
export const usageMeterService = {
  async loadUsageMeterFast(): Promise<UsageMeterSummary> {
    const [allowedList, userList] = await Promise.all([
      adminService.listAllowedUsers(),
      adminService.listCloudUsers(),
    ]);

    const userByUid = new Map<string, CloudUserDoc>();
    const userByEmail = new Map<string, CloudUserDoc>();
    for (const u of userList) {
      userByUid.set(u.uid, u);
      if (u.email) userByEmail.set(u.email.toLowerCase(), u);
    }

    const rows: EmailUsageMeterRow[] = [];
    const seenEmails = new Set<string>();

    const buildRow = (allowed: AllowedUserRecord, cloudUser?: CloudUserDoc): EmailUsageMeterRow => {
      const entityCount = cloudUser?.usageSnapshot.entityCount ?? 0;
      const summaryCount = cloudUser?.usageSnapshot.summaryCount ?? 0;
      const invoiceIndexCount = cloudUser?.usageSnapshot.invoiceIndexCount ?? 0;
      const estimatedCloudBytes = cloudUser?.usageSnapshot.estimatedBytes ?? 0;
      const quotaBytes = Math.max(1, allowed.quotaLimitMB) * 1024 * 1024;
      const usagePercent = Math.min(999, Math.round((estimatedCloudBytes / quotaBytes) * 1000) / 10);

      return {
        email: allowed.email,
        uid: allowed.uid || cloudUser?.uid || null,
        displayName: allowed.displayName || cloudUser?.displayName || '',
        role: allowed.role,
        active: allowed.active,
        note: allowed.note,
        quotaLimitMB: allowed.quotaLimitMB,
        entityCount,
        summaryCount,
        invoiceIndexCount,
        estimatedCloudBytes,
        usagePercent,
        localFileCount: cloudUser?.localStorageSummary.fileCount ?? 0,
        localTotalBytes: cloudUser?.localStorageSummary.totalBytes ?? 0,
        localLastReportedAt: cloudUser?.localStorageSummary.lastReportedAt || null,
        lastLoginAt: allowed.lastLoginAt || cloudUser?.lastLoginAt || null,
      };
    };

    for (const a of allowedList) {
      seenEmails.add(a.email);
      const matched = (a.uid ? userByUid.get(a.uid) : undefined) ?? userByEmail.get(a.email);
      rows.push(buildRow(a, matched));
    }

    // Include any cloud user doc not yet in allowedUsers (edge visibility for Admin)
    for (const u of userList) {
      if (u.email && seenEmails.has(u.email)) continue;
      const syntheticAllowed: AllowedUserRecord = {
        email: u.email || u.uid,
        uid: u.uid,
        displayName: u.displayName,
        photoURL: u.photoURL,
        role: 'member',
        active: false,
        aiEnabled: false,
        note: 'Chưa có trong danh sách cấp phép',
        quotaLimitMB: 50,
        addedBy: '',
        createdAt: u.createdAt,
        lastLoginAt: u.lastLoginAt,
        updatedAt: u.updatedAt,
      };
      rows.push(buildRow(syntheticAllowed, u));
    }

    const totals = rows.reduce(
      (acc, r) => {
        acc.allowedCount += 1;
        if (r.active) acc.activeCount += 1;
        if (r.uid) acc.signedInCount += 1;
        acc.totalEntities += r.entityCount;
        acc.totalSummaries += r.summaryCount;
        acc.totalInvoiceIndexes += r.invoiceIndexCount;
        acc.totalEstimatedCloudBytes += r.estimatedCloudBytes;
        acc.totalLocalFiles += r.localFileCount;
        acc.totalLocalBytes += r.localTotalBytes;
        return acc;
      },
      {
        allowedCount: 0,
        activeCount: 0,
        signedInCount: 0,
        totalEntities: 0,
        totalSummaries: 0,
        totalInvoiceIndexes: 0,
        totalEstimatedCloudBytes: 0,
        totalLocalFiles: 0,
        totalLocalBytes: 0,
      }
    );

    return { rows, totals };
  },

  async recountUserCloudUsage(uid: string): Promise<{
    entityCount: number;
    summaryCount: number;
    invoiceIndexCount: number;
    estimatedBytes: number;
  }> {
    const [entityDocs, summaryDocs, indexDocs] = await Promise.all([
      adminService.listUserSubcollectionDocs(uid, 'entities'),
      adminService.listUserSubcollectionDocs(uid, 'summaryMetrics'),
      adminService.listUserSubcollectionDocs(uid, 'invoiceIndexes'),
    ]);

    let estimatedBytes = 0;
    for (const d of entityDocs) estimatedBytes += estimateFirestoreDocBytes(d.data());
    for (const d of summaryDocs) estimatedBytes += estimateFirestoreDocBytes(d.data());
    for (const d of indexDocs) estimatedBytes += estimateFirestoreDocBytes(d.data());

    const snapshot = {
      entityCount: entityDocs.length,
      summaryCount: summaryDocs.length,
      invoiceIndexCount: indexDocs.length,
      estimatedBytes,
      updatedAt: new Date().toISOString(),
    };

    const userPath = `users/${uid}`;
    try {
      await updateDoc(doc(db, 'users', uid), {
        usageSnapshot: snapshot,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, userPath);
    }

    return snapshot;
  },
};
