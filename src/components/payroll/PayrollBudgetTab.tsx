import React, { useMemo } from 'react';
import {
  Calendar,
  Lock,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Unlock,
} from 'lucide-react';
import {
  PayrollBudgetTargetMode,
  PayrollMonthRecord,
  PayrollWorkSchedule,
  PayrollYearPlan,
  PitTariffMode,
} from '../../types/payroll';
import {
  computeAnnualTotals,
  resolveEffectivePitTariff,
} from '../../engines/payrollEngine';
import { getVietnamHolidaysForYear } from '../../engines/vietnamHolidays';
import { D, formatVND } from '../../utils/decimal';

interface PayrollBudgetTabProps {
  yearPlan: PayrollYearPlan;
  months: PayrollMonthRecord[];
  employeeCount: number;
  onChangeYearPlan: (next: PayrollYearPlan) => void;
  onRunAutoAllocate: (options?: { forceRegenerateTimesheets?: boolean }) => void;
  onToggleLockMonth: (month: number) => void;
  onOpenMonthTab: (month: number, target: 'timesheet' | 'payroll') => void;
}

export const PayrollBudgetTab: React.FC<PayrollBudgetTabProps> = ({
  yearPlan,
  months,
  employeeCount,
  onChangeYearPlan,
  onRunAutoAllocate,
  onToggleLockMonth,
  onOpenMonthTab,
}) => {
  const annualTotals = useMemo(() => computeAnnualTotals(months), [months]);
  const holidays = useMemo(
    () =>
      Array.from(
        getVietnamHolidaysForYear(
          yearPlan.year,
          yearPlan.workSchedule,
          yearPlan.extraHolidayDates
        ).entries()
      ).sort((a, b) => a[0].localeCompare(b[0])),
    [yearPlan.year, yearPlan.workSchedule, yearPlan.extraHolidayDates]
  );

  const actualCompareValue =
    yearPlan.budgetTargetMode === 'EMPLOYER_TOTAL_COST'
      ? D(annualTotals.totalEmployerCost)
      : D(annualTotals.totalGross);
  const targetVal = D(yearPlan.targetAnnualBudget);
  const diffVal = actualCompareValue.minus(targetVal);

  const updatePlan = (patch: Partial<PayrollYearPlan>) => {
    onChangeYearPlan({
      ...yearPlan,
      ...patch,
      updatedAt: new Date().toISOString(),
    });
  };

  const updateInsurance = (patch: Partial<PayrollYearPlan['insuranceRates']>) => {
    updatePlan({
      insuranceRates: {
        ...yearPlan.insuranceRates,
        ...patch,
      },
    });
  };

  const updatePit = (patch: Partial<PayrollYearPlan['pitSettings']>) => {
    updatePlan({
      pitSettings: {
        ...yearPlan.pitSettings,
        pitPolicyAutoSynced: true,
        ...patch,
      },
    });
  };

  const effectiveTariff = resolveEffectivePitTariff(
    yearPlan.year,
    yearPlan.pitSettings.tariffMode
  );

  const updateMonthWeight = (month: number, val: number) => {
    const safeVal = Number.isFinite(val) && val >= 0 ? val : 1;
    updatePlan({
      monthWeights: {
        ...yearPlan.monthWeights,
        [month]: safeVal,
      },
    });
  };

  const formatMoneyInput = (raw: string) => {
    const digits = raw.replace(/[^0-9]/g, '');
    return digits || '0';
  };

  const sortedMonths = useMemo(
    () => [...months].sort((a, b) => a.month - b.month),
    [months]
  );

  return (
    <div className="space-y-4">
      {/* Row 1: Annual Budget & Schedule + BHXH & PIT Settings */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Left: Target Budget & Work Schedule */}
        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-lg p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                1. Quỹ lương năm mục tiêu &amp; Quy tắc phân bổ
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Nhập tổng chi phí lương dự kiến cả năm {yearPlan.year} để hệ thống tự động phân bổ 12 tháng theo chức danh, phụ cấp và ngày công.
              </p>
            </div>
            <button
              type="button"
              disabled={employeeCount === 0}
              onClick={() => onRunAutoAllocate({ forceRegenerateTimesheets: false })}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Phân bổ khớp quỹ lương
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
            <label className="space-y-1">
              <span className="font-medium text-slate-700 block">
                Tổng chi phí lương năm {yearPlan.year} (VNĐ)
              </span>
              <input
                type="text"
                inputMode="numeric"
                value={formatVND(yearPlan.targetAnnualBudget)}
                onChange={(e) =>
                  updatePlan({ targetAnnualBudget: formatMoneyInput(e.target.value) })
                }
                className="w-full h-9 px-3 rounded-md border border-slate-300 bg-white text-sm font-semibold num text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
              <span className="text-[11px] text-slate-500 block">
                Bình quân/tháng:{' '}
                <strong className="num text-slate-700">
                  {formatVND(D(yearPlan.targetAnnualBudget).dividedBy(12))} đ
                </strong>
              </span>
            </label>

            <label className="space-y-1">
              <span className="font-medium text-slate-700 block">Bản chất chỉ tiêu mục tiêu</span>
              <select
                value={yearPlan.budgetTargetMode}
                onChange={(e) =>
                  updatePlan({ budgetTargetMode: e.target.value as PayrollBudgetTargetMode })
                }
                className="w-full h-9 px-2.5 rounded-md border border-slate-300 bg-white text-xs text-slate-900"
              >
                <option value="GROSS_SALARY">Tổng thu nhập Gross chi trả NLĐ</option>
                <option value="EMPLOYER_TOTAL_COST">
                  Tổng chi phí DN (Gross + BHXH DN đóng 21,5%+)
                </option>
              </select>
              <span className="text-[11px] text-slate-500 block">
                Độ lệch hiện tại:{' '}
                <strong
                  className={`num ${
                    diffVal.isZero()
                      ? 'text-emerald-700'
                      : diffVal.abs().lte(50000)
                      ? 'text-amber-700'
                      : 'text-red-700'
                  }`}
                >
                  {diffVal.isZero()
                    ? '0 đ (Đã khớp)'
                    : `${diffVal.gt(0) ? '+' : ''}${formatVND(diffVal)} đ`}
                </strong>
              </span>
            </label>

            <label className="space-y-1">
              <span className="font-medium text-slate-700 block">Chế độ ngày làm việc chuẩn</span>
              <select
                value={yearPlan.workSchedule}
                onChange={(e) =>
                  updatePlan({ workSchedule: e.target.value as PayrollWorkSchedule })
                }
                className="w-full h-9 px-2.5 rounded-md border border-slate-300 bg-white text-xs text-slate-900"
              >
                <option value="MON_SAT">Thứ 2 – Thứ 7 (Nghỉ Chủ nhật, ~25–27 công/tháng)</option>
                <option value="MON_FRI">Thứ 2 – Thứ 6 (Nghỉ Thứ 7 &amp; CN, ~20–23 công/tháng)</option>
              </select>
            </label>

            <div className="space-y-1">
              <span className="font-medium text-slate-700 block">Cách tính công chuẩn tháng</span>
              <div className="flex items-center gap-2">
                <select
                  value={yearPlan.useAutoStandardDays ? 'AUTO' : 'FIXED'}
                  onChange={(e) =>
                    updatePlan({ useAutoStandardDays: e.target.value === 'AUTO' })
                  }
                  className="flex-1 h-9 px-2.5 rounded-md border border-slate-300 bg-white text-xs text-slate-900"
                >
                  <option value="AUTO">Tự động theo lịch từng tháng</option>
                  <option value="FIXED">Cố định số công chuẩn</option>
                </select>
                {!yearPlan.useAutoStandardDays && (
                  <input
                    type="number"
                    min={18}
                    max={30}
                    value={yearPlan.fixedStandardDays}
                    onChange={(e) =>
                      updatePlan({ fixedStandardDays: Math.max(18, Math.min(30, Number(e.target.value) || 26)) })
                    }
                    className="w-16 h-9 px-2 rounded-md border border-slate-300 text-xs num text-center"
                  />
                )}
              </div>
            </div>

            <div className="sm:col-span-2 flex flex-wrap items-center gap-x-6 gap-y-2 pt-1 border-t border-slate-100">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={yearPlan.include13thMonth}
                  onChange={(e) => updatePlan({ include13thMonth: e.target.checked })}
                  className="rounded border-slate-300 text-slate-900"
                />
                <span className="text-slate-700 font-medium">
                  Cộng thêm trọng số tháng lương 13 / Thưởng Tết vào Tháng 12
                </span>
              </label>

              {yearPlan.include13thMonth && (
                <label className="inline-flex items-center gap-1.5">
                  <span className="text-slate-500">Hệ số cộng thêm T12:</span>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="3"
                    value={yearPlan.month13ExtraWeight}
                    onChange={(e) =>
                      updatePlan({ month13ExtraWeight: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="w-16 h-7 px-2 rounded border border-slate-300 text-xs num text-center"
                  />
                </label>
              )}

              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={yearPlan.prorateAllowancesByDays}
                  onChange={(e) => updatePlan({ prorateAllowancesByDays: e.target.checked })}
                  className="rounded border-slate-300 text-slate-900"
                />
                <span className="text-slate-700">Tính phụ cấp theo tỷ lệ ngày công thực tế</span>
              </label>

              <label className="inline-flex items-center gap-1.5">
                <span className="text-slate-500">Làm tròn phân bổ:</span>
                <select
                  value={yearPlan.roundUnit}
                  onChange={(e) => updatePlan({ roundUnit: Number(e.target.value) || 1000 })}
                  className="h-7 px-2 rounded border border-slate-300 bg-white text-xs num"
                >
                  <option value={1000}>1.000 đ</option>
                  <option value={10000}>10.000 đ</option>
                  <option value={1}>Chính xác 1 đ</option>
                </select>
              </label>
            </div>
          </div>

          {/* Monthly Weights Grid */}
          <div className="pt-2 border-t border-slate-100 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700">
                Trọng số phân bổ theo mùa vụ 12 tháng (mặc định 1,0 = đều)
              </span>
              <button
                type="button"
                onClick={() => {
                  const reset: Record<number, number> = {};
                  for (let m = 1; m <= 12; m++) reset[m] = 1;
                  updatePlan({ monthWeights: reset });
                }}
                className="text-[11px] text-blue-600 hover:underline"
              >
                Đặt lại đều 1,0
              </button>
            </div>
            <div className="grid grid-cols-6 sm:grid-cols-12 gap-1.5">
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                <label
                  key={m}
                  className="flex flex-col items-center gap-1 p-1.5 rounded border border-slate-200 bg-slate-50/70"
                >
                  <span className="text-[10px] font-semibold text-slate-600">T{m}</span>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="5"
                    value={yearPlan.monthWeights[m] ?? 1}
                    onChange={(e) => updateMonthWeight(m, Number(e.target.value))}
                    className="w-full h-6 px-1 text-center text-[11px] num rounded border border-slate-300 bg-white"
                  />
                </label>
              ))}
            </div>
          </div>
        </section>

        {/* Right: Statutory BHXH & PIT Rates */}
        <section className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-4 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-slate-500" />
              <h2 className="text-sm font-semibold text-slate-900">
                2. Thông số BHXH &amp; Thuế TNCN
              </h2>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  updatePit({
                    tariffMode: yearPlan.year <= 2025 ? 'AUTO' : 'TIER_7',
                    personalDeduction: '11000000',
                    dependentDeduction: '4400000',
                  })
                }
                className={`h-6 px-2 rounded border text-[10px] font-medium transition-colors ${
                  effectiveTariff === 'TIER_7' &&
                  yearPlan.pitSettings.personalDeduction === '11000000'
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
                title="Áp dụng mức ≤2025: Biểu 7 bậc, giảm trừ 11 triệu / 4,4 triệu (NQ 954)"
              >
                ≤2025: 7 bậc · 11tr/4,4tr
              </button>
              <button
                type="button"
                onClick={() =>
                  updatePit({
                    tariffMode: yearPlan.year >= 2026 ? 'AUTO' : 'TIER_5',
                    personalDeduction: '15500000',
                    dependentDeduction: '6200000',
                  })
                }
                className={`h-6 px-2 rounded border text-[10px] font-medium transition-colors ${
                  effectiveTariff === 'TIER_5' &&
                  yearPlan.pitSettings.personalDeduction === '15500000'
                    ? 'border-blue-700 bg-blue-700 text-white'
                    : 'border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100'
                }`}
                title="Áp dụng mức từ 2026: Biểu 5 bậc (5%–35%), giảm trừ 15,5 triệu / 6,2 triệu"
              >
                2026+: 5 bậc · 15,5tr/6,2tr
              </button>
            </div>
          </div>

          <div className="rounded-md border border-slate-200 bg-slate-50/80 px-2.5 py-2 space-y-1.5 text-[11px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-slate-700">Biểu thuế lũy tiến áp dụng</span>
              <select
                value={yearPlan.pitSettings.tariffMode ?? 'AUTO'}
                onChange={(e) => {
                  const nextMode = e.target.value as PitTariffMode;
                  const nextTariff = resolveEffectivePitTariff(yearPlan.year, nextMode);
                  updatePit({
                    tariffMode: nextMode,
                    personalDeduction: nextTariff === 'TIER_5' ? '15500000' : '11000000',
                    dependentDeduction: nextTariff === 'TIER_5' ? '6200000' : '4400000',
                  });
                }}
                className="h-7 px-2 rounded border border-slate-300 bg-white text-[11px] font-medium text-slate-800"
              >
                <option value="AUTO">
                  Tự động theo năm ({yearPlan.year >= 2026 ? '5 bậc' : '7 bậc'})
                </option>
                <option value="TIER_5">Biểu 5 bậc (Luật 2026+)</option>
                <option value="TIER_7">Biểu 7 bậc (≤ 2025)</option>
              </select>
            </div>
            <div className="text-[10px] text-slate-600 leading-relaxed">
              {effectiveTariff === 'TIER_5' ? (
                <>
                  Đang dùng <strong className="text-blue-800">Biểu 5 bậc (2026+)</strong>: ≤10tr (5%) · 10–30tr (10%) · 30–60tr (20%) · 60–100tr (30%) · &gt;100tr (35%).
                </>
              ) : (
                <>
                  Đang dùng <strong className="text-slate-900">Biểu 7 bậc (≤2025)</strong>: ≤5tr (5%) · 5–10tr (10%) · 10–18tr (15%) · 18–32tr (20%) · 32–52tr (25%) · 52–80tr (30%) · &gt;80tr (35%).
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-slate-600 block">Giảm trừ bản thân (đ/tháng)</span>
              <input
                type="text"
                inputMode="numeric"
                value={formatVND(yearPlan.pitSettings.personalDeduction)}
                onChange={(e) =>
                  updatePit({ personalDeduction: formatMoneyInput(e.target.value) })
                }
                className="w-full h-8 px-2.5 rounded-md border border-slate-300 num"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">Giảm trừ NPT (đ/người/tháng)</span>
              <input
                type="text"
                inputMode="numeric"
                value={formatVND(yearPlan.pitSettings.dependentDeduction)}
                onChange={(e) =>
                  updatePit({ dependentDeduction: formatMoneyInput(e.target.value) })
                }
                className="w-full h-8 px-2.5 rounded-md border border-slate-300 num"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">Trần ăn trưa miễn thuế (đ)</span>
              <input
                type="text"
                inputMode="numeric"
                value={formatVND(yearPlan.pitSettings.lunchExemptCap)}
                onChange={(e) =>
                  updatePit({ lunchExemptCap: formatMoneyInput(e.target.value) })
                }
                className="w-full h-8 px-2.5 rounded-md border border-slate-300 num"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-600 block">Trần lương đóng BHXH/YT (đ)</span>
              <input
                type="text"
                inputMode="numeric"
                value={formatVND(yearPlan.insuranceRates.capBaseSalary)}
                onChange={(e) =>
                  updateInsurance({ capBaseSalary: formatMoneyInput(e.target.value) })
                }
                className="w-full h-8 px-2.5 rounded-md border border-slate-300 num"
              />
            </label>
          </div>

          <div className="grid grid-cols-4 gap-2 text-[11px] pt-1 border-t border-slate-100">
            <label className="space-y-1">
              <span className="text-slate-500 block">BHXH NLĐ %</span>
              <input
                type="number"
                step="0.5"
                value={yearPlan.insuranceRates.empBhxh}
                onChange={(e) => updateInsurance({ empBhxh: Number(e.target.value) || 0 })}
                className="w-full h-7 px-2 rounded border border-slate-300 num"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-500 block">BHYT NLĐ %</span>
              <input
                type="number"
                step="0.5"
                value={yearPlan.insuranceRates.empBhyt}
                onChange={(e) => updateInsurance({ empBhyt: Number(e.target.value) || 0 })}
                className="w-full h-7 px-2 rounded border border-slate-300 num"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-500 block">BHTN NLĐ %</span>
              <input
                type="number"
                step="0.5"
                value={yearPlan.insuranceRates.empBhtn}
                onChange={(e) => updateInsurance({ empBhtn: Number(e.target.value) || 0 })}
                className="w-full h-7 px-2 rounded border border-slate-300 num"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-500 block">KPCĐ DN %</span>
              <input
                type="number"
                step="0.5"
                value={yearPlan.insuranceRates.compUnion}
                onChange={(e) => updateInsurance({ compUnion: Number(e.target.value) || 0 })}
                className="w-full h-7 px-2 rounded border border-slate-300 num"
              />
            </label>
          </div>

          <div className="flex items-center justify-between text-xs pt-1">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={yearPlan.insuranceRates.apply14DayRule}
                onChange={(e) => updateInsurance({ apply14DayRule: e.target.checked })}
                className="rounded border-slate-300 text-slate-900"
              />
              <span className="text-slate-700">
                Áp dụng quy tắc 14 ngày (nghỉ KL ≥ 14 ngày không trích BHXH)
              </span>
            </label>
          </div>

          {/* Vietnam Holidays Preview */}
          <div className="pt-2 border-t border-slate-100 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
              <Calendar className="w-3.5 h-3.5 text-amber-600" />
              Lịch nghỉ Lễ, Tết Việt Nam tự động năm {yearPlan.year} ({holidays.length} ngày)
            </div>
            <div className="max-h-24 overflow-y-auto flex flex-wrap gap-1.5 text-[10px]">
              {holidays.map(([iso, label]) => (
                <span
                  key={iso}
                  className="px-2 py-0.5 rounded border border-amber-200 bg-amber-50/70 text-amber-900"
                >
                  <strong className="num">
                    {iso.slice(8, 10)}/{iso.slice(5, 7)}
                  </strong>{' '}
                  {label}
                </span>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* Row 2: 12-Month Breakdown Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Tổng quan phân bổ 12 tháng năm {yearPlan.year}
            </h3>
            <p className="text-xs text-slate-500">
              Khóa các tháng đã chốt chi trả để khi chạy phân bổ lại, hệ thống chỉ tự điều tiết trên các tháng đang mở.
            </p>
          </div>
          <button
            type="button"
            disabled={employeeCount === 0}
            onClick={() => onRunAutoAllocate({ forceRegenerateTimesheets: true })}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <RefreshCw className="w-3.5 h-3.5 text-slate-500" />
            Tái sinh chấm công &amp; phân bổ lại 12 tháng
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <th className="px-3 py-2.5 text-left font-semibold">Tháng</th>
                <th className="px-3 py-2.5 text-center font-semibold">NV</th>
                <th className="px-3 py-2.5 text-center font-semibold">Công chuẩn</th>
                <th className="px-3 py-2.5 text-right font-semibold">Tổng Gross</th>
                <th className="px-3 py-2.5 text-right font-semibold">BHXH NLĐ</th>
                <th className="px-3 py-2.5 text-right font-semibold">Thuế TNCN</th>
                <th className="px-3 py-2.5 text-right font-semibold">Thực lĩnh (Net)</th>
                <th className="px-3 py-2.5 text-right font-semibold">BHXH DN</th>
                <th className="px-3 py-2.5 text-right font-semibold">Tổng CP DN</th>
                <th className="px-3 py-2.5 text-center font-semibold">Trạng thái</th>
                <th className="px-3 py-2.5 text-right font-semibold">Mở nhanh</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sortedMonths.map((m) => {
                const gross = m.rows.reduce((s, r) => s.plus(D(r.grossIncome)), D(0));
                const empIns = m.rows.reduce((s, r) => s.plus(D(r.empTotalInsurance)), D(0));
                const pit = m.rows.reduce((s, r) => s.plus(D(r.pitTax)), D(0));
                const net = m.rows.reduce((s, r) => s.plus(D(r.netSalary)), D(0));
                const compIns = m.rows.reduce((s, r) => s.plus(D(r.compTotalInsurance)), D(0));
                const cost = m.rows.reduce((s, r) => s.plus(D(r.employerTotalCost)), D(0));

                return (
                  <tr key={m.month} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2 font-medium text-slate-900 whitespace-nowrap">
                      Tháng {String(m.month).padStart(2, '0')}/{m.year}
                    </td>
                    <td className="px-3 py-2 text-center num text-slate-700">{m.rows.length}</td>
                    <td className="px-3 py-2 text-center num text-slate-600">{m.standardDays}</td>
                    <td className="px-3 py-2 text-right num font-medium text-slate-900">
                      {formatVND(gross)}
                    </td>
                    <td className="px-3 py-2 text-right num text-slate-600">{formatVND(empIns)}</td>
                    <td className="px-3 py-2 text-right num text-amber-700">{formatVND(pit)}</td>
                    <td className="px-3 py-2 text-right num font-semibold text-emerald-700">
                      {formatVND(net)}
                    </td>
                    <td className="px-3 py-2 text-right num text-slate-600">{formatVND(compIns)}</td>
                    <td className="px-3 py-2 text-right num font-semibold text-slate-900">
                      {formatVND(cost)}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <button
                        type="button"
                        onClick={() => onToggleLockMonth(m.month)}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium transition-colors ${
                          m.locked
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {m.locked ? (
                          <>
                            <Lock className="w-3 h-3" /> Đã khóa
                          </>
                        ) : (
                          <>
                            <Unlock className="w-3 h-3" /> Đang mở
                          </>
                        )}
                      </button>
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => onOpenMonthTab(m.month, 'timesheet')}
                        className="text-blue-600 hover:underline font-medium"
                      >
                        Chấm công
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenMonthTab(m.month, 'payroll')}
                        className="text-slate-700 hover:underline font-medium"
                      >
                        Bảng lương
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-slate-100/80 border-t border-slate-200 font-bold text-slate-900">
                <td colSpan={3} className="px-3 py-2.5">
                  TỔNG CỘNG 12 THÁNG
                </td>
                <td className="px-3 py-2.5 text-right num">{formatVND(annualTotals.totalGross)}</td>
                <td className="px-3 py-2.5 text-right num">{formatVND(annualTotals.totalEmpIns)}</td>
                <td className="px-3 py-2.5 text-right num text-amber-800">{formatVND(annualTotals.totalPit)}</td>
                <td className="px-3 py-2.5 text-right num text-emerald-800">{formatVND(annualTotals.totalNet)}</td>
                <td className="px-3 py-2.5 text-right num">{formatVND(annualTotals.totalCompIns)}</td>
                <td className="px-3 py-2.5 text-right num">{formatVND(annualTotals.totalEmployerCost)}</td>
                <td colSpan={2} className="px-3 py-2.5 text-right text-[11px] font-medium text-slate-600">
                  Mục tiêu: <span className="num text-slate-900">{formatVND(yearPlan.targetAnnualBudget)}</span>
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>
    </div>
  );
};
