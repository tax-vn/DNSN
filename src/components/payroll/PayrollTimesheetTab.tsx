import React, { useMemo, useState } from 'react';
import { Lock, Printer, RefreshCw } from 'lucide-react';
import {
  AttendanceCode,
  PayrollMonthRecord,
  PayrollYearPlan,
} from '../../types/payroll';
import {
  ATTENDANCE_CYCLE_ORDER,
  ATTENDANCE_SYMBOLS,
  formatIsoDate,
  getDayOfWeek,
  getDaysInMonth,
  getVietnamHolidaysForYear,
  getVietnameseWeekdayShort,
  isWeekendDay,
} from '../../engines/vietnamHolidays';

interface PayrollTimesheetTabProps {
  yearPlan: PayrollYearPlan;
  months: PayrollMonthRecord[];
  selectedMonth: number;
  onSelectMonth: (month: number) => void;
  onUpdateDayCell: (month: number, employeeId: string, day: number, code: AttendanceCode) => void;
  onUpdateOtHours: (month: number, employeeId: string, otHours: number) => void;
  onRegenerateMonth: (month: number) => void;
  onOpenPrintTimesheet: () => void;
}

const SYMBOL_STYLE: Record<AttendanceCode, string> = {
  X: 'bg-white text-slate-800 hover:bg-blue-50',
  'X/2': 'bg-sky-50 text-sky-800 font-semibold hover:bg-sky-100',
  P: 'bg-emerald-50 text-emerald-800 font-semibold hover:bg-emerald-100',
  L: 'bg-amber-50 text-amber-800 font-semibold hover:bg-amber-100',
  OT: 'bg-indigo-50 text-indigo-800 font-semibold hover:bg-indigo-100',
  KL: 'bg-red-50 text-red-700 font-semibold hover:bg-red-100',
  CN: 'bg-slate-100 text-slate-400 hover:bg-slate-200',
  '': 'bg-slate-50 text-slate-300 hover:bg-slate-100',
};

export const PayrollTimesheetTab: React.FC<PayrollTimesheetTabProps> = ({
  yearPlan,
  months,
  selectedMonth,
  onSelectMonth,
  onUpdateDayCell,
  onUpdateOtHours,
  onRegenerateMonth,
  onOpenPrintTimesheet,
}) => {
  // 'CYCLE' cycles X -> X/2 -> P -> L -> KL -> OT -> CN -> '' on click; or user can pick a brush symbol to stamp cells fast
  const [activeBrush, setActiveBrush] = useState<'CYCLE' | AttendanceCode>('CYCLE');

  const currentMonth = useMemo(
    () => months.find((m) => m.month === selectedMonth) ?? null,
    [months, selectedMonth]
  );

  const holidayMap = useMemo(
    () =>
      getVietnamHolidaysForYear(
        yearPlan.year,
        yearPlan.workSchedule,
        yearPlan.extraHolidayDates
      ),
    [yearPlan.year, yearPlan.workSchedule, yearPlan.extraHolidayDates]
  );

  const daysInMonth = getDaysInMonth(yearPlan.year, selectedMonth);
  const dayNumbers = useMemo(
    () => Array.from({ length: daysInMonth }, (_, i) => i + 1),
    [daysInMonth]
  );

  const handleCellClick = (employeeId: string, day: number, currentCode: AttendanceCode) => {
    if (!currentMonth || currentMonth.locked) return;
    if (activeBrush !== 'CYCLE') {
      onUpdateDayCell(selectedMonth, employeeId, day, activeBrush);
      return;
    }
    const idx = ATTENDANCE_CYCLE_ORDER.indexOf(currentCode);
    const nextCode = ATTENDANCE_CYCLE_ORDER[(idx + 1) % ATTENDANCE_CYCLE_ORDER.length];
    onUpdateDayCell(selectedMonth, employeeId, day, nextCode);
  };

  return (
    <div className="space-y-3.5">
      {/* Month selector bar + actions */}
      <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1">
          {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => {
            const rec = months.find((x) => x.month === m);
            const isSelected = m === selectedMonth;
            return (
              <button
                key={m}
                type="button"
                onClick={() => onSelectMonth(m)}
                className={`h-7 px-2.5 rounded text-xs font-medium transition-colors inline-flex items-center gap-1 ${
                  isSelected
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-50 text-slate-700 border border-slate-200 hover:bg-slate-100'
                }`}
              >
                T{m}
                {rec?.locked && <Lock className="w-2.5 h-2.5 opacity-75" />}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!currentMonth || currentMonth.locked}
            onClick={() => onRegenerateMonth(selectedMonth)}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <RefreshCw className="w-3.5 h-3.5 text-slate-500" />
            Tự sinh lại T{selectedMonth} khớp Lễ/Tết
          </button>
          <button
            type="button"
            disabled={!currentMonth || currentMonth.rows.length === 0}
            onClick={onOpenPrintTimesheet}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-40"
          >
            <Printer className="w-3.5 h-3.5" />
            In A4 Chấm công
          </button>
        </div>
      </div>

      {/* Quick Stamp Brush Bar */}
      <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold text-slate-500 mr-1">Chế độ bấm sửa ô:</span>
          <button
            type="button"
            onClick={() => setActiveBrush('CYCLE')}
            className={`h-6 px-2.5 rounded border text-[11px] font-medium ${
              activeBrush === 'CYCLE'
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            Xoay vòng tự động
          </button>
          {ATTENDANCE_SYMBOLS.map((sym) => (
            <button
              key={sym.code || 'EMPTY'}
              type="button"
              onClick={() => setActiveBrush(sym.code)}
              title={sym.shortDesc}
              className={`h-6 px-2 rounded border text-[11px] font-medium transition-colors ${
                activeBrush === sym.code
                  ? 'ring-2 ring-blue-600 border-blue-600 bg-blue-50 text-blue-900'
                  : sym.badgeClass
              }`}
            >
              {sym.label}
            </button>
          ))}
        </div>
        <div className="text-[11px] text-slate-500">
          Công chuẩn T{selectedMonth}/{yearPlan.year}:{' '}
          <strong className="num text-slate-900">{currentMonth?.standardDays ?? 0}</strong> ngày
          {currentMonth?.locked && (
            <span className="ml-2 text-amber-700 font-medium">(Tháng đã khóa — mở khóa ở Tab 1/4 để sửa)</span>
          )}
        </div>
      </div>

      {/* Interactive 31-day Attendance Grid */}
      {!currentMonth || currentMonth.rows.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center text-xs text-slate-500">
          Chưa có nhân sự hoạt động trong Tháng {selectedMonth}/{yearPlan.year}. Vui lòng thêm nhân sự ở tab <strong>Hồ sơ nhân sự</strong> và nhấn <strong>Tự động phân bổ 12 tháng</strong>.
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[11px]">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-700">
                  <th
                    rowSpan={2}
                    className="sticky left-0 z-20 bg-slate-50 border-r border-slate-200 px-2.5 py-2 text-left min-w-[180px]"
                  >
                    Nhân sự
                  </th>
                  {dayNumbers.map((d) => {
                    const iso = formatIsoDate(yearPlan.year, selectedMonth, d);
                    const dow = getDayOfWeek(yearPlan.year, selectedMonth, d);
                    const holidayName = holidayMap.get(iso);
                    const isWk = isWeekendDay(dow, yearPlan.workSchedule);
                    return (
                      <th
                        key={d}
                        title={holidayName || `${getVietnameseWeekdayShort(dow)} ${d}/${selectedMonth}`}
                        className={`border-r border-slate-200 px-0.5 py-1 text-center num min-w-[29px] ${
                          holidayName
                            ? 'bg-amber-100/80 text-amber-900'
                            : isWk
                            ? 'bg-slate-200/70 text-slate-500'
                            : ''
                        }`}
                      >
                        {d}
                      </th>
                    );
                  })}
                  <th
                    rowSpan={2}
                    className="border-l border-slate-200 px-2 py-1 text-center bg-slate-50 min-w-[52px]"
                  >
                    Giờ OT
                  </th>
                  <th
                    rowSpan={2}
                    className="border-l border-slate-200 px-2 py-1 text-center bg-slate-50 min-w-[46px]"
                  >
                    KL
                  </th>
                  <th
                    rowSpan={2}
                    className="sticky right-0 z-20 border-l border-slate-300 px-2.5 py-1 text-center bg-slate-100 font-bold text-slate-900 min-w-[60px]"
                  >
                    Công HL
                  </th>
                </tr>
                <tr className="bg-slate-50 border-b border-slate-200 text-[10px] text-slate-500">
                  {dayNumbers.map((d) => {
                    const iso = formatIsoDate(yearPlan.year, selectedMonth, d);
                    const dow = getDayOfWeek(yearPlan.year, selectedMonth, d);
                    const holidayName = holidayMap.get(iso);
                    const isWk = isWeekendDay(dow, yearPlan.workSchedule);
                    return (
                      <th
                        key={d}
                        title={holidayName}
                        className={`border-r border-slate-200 px-0.5 py-0.5 text-center ${
                          holidayName
                            ? 'bg-amber-100/80 text-amber-900 font-semibold'
                            : isWk
                            ? 'bg-slate-200/70 text-slate-500'
                            : ''
                        }`}
                      >
                        {holidayName ? 'Lễ' : getVietnameseWeekdayShort(dow)}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {currentMonth.rows.map((row) => {
                  const ts = currentMonth.timesheets[row.employeeId];
                  return (
                    <tr key={row.employeeId} className="hover:bg-slate-50/40">
                      <td className="sticky left-0 z-10 bg-white border-r border-slate-200 px-2.5 py-1.5 whitespace-nowrap">
                        <div className="font-semibold text-slate-900 leading-tight">
                          {row.fullName}
                        </div>
                        <div className="text-[10px] text-slate-500 flex items-center gap-1.5">
                          <span className="num">{row.employeeCode}</span>
                          <span>·</span>
                          <span className="truncate max-w-[100px]">{row.position}</span>
                          {ts?.manualEdited && (
                            <span className="text-blue-600 font-medium" title="Đã chỉnh sửa thủ công">
                              (Sửa tay)
                            </span>
                          )}
                        </div>
                      </td>
                      {dayNumbers.map((d) => {
                        const code: AttendanceCode = ts?.days?.[d] ?? '';
                        const iso = formatIsoDate(yearPlan.year, selectedMonth, d);
                        const holidayName = holidayMap.get(iso);
                        return (
                          <td key={d} className="border-r border-slate-200 p-0 text-center">
                            <button
                              type="button"
                              disabled={currentMonth.locked}
                              onClick={() => handleCellClick(row.employeeId, d, code)}
                              title={`${row.fullName} · Ngày ${d}/${selectedMonth}${
                                holidayName ? ` (${holidayName})` : ''
                              } — Bấm để sửa`}
                              className={`w-full h-8 text-[10px] num transition-colors disabled:cursor-not-allowed ${
                                SYMBOL_STYLE[code]
                              }`}
                            >
                              {code || '·'}
                            </button>
                          </td>
                        );
                      })}
                      <td className="border-l border-slate-200 px-1 py-1 text-center">
                        <input
                          type="number"
                          min={0}
                          max={200}
                          step="0.5"
                          disabled={currentMonth.locked}
                          value={ts?.otHours ?? 0}
                          onChange={(e) =>
                            onUpdateOtHours(
                              selectedMonth,
                              row.employeeId,
                              Math.max(0, Number(e.target.value) || 0)
                            )
                          }
                          className="w-11 h-6 px-1 text-center text-[11px] num rounded border border-slate-200 bg-white disabled:bg-slate-100"
                        />
                      </td>
                      <td className="border-l border-slate-200 px-1.5 py-1 text-center num text-red-700 font-medium">
                        {row.unpaidLeaveDays || '—'}
                      </td>
                      <td className="sticky right-0 z-10 border-l border-slate-300 px-2 py-1 text-center num font-bold bg-slate-50 text-slate-900">
                        {row.paidDays}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Legend Footer */}
          <div className="px-3.5 py-2 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600">
            {ATTENDANCE_SYMBOLS.filter((s) => s.code !== '').map((s) => (
              <span key={s.code} className="inline-flex items-center gap-1">
                <strong className="num text-slate-900">{s.label}</strong>: {s.shortDesc}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
