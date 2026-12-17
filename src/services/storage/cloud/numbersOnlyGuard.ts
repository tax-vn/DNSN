const FORBIDDEN_CLOUD_KEYS = new Set([
  'rawblob',
  'rawxml',
  'rawnoticexml',
  'parseditems',
  'filecontent',
  'base64data',
  'pdfbase64',
  'xmlcontent',
  'binarydata',
  'logodataurl',
  'icondataurl',
  'arraybuffer',
]);

const MAX_STRING_CLOUD_LEN = 4000;
const MAX_PAYLOAD_BYTES = 128 * 1024; // 128 KB hard guard for lightweight Cloud docs

function isBinaryLike(val: unknown): boolean {
  if (!val || typeof val !== 'object') return false;
  if (typeof Blob !== 'undefined' && val instanceof Blob) return true;
  if (typeof File !== 'undefined' && val instanceof File) return true;
  if (val instanceof ArrayBuffer) return true;
  if (ArrayBuffer.isView(val)) return true;
  return false;
}

function scanValue(val: unknown, path: string, contextLabel: string): number {
  if (val === null || val === undefined) return 4;
  if (typeof val === 'boolean') return 1;
  if (typeof val === 'number') return 8;

  if (typeof val === 'string') {
    if (val.length > MAX_STRING_CLOUD_LEN) {
      throw new Error(
        `[CloudNumbersOnlyGuard:${contextLabel}] Chặn ghi chuỗi quá dài (${val.length} ký tự) tại "${path}". File gốc chỉ được lưu cục bộ trên máy.`
      );
    }
    if (/^data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,/i.test(val)) {
      throw new Error(
        `[CloudNumbersOnlyGuard:${contextLabel}] Phát hiện dữ liệu file Base64/DataURL tại "${path}". Chặn ghi lên Firestore.`
      );
    }
    if (/<\?xml|<HDon\b|<DLHDon\b|<TDiep\b/i.test(val)) {
      throw new Error(
        `[CloudNumbersOnlyGuard:${contextLabel}] Phát hiện nội dung file XML hóa đơn tại "${path}". File XML chỉ lưu cục bộ trong IndexedDB.`
      );
    }
    return val.length + 1;
  }

  if (isBinaryLike(val)) {
    throw new Error(
      `[CloudNumbersOnlyGuard:${contextLabel}] Phát hiện dữ liệu nhị phân (Blob/File/ArrayBuffer) tại "${path}". Tuyệt đối không gửi file lên Cloud.`
    );
  }

  if (Array.isArray(val)) {
    let bytes = 8;
    for (let i = 0; i < val.length; i++) {
      bytes += scanValue(val[i], `${path}[${i}]`, contextLabel);
    }
    return bytes;
  }

  if (typeof val === 'object') {
    // Allow Firestore FieldValue sentinels (serverTimestamp(), deleteField(), etc.)
    const ctorName = (val as { constructor?: { name?: string } }).constructor?.name || '';
    if (ctorName && ctorName !== 'Object' && ctorName !== 'Timestamp') {
      return 32;
    }

    let bytes = 16;
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      const lowerKey = k.toLowerCase();
      if (FORBIDDEN_CLOUD_KEYS.has(lowerKey)) {
        throw new Error(
          `[CloudNumbersOnlyGuard:${contextLabel}] Khóa bị cấm gửi lên Cloud "${path}.${k}". File gốc phải giữ 100% tại máy người dùng.`
        );
      }
      bytes += k.length + 1 + scanValue(v, path ? `${path}.${k}` : k, contextLabel);
    }
    return bytes;
  }

  return 8;
}

/**
 * Hard guard executed before EVERY Cloud Firestore write in Stream 2 (CLOUD_HYBRID).
 * Guarantees zero raw invoice files (XML/PDF/ZIP/XLSX/CSV/images/Blobs/parsedItems) leak to Cloud.
 */
export function assertNumbersOnlyPayload(payload: Record<string, unknown>, contextLabel: string): void {
  const estimatedBytes = scanValue(payload, '', contextLabel);
  if (estimatedBytes > MAX_PAYLOAD_BYTES) {
    throw new Error(
      `[CloudNumbersOnlyGuard:${contextLabel}] Dung lượng bản ghi vượt ngưỡng số liệu nhẹ (${Math.round(
        estimatedBytes / 1024
      )} KB > 128 KB).`
    );
  }
}

/**
 * Estimates serialized Firestore document size in bytes (including key overhead).
 */
export function estimateFirestoreDocBytes(docData: Record<string, unknown>): number {
  try {
    const raw = JSON.stringify(docData);
    return Math.max(64, new TextEncoder().encode(raw).length + 64);
  } catch {
    return 512;
  }
}
