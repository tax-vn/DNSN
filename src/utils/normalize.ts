import * as XLSX from 'xlsx';

export function normalizeSpaces(input: unknown): string {
  if (input === null || input === undefined) return '';
  return String(input)
    .replace(/[\r\n\t\u00A0]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function removeVietnameseTones(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

export function normalizeMatchKey(input: unknown): string {
  return removeVietnameseTones(normalizeSpaces(input)).toLowerCase();
}

export function normalizeMst(input: unknown): string {
  return normalizeSpaces(input).replace(/[^0-9-]/g, '');
}

const UNIT_CANONICAL_MAP: Record<string, string> = {
  cai: 'Cái',
  chiec: 'Chiếc',
  bo: 'Bộ',
  hop: 'Hộp',
  thung: 'Thùng',
  kg: 'Kg',
  ki: 'Kg',
  ky: 'Kg',
  kilogram: 'Kg',
  g: 'Gram',
  gr: 'Gram',
  gram: 'Gram',
  tan: 'Tấn',
  ta: 'Tạ',
  yen: 'Yến',
  m: 'Mét',
  met: 'Mét',
  md: 'Mét dài',
  'met dai': 'Mét dài',
  m2: 'm²',
  'm²': 'm²',
  m3: 'm³',
  'm³': 'm³',
  cm: 'cm',
  mm: 'mm',
  l: 'Lít',
  lit: 'Lít',
  ml: 'ml',
  cuon: 'Cuộn',
  cay: 'Cây',
  bao: 'Bao',
  chai: 'Chai',
  lo: 'Lọ',
  can: 'Can',
  binh: 'Bình',
  tam: 'Tấm',
  thanh: 'Thanh',
  doi: 'Đôi',
  cap: 'Cặp',
  soi: 'Sợi',
  day: 'Dây',
  bong: 'Bóng',
  vien: 'Viên',
  goi: 'Gói',
  bich: 'Bịch',
  tui: 'Túi',
  to: 'Tờ',
  quyen: 'Quyển',
  cuon_so: 'Quyển',
  lan: 'Lần',
  gio: 'Giờ',
  ngay: 'Ngày',
  thang: 'Tháng',
  cong: 'Công',
  xe: 'Xe',
  chiec_xe: 'Xe',
  suat: 'Suất',
  ca: 'Ca',
  loc: 'Lốc',
  ket: 'Két',
  phuy: 'Phuy',
  tuyp: 'Tuýp',
  ong: 'Ống',
  con: 'Con',
  mieng: 'Miếng',
  khuc: 'Khúc',
  cu: 'Củ',
  qua: 'Quả',
};

export function normalizeUnit(raw: unknown): string {
  const cleaned = normalizeSpaces(raw);
  if (!cleaned) return '';
  const key = removeVietnameseTones(cleaned).toLowerCase();
  if (UNIT_CANONICAL_MAP[key]) {
    return UNIT_CANONICAL_MAP[key];
  }
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1).toLowerCase();
}

/**
 * Normalize Vietnamese item display name (collapse whitespace, clean punctuation spacing)
 */
export function normalizeDisplayName(raw: unknown): string {
  return normalizeSpaces(raw);
}

/**
 * Compute normalized similarity score (0..100) between two product names
 * using a blend of Levenshtein ratio and token overlap (Dice coefficient).
 */
export function computeNameSimilarity(nameA: string, nameB: string): number {
  const a = normalizeMatchKey(nameA).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  const b = normalizeMatchKey(nameB).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

  if (!a || !b) return 0;
  if (a === b) return 100;

  // Token Dice coefficient
  const tokensA = new Set(a.split(' ').filter((t) => t.length >= 2));
  const tokensB = new Set(b.split(' ').filter((t) => t.length >= 2));
  let intersection = 0;
  tokensA.forEach((t) => {
    if (tokensB.has(t)) intersection++;
  });
  const dice =
    tokensA.size + tokensB.size > 0 ? (2 * intersection) / (tokensA.size + tokensB.size) : 0;

  // Levenshtein distance
  const m = a.length;
  const n = b.length;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  const levRatio = 1 - dp[n] / Math.max(m, n);

  // Substring bonus when one name is a tightened version of the other
  const containsBonus = a.length >= 5 && b.length >= 5 && (a.includes(b) || b.includes(a)) ? 0.12 : 0;

  const score = Math.min(1, levRatio * 0.48 + dice * 0.52 + containsBonus);
  return Math.round(score * 100);
}

/**
 * Parse Vietnamese date strings (dd/mm/yyyy, d/m/yyyy, yyyy-mm-dd) or Excel serial date numbers
 * into canonical YYYY-MM-DD.
 */
export function parseVietnameseDate(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === '') return null;

  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const y = raw.getFullYear();
    const m = String(raw.getMonth() + 1).padStart(2, '0');
    const d = String(raw.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 80000) {
    const parsed = XLSX.SSF.parse_date_code(raw);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return `${String(parsed.y).padStart(4, '0')}-${String(parsed.m).padStart(2, '0')}-${String(
        parsed.d
      ).padStart(2, '0')}`;
    }
  }

  const s = normalizeSpaces(raw);
  if (!s) return null;

  // dd/mm/yyyy or d/m/yyyy or dd-mm-yyyy (with optional time suffix)
  const dmy = s.match(/^(\d{1,2})[\/\-.\s](\d{1,2})[\/\-.\s](\d{2,4})/);
  if (dmy) {
    const day = parseInt(dmy[1], 10);
    const month = parseInt(dmy[2], 10);
    let year = parseInt(dmy[3], 10);
    if (year < 100) year += 2000;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 1990 && year <= 2100) {
      return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // yyyy-mm-dd or yyyy/mm/dd
  const ymd = s.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
  if (ymd) {
    const year = parseInt(ymd[1], 10);
    const month = parseInt(ymd[2], 10);
    const day = parseInt(ymd[3], 10);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // Numeric string representing Excel serial date
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const num = Number(s);
    const parsed = XLSX.SSF.parse_date_code(num);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return `${String(parsed.y).padStart(4, '0')}-${String(parsed.m).padStart(2, '0')}-${String(
        parsed.d
      ).padStart(2, '0')}`;
    }
  }

  return null;
}

/**
 * Parse GDT API (`tdlap`, `ntbao`) or Circular 78 XML (`<NLap>`) date/timestamp into exact Vietnam (UTC+7) YYYY-MM-DD.
 * Prevents the critical 1-day backward date shift when GDT returns UTC timestamps like "2026-11-30T17:00:00Z"
 * representing midnight "2026-12-01 00:00:00+07:00" in Vietnam.
 */
export function parseVietnamInvoiceDate(raw: unknown): string {
  if (raw === null || raw === undefined || raw === '') return '';

  const formatUtcPlus7 = (epochMs: number): string => {
    const vn = new Date(epochMs + 7 * 60 * 60 * 1000);
    const y = vn.getUTCFullYear();
    const m = vn.getUTCMonth() + 1;
    const d = vn.getUTCDate();
    if (y < 1990 || y > 2100) return '';
    return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  };

  if (typeof raw === 'number' && Number.isFinite(raw)) {
    if (raw > 1e11) return formatUtcPlus7(raw);
    if (raw > 1e8) return formatUtcPlus7(raw * 1000);
    return '';
  }

  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return formatUtcPlus7(raw.getTime());
  }

  const s = normalizeSpaces(raw);
  if (!s) return '';

  // 1. ISO datetime with explicit timezone suffix (Z or ±HH:MM or ±HHMM) -> shift accurately to Vietnam UTC+7
  if (/^\d{4}-\d{1,2}-\d{1,2}[T\s]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
    const normalizedIso = s.replace(' ', 'T').replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
    const parsedMs = Date.parse(normalizedIso);
    if (!Number.isNaN(parsedMs)) {
      return formatUtcPlus7(parsedMs);
    }
  }

  // 2. Date-only or naive local YYYY-MM-DD / YYYY/MM/DD (no timezone suffix -> already Vietnam local date)
  const ymd = s.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})(?:$|[\sT])/);
  if (ymd) {
    const year = parseInt(ymd[1], 10);
    const month = parseInt(ymd[2], 10);
    const day = parseInt(ymd[3], 10);
    if (year >= 1990 && year <= 2100 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // 3. Vietnamese DD/MM/YYYY or D/M/YYYY or DD-MM-YYYY (with optional time)
  const dmy = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})(?:$|[\sT])/);
  if (dmy) {
    const day = parseInt(dmy[1], 10);
    const month = parseInt(dmy[2], 10);
    let year = parseInt(dmy[3], 10);
    if (year < 100) year += 2000;
    if (year >= 1990 && year <= 2100 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // 4. Compact YYYYMMDD
  const compact = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (compact) {
    const year = parseInt(compact[1], 10);
    const month = parseInt(compact[2], 10);
    const day = parseInt(compact[3], 10);
    if (year >= 1990 && year <= 2100 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${compact[1]}-${compact[2]}-${compact[3]}`;
    }
  }

  // 5. Fallback Date.parse shifted to Vietnam UTC+7
  const fallbackMs = Date.parse(s);
  if (!Number.isNaN(fallbackMs)) {
    return formatUtcPlus7(fallbackMs);
  }
  return '';
}

export function formatDisplayDate(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function getPeriodKey(isoDate: string): string {
  return isoDate.slice(0, 7); // YYYY-MM
}

export function formatPeriodLabel(periodKey: string): string {
  const [y, m] = periodKey.split('-');
  if (!y || !m) return periodKey;
  return `Tháng ${parseInt(m, 10)}/${y}`;
}

export function getMonthDateRange(periodKey: string): { from: string; to: string } {
  const [yStr, mStr] = periodKey.split('-');
  const y = parseInt(yStr, 10);
  const m = parseInt(mStr, 10);
  const lastDay = new Date(y, m, 0).getDate();
  return {
    from: `${yStr}-${mStr}-01`,
    to: `${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}`,
  };
}

export function getQuarterDateRange(year: number, quarter: number): { from: string; to: string } {
  const startMonth = (quarter - 1) * 3 + 1;
  const endMonth = startMonth + 2;
  const lastDay = new Date(year, endMonth, 0).getDate();
  return {
    from: `${year}-${String(startMonth).padStart(2, '0')}-01`,
    to: `${year}-${String(endMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
  };
}

export function daysBetween(isoFrom: string, isoTo: string): number {
  const a = new Date(`${isoFrom}T00:00:00Z`).getTime();
  const b = new Date(`${isoTo}T00:00:00Z`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.floor((b - a) / (1000 * 60 * 60 * 24));
}

export function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function makeInvoiceUniqueKey(
  companyId: string,
  type: string,
  mst: string,
  serialNo: string,
  invoiceNo: string
): string {
  return [
    companyId,
    type,
    normalizeSpaces(mst),
    normalizeSpaces(serialNo).toUpperCase(),
    normalizeSpaces(invoiceNo),
  ].join('|');
}

export function createId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}
