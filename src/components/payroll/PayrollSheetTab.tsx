import React, { useMemo, useState } from 'react';
import {
  Copy,
  Database,
  FileSignature,
  FileText,
  Lock,
  Printer,
  RotateCcw,
  SlidersHorizontal,
  Unlock,
  X,
} from 'lucide-react';
import {
  EmployeeMonthAdjustment,
  PayrollComputedRow,
  PayrollEmployee,
  PayrollMonthRecord,
  PayrollYearPlan,
} from '../../types/payroll';
import {
  computeEmployeeMonthRow,
  createEmptyAdjustment,
  resolveEffectivePitTariff,
} from '../../engines/payrollEngine';
import { D, formatVND } from '../../utils/decimal';

interface PayrollSheetTabProps {
  yearPlan: PayrollYearPlan;
  employees: PayrollEmployee[];
  months: PayrollMonthRecord[];
  selectedMonth: number;
  onSelectMonth: (month: number) => void;
  onToggleLockMonth: (month: number) => void;
  onUpdateAdjustment: (month: number, employeeId: string, next: EmployeeMonthAdjustment) => void;
  onApplySalaryForward: (params: {
    fromMonth: number;
    employeeId: string;
    baseSalaryOverride?: string;
    manualBaseSalary?: boolean;
    insuranceSalaryOverride?: string;
    enableInsuranceOverride?: boolean;
  }) => void;
  onCopyPrevMonthAdjustments: (targetMonth: number) => void;
  onOpenPrintPayroll: () => void;
  onOpenPrintPayslips: (employeeId?: string) => void;
  onOpenMisaExport: () => void;
  onOpenSalaryAddendum?: (params: {
    employeeId: string;
    month: number;
    newBaseSalary: string;
    newInsuranceSalary: string;
  }) => void;
}

interface RowEditModalState {
  row: PayrollComputedRow;
  baseSalary: string;
  enableInsurance: boolean;
  insuranceSalary: string;
  allocatedKpi: string;
  bonus: string;
  extraAllowanceTaxable: string;
  extraAllowanceExempt: string;
  otherDeduction: string;
  note: string;
}

export const PayrollSheetTab: React.FC<PayrollSheetTabProps> = ({
  yearPlan,
  employees,
  months,
  selectedMonth,
  onSelectMonth,
  onToggleLockMonth,
  onUpdateAdjustment,
  onApplySalaryForward,
  onCopyPrevMonthAdjustments,
  onOpenPrintPayroll,
  onOpenPrintPayslips,
  onOpenMisaExport,
  onOpenSalaryAddendum,
}) => {
  const [editModal, setEditModal] = useState<RowEditModalState | null>(null);
  const effectiveTariff = resolveEffectivePitTariff(
    yearPlan.year,
    yearPlan.pitSettings.tariffMode
  );
  const tierLabel = effectiveTariff === 'TIER_5' ? '5 bậc' : '7 bậc';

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
        insBase: acc.insBase.plus(D(r.insuranceBase)),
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
        insBase: D(0),
        empIns: D(0),
        pit: D(0),
        otherDed: D(0),
        net: D(0),
        compIns: D(0),
        empCost: D(0),
      }
    );
  }, [currentMonth]);

  // Live preview calculation inside the per-employee monthly edit modal
  const liveModalPreview = useMemo<PayrollComputedRow | null>(() => {
    if (!editModal || !currentMonth) return null;
    const emp = employees.find((e) => e.id === editModal.row.employeeId);
    const ts = currentMonth.timesheets[editModal.row.employeeId];
    if (!emp || !ts) return null;
    const prev = currentMonth.adjustments[emp.id] ?? createEmptyAdjustment(emp.id);
    const previewAdj: EmployeeMonthAdjustment = {
      ...prev,
      baseSalaryOverride: editModal.baseSalary,
      manualBaseSalary: true,
      enableInsuranceOverride: editModal.enableInsurance,
      insuranceSalaryOverride: editModal.insuranceSalary,
      allocatedOverride: editModal.allocatedKpi,
      bonus: editModal.bonus,
      extraAllowanceTaxable: editModal.extraAllowanceTaxable,
      extraAllowanceExempt: editModal.extraAllowanceExempt,
      otherDeduction: editModal.otherDeduction,
      note: editModal.note,
    };
    return computeEmployeeMonthRow({
      employee: emp,
      yearPlan,
      standardDays: currentMonth.standardDays,
      timesheet: ts,
      adjustment: previewAdj,
      allocatedAdjustment: editModal.allocatedKpi,
    });
  }, [editModal, currentMonth, employees, yearPlan]);

  const cleanMoney = (v: string) => v.replace(/[^0-9]/g, '') || '0';

  const patchAdj = (empId: string, patch: Partial<EmployeeMonthAdjustment>) => {
    if (!currentMonth || currentMonth.locked) return;
    const prev = currentMonth.adjustments[empId] ?? createEmptyAdjustment(empId);
    onUpdateAdjustment(selectedMonth, empId, { ...prev, ...patch });
  };

  const openRowEditModal = (r: PayrollComputedRow) => {
    if (!currentMonth) return;
    const adj = currentMonth.adjustments[r.employeeId] ?? createEmptyAdjustment(r.employeeId);
    setEditModal({
      row: r,
      baseSalary: r.baseSalaryRate,
      enableInsurance:
        adj.enableInsuranceOverride !== undefined
          ? adj.enableInsuranceOverride
          : r.enableInsuranceApplied || r.insuranceSkippedBy14DayRule,
      insuranceSalary: r.configuredInsuranceSalary || r.insuranceBase || '0',
      allocatedKpi: r.allocatedAdjustment,
      bonus: adj.bonus || '0',
      extraAllowanceTaxable: adj.extraAllowanceTaxable || '0',
      extraAllowanceExempt: adj.extraAllowanceExempt || '0',
      otherDeduction: adj.otherDeduction || '0',
      note: adj.note || '',
    });
  };

  const handleSaveModal = (applyForward: boolean) => {
    if (!editModal || !currentMonth || currentMonth.locked) return;
    const empId = editModal.row.employeeId;
    const prev = currentMonth.adjustments[empId] ?? createEmptyAdjustment(empId);

    const updatedAdj: EmployeeMonthAdjustment = {
      ...prev,
      baseSalaryOverride: editModal.baseSalary,
      manualBaseSalary: true,
      enableInsuranceOverride: editModal.enableInsurance,
      insuranceSalaryOverride: editModal.insuranceSalary,
      allocatedOverride: editModal.allocatedKpi,
      bonus: editModal.bonus,
      extraAllowanceTaxable: editModal.extraAllowanceTaxable,
      extraAllowanceExempt: editModal.extraAllowanceExempt,
      otherDeduction: editModal.otherDeduction,
      note: editModal.note,
    };

    onUpdateAdjustment(selectedMonth, empId, updatedAdj);

    if (applyForward && selectedMonth < 12) {
      onApplySalaryForward({
        fromMonth: selectedMonth + 1,
        employeeId: empId,
        baseSalaryOverride: editModal.baseSalary,
        manualBaseSalary: true,
        insuranceSalaryOverride: editModal.insuranceSalary,
        enableInsuranceOverride: editModal.enableInsurance,
      });
    }

    setEditModal(null);
  };

  return (
    <div className="space-y-3.5">
      {/* Month selector & Focused Actions (zero duplicate buttons) */}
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
          {selectedMonth > 1 && currentMonth && !currentMonth.locked && (
            <button
              type="button"
              onClick={() => onCopyPrevMonthAdjustments(selectedMonth)}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
              title={`Sao chép mức lương cơ bản & mức đóng BHXH đã điều chỉnh từ Tháng ${selectedMonth - 1} sang Tháng ${selectedMonth}`}
            >
              <Copy className="w-3.5 h-3.5 text-slate-500" />
              Lấy mức lương T{selectedMonth - 1}
            </button>
          )}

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
            disabled={!currentMonth || currentMonth.rows.length === 0}
            onClick={onOpenMisaExport}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-blue-200 bg-blue-50 text-xs font-medium text-blue-800 hover:bg-blue-100 disabled:opacity-40"
          >
            <Database className="w-3.5 h-3.5" />
            Xuất MISA SME/AMIS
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
            In Phiếu lương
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
              Thuế TNCN tự động khấu trừ vào thực lĩnh ({tierLabel}). Sửa trực tiếp <strong>Lương CB</strong>, <strong>Thưởng tháng</strong>, <strong>Lương BHXH</strong> trên dòng hoặc bấm biểu tượng chỉnh chi tiết.
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-600">
                  <th className="sticky left-0 z-10 bg-slate-50 border-r border-slate-200 px-3 py-2 text-left font-semibold min-w-[168px]">
                    Nhân sự
                  </th>
                  <th className="px-2 py-2 text-center font-semibold">Công</th>
                  <th className="px-2 py-2 text-right font-semibold min-w-[118px]">Lương CB tháng</th>
                  <th className="px-2 py-2 text-right font-semibold">Lương công</th>
                  <th className="px-2 py-2 text-right font-semibold">Phụ cấp</th>
                  <th className="px-2 py-2 text-right font-semibold">PB Quỹ/KPI</th>
                  <th className="px-2 py-2 text-right font-semibold min-w-[100px]">Thưởng tháng</th>
                  <th className="px-2 py-2 text-right font-semibold bg-slate-100/70">Tổng Gross</th>
                  <th className="px-2 py-2 text-right font-semibold min-w-[126px]">Lương đóng BHXH</th>
                  <th className="px-2 py-2 text-right font-semibold">BHXH NLĐ</th>
                  <th className="px-2 py-2 text-right font-semibold">Thuế TNCN (Auto)</th>
                  <th className="px-2 py-2 text-right font-semibold bg-emerald-50/70 text-emerald-900">
                    Thực lĩnh (Net)
                  </th>
                  <th className="px-2 py-2 text-right font-semibold">BHXH CT</th>
                  <th className="px-2 py-2 text-right font-semibold">Tổng CP DN</th>
                  <th className="px-2 py-2 text-center font-semibold">Sửa / In</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {currentMonth.rows.map((r) => {
                  const adj = currentMonth.adjustments[r.employeeId] ?? createEmptyAdjustment(r.employeeId);
                  const allAllow = D(r.exemptAllowances).plus(D(r.taxableAllowances));
                  const monthInsOn =
                    adj.enableInsuranceOverride !== undefined
                      ? adj.enableInsuranceOverride
                      : r.enableInsuranceApplied || r.insuranceSkippedBy14DayRule;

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

                      <td className="px-2 py-2 text-center num whitespace-nowrap">
                        <span className="font-medium text-slate-900">{r.paidDays}</span>
                        <span className="text-slate-400">/{r.standardDays}</span>
                        {r.otHours > 0 && (
                          <div className="text-[10px] text-indigo-600">+{r.otHours}h OT</div>
                        )}
                      </td>

                      {/* Editable Monthly Base Salary */}
                      <td className="px-1.5 py-1.5 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <input
                            type="text"
                            inputMode="numeric"
                            disabled={currentMonth.locked}
                            value={formatVND(r.baseSalaryRate)}
                            onChange={(e) =>
                              patchAdj(r.employeeId, {
                                baseSalaryOverride: cleanMoney(e.target.value),
                                manualBaseSalary: true,
                              })
                            }
                            title={
                              adj.manualBaseSalary
                                ? 'Lương cơ bản đã chỉnh riêng cho tháng này'
                                : r.isBaseSalaryOverridden
                                ? 'Lương cơ bản đã tự co giãn khớp quỹ năm'
                                : 'Lương cơ bản theo hồ sơ (sửa trực tiếp khi tăng lương)'
                            }
                            className={`w-24 h-7 px-2 text-right num text-xs rounded border bg-white focus:border-blue-600 focus:outline-none disabled:bg-slate-100 ${
                              adj.manualBaseSalary
                                ? 'border-blue-400 text-blue-900 font-semibold'
                                : 'border-slate-200 text-slate-800'
                            }`}
                          />
                          {adj.manualBaseSalary && !currentMonth.locked && (
                            <button
                              type="button"
                              onClick={() =>
                                patchAdj(r.employeeId, {
                                  baseSalaryOverride: undefined,
                                  manualBaseSalary: false,
                                })
                              }
                              title="Khôi phục về lương cơ bản mặc định"
                              className="p-0.5 text-slate-400 hover:text-slate-700"
                            >
                              <RotateCcw className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </td>

                      <td className="px-2 py-2 text-right num text-slate-800 whitespace-nowrap">
                        {formatVND(D(r.workSalary).plus(D(r.otSalary)))}
                      </td>

                      <td className="px-2 py-2 text-right num text-slate-700 whitespace-nowrap">
                        {formatVND(allAllow)}
                      </td>

                      {/* Non-Negative PB Quỹ / KPI (clean read display; editable in detail modal) */}
                      <td
                        className={`px-2 py-2 text-right num whitespace-nowrap ${
                          D(r.allocatedAdjustment).gt(0)
                            ? 'text-blue-700 font-medium'
                            : 'text-slate-400'
                        }`}
                        title="Phân bổ quỹ năm tự động (luôn ≥ 0; bấm Sửa chi tiết nếu muốn ghi đè)"
                      >
                        {formatVND(r.allocatedAdjustment)}
                      </td>

                      {/* Editable Monthly Bonus */}
                      <td className="px-1.5 py-1.5 text-right">
                        <input
                          type="text"
                          inputMode="numeric"
                          disabled={currentMonth.locked}
                          value={formatVND(adj.bonus)}
                          onChange={(e) => patchAdj(r.employeeId, { bonus: cleanMoney(e.target.value) })}
                          title="Thưởng cá nhân tháng này (tự động cộng vào Gross và tính lại thuế TNCN)"
                          className="w-22 h-7 px-2 text-right num text-xs rounded border border-slate-200 bg-white focus:border-blue-600 focus:outline-none disabled:bg-slate-100"
                        />
                      </td>

                      <td className="px-2 py-2 text-right num font-semibold text-slate-900 bg-slate-50/70 whitespace-nowrap">
                        {formatVND(r.grossIncome)}
                      </td>

                      {/* Editable Monthly BHXH Toggle + Monthly BHXH Salary */}
                      <td className="px-1.5 py-1.5 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <input
                            type="checkbox"
                            disabled={currentMonth.locked}
                            checked={monthInsOn}
                            onChange={(e) =>
                              patchAdj(r.employeeId, {
                                enableInsuranceOverride: e.target.checked,
                              })
                            }
                            title={`Bật/tắt đóng BHXH riêng cho Tháng ${selectedMonth}`}
                            className="w-3.5 h-3.5 rounded border-slate-300 accent-slate-900 cursor-pointer disabled:opacity-50"
                          />
                          <input
                            type="text"
                            inputMode="numeric"
                            disabled={currentMonth.locked || !monthInsOn}
                            value={formatVND(r.configuredInsuranceSalary || '0')}
                            onChange={(e) =>
                              patchAdj(r.employeeId, {
                                insuranceSalaryOverride: cleanMoney(e.target.value),
                              })
                            }
                            title="Mức lương đóng BHXH riêng tháng này (không cố định)"
                            className={`w-22 h-7 px-2 text-right num text-xs rounded border bg-white focus:border-blue-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400 ${
                              adj.insuranceSalaryOverride !== undefined
                                ? 'border-blue-400 text-blue-900 font-medium'
                                : 'border-slate-200 text-slate-700'
                            }`}
                          />
                        </div>
                      </td>

                      <td
                        className="px-2 py-2 text-right num text-slate-700 whitespace-nowrap"
                        title={`BHXH: ${formatVND(r.empBhxh)} | BHYT: ${formatVND(r.empBhyt)} | BHTN: ${formatVND(r.empBhtn)}`}
                      >
                        {formatVND(r.empTotalInsurance)}
                        {!r.enableInsuranceApplied && (
                          <div className="text-[10px] text-slate-400">
                            {r.insuranceSkippedBy14DayRule ? 'Nghỉ ≥14n' : 'Không BH'}
                          </div>
                        )}
                      </td>

                      <td
                        className="px-2 py-2 text-right num text-amber-800 font-medium whitespace-nowrap"
                        title={`Tự động khấu trừ vào thực lĩnh · TNCT: ${formatVND(r.taxableIncome)} · TNTT: ${formatVND(r.assessableIncome)}`}
                      >
                        {formatVND(r.pitTax)}
                        <div className="text-[10px] text-slate-400 font-normal">
                          {r.pitModeApplied === 'FLAT_10'
                            ? r.commitment08Applied
                              ? 'CK 08'
                              : 'Auto 10%'
                            : r.pitModeApplied === 'EXEMPT'
                            ? 'Miễn'
                            : `${tierLabel} · NPT:${r.dependentsCount}`}
                        </div>
                      </td>

                      <td className="px-2 py-2 text-right num font-bold text-emerald-800 bg-emerald-50/40 whitespace-nowrap">
                        {formatVND(r.netSalary)}
                        {D(r.otherDeduction).gt(0) && (
                          <div className="text-[10px] font-normal text-slate-500">
                            Đã trừ TƯ: {formatVND(r.otherDeduction)}
                          </div>
                        )}
                      </td>

                      <td
                        className="px-2 py-2 text-right num text-slate-600 whitespace-nowrap"
                        title={`BHXH CT: ${formatVND(r.compBhxh)} | BHYT CT: ${formatVND(r.compBhyt)} | BHTN CT: ${formatVND(r.compBhtn)}`}
                      >
                        {formatVND(r.compTotalInsurance)}
                      </td>

                      <td className="px-2 py-2 text-right num font-semibold text-slate-900 whitespace-nowrap">
                        {formatVND(r.employerTotalCost)}
                      </td>

                      <td className="px-2 py-2 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={currentMonth.locked}
                            onClick={() => openRowEditModal(r)}
                            title="Sửa chi tiết tăng lương, thưởng, phụ cấp & BHXH tháng này"
                            className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenPrintPayslips(r.employeeId)}
                            title={`Xem & in phiếu lương của ${r.fullName}`}
                            className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                        </div>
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
                  <td className="px-2 py-2.5" />
                  <td className="px-2 py-2.5 text-right num">{formatVND(totals.base)}</td>
                  <td className="px-2 py-2.5 text-right num">{formatVND(totals.work.plus(totals.ot))}</td>
                  <td className="px-2 py-2.5 text-right num">
                    {formatVND(totals.exempt.plus(totals.taxableAll))}
                  </td>
                  <td className="px-2 py-2.5 text-right num">{formatVND(totals.alloc)}</td>
                  <td className="px-2 py-2.5 text-right num">{formatVND(totals.bonus)}</td>
                  <td className="px-2 py-2.5 text-right num">{formatVND(totals.gross)}</td>
                  <td className="px-2 py-2.5 text-right num text-slate-600">{formatVND(totals.insBase)}</td>
                  <td className="px-2 py-2.5 text-right num">{formatVND(totals.empIns)}</td>
                  <td className="px-2 py-2.5 text-right num text-amber-900">{formatVND(totals.pit)}</td>
                  <td className="px-2 py-2.5 text-right num text-emerald-900">{formatVND(totals.net)}</td>
                  <td className="px-2 py-2.5 text-right num">{formatVND(totals.compIns)}</td>
                  <td className="px-2 py-2.5 text-right num">{formatVND(totals.empCost)}</td>
                  <td className="px-2 py-2.5" />
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* Detailed Monthly Salary, Bonus & BHXH Edit Modal with LIVE Tax/Net Preview */}
      {editModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl overflow-hidden shadow-xl">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Điều chỉnh chi tiết Tháng {selectedMonth}/{yearPlan.year} — {editModal.row.fullName}
                </h3>
                <p className="text-xs text-slate-500">
                  {editModal.row.employeeCode} · {editModal.row.position} · Công thực tế:{' '}
                  <strong className="num text-slate-700">
                    {editModal.row.paidDays}/{editModal.row.standardDays}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditModal(null)}
                className="p-1 rounded text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              {/* Live Auto-Calculation Preview Strip */}
              {liveModalPreview && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <div>
                    <div className="text-[10px] text-slate-500">Tổng Gross</div>
                    <div className="text-xs font-bold num text-slate-900 mt-0.5">
                      {formatVND(liveModalPreview.grossIncome)} đ
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">BH NLĐ (BHXH/YT/TN)</div>
                    <div className="text-xs font-semibold num text-slate-700 mt-0.5">
                      {formatVND(liveModalPreview.empTotalInsurance)} đ
                    </div>
                    <div className="text-[10px] text-slate-400 num">
                      {formatVND(liveModalPreview.empBhxh)} / {formatVND(liveModalPreview.empBhyt)} /{' '}
                      {formatVND(liveModalPreview.empBhtn)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Thuế TNCN (Auto khấu trừ)</div>
                    <div className="text-xs font-bold num text-amber-800 mt-0.5">
                      {formatVND(liveModalPreview.pitTax)} đ
                    </div>
                    <div className="text-[10px] text-slate-400 num">
                      TNTT: {formatVND(liveModalPreview.assessableIncome)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-emerald-700 font-medium">Thực lĩnh (Net)</div>
                    <div className="text-xs font-bold num text-emerald-800 mt-0.5">
                      {formatVND(liveModalPreview.netSalary)} đ
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <label className="space-y-1">
                  <span className="font-medium text-slate-700 block">
                    Lương cơ bản Tháng {selectedMonth} (VNĐ)
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={formatVND(editModal.baseSalary)}
                    onChange={(e) =>
                      setEditModal({ ...editModal, baseSalary: cleanMoney(e.target.value) })
                    }
                    className="w-full h-8 px-2.5 rounded border border-slate-300 num text-right font-semibold"
                  />
                </label>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-700">
                      Lương đóng BHXH Tháng {selectedMonth}
                    </span>
                    <label className="inline-flex items-center gap-1 cursor-pointer text-[11px] text-slate-600">
                      <input
                        type="checkbox"
                        checked={editModal.enableInsurance}
                        onChange={(e) =>
                          setEditModal({ ...editModal, enableInsurance: e.target.checked })
                        }
                        className="rounded border-slate-300 accent-slate-900"
                      />
                      Đóng BHXH
                    </label>
                  </div>
                  <input
                    type="text"
                    inputMode="numeric"
                    disabled={!editModal.enableInsurance}
                    value={formatVND(editModal.insuranceSalary)}
                    onChange={(e) =>
                      setEditModal({ ...editModal, insuranceSalary: cleanMoney(e.target.value) })
                    }
                    className="w-full h-8 px-2.5 rounded border border-slate-300 num text-right disabled:bg-slate-100 disabled:text-slate-400"
                  />
                </div>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Thưởng cá nhân tháng này (chịu thuế)</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={formatVND(editModal.bonus)}
                    onChange={(e) =>
                      setEditModal({ ...editModal, bonus: cleanMoney(e.target.value) })
                    }
                    className="w-full h-8 px-2.5 rounded border border-slate-300 num text-right"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">PB Quỹ / Thưởng KPI (≥ 0)</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={formatVND(editModal.allocatedKpi)}
                    onChange={(e) =>
                      setEditModal({ ...editModal, allocatedKpi: cleanMoney(e.target.value) })
                    }
                    className="w-full h-8 px-2.5 rounded border border-slate-300 num text-right"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Phụ cấp phát sinh (chịu thuế)</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={formatVND(editModal.extraAllowanceTaxable)}
                    onChange={(e) =>
                      setEditModal({
                        ...editModal,
                        extraAllowanceTaxable: cleanMoney(e.target.value),
                      })
                    }
                    className="w-full h-8 px-2.5 rounded border border-slate-300 num text-right"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Phụ cấp phát sinh (miễn thuế)</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={formatVND(editModal.extraAllowanceExempt)}
                    onChange={(e) =>
                      setEditModal({
                        ...editModal,
                        extraAllowanceExempt: cleanMoney(e.target.value),
                      })
                    }
                    className="w-full h-8 px-2.5 rounded border border-slate-300 num text-right"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Tạm ứng / Khấu trừ khác</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={formatVND(editModal.otherDeduction)}
                    onChange={(e) =>
                      setEditModal({ ...editModal, otherDeduction: cleanMoney(e.target.value) })
                    }
                    className="w-full h-8 px-2.5 rounded border border-slate-300 num text-right"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Ghi chú tháng này</span>
                  <input
                    type="text"
                    value={editModal.note}
                    onChange={(e) => setEditModal({ ...editModal, note: e.target.value })}
                    placeholder="VD: Tăng lương từ T7, thưởng lễ 30/4..."
                    className="w-full h-8 px-2.5 rounded border border-slate-300"
                  />
                </label>
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditModal(null)}
                  className="h-8 px-3 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  Hủy
                </button>
                {onOpenSalaryAddendum && (
                  <button
                    type="button"
                    onClick={() => {
                      const empId = editModal.row.employeeId;
                      const newBase = editModal.baseSalary;
                      const newIns = editModal.insuranceSalary;
                      handleSaveModal(selectedMonth < 12);
                      onOpenSalaryAddendum({
                        employeeId: empId,
                        month: selectedMonth,
                        newBaseSalary: newBase,
                        newInsuranceSalary: newIns,
                      });
                    }}
                    title="Lưu mức lương mới và mở ngay mẫu Phụ lục Hợp đồng điều chỉnh lương"
                    className="inline-flex items-center gap-1 h-8 px-3 rounded-md border border-blue-200 bg-blue-50 text-xs font-medium text-blue-800 hover:bg-blue-100"
                  >
                    <FileSignature className="w-3.5 h-3.5" />
                    Lưu &amp; Lập Phụ lục HĐ
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleSaveModal(false)}
                  className="h-8 px-3.5 rounded-md border border-slate-900 bg-white text-xs font-medium text-slate-900 hover:bg-slate-100"
                >
                  Lưu riêng Tháng {selectedMonth}
                </button>
                {selectedMonth < 12 && (
                  <button
                    type="button"
                    onClick={() => handleSaveModal(true)}
                    className="h-8 px-3.5 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
                  >
                    Lưu &amp; Áp dụng Lương + BHXH từ T{selectedMonth} → T12
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
