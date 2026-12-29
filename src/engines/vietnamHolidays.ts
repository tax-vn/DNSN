import { AttendanceCode, PayrollEmployee, PayrollWorkSchedule } from '../types/payroll';

export interface HolidayEntry {
  date: string; // YYYY-MM-DD
  name: string;
}

/**
 * Official solar-converted Lunar holidays in Vietnam (Tết Nguyên Đán 5 official days + Giỗ Tổ Hùng Vương 10/3 ÂL)
 * Covers 2022–2030 accurately according to Vietnam Labor Code.
 */
const LUNAR_HOLIDAYS_BY_YEAR: Record<number, { tetDays: string[]; hungVuong: string }> = {
  2022: {
    tetDays: ['2022-01-31', '2022-02-01', '2022-02-02', '2022-02-03', '2022-02-04'],
    hungVuong: '2022-04-10',
  },
  2023: {
    tetDays: ['2023-01-20', '2023-01-21', '2023-01-22', '2023-01-23', '2023-01-24', '2023-01-25', '2023-01-26'],
    hungVuong: '2023-04-29',
  },
  2024: {
    tetDays: ['2024-02-08', '2024-02-09', '2024-02-10', '2024-02-11', '2024-02-12', '2024-02-13', '2024-02-14'],
    hungVuong: '2024-04-18',
  },
  2025: {
    tetDays: ['2025-01-27', '2025-01-28', '2025-01-29', '2025-01-30', '2025-01-31'],
    hungVuong: '2025-04-07',
  },
  2026: {
    tetDays: ['2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19', '2026-02-20'],
    hungVuong: '2026-04-26',
  },
  2027: {
    tetDays: ['2027-02-05', '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09', '2027-02-10'],
    hungVuong: '2027-04-16',
  },
  2028: {
    tetDays: ['2028-01-25', '2028-01-26', '2028-01-27', '2028-01-28', '2028-01-29'],
    hungVuong: '2028-04-04',
  },
  2029: {
    tetDays: ['2029-02-12', '2029-02-13', '2029-02-14', '2029-02-15', '2029-02-16'],
    hungVuong: '2029-04-23',
  },
  2030: {
    tetDays: ['2030-02-02', '2030-02-03', '2030-02-04', '2030-02-05', '2030-02-06', '2030-02-07'],
    hungVuong: '2030-04-12',
  },
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatIsoDate(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

export function getDaysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

/**
 * Day of week: 0 = Sunday, 1 = Monday, ..., 6 = Saturday
 */
export function getDayOfWeek(year: number, month: number, day: number): number {
  return new Date(year, month - 1, day).getDay();
}

export function getVietnameseWeekdayShort(dow: number): string {
  const labels = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  return labels[dow] ?? '';
}

export function isWeekendDay(dow: number, schedule: PayrollWorkSchedule): boolean {
  if (schedule === 'MON_FRI') {
    return dow === 0 || dow === 6;
  }
  return dow === 0;
}

function addDaysIso(iso: string, delta: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

function getDayOfWeekFromIso(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).getDay();
}

/**
 * Returns Map<YYYY-MM-DD, HolidayName> for Vietnam official public holidays in a given year,
 * including automatic compensatory day-off when fixed holidays fall on weekend.
 */
export function getVietnamHolidaysForYear(
  year: number,
  workSchedule: PayrollWorkSchedule = 'MON_FRI',
  extraHolidayDates: string[] = []
): Map<string, string> {
  const map = new Map<string, string>();

  const registerWithCompensatory = (iso: string, label: string) => {
    map.set(iso, label);
    const dow = getDayOfWeekFromIso(iso);
    if (isWeekendDay(dow, workSchedule)) {
      let next = addDaysIso(iso, 1);
      while (isWeekendDay(getDayOfWeekFromIso(next), workSchedule) || map.has(next)) {
        next = addDaysIso(next, 1);
      }
      if (next.startsWith(`${year}-`)) {
        map.set(next, `Nghỉ bù ${label}`);
      }
    }
  };

  // 1. Tết Dương lịch 01/01
  registerWithCompensatory(`${year}-01-01`, 'Tết Dương lịch');

  // 2. Tết Nguyên Đán & Giỗ Tổ Hùng Vương
  const lunar = LUNAR_HOLIDAYS_BY_YEAR[year];
  if (lunar) {
    lunar.tetDays.forEach((d, idx) => {
      map.set(d, idx === 0 ? 'Nghỉ Tết Nguyên Đán' : 'Tết Nguyên Đán');
    });
    registerWithCompensatory(lunar.hungVuong, 'Giỗ Tổ Hùng Vương (10/3 ÂL)');
  }

  // 3. 30/4 & 01/5
  registerWithCompensatory(`${year}-04-30`, 'Ngày Chiến thắng 30/4');
  registerWithCompensatory(`${year}-05-01`, 'Ngày Quốc tế Lao động 1/5');

  // 4. Quốc khánh 02/9 + 1 ngày liền kề (thường 01/9 hoặc 03/9)
  const sep2 = `${year}-09-02`;
  const sep2Dow = getDayOfWeekFromIso(sep2);
  const adjacent = sep2Dow === 2 || sep2Dow === 3 ? `${year}-09-01` : `${year}-09-03`;
  map.set(sep2, 'Quốc khánh 2/9');
  map.set(adjacent, 'Nghỉ Quốc khánh (liền kề)');

  // Compensatory if either falls on weekend
  for (const d of [sep2, adjacent]) {
    if (isWeekendDay(getDayOfWeekFromIso(d), workSchedule)) {
      let next = addDaysIso(d, 1);
      while (isWeekendDay(getDayOfWeekFromIso(next), workSchedule) || map.has(next)) {
        next = addDaysIso(next, 1);
      }
      if (next.startsWith(`${year}-`)) {
        map.set(next, 'Nghỉ bù Quốc khánh');
      }
    }
  }

  // 5. User custom holiday dates
  for (const customIso of extraHolidayDates) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(customIso) && customIso.startsWith(`${year}-`)) {
      if (!map.has(customIso)) {
        map.set(customIso, 'Nghỉ lễ công ty');
      }
    }
  }

  return map;
}

/**
 * Standard working days in a month (total non-weekend days; official holidays on weekdays count as paid L days).
 */
export function computeStandardWorkingDays(
  year: number,
  month: number,
  workSchedule: PayrollWorkSchedule
): number {
  const daysInMonth = getDaysInMonth(year, month);
  let count = 0;
  for (let d = 1; d <= daysInMonth; d++) {
    const dow = getDayOfWeek(year, month, d);
    if (!isWeekendDay(dow, workSchedule)) {
      count += 1;
    }
  }
  return count;
}

export function isEmployeeActiveInMonth(
  employee: PayrollEmployee,
  year: number,
  month: number
): boolean {
  const effectiveEndDate = employee.endDate || employee.resignationDate || '';
  // If archived/resigned without any endDate, exclude from all payroll months.
  // If archived/resigned WITH an endDate/resignationDate, preserve historical worked months up to that date
  // for accurate 05/KK-TNCN & 05/QTT-TNCN reconciliation, while automatically excluding all months thereafter.
  if (!employee.active && !effectiveEndDate) return false;
  const monthStart = formatIsoDate(year, month, 1);
  const monthEnd = formatIsoDate(year, month, getDaysInMonth(year, month));
  if (employee.startDate && employee.startDate > monthEnd) return false;
  if (effectiveEndDate && effectiveEndDate < monthStart) return false;
  return true;
}

/**
 * Generate a realistic day-by-day attendance map (1..daysInMonth) for an employee in a given month.
 * Respects startDate, endDate, weekends (CN), Vietnam public holidays (L), and normal working days (X).
 */
export function generateEmployeeMonthDays(
  employee: PayrollEmployee,
  year: number,
  month: number,
  workSchedule: PayrollWorkSchedule,
  holidayMap: Map<string, string>
): Record<number, AttendanceCode> {
  const daysInMonth = getDaysInMonth(year, month);
  const days: Record<number, AttendanceCode> = {};

  for (let d = 1; d <= daysInMonth; d++) {
    const iso = formatIsoDate(year, month, d);
    if (employee.startDate && iso < employee.startDate) {
      days[d] = '';
      continue;
    }
    if (employee.endDate && iso > employee.endDate) {
      days[d] = '';
      continue;
    }
    const dow = getDayOfWeek(year, month, d);
    if (isWeekendDay(dow, workSchedule)) {
      days[d] = 'CN';
      continue;
    }
    if (holidayMap.has(iso)) {
      days[d] = 'L';
      continue;
    }
    days[d] = 'X';
  }

  return days;
}

export const ATTENDANCE_SYMBOLS: {
  code: AttendanceCode;
  label: string;
  shortDesc: string;
  paidValue: number;
  badgeClass: string;
}[] = [
  {
    code: 'X',
    label: 'X',
    shortDesc: 'Đủ công (1,0)',
    paidValue: 1,
    badgeClass: 'bg-white text-slate-800 border-slate-200',
  },
  {
    code: 'X/2',
    label: 'X/2',
    shortDesc: 'Nửa công (0,5)',
    paidValue: 0.5,
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
  },
  {
    code: 'P',
    label: 'P',
    shortDesc: 'Nghỉ phép hưởng lương (1,0)',
    paidValue: 1,
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  {
    code: 'L',
    label: 'L',
    shortDesc: 'Nghỉ lễ/Tết hưởng lương (1,0)',
    paidValue: 1,
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  {
    code: 'OT',
    label: 'OT',
    shortDesc: 'Đủ công + Tăng ca',
    paidValue: 1,
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  },
  {
    code: 'KL',
    label: 'KL',
    shortDesc: 'Nghỉ không lương (0)',
    paidValue: 0,
    badgeClass: 'bg-red-50 text-red-700 border-red-200',
  },
  {
    code: 'CN',
    label: 'CN',
    shortDesc: 'Nghỉ cuối tuần (0)',
    paidValue: 0,
    badgeClass: 'bg-slate-100 text-slate-400 border-slate-200',
  },
  {
    code: '',
    label: '—',
    shortDesc: 'Chưa vào / Đã nghỉ việc',
    paidValue: 0,
    badgeClass: 'bg-slate-50 text-slate-300 border-slate-100',
  },
];

export const ATTENDANCE_CYCLE_ORDER: AttendanceCode[] = ['X', 'X/2', 'P', 'L', 'KL', 'OT', 'CN', ''];
