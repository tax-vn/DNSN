import React, { useMemo } from 'react';
import {
  FileSpreadsheet,
  FileText,
  Lock,
  Printer,
  Sparkles,
  Unlock,
} from 'lucide-react';
import {
  EmployeeMonthAdjustment,
  PayrollMonthRecord,
  PayrollYearPlan,
} from '../../types/payroll';
import { createEmptyAdjustment } from '../../engines/payrollEngine';
import { D, formatVND } from '../../utils/decimal';

interface PayrollSheetTabProps {
  yearPlan: PayrollYearPlan;
  months: PayrollMonthRecord[];
  selectedMonth: number;
  onSelectMonth: (month: number) => void;
  onToggleLockMonth: (month: number) => void;
  onUpdateAdjustment: (month: number, employeeId: string, next: EmployeeMonthAdjustment) => void;
  onRebalanceOpenMonths: () => void;
  onOpenPrintPayroll: () => void;
  onOpenPrintPayslips: (employeeId?: string) => void;
  onExport12MonthsExcel: () => void;
}

export const PayrollSheetTab: React.FC<PayrollSheetTabProps> = ({
  yearPlan,
  months,
  selectedMonth,
  onSelectMonth,
  onToggleLockMonth,
  onUpdateAdjustment,
  onRebalanceOpenMonths,
  onOpenPrintPayroll,
  onOpenPrintPayslips,
  onExport12MonthsExcel,
}) => {
  const currentMonth = useMemo(
    () => months.find((m) => m.month === selectedMonth) ?? null,
    [months, selectedMonth]
  );

  const totals = useMemo(() => {
    if (!currentMonth) return null;
    return currentMonth.rows.reduce(
      (acc, r) => ({
        base: acc.base.plus(D(r.baseSalaryRate)),
        work: acc.work.plus(D(r.workSalary)),
        ot: acc.ot.plus(D(r.otSalary)),
        exempt: acc.exempt.plus(D(r.exemptAllowances)),
        taxableAll: acc.taxableAll.plus(D(r.taxableAllowances)),
        alloc: acc.alloc.plus(D(r.allocatedAdjustment)),
        bonus: acc.bonus.plus(D(r.manualBonus)),
        gross: acc.gross.plus(D(r.grossIncome)),
        empIns: acc.empIns.plus(D(r.empTotalInsurance)),
        pit: acc.pit.plus(D(r.pitTax)),
        otherDed: acc.otherDed.plus(D(r.otherDeduction)),
        net: acc.net.plus(D(r.netSalary)),
        compIns: acc.compIns.plus(D(r.compTotalInsurance)),
        empCost: acc.empCost.plus(D(r.employerTotalCost)),
      }),
      {
        base: D(0),
        work: D(0),
        ot: D(0),
        exempt: D(0),
        taxableAll: D(0),
        alloc: D(0),
        bonus: D(0),
        gross: D(0),
        empIns: D(0),
        pit: D(0),
        otherDed: D(0),
        net: D(0),
        compIns: D(0),
        empCost: D(0),
      }
    );
  }, [currentMonth]);

  const cleanMoney = (v: string) => v.replace(/[^0-9]/g, '') || '0';

  const patchAdj = (empId: string, patch: Partial<EmployeeMonthAdjustment>) => {
    if (!currentMonth || currentMonth.locked) return;
    const prev = currentMonth.adjustments[empId] ?? createEmptyAdjustment(empId);
    onUpdateAdjustment(selectedMonth, empId, { ...prev, ...patch });
  };

  return (
    <div className="space-y-3.5">
      {/* Month selector & Print/Export actions */}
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

        <div className="flex flex-wrap items-center gap-2">
          {currentMonth && (
            <button
              type="button"
              onClick={() => onToggleLockMonth(selectedMonth)}
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-md border text-xs font-medium transition-colors ${
                currentMonth.locked
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {currentMonth.locked ? (
                <>
                  <Lock className="w-3.5 h-3.5" /> Đã khóa T{selectedMonth}
                </>
              ) : (
                <>
                  <Unlock className="w-3.5 h-3.5 text-slate-500" /> Khóa T{selectedMonth}
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={onRebalanceOpenMonths}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-blue-200 bg-blue-50 text-xs font-medium text-blue-800 hover:bg-blue-100"
            title="Giữ nguyên các tháng đã khóa, tự động cân đối lại phần phân bổ ở các tháng đang mở để tổng năm khớp mục tiêu"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Cân đối lại quỹ năm
          </button>

          <button
            type="button"
            disabled={!currentMonth || currentMonth.rows.length === 0}
            onClick={onOpenPrintPayroll}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <Printer className="w-3.5 h-3.5 text-slate-500" />
            In A4 Bảng lương
          </button>

          <button
            type="button"
            disabled={!currentMonth || currentMonth.rows.length === 0}
            onClick={() => onOpenPrintPayslips(undefined)}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-40"
          >
            <FileText className="w-3.5 h-3.5" />
            In Phiếu lương ký nhận
          </button>

          <button
            type="button"
            onClick={onExport12MonthsExcel}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-emerald-200 bg-emerald-50 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Xuất Excel 12T
          </button>
        </div>
      </div>

      {/* Payroll Data Table */}
      {!currentMonth || currentMonth.rows.length === 0 || !totals ? (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center text-xs text-slate-500">
          Chưa có bảng lương Tháng {selectedMonth}/{yearPlan.year}. Hãy nạp nhân sự và bấm <strong>Tự động phân bổ 12 tháng</strong>.
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="font-semibold text-slate-900">
              Bảng thanh toán tiền lương Tháng {String(selectedMonth).padStart(2, '0')}/{yearPlan.year}
              <span className="ml-2 font-normal text-slate-500">
                ({currentMonth.rows.length} nhân sự · Công chuẩn{' '}
                <strong className="num text-slate-700">{currentMonth.standardDays}</strong> ngày)
              </span>
            </div>
            <div className="text-[11px] text-slate-500">
              Bạn có thể nhập trực tiếp <strong>Thưởng thêm</strong> hoặc <strong>Khấu trừ</strong> ngay trên bảng (hệ thống tự tính lại BHXH, TNCN, Net tức thì).
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-600">
                  <th className="sticky left-0 z-10 bg-slate-50 border-r border-slate-200 px-3 py-2 text-left font-semibold min-w-[175px]">
                    Nhân sự
                  </th>
                  <th className="px-2.5 py-2 text-center font-semibold">Công</th>
                  <th className="px-2.5 py-2 text-right font-semibold">Lương CB</th>
                  <th className="px-2.5 py-2 text-right font-semibold">Lương công</th>
                  <th className="px-2.5 py-2 text-right font-semibold">Phụ cấp</th>
                  <th className="px-2.5 py-2 text-right font-semibold">PB Quỹ/KPI</th>
                  <th className="px-2.5 py-2 text-right font-semibold min-w-[105px]">Thưởng thêm</th>
                  <th className="px-2.5 py-2 text-right font-semibold bg-slate-100/70">Tổng Gross</th>
                  <th className="px-2.5 py-2 text-right font-semibold">BHXH NLĐ</th>
                  <th className="px-2.5 py-2 text-right font-semibold">Thuế TNCN</th>
                  <th className="px-2.5 py-2 text-right font-semibold min-w-[95px]">Khấu trừ</th>
                  <th className="px-2.5 py-2 text-right font-semibold bg-emerald-50/70 text-emerald-900">
                    Thực lĩnh (Net)
                  </th>
                  <th className="px-2.5 py-2 text-right font-semibold">BHXH DN</th>
                  <th className="px-2.5 py-2 text-right font-semibold">Tổng CP DN</th>
                  <th className="px-2.5 py-2 text-center font-semibold">Phiếu</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {currentMonth.rows.map((r) => {
                  const adj = currentMonth.adjustments[r.employeeId] ?? createEmptyAdjustment(r.employeeId);
                  const allAllow = D(r.exemptAllowances).plus(D(r.taxableAllowances));
                  return (
                    <tr key={r.employeeId} className="hover:bg-slate-50/70">
                      <td className="sticky left-0 z-10 bg-white border-r border-slate-200 px-3 py-2 whitespace-nowrap">
                        <div className="font-semibold text-slate-900">{r.fullName}</div>
                        <div className="text-[10px] text-slate-500 flex items-center gap-1.5">
                          <span className="num">{r.employeeCode}</span>
                          <span>·</span>
                          <span>{r.position}</span>
                        </div>
                      </td>
                      <td className="px-2.5 py-2 text-center num whitespace-nowrap">
                        <span className="font-medium text-slate-900">{r.paidDays}</span>
                        <span className="text-slate-400">/{r.standardDays}</span>
                        {r.otHours > 0 && (
                          <div className="text-[10px] text-indigo-600">+{r.otHours}h OT</div>
                        )}
                      </td>
                      <td className="px-2.5 py-2 text-right num text-slate-600 whitespace-nowrap">
                        {formatVND(r.baseSalaryRate)}
                      </td>
                      <td className="px-2.5 py-2 text-right num text-slate-800 whitespace-nowrap">
                        {formatVND(D(r.workSalary).plus(D(r.otSalary)))}
                      </td>
                      <td className="px-2.5 py-2 text-right num text-slate-700 whitespace-nowrap">
                        {formatVND(allAllow)}
                      </td>
                      <td
                        className={`px-2.5 py-2 text-right num whitespace-nowrap ${
                          D(r.allocatedAdjustment).isNegative()
                            ? 'text-red-700'
                            : D(r.allocatedAdjustment).gt(0)
                            ? 'text-blue-700 font-medium'
                            : 'text-slate-400'
                        }`}
                      >
                        {formatVND(r.allocatedAdjustment)}
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        <input
                          type="text"
                          inputMode="numeric"
                          disabled={currentMonth.locked}
                          value={formatVND(adj.bonus)}
                          onChange={(e) => patchAdj(r.employeeId, { bonus: cleanMoney(e.target.value) })}
                          className="w-24 h-7 px-2 text-right num text-xs rounded border border-slate-200 bg-white focus:border-blue-600 focus:outline-none disabled:bg-slate-100"
                        />
                      </td>
                      <td className="px-2.5 py-2 text-right num font-semibold text-slate-900 bg-slate-50/70 whitespace-nowrap">
                        {formatVND(r.grossIncome)}
                      </td>
                      <td className="px-2.5 py-2 text-right num text-slate-700 whitespace-nowrap">
                        {formatVND(r.empTotalInsurance)}
                        {!r.enableInsuranceApplied && (
                          <div className="text-[10px] text-slate-400">
                            {r.insuranceSkippedBy14DayRule ? 'Nghỉ ≥14n' : 'Tắt BH'}
                          </div>
                        )}
                      </td>
                      <td className="px-2.5 py-2 text-right num text-amber-800 font-medium whitespace-nowrap">
                        {formatVND(r.pitTax)}
                        <div className="text-[10px] text-slate-400 font-normal">
                          {r.pitModeApplied === 'FLAT_10'
                            ? r.commitment08Applied
                              ? 'CK 08'
                              : '10%'
                            : r.pitModeApplied === 'EXEMPT'
                            ? 'Miễn'
                            : `NPT: ${r.dependentsCount}`}
                        </div>
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        <input
                          type="text"
                          inputMode="numeric"
                          disabled={currentMonth.locked}
                          value={formatVND(adj.otherDeduction)}
                          onChange={(e) =>
                            patchAdj(r.employeeId, { otherDeduction: cleanMoney(e.target.value) })
                          }
                          className="w-20 h-7 px-2 text-right num text-xs rounded border border-slate-200 bg-white focus:border-blue-600 focus:outline-none disabled:bg-slate-100"
                        />
                      </td>
                      <td className="px-2.5 py-2 text-right num font-bold text-emerald-800 bg-emerald-50/40 whitespace-nowrap">
                        {formatVND(r.netSalary)}
                      </td>
                      <td className="px-2.5 py-2 text-right num text-slate-600 whitespace-nowrap">
                        {formatVND(r.compTotalInsurance)}
                      </td>
                      <td className="px-2.5 py-2 text-right num font-semibold text-slate-900 whitespace-nowrap">
                        {formatVND(r.employerTotalCost)}
                      </td>
                      <td className="px-2.5 py-2 text-center">
                        <button
                          type="button"
                          onClick={() => onOpenPrintPayslips(r.employeeId)}
                          title={`Xem & in phiếu lương của ${r.fullName}`}
                          className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 border-t border-slate-300 font-bold text-slate-900">
                  <td className="sticky left-0 z-10 bg-slate-100 border-r border-slate-200 px-3 py-2.5">
                    TỔNG CỘNG THÁNG {selectedMonth}
                  </td>
                  <td className="px-2.5 py-2.5" />
                  <td className="px-2.5 py-2.5 text-right num">{formatVND(totals.base)}</td>
                  <td className="px-2.5 py-2.5 text-right num">{formatVND(totals.work.plus(totals.ot))}</td>
                  <td className="px-2.5 py-2.5 text-right num">
                    {formatVND(totals.exempt.plus(totals.taxableAll))}
                  </td>
                  <td className="px-2.5 py-2.5 text-right num">{formatVND(totals.alloc)}</td>
                  <td className="px-2.5 py-2.5 text-right num">{formatVND(totals.bonus)}</td>
                  <td className="px-2.5 py-2.5 text-right num">{formatVND(totals.gross)}</td>
                  <td className="px-2.5 py-2.5 text-right num">{formatVND(totals.empIns)}</td>
                  <td className="px-2.5 py-2.5 text-right num text-amber-900">{formatVND(totals.pit)}</td>
                  <td className="px-2.5 py-2.5 text-right num">{formatVND(totals.otherDed)}</td>
                  <td className="px-2.5 py-2.5 text-right num text-emerald-900">{formatVND(totals.net)}</td>
                  <td className="px-2.5 py-2.5 text-right num">{formatVND(totals.compIns)}</td>
                  <td className="px-2.5 py-2.5 text-right num">{formatVND(totals.empCost)}</td>
                  <td className="px-2.5 py-2.5" />
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
