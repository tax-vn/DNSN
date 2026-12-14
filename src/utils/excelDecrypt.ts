import * as XLSX from 'xlsx';
import { CostingMethod, IndustryType, VatFilingCycle, VatMethod } from '../types/inventory';
import { INDUSTRY_PRESETS } from './industryPresets';
import { normalizeMatchKey, normalizeMst, normalizeSpaces } from './normalize';

export interface CompanyExcelImportRow {
  rowNumber: number;
  name: string;
  mst: string;
  address: string;
  industryType: IndustryType;
  vatMethod: VatMethod;
  vatFilingCycle: VatFilingCycle;
  costingMethod: CostingMethod;
  codePrefix: string;
  referenceLabel: string;
  gdtUsername: string;
  gdtPassword: string;
}

const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

const BLOCK_KEY_VERIFIER_INPUT = new Uint8Array([0xfe, 0xa7, 0xd2, 0x76, 0x3b, 0x4b, 0x9e, 0x79]);
const BLOCK_KEY_VERIFIER_VALUE = new Uint8Array([0xd7, 0xaa, 0x0f, 0x6d, 0x30, 0x61, 0x34, 0x4e]);
const BLOCK_KEY_ENCRYPTED_KEY = new Uint8Array([0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6]);

function isOle2Header(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== OLE2_MAGIC[i]) return false;
  }
  return true;
}

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function uint32LE(value: number): Uint8Array {
  const out = new Uint8Array(4);
  const view = new DataView(out.buffer);
  view.setUint32(0, value >>> 0, true);
  return out;
}

function stringToUtf16LE(str: string): Uint8Array {
  const out = new Uint8Array(str.length * 2);
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    out[i * 2] = code & 0xff;
    out[i * 2 + 1] = (code >>> 8) & 0xff;
  }
  return out;
}

function toWebCryptoHash(alg: string): 'SHA-1' | 'SHA-256' | 'SHA-384' | 'SHA-512' {
  const upper = alg.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (upper === 'SHA512') return 'SHA-512';
  if (upper === 'SHA384') return 'SHA-384';
  if (upper === 'SHA256') return 'SHA-256';
  if (upper === 'SHA1') return 'SHA-1';
  throw new Error(`Thuật toán băm mã hóa Excel không được hỗ trợ: ${alg}`);
}

async function digestHash(alg: 'SHA-1' | 'SHA-256' | 'SHA-384' | 'SHA-512', data: Uint8Array): Promise<Uint8Array> {
  const buf = new ArrayBuffer(data.byteLength);
  new Uint8Array(buf).set(data);
  const res = await window.crypto.subtle.digest(alg, buf);
  return new Uint8Array(res);
}

function adjustKeyOrIvLength(bytes: Uint8Array, targetLen: number, padByte: number): Uint8Array {
  const out = new Uint8Array(targetLen);
  if (bytes.length >= targetLen) {
    out.set(bytes.subarray(0, targetLen));
  } else {
    out.set(bytes);
    out.fill(padByte, bytes.length);
  }
  return out;
}

/**
 * Raw AES-CBC decryption without PKCS#7 padding requirement (MS-OFFCRYPTO uses zero-padding).
 * Appends a forged PKCS#7 padding block via AES-CBC(iv=lastCipherBlock, plaintext="")
 * so Web Crypto's native AES-CBC decrypt returns exact raw plaintext bytes.
 */
async function aesCbcDecryptNoPad(
  keyBytes: Uint8Array,
  ivBytes: Uint8Array,
  ciphertext: Uint8Array
): Promise<Uint8Array> {
  if (ciphertext.length === 0) return new Uint8Array(0);
  if (ciphertext.length % 16 !== 0) {
    throw new Error('Dữ liệu mã hóa Excel không đúng bội số khối 16 byte.');
  }
  const keyBuf = new ArrayBuffer(keyBytes.byteLength);
  new Uint8Array(keyBuf).set(keyBytes);
  const cryptoKey = await window.crypto.subtle.importKey(
    'raw',
    keyBuf,
    { name: 'AES-CBC' },
    false,
    ['encrypt', 'decrypt']
  );

  const lastBlock = ciphertext.subarray(ciphertext.length - 16);
  const lastBlockBuf = new ArrayBuffer(16);
  new Uint8Array(lastBlockBuf).set(lastBlock);

  const padBlockBuf = await window.crypto.subtle.encrypt(
    { name: 'AES-CBC', iv: lastBlockBuf },
    cryptoKey,
    new ArrayBuffer(0)
  );
  const padBlock = new Uint8Array(padBlockBuf);

  const combined = new Uint8Array(ciphertext.length + 16);
  combined.set(ciphertext, 0);
  combined.set(padBlock, ciphertext.length);

  const ivBuf = new ArrayBuffer(16);
  new Uint8Array(ivBuf).set(ivBytes.subarray(0, 16));

  const plainBuf = await window.crypto.subtle.decrypt(
    { name: 'AES-CBC', iv: ivBuf },
    cryptoKey,
    combined.buffer
  );
  return new Uint8Array(plainBuf);
}

async function decryptAgileOfficeXlsx(
  encryptionInfoBytes: Uint8Array,
  encryptedPackageBytes: Uint8Array,
  password: string
): Promise<Uint8Array> {
  if (!window.crypto?.subtle) {
    throw new Error('Trình duyệt không hỗ trợ Web Crypto để giải mã file Excel có mật khẩu.');
  }

  const infoView = new DataView(
    encryptionInfoBytes.buffer,
    encryptionInfoBytes.byteOffset,
    encryptionInfoBytes.byteLength
  );
  const vMajor = infoView.getUint16(0, true);
  const vMinor = infoView.getUint16(2, true);

  if (vMajor !== 4 || vMinor !== 4) {
    throw new Error(
      'File Excel đang dùng chuẩn mã hóa cũ chưa được hỗ trợ trực tiếp trên trình duyệt. Vui lòng mở file bằng Microsoft Excel 2013+ rồi Lưu lại (.xlsx) và nhập lại.'
    );
  }

  const xmlText = new TextDecoder('utf-8').decode(encryptionInfoBytes.subarray(8)).replace(/\0+$/g, '').trim();
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new Error('Không thể đọc thông tin mã hóa (EncryptionInfo) của file Excel.');
  }

  const keyDataEl = doc.getElementsByTagNameNS('*', 'keyData')[0];
  const encKeyEl = doc.getElementsByTagNameNS('*', 'encryptedKey')[0];
  if (!keyDataEl || !encKeyEl) {
    throw new Error('Cấu trúc mã hóa Agile của file Excel không đầy đủ.');
  }

  const keyDataSalt = base64ToBytes(keyDataEl.getAttribute('saltValue') || '');
  const keyDataHashAlg = toWebCryptoHash(keyDataEl.getAttribute('hashAlgorithm') || 'SHA512');
  const keyDataBlockSize = parseInt(keyDataEl.getAttribute('blockSize') || '16', 10);

  const encSalt = base64ToBytes(encKeyEl.getAttribute('saltValue') || '');
  const encSaltSize = parseInt(encKeyEl.getAttribute('saltSize') || String(encSalt.length), 10);
  const spinCount = parseInt(encKeyEl.getAttribute('spinCount') || '100000', 10);
  const encHashAlg = toWebCryptoHash(encKeyEl.getAttribute('hashAlgorithm') || 'SHA512');
  const encHashSize = parseInt(encKeyEl.getAttribute('hashSize') || '64', 10);
  const encKeyBits = parseInt(encKeyEl.getAttribute('keyBits') || '256', 10);
  const encBlockSize = parseInt(encKeyEl.getAttribute('blockSize') || '16', 10);
  const encKeyLen = Math.floor(encKeyBits / 8);

  const encVerifierHashInput = base64ToBytes(encKeyEl.getAttribute('encryptedVerifierHashInput') || '');
  const encVerifierHashValue = base64ToBytes(encKeyEl.getAttribute('encryptedVerifierHashValue') || '');
  const encKeyValue = base64ToBytes(encKeyEl.getAttribute('encryptedKeyValue') || '');

  // Step 1: Derive H_final per MS-OFFCRYPTO §2.3.4.11
  const pwUtf16 = stringToUtf16LE(password);
  let h = await digestHash(encHashAlg, concatBytes(encSalt, pwUtf16));
  for (let i = 0; i < spinCount; i++) {
    h = await digestHash(encHashAlg, concatBytes(uint32LE(i), h));
  }

  const deriveKey = async (blockKey: Uint8Array): Promise<Uint8Array> => {
    const hashed = await digestHash(encHashAlg, concatBytes(h, blockKey));
    return adjustKeyOrIvLength(hashed, encKeyLen, 0x36);
  };

  const ivEnc = adjustKeyOrIvLength(encSalt, encBlockSize, 0x36);

  // Step 2: Verify password using VerifierHashInput & VerifierHashValue
  const keyVerifierInput = await deriveKey(BLOCK_KEY_VERIFIER_INPUT);
  const keyVerifierValue = await deriveKey(BLOCK_KEY_VERIFIER_VALUE);
  const decryptedVerifierInput = await aesCbcDecryptNoPad(keyVerifierInput, ivEnc, encVerifierHashInput);
  const computedVerifierHash = await digestHash(encHashAlg, decryptedVerifierInput.subarray(0, encSaltSize));
  const decryptedVerifierHash = await aesCbcDecryptNoPad(keyVerifierValue, ivEnc, encVerifierHashValue);

  const checkLen = Math.min(encHashSize, computedVerifierHash.length, decryptedVerifierHash.length);
  for (let i = 0; i < checkLen; i++) {
    if (computedVerifierHash[i] !== decryptedVerifierHash[i]) {
      throw new Error('Mật khẩu mở file Excel không chính xác. Vui lòng kiểm tra lại.');
    }
  }

  // Step 3: Decrypt document secret key
  const keyForSecret = await deriveKey(BLOCK_KEY_ENCRYPTED_KEY);
  const secretKeyFull = await aesCbcDecryptNoPad(keyForSecret, ivEnc, encKeyValue);
  const secretKey = secretKeyFull.subarray(0, encKeyLen);

  // Step 4: Decrypt EncryptedPackage in 4096-byte segments
  if (encryptedPackageBytes.length < 8) {
    throw new Error('Dữ liệu EncryptedPackage bị lỗi.');
  }
  const pkgView = new DataView(
    encryptedPackageBytes.buffer,
    encryptedPackageBytes.byteOffset,
    encryptedPackageBytes.byteLength
  );
  const origSizeLow = pkgView.getUint32(0, true);
  const origSizeHigh = pkgView.getUint32(4, true);
  const origSize = origSizeLow + origSizeHigh * 0x100000000;

  const encryptedData = encryptedPackageBytes.subarray(8);
  const decryptedAll = new Uint8Array(encryptedData.length);
  const segmentSize = 4096;

  let offset = 0;
  let segIndex = 0;
  while (offset < encryptedData.length) {
    const end = Math.min(offset + segmentSize, encryptedData.length);
    const segment = encryptedData.subarray(offset, end);
    const ivHash = await digestHash(keyDataHashAlg, concatBytes(keyDataSalt, uint32LE(segIndex)));
    const segIv = adjustKeyOrIvLength(ivHash, keyDataBlockSize, 0x36);
    const plainSegment = await aesCbcDecryptNoPad(secretKey, segIv, segment);
    decryptedAll.set(plainSegment, offset);
    offset = end;
    segIndex += 1;
  }

  return decryptedAll.subarray(0, Math.min(origSize, decryptedAll.length));
}

export class ExcelPasswordRequiredError extends Error {
  constructor(message = 'File Excel có đặt mật khẩu bảo vệ. Vui lòng nhập mật khẩu mở file.') {
    super(message);
    this.name = 'ExcelPasswordRequiredError';
  }
}

/**
 * Reads both normal (.xlsx/.xls) and password-protected (.xlsx Agile AES-256 or .xls) Excel files.
 */
export async function readExcelWorkbook(file: File, password?: string): Promise<XLSX.WorkBook> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);

  if (isOle2Header(bytes)) {
    try {
      const cfb = XLSX.CFB.read(bytes, { type: 'array' });
      const encInfo = XLSX.CFB.find(cfb, '/EncryptionInfo');
      const encPkg = XLSX.CFB.find(cfb, '/EncryptedPackage');

      if (encInfo && encPkg) {
        const cleanPass = password ?? '';
        if (!cleanPass) {
          throw new ExcelPasswordRequiredError();
        }
        const encInfoBytes = new Uint8Array(encInfo.content as Uint8Array | number[]);
        const encPkgBytes = new Uint8Array(encPkg.content as Uint8Array | number[]);
        const decryptedZip = await decryptAgileOfficeXlsx(encInfoBytes, encPkgBytes, cleanPass);
        return XLSX.read(decryptedZip, { type: 'array', cellDates: false });
      }
    } catch (err) {
      if (err instanceof ExcelPasswordRequiredError) throw err;
      const msg = (err as Error)?.message || '';
      if (
        msg.includes('Mật khẩu mở file Excel') ||
        msg.includes('chuẩn mã hóa cũ') ||
        msg.includes('Web Crypto') ||
        msg.includes('EncryptionInfo')
      ) {
        throw err;
      }
      // Fall through to standard XLSX.read for unencrypted .xls files
    }
  }

  try {
    return XLSX.read(bytes, {
      type: 'array',
      cellDates: false,
      ...(password ? { password } : {}),
    });
  } catch (err) {
    const msg = String((err as Error)?.message || '').toLowerCase();
    if (msg.includes('password') || msg.includes('encrypted')) {
      throw new ExcelPasswordRequiredError(
        password
          ? 'Mật khẩu mở file Excel không chính xác hoặc định dạng mã hóa không tương thích.'
          : 'File Excel có đặt mật khẩu bảo vệ. Vui lòng nhập mật khẩu mở file.'
      );
    }
    throw err;
  }
}

function parseIndustryTypeCell(raw: string): IndustryType {
  const k = normalizeMatchKey(raw);
  if (!k) return 'TRADE';
  if (k === 'auto' || k === 'auto_garage' || k.includes('o to') || k.includes('garage') || k.includes('phu tung') || k.includes('sua chua')) {
    return 'AUTO';
  }
  if (k === 'construction' || k.includes('xay dung') || k.includes('cong trinh') || k.includes('m&e') || k.includes('co dien')) {
    return 'CONSTRUCTION';
  }
  if (k === 'manufacturing' || k.includes('san xuat') || k.includes('gia cong') || k.includes('xuong')) {
    return 'MANUFACTURING';
  }
  if (k === 'service' || k === 'tech_service' || k.includes('dich vu') || k.includes('ky thuat') || k.includes('bao tri')) {
    return 'SERVICE';
  }
  if (k === 'custom' || k.includes('tuy chinh')) {
    return 'CUSTOM';
  }
  return 'TRADE';
}

function parseVatMethodCell(raw: string): VatMethod {
  const k = normalizeMatchKey(raw);
  if (k === 'direct' || k.includes('truc tiep')) return 'DIRECT';
  return 'DEDUCTION';
}

function parseVatFilingCycleCell(raw: string): VatFilingCycle {
  const k = normalizeMatchKey(raw);
  if (k === 'quarterly' || k.includes('quy')) return 'QUARTERLY';
  return 'MONTHLY';
}

function parseCostingMethodCell(raw: string): CostingMethod {
  const k = normalizeMatchKey(raw);
  if (k === 'fifo' || k.includes('nhap truoc')) return 'FIFO';
  if (k === 'weighted_moving' || k.includes('tuc thoi') || k.includes('lien hoan') || k.includes('moi lan nhap')) {
    return 'WEIGHTED_MOVING';
  }
  return 'WEIGHTED_END';
}

function cellToString(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

export async function parseCompaniesFromExcel(
  file: File,
  excelPassword?: string
): Promise<CompanyExcelImportRow[]> {
  const wb = await readExcelWorkbook(file, excelPassword);
  const sheetName =
    wb.SheetNames.find((n) => {
      const k = normalizeMatchKey(n);
      return k.includes('doanh nghiep') || k.includes('danh sach') || k.includes('companies');
    }) || wb.SheetNames[0];

  const ws = wb.Sheets[sheetName];
  if (!ws) {
    throw new Error('File Excel không có trang tính hợp lệ.');
  }

  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(ws, {
    header: 1,
    raw: false,
    defval: '',
  });

  if (rawRows.length < 2) {
    throw new Error('File Excel không có dòng dữ liệu doanh nghiệp nào.');
  }

  // Locate header row (first row containing "ten doanh nghiep" or "ma so thue")
  let headerRowIdx = 0;
  for (let i = 0; i < Math.min(rawRows.length, 10); i++) {
    const joined = (rawRows[i] || []).map((c) => normalizeMatchKey(cellToString(c))).join('|');
    if (joined.includes('ten doanh nghiep') || joined.includes('ten cong ty') || joined.includes('ma so thue')) {
      headerRowIdx = i;
      break;
    }
  }

  const headers = (rawRows[headerRowIdx] || []).map((c) => normalizeMatchKey(cellToString(c)));
  const findCol = (matchers: string[]): number => {
    for (const m of matchers) {
      const idx = headers.findIndex((h) => h === m || h.includes(m));
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const colName = findCol(['ten doanh nghiep', 'ten cong ty', 'doanh nghiep', 'name']);
  const colMst = findCol(['ma so thue', 'mst', 'tax code']);
  const colAddr = findCol(['dia chi', 'address']);
  const colIndustry = findCol(['loai hinh', 'nganh nghe', 'industry']);
  const colVatMethod = findCol(['pp tinh thue', 'phuong phap thue', 'thue gtgt', 'vat method']);
  const colVatCycle = findCol(['ky ke khai', 'chu ky thue', 'filing cycle']);
  const colCosting = findCol(['pp gia von', 'phuong phap gia von', 'gia von', 'costing']);
  const colPrefix = findCol(['tien to', 'ma hang', 'prefix']);
  const colRefLabel = findCol(['nhan doi tuong', 'doi tuong theo doi', 'reference']);
  const colGdtUser = findCol(['tai khoan cong thue', 'tai khoan thue', 'user thue', 'username']);
  const colGdtPass = findCol(['mat khau cong thue', 'mat khau thue', 'pass thue', 'password', 'mat khau']);

  if (colName < 0 && colMst < 0) {
    throw new Error(
      'Không tìm thấy cột "Tên doanh nghiệp" hoặc "Mã số thuế". Hãy tải file Excel mẫu để dùng đúng cấu trúc cột.'
    );
  }

  const results: CompanyExcelImportRow[] = [];

  for (let r = headerRowIdx + 1; r < rawRows.length; r++) {
    const row = rawRows[r] || [];
    const name = normalizeSpaces(colName >= 0 ? cellToString(row[colName]) : '');
    const mst = normalizeMst(colMst >= 0 ? cellToString(row[colMst]) : '');

    if (!name && !mst) continue;
    if (normalizeMatchKey(name).startsWith('tong cong')) continue;

    const industryType = parseIndustryTypeCell(colIndustry >= 0 ? cellToString(row[colIndustry]) : '');
    const preset = INDUSTRY_PRESETS[industryType];
    const vatMethod = parseVatMethodCell(colVatMethod >= 0 ? cellToString(row[colVatMethod]) : '');
    const vatFilingCycle = parseVatFilingCycleCell(colVatCycle >= 0 ? cellToString(row[colVatCycle]) : '');
    const costingMethod = parseCostingMethodCell(colCosting >= 0 ? cellToString(row[colCosting]) : '');
    const rawPrefix = colPrefix >= 0 ? cellToString(row[colPrefix]) : '';
    const rawRefLabel = colRefLabel >= 0 ? cellToString(row[colRefLabel]) : '';
    const gdtUserRaw = colGdtUser >= 0 ? cellToString(row[colGdtUser]) : '';
    const gdtPassRaw = colGdtPass >= 0 ? cellToString(row[colGdtPass]) : '';

    results.push({
      rowNumber: r + 1,
      name: name || `Doanh nghiệp MST ${mst}`,
      mst,
      address: normalizeSpaces(colAddr >= 0 ? cellToString(row[colAddr]) : ''),
      industryType,
      vatMethod,
      vatFilingCycle,
      costingMethod,
      codePrefix: (rawPrefix || preset.defaultCodePrefix).toUpperCase().replace(/[^A-Z0-9]/g, '') || preset.defaultCodePrefix,
      referenceLabel: normalizeSpaces(rawRefLabel) || preset.defaultReferenceLabel,
      gdtUsername: normalizeMst(gdtUserRaw) || mst,
      gdtPassword: gdtPassRaw,
    });
  }

  if (results.length === 0) {
    throw new Error('Không tìm thấy dòng doanh nghiệp hợp lệ nào trong file Excel.');
  }

  return results;
}

export function downloadCompanyImportTemplate(): void {
  const wb = XLSX.utils.book_new();
  const headers = [
    'Tên doanh nghiệp',
    'Mã số thuế',
    'Địa chỉ',
    'Loại hình',
    'PP tính thuế GTGT',
    'Kỳ kê khai',
    'PP giá vốn',
    'Tiền tố mã hàng',
    'Nhãn đối tượng theo dõi',
    'Tài khoản cổng Thuế (MST)',
    'Mật khẩu cổng Thuế',
  ];

  const sampleRows = [
    [
      'Công ty TNHH Thương Mại An Khang',
      '0312345678',
      '123 Nguyễn Thị Minh Khai, Q.1, TP.HCM',
      'Thương mại & Phân phối',
      'Khấu trừ',
      'Quý',
      'Bình quân cuối tháng',
      'HH',
      'Đơn hàng / Hợp đồng',
      '0312345678',
      '',
    ],
    [
      'Công ty TNHH Dịch Vụ Ô Tô Minh Phát',
      '0109876543',
      '45 Phạm Văn Đồng, Bắc Từ Liêm, Hà Nội',
      'Ô tô & Phụ tùng (Garage)',
      'Khấu trừ',
      'Tháng',
      'FIFO',
      'PT',
      'Biển số xe',
      '0109876543',
      '',
    ],
  ];

  const ws = XLSX.utils.aoa_to_sheet([headers, ...sampleRows]);

  // Force string format on MST and password columns to preserve leading zeros
  for (let r = 1; r <= sampleRows.length; r++) {
    for (const c of [1, 9, 10]) {
      const ref = XLSX.utils.encode_cell({ r, c });
      if (ws[ref]) {
        ws[ref].t = 's';
        ws[ref].z = '@';
      }
    }
  }

  ws['!cols'] = [
    { wch: 34 },
    { wch: 16 },
    { wch: 34 },
    { wch: 26 },
    { wch: 18 },
    { wch: 14 },
    { wch: 22 },
    { wch: 16 },
    { wch: 24 },
    { wch: 24 },
    { wch: 22 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'DanhSach_DoanhNghiep');

  const guideRows = [
    ['HƯỚNG DẪN NHẬP HÀNG LOẠT HỒ SƠ DOANH NGHIỆP TỪ EXCEL'],
    [''],
    ['1. Bảo mật bằng mật khẩu file Excel:', 'Bạn có thể đặt mật khẩu mở file trong Microsoft Excel (File -> Info -> Protect Workbook -> Encrypt with Password) trước khi lưu. Khi nạp vào phần mềm, hệ thống hỗ trợ nhập mật khẩu mở file ngay trên máy.'],
    ['2. Cột Loại hình chấp nhận:', 'Thương mại & Phân phối | Ô tô & Phụ tùng (Garage) | Xây dựng & Thi công M&E | Sản xuất & Gia công | Dịch vụ kỹ thuật & Bảo trì | Doanh nghiệp tùy chỉnh'],
    ['3. Cột PP tính thuế GTGT:', 'Khấu trừ | Trực tiếp'],
    ['4. Cột Kỳ kê khai:', 'Tháng | Quý'],
    ['5. Cột PP giá vốn:', 'Bình quân cuối tháng | Bình quân tức thời | FIFO'],
    ['6. Biểu thức nhận diện tự động:', 'Hệ thống tự động cấu hình chuẩn theo Loại hình doanh nghiệp; bạn chỉ cần điền Tiền tố mã hàng và Nhãn đối tượng theo dõi (nếu để trống sẽ lấy mặc định theo ngành).'],
    ['7. Tài khoản & Mật khẩu cổng Thuế:', 'Tùy chọn. Nếu có điền, mật khẩu sẽ được mã hóa AES-256 cục bộ bằng mã PIN trước khi lưu trên máy.'],
  ];
  const wsGuide = XLSX.utils.aoa_to_sheet(guideRows);
  wsGuide['!cols'] = [{ wch: 34 }, { wch: 95 }];
  XLSX.utils.book_append_sheet(wb, wsGuide, 'HuongDan');

  XLSX.writeFile(wb, 'Mau_Nhap_DanhSach_DoanhNghiep.xlsx');
}
