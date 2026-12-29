import Decimal from 'decimal.js';
import {
  AttendanceCode,
  EmployeeMonthAdjustment,
  EmployeeMonthTimesheet,
  Form05KkEmployeeRow,
  Form05KkQuarterSummary,
  Form05QttRow,
  Form05QttSummary,
  PayrollComputedRow,
  PayrollEmployee,
  PayrollMonthRecord,
  PayrollQuarter,
  PayrollYearPlan,
  PitTariffMode,
} from '../types/payroll';
import { add, D, div, mul, roundVND, sub, toStr } from '../utils/decimal';
import {
  computeStandardWorkingDays,
  generateEmployeeMonthDays,
  getVietnamHolidaysForYear,
  isEmployeeActiveInMonth,
} from './vietnamHolidays';

export interface PitRegimeDefaults {
  tariff: 'TIER_5' | 'TIER_7';
  bracketCount: 5 | 7;
  personalDeduction: string;
  dependentDeduction: string;
  shortLabel: string;
  summaryText: string;
}

/**
 * Official Vietnam PIT statutory defaults by tax year:
 * - <= 2025: 7-tier progressive tariff, GTGC 11.000.000 / 4.400.000 (NQ 954/2020)
 * - >= 2026: 5-tier progressive tariff (5% - 10% - 20% - 30% - 35%), GTGC 15.500.000 / 6.200.000
 */
export function getDefaultPitRegimeForYear(year: number): PitRegimeDefaults {
  if (year >= 2026) {
    return {
      tariff: 'TIER_5',
      bracketCount: 5,
      personalDeduction: '15500000',
      dependentDeduction: '6200000',
      shortLabel: 'Lũy tiến 5 bậc',
      summaryText: 'Biểu 5 bậc (5%–10%–20%–30%–35%), GTGC 15,5tr / 6,2tr (từ 2026)',
    };
  }
  return {
    tariff: 'TIER_7',
    bracketCount: 7,
    personalDeduction: '11000000',
    dependentDeduction: '4400000',
    shortLabel: 'Lũy tiến 7 bậc',
    summaryText: 'Biểu 7 bậc (5%–10%–15%–20%–25%–30%–35%), GTGC 11tr / 4,4tr (≤ 2025)',
  };
}

export function resolveEffectivePitTariff(
  year: number,
  tariffMode?: PitTariffMode
): 'TIER_5' | 'TIER_7' {
  if (tariffMode === 'TIER_5') return 'TIER_5';
  if (tariffMode === 'TIER_7') return 'TIER_7';
  return year >= 2026 ? 'TIER_5' : 'TIER_7';
}

export function createDefaultYearPlan(companyId: string, year: number): PayrollYearPlan {
  const now = new Date().toISOString();
  const pitRegime = getDefaultPitRegimeForYear(year);
  const monthWeights: Record<number, number> = {};
  for (let m = 1; m <= 12; m++) {
    monthWeights[m] = 1;
  }
  return {
    id: `${companyId}_${year}`,
    companyId,
    year,
    targetAnnualBudget: '600000000', // Default 600 triệu/năm (editable)
    budgetTargetMode: 'GROSS_SALARY',
    workSchedule: 'MON_SAT',
    useAutoStandardDays: true,
    fixedStandardDays: 26,
    include13thMonth: true,
    month13ExtraWeight: 1,
    monthWeights,
    roundUnit: 1000,
    prorateAllowancesByDays: false,
    insuranceRates: {
      empBhxh: 8,
      empBhyt: 1.5,
      empBhtn: 1,
      compBhxh: 17.5,
      compBhyt: 3,
      compBhtn: 1,
      compUnion: 0,
      capBaseSalary: '46800000', // 20 * 2.340.000
      capBhtnSalary: '99200000', // 20 * 4.960.000
      apply14DayRule: true,
    },
    pitSettings: {
      tariffMode: 'AUTO',
      pitPolicyAutoSynced: true,
      personalDeduction: pitRegime.personalDeduction,
      dependentDeduction: pitRegime.dependentDeduction,
      lunchExemptCap: '730000',
      flat10Threshold: '2000000',
      otMultiplier: 1.5,
    },
    extraHolidayDates: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function createEmptyAdjustment(employeeId: string): EmployeeMonthAdjustment {
  return {
    employeeId,
    bonus: '0',
    extraAllowanceTaxable: '0',
    extraAllowanceExempt: '0',
    otherDeduction: '0',
    note: '',
  };
}

export interface AttendanceSummary {
  actualWorkDays: number;
  paidLeaveDays: number;
  holidayDays: number;
  unpaidLeaveDays: number;
  paidDays: number;
  otHours: number;
}

export function summarizeAttendance(
  days: Record<number, AttendanceCode>,
  otHours = 0
): AttendanceSummary {
  let actualWorkDays = 0;
  let paidLeaveDays = 0;
  let holidayDays = 0;
  let unpaidLeaveDays = 0;

  for (const code of Object.values(days)) {
    if (code === 'X') actualWorkDays += 1;
    else if (code === 'X/2') actualWorkDays += 0.5;
    else if (code === 'OT') actualWorkDays += 1;
    else if (code === 'P') paidLeaveDays += 1;
    else if (code === 'L') holidayDays += 1;
    else if (code === 'KL') unpaidLeaveDays += 1;
  }

  const paidDays = Number((actualWorkDays + paidLeaveDays + holidayDays).toFixed(2));
  return {
    actualWorkDays: Number(actualWorkDays.toFixed(2)),
    paidLeaveDays: Number(paidLeaveDays.toFixed(2)),
    holidayDays: Number(holidayDays.toFixed(2)),
    unpaidLeaveDays: Number(unpaidLeaveDays.toFixed(2)),
    paidDays,
    otHours: Number.isFinite(otHours) && otHours > 0 ? otHours : 0,
  };
}

/**
 * Vietnam progressive monthly Personal Income Tax (Biểu lũy tiến từng phần):
 * - TIER_7 (<= 2025): 5tr(5%), 10tr(10%), 18tr(15%), 32tr(20%), 52tr(25%), 80tr(30%), >80tr(35%)
 * - TIER_5 (>= 2026): 10tr(5%), 30tr(10%), 60tr(20%), 100tr(30%), >100tr(35%)
 */
export function calculateMonthlyProgressivePit(
  assessableIncomeInput: Decimal | string | number,
  tariff: 'TIER_5' | 'TIER_7' = 'TIER_5'
): Decimal {
  const income = D(assessableIncomeInput);
  if (income.lte(0)) return new Decimal(0);

  const brackets: { limit: number; rate: number }[] =
    tariff === 'TIER_5'
      ? [
          { limit: 10_000_000, rate: 0.05 },
          { limit: 30_000_000, rate: 0.1 },
          { limit: 60_000_000, rate: 0.2 },
          { limit: 100_000_000, rate: 0.3 },
          { limit: Number.POSITIVE_INFINITY, rate: 0.35 },
        ]
      : [
          { limit: 5_000_000, rate: 0.05 },
          { limit: 10_000_000, rate: 0.1 },
          { limit: 18_000_000, rate: 0.15 },
          { limit: 32_000_000, rate: 0.2 },
          { limit: 52_000_000, rate: 0.25 },
          { limit: 80_000_000, rate: 0.3 },
          { limit: Number.POSITIVE_INFINITY, rate: 0.35 },
        ];

  let prevLimit = 0;
  let tax = new Decimal(0);
  for (const b of brackets) {
    if (income.lte(prevLimit)) break;
    const upper = Number.isFinite(b.limit) ? Decimal.min(income, D(b.limit)) : income;
    const slice = upper.minus(prevLimit);
    if (slice.gt(0)) {
      tax = tax.plus(slice.times(b.rate));
    }
    prevLimit = b.limit;
  }

  return roundVND(tax);
}

/**
 * Annual progressive PIT calculation (monthly bracket thresholds x 12) for Form 05/QTT-TNCN.
 */
export function calculateAnnualProgressivePit(
  annualAssessableInput: Decimal | string | number,
  tariff: 'TIER_5' | 'TIER_7' = 'TIER_5'
): Decimal {
  const annual = D(annualAssessableInput);
  if (annual.lte(0)) return new Decimal(0);
  const monthlyAvg = annual.dividedBy(12);
  return roundVND(calculateMonthlyProgressivePit(monthlyAvg, tariff).times(12));
}

/**
 * Computes a single employee's monthly payroll row given attendance, adjustments, year plan, and optional allocated adjustment.
 * Supports independent per-month baseSalaryOverride, insuranceSalaryOverride, and enableInsuranceOverride.
 */
export function computeEmployeeMonthRow(params: {
  employee: PayrollEmployee;
  yearPlan: PayrollYearPlan;
  standardDays: number;
  timesheet: EmployeeMonthTimesheet;
  adjustment?: EmployeeMonthAdjustment;
  allocatedAdjustment?: string;
}): PayrollComputedRow {
  const { employee, yearPlan, standardDays, timesheet, adjustment } = params;
  const att = summarizeAttendance(timesheet.days, timesheet.otHours);
  const adj = adjustment ?? createEmptyAdjustment(employee.id);

  const safeStdDays = standardDays > 0 ? standardDays : 26;
  const payRatio = div(att.paidDays, safeStdDays);

  const hasBaseOverride =
    adj.baseSalaryOverride !== undefined && adj.baseSalaryOverride !== '';
  const baseSalaryRate = hasBaseOverride ? D(adj.baseSalaryOverride) : D(employee.baseSalary);
  const workSalary = roundVND(mul(baseSalaryRate, payRatio));

  // Overtime salary: hourly rate = baseSalary / (standardDays * 8)
  const hourlyRate = div(baseSalaryRate, safeStdDays * 8);
  const otMultiplier = yearPlan.pitSettings.otMultiplier || 1.5;
  const otSalary = att.otHours > 0 ? roundVND(mul(mul(hourlyRate, att.otHours), otMultiplier)) : new Decimal(0);
  // Tax-exempt portion of OT = (multiplier - 1) / multiplier * otSalary
  const otExemptPortion =
    att.otHours > 0 && otMultiplier > 1
      ? roundVND(mul(otSalary, (otMultiplier - 1) / otMultiplier))
      : new Decimal(0);

  const baseAllowanceFactor = yearPlan.prorateAllowancesByDays ? Decimal.min(D(1), payRatio) : D(1);
  const budgetAllowanceScale =
    adj.allowanceScaleFactor !== undefined && Number.isFinite(adj.allowanceScaleFactor)
      ? Decimal.max(D(0), Decimal.min(D(1), D(adj.allowanceScaleFactor)))
      : D(1);
  const hasAnyPaidDays = att.paidDays > 0;
  const effectiveFactor = hasAnyPaidDays ? baseAllowanceFactor.times(budgetAllowanceScale) : D(0);

  const lunchAmount = roundVND(mul(D(employee.lunchAllowance), effectiveFactor));
  const phoneAmount = roundVND(mul(D(employee.phoneAllowance), effectiveFactor));
  const uniformAmount = roundVND(mul(D(employee.uniformAllowance ?? '0'), effectiveFactor));
  const transportAmount = roundVND(mul(D(employee.transportAllowance), effectiveFactor));
  const positionAmount = roundVND(mul(D(employee.positionAllowance), effectiveFactor));
  const otherAllowanceAmount = roundVND(mul(D(employee.otherAllowance), effectiveFactor));

  const extraTaxable = roundVND(D(adj.extraAllowanceTaxable));
  const extraExempt = roundVND(D(adj.extraAllowanceExempt));
  const manualBonus = roundVND(D(adj.bonus));

  const rawAllocated =
    adj.allocatedOverride !== undefined && adj.allocatedOverride !== ''
      ? D(adj.allocatedOverride)
      : D(params.allocatedAdjustment ?? '0');
  const allocatedAdj = roundVND(Decimal.max(D(0), rawAllocated));

  // Exempt allowances: lunch up to cap + phone + uniform up to 5tr/year (~416.667/month) + extra exempt + OT exempt premium
  const lunchCap = D(yearPlan.pitSettings.lunchExemptCap || '730000');
  const lunchExempt = Decimal.min(lunchAmount, lunchCap);
  const lunchTaxable = Decimal.max(D(0), lunchAmount.minus(lunchCap));

  const uniformCap = D('416667'); // 5.000.000 / 12 tháng
  const uniformExempt = Decimal.min(uniformAmount, uniformCap);
  const uniformTaxable = Decimal.max(D(0), uniformAmount.minus(uniformCap));

  const exemptAllowances = add(
    add(add(add(lunchExempt, phoneAmount), uniformExempt), extraExempt),
    otExemptPortion
  );
  const taxableAllowances = add(
    add(add(add(add(lunchTaxable, uniformTaxable), transportAmount), positionAmount), otherAllowanceAmount),
    extraTaxable
  );

  const grossIncome = roundVND(
    workSalary
      .plus(otSalary)
      .plus(lunchAmount)
      .plus(phoneAmount)
      .plus(uniformAmount)
      .plus(transportAmount)
      .plus(positionAmount)
      .plus(otherAllowanceAmount)
      .plus(extraTaxable)
      .plus(extraExempt)
      .plus(manualBonus)
      .plus(allocatedAdj)
  );

  // Compulsory Insurance (BHXH/BHYT/BHTN) — supports independent monthly enable toggle & monthly BHXH salary
  const monthEnableIns =
    adj.enableInsuranceOverride !== undefined
      ? Boolean(adj.enableInsuranceOverride)
      : Boolean(employee.enableInsurance);
  const skippedBy14 =
    yearPlan.insuranceRates.apply14DayRule && (att.unpaidLeaveDays >= 14 || att.paidDays === 0);
  const enableInsuranceApplied = monthEnableIns && !skippedBy14;

  const hasInsOverride =
    adj.insuranceSalaryOverride !== undefined && adj.insuranceSalaryOverride !== '';
  const configuredInsSalary = hasInsOverride
    ? D(adj.insuranceSalaryOverride)
    : D(employee.insuranceSalary).gt(0)
    ? D(employee.insuranceSalary)
    : D(employee.baseSalary);

  const capBase = D(yearPlan.insuranceRates.capBaseSalary || '46800000');
  const capBhtn = D(yearPlan.insuranceRates.capBhtnSalary || '99200000');

  const insBaseBhxhBhyt = enableInsuranceApplied ? Decimal.min(configuredInsSalary, capBase) : D(0);
  const insBaseBhtn = enableInsuranceApplied ? Decimal.min(configuredInsSalary, capBhtn) : D(0);

  const empBhxh = enableInsuranceApplied
    ? roundVND(insBaseBhxhBhyt.times(yearPlan.insuranceRates.empBhxh).dividedBy(100))
    : D(0);
  const empBhyt = enableInsuranceApplied
    ? roundVND(insBaseBhxhBhyt.times(yearPlan.insuranceRates.empBhyt).dividedBy(100))
    : D(0);
  const empBhtn = enableInsuranceApplied
    ? roundVND(insBaseBhtn.times(yearPlan.insuranceRates.empBhtn).dividedBy(100))
    : D(0);
  const empTotalInsurance = empBhxh.plus(empBhyt).plus(empBhtn);

  const compBhxh = enableInsuranceApplied
    ? roundVND(insBaseBhxhBhyt.times(yearPlan.insuranceRates.compBhxh).dividedBy(100))
    : D(0);
  const compBhyt = enableInsuranceApplied
    ? roundVND(insBaseBhxhBhyt.times(yearPlan.insuranceRates.compBhyt).dividedBy(100))
    : D(0);
  const compBhtn = enableInsuranceApplied
    ? roundVND(insBaseBhtn.times(yearPlan.insuranceRates.compBhtn).dividedBy(100))
    : D(0);
  const compUnion =
    enableInsuranceApplied && yearPlan.insuranceRates.compUnion > 0
      ? roundVND(insBaseBhxhBhyt.times(yearPlan.insuranceRates.compUnion).dividedBy(100))
      : D(0);
  const compTotalInsurance = compBhxh.plus(compBhyt).plus(compBhtn).plus(compUnion);

  // Personal Income Tax (Thuế TNCN)
  const taxableIncome = Decimal.max(D(0), grossIncome.minus(exemptAllowances));
  let personalDeduction = D(0);
  let dependentDeduction = D(0);
  let assessableIncome = D(0);
  let pitTax = D(0);

  const defaultPitRegime = getDefaultPitRegimeForYear(yearPlan.year);
  const effectiveTariff = resolveEffectivePitTariff(yearPlan.year, yearPlan.pitSettings.tariffMode);

  if (employee.pitMode === 'PROGRESSIVE') {
    personalDeduction = D(yearPlan.pitSettings.personalDeduction || defaultPitRegime.personalDeduction);
    dependentDeduction = mul(
      D(yearPlan.pitSettings.dependentDeduction || defaultPitRegime.dependentDeduction),
      employee.dependents || 0
    );
    assessableIncome = Decimal.max(
      D(0),
      taxableIncome.minus(empTotalInsurance).minus(personalDeduction).minus(dependentDeduction)
    );
    pitTax = calculateMonthlyProgressivePit(assessableIncome, effectiveTariff);
  } else if (employee.pitMode === 'FLAT_10') {
    assessableIncome = taxableIncome;
    const threshold = D(yearPlan.pitSettings.flat10Threshold || '2000000');
    if (!employee.commitment08 && taxableIncome.gte(threshold)) {
      pitTax = roundVND(taxableIncome.times(0.1));
    }
  } else {
    // EXEMPT
    assessableIncome = D(0);
    pitTax = D(0);
  }

  const otherDeduction = roundVND(D(adj.otherDeduction));
  const netSalary = roundVND(grossIncome.minus(empTotalInsurance).minus(pitTax).minus(otherDeduction));
  const employerTotalCost = roundVND(grossIncome.plus(compTotalInsurance));

  return {
    employeeId: employee.id,
    employeeCode: employee.code,
    fullName: employee.fullName,
    position: employee.position,
    department: employee.department,
    cccd: employee.cccd,
    taxCode: employee.taxCode,
    contractType: employee.contractType,
    bankName: employee.bankName,
    bankAccount: employee.bankAccount,
    standardDays: safeStdDays,
    actualWorkDays: att.actualWorkDays,
    paidLeaveDays: att.paidLeaveDays,
    holidayDays: att.holidayDays,
    unpaidLeaveDays: att.unpaidLeaveDays,
    paidDays: att.paidDays,
    otHours: att.otHours,
    baseSalaryRate: toStr(baseSalaryRate, 0),
    isBaseSalaryOverridden: hasBaseOverride,
    isInsuranceSalaryOverridden: hasInsOverride || adj.enableInsuranceOverride !== undefined,
    configuredInsuranceSalary: toStr(configuredInsSalary, 0),
    workSalary: toStr(workSalary, 0),
    otSalary: toStr(otSalary, 0),
    lunchAllowanceAmount: toStr(lunchAmount, 0),
    phoneAllowanceAmount: toStr(phoneAmount, 0),
    taxableAllowances: toStr(taxableAllowances, 0),
    exemptAllowances: toStr(exemptAllowances, 0),
    allocatedAdjustment: toStr(allocatedAdj, 0),
    manualBonus: toStr(manualBonus, 0),
    grossIncome: toStr(grossIncome, 0),
    insuranceBase: toStr(insBaseBhxhBhyt, 0),
    enableInsuranceApplied,
    insuranceSkippedBy14DayRule: monthEnableIns && skippedBy14,
    empBhxh: toStr(empBhxh, 0),
    empBhyt: toStr(empBhyt, 0),
    empBhtn: toStr(empBhtn, 0),
    empTotalInsurance: toStr(empTotalInsurance, 0),
    compBhxh: toStr(compBhxh, 0),
    compBhyt: toStr(compBhyt, 0),
    compBhtn: toStr(compBhtn, 0),
    compUnion: toStr(compUnion, 0),
    compTotalInsurance: toStr(compTotalInsurance, 0),
    pitModeApplied: employee.pitMode,
    commitment08Applied: Boolean(employee.commitment08),
    personalDeduction: toStr(personalDeduction, 0),
    dependentDeduction: toStr(dependentDeduction, 0),
    dependentsCount: employee.dependents || 0,
    taxableIncome: toStr(taxableIncome, 0),
    assessableIncome: toStr(assessableIncome, 0),
    pitTax: toStr(pitTax, 0),
    otherDeduction: toStr(otherDeduction, 0),
    netSalary: toStr(netSalary, 0),
    employerTotalCost: toStr(employerTotalCost, 0),
  };
}

/**
 * Recompute a single month's payroll rows from its current timesheets, adjustments, and existing allocatedAdjustments.
 */
export function recomputeMonthRecord(
  record: PayrollMonthRecord,
  employees: PayrollEmployee[],
  yearPlan: PayrollYearPlan
): PayrollMonthRecord {
  const holidayMap = getVietnamHolidaysForYear(
    yearPlan.year,
    yearPlan.workSchedule,
    yearPlan.extraHolidayDates
  );
  const standardDays = yearPlan.useAutoStandardDays
    ? computeStandardWorkingDays(yearPlan.year, record.month, yearPlan.workSchedule)
    : yearPlan.fixedStandardDays || 26;

  const prevAllocatedMap = new Map<string, string>();
  for (const r of record.rows) {
    prevAllocatedMap.set(r.employeeId, r.allocatedAdjustment);
  }

  const nextTimesheets: Record<string, EmployeeMonthTimesheet> = { ...record.timesheets };
  const nextAdjustments: Record<string, EmployeeMonthAdjustment> = { ...record.adjustments };
  const rows: PayrollComputedRow[] = [];

  for (const emp of employees) {
    if (!isEmployeeActiveInMonth(emp, yearPlan.year, record.month)) continue;
    let ts = nextTimesheets[emp.id];
    if (!ts) {
      ts = {
        employeeId: emp.id,
        days: generateEmployeeMonthDays(emp, yearPlan.year, record.month, yearPlan.workSchedule, holidayMap),
        otHours: 0,
        manualEdited: false,
      };
      nextTimesheets[emp.id] = ts;
    }
    const adj = nextAdjustments[emp.id] ?? createEmptyAdjustment(emp.id);
    nextAdjustments[emp.id] = adj;

    rows.push(
      computeEmployeeMonthRow({
        employee: emp,
        yearPlan,
        standardDays,
        timesheet: ts,
        adjustment: adj,
        allocatedAdjustment: prevAllocatedMap.get(emp.id) ?? '0',
      })
    );
  }

  return {
    ...record,
    standardDays,
    timesheets: nextTimesheets,
    adjustments: nextAdjustments,
    rows,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Auto-generate all 12 months timesheets (preserving manual edits unless forced) and
 * allocate the annual target salary budget across all open months and active employees:
 * - When target >= baseline: distributes surplus into non-negative PB Quỹ/KPI (>= 0).
 * - When target < baseline: scales monthly base salaries (and allowances if needed) proportionally on non-manual open slots
 *   so PB Quỹ/KPI is NEVER negative (>= 0) while preserving each employee's configured/monthly BHXH salary!
 */
export function autoAllocateAnnualPayroll(params: {
  companyId: string;
  employees: PayrollEmployee[];
  yearPlan: PayrollYearPlan;
  existingMonths: PayrollMonthRecord[];
  forceRegenerateTimesheets?: boolean;
  clearManualAllocatedOverrides?: boolean;
}): PayrollMonthRecord[] {
  const {
    companyId,
    employees,
    yearPlan,
    existingMonths,
    forceRegenerateTimesheets = false,
    clearManualAllocatedOverrides = true,
  } = params;

  const holidayMap = getVietnamHolidaysForYear(
    yearPlan.year,
    yearPlan.workSchedule,
    yearPlan.extraHolidayDates
  );
  const existingMap = new Map<number, PayrollMonthRecord>();
  for (const m of existingMonths) {
    existingMap.set(m.month, m);
  }

  const nowIso = new Date().toISOString();
  const metricOf = (r: PayrollComputedRow): Decimal =>
    yearPlan.budgetTargetMode === 'EMPLOYER_TOTAL_COST'
      ? D(r.employerTotalCost)
      : D(r.grossIncome);

  // Step 1: Prepare 12 month skeletons and baseline calculations (resetting previous auto-scaled base, keeping manual overrides)
  const draftMonths: PayrollMonthRecord[] = [];
  interface AllocationSlot {
    monthIdx: number; // 0..11
    employee: PayrollEmployee;
    standardDays: number;
    paidDays: number;
    weight: Decimal;
    scalableSalary: Decimal; // workSalary + otSalary
    scalableAllowances: Decimal; // standard allowances (lunch + phone + transport + position + other)
    isManualBase: boolean;
    hasManualAlloc: boolean;
  }
  const openSlots: AllocationSlot[] = [];
  let lockedTotal = new Decimal(0);
  let openBaselineTotal = new Decimal(0);

  for (let month = 1; month <= 12; month++) {
    const existing = existingMap.get(month);
    const standardDays = yearPlan.useAutoStandardDays
      ? computeStandardWorkingDays(yearPlan.year, month, yearPlan.workSchedule)
      : yearPlan.fixedStandardDays || 26;

    if (existing?.locked) {
      draftMonths.push(existing);
      for (const r of existing.rows) {
        lockedTotal = lockedTotal.plus(metricOf(r));
      }
      continue;
    }

    const timesheets: Record<string, EmployeeMonthTimesheet> = {};
    const adjustments: Record<string, EmployeeMonthAdjustment> = {};
    const activeEmps = employees.filter((e) => isEmployeeActiveInMonth(e, yearPlan.year, month));

    const monthWeightBase = yearPlan.monthWeights[month] ?? 1;
    const effectiveMonthWeight =
      month === 12 && yearPlan.include13thMonth
        ? monthWeightBase + (yearPlan.month13ExtraWeight || 0)
        : monthWeightBase;

    const baselineRows: PayrollComputedRow[] = [];

    for (const emp of activeEmps) {
      const prevTs = existing?.timesheets?.[emp.id];
      const shouldKeepPrevTs = Boolean(prevTs && prevTs.manualEdited && !forceRegenerateTimesheets);
      const ts: EmployeeMonthTimesheet = shouldKeepPrevTs
        ? prevTs!
        : {
            employeeId: emp.id,
            days: generateEmployeeMonthDays(emp, yearPlan.year, month, yearPlan.workSchedule, holidayMap),
            otHours: prevTs && !forceRegenerateTimesheets ? prevTs.otHours : 0,
            manualEdited: false,
          };
      timesheets[emp.id] = ts;

      const prevAdj = existing?.adjustments?.[emp.id] ?? createEmptyAdjustment(emp.id);
      const isManualBase = Boolean(prevAdj.manualBaseSalary && prevAdj.baseSalaryOverride !== undefined && prevAdj.baseSalaryOverride !== '');
      // Clear previous auto-scaling (only preserve manualBaseSalary & insuranceSalaryOverride & enableInsuranceOverride)
      const adj: EmployeeMonthAdjustment = {
        ...prevAdj,
        baseSalaryOverride: isManualBase ? prevAdj.baseSalaryOverride : undefined,
        manualBaseSalary: isManualBase,
        allowanceScaleFactor: undefined,
        allocatedOverride: clearManualAllocatedOverrides ? undefined : prevAdj.allocatedOverride,
      };
      adjustments[emp.id] = adj;

      const baseRow = computeEmployeeMonthRow({
        employee: emp,
        yearPlan,
        standardDays,
        timesheet: ts,
        adjustment: adj,
        allocatedAdjustment: '0',
      });
      baselineRows.push(baseRow);
      openBaselineTotal = openBaselineTotal.plus(metricOf(baseRow));

      const empWeight = Decimal.max(D(0.1), D(emp.allocationWeight || '1'));
      const paidRatio = safeRatio(baseRow.paidDays, standardDays);
      const salaryScale = Decimal.max(D(1_000_000), D(baseRow.baseSalaryRate));
      const slotWeight = salaryScale.times(empWeight).times(paidRatio).times(effectiveMonthWeight);

      if (paidRatio.gt(0)) {
        const standardAllow = D(baseRow.exemptAllowances)
          .plus(D(baseRow.taxableAllowances))
          .minus(D(adj.extraAllowanceExempt))
          .minus(D(adj.extraAllowanceTaxable));
        openSlots.push({
          monthIdx: month - 1,
          employee: emp,
          standardDays,
          paidDays: baseRow.paidDays,
          weight: slotWeight,
          scalableSalary: D(baseRow.workSalary).plus(D(baseRow.otSalary)),
          scalableAllowances: Decimal.max(D(0), standardAllow),
          isManualBase,
          hasManualAlloc: Boolean(adj.allocatedOverride !== undefined && adj.allocatedOverride !== ''),
        });
      }
    }

    draftMonths.push({
      id: `${companyId}_${yearPlan.year}_${String(month).padStart(2, '0')}`,
      companyId,
      year: yearPlan.year,
      month,
      standardDays,
      locked: false,
      timesheets,
      adjustments,
      rows: baselineRows,
      updatedAt: nowIso,
    });
  }

  const targetAnnual = roundVND(D(yearPlan.targetAnnualBudget));
  const targetForOpen = targetAnnual.minus(lockedTotal);
  const roundUnit = yearPlan.roundUnit || 1000;

  // Step 2A: If targetForOpen < openBaselineTotal, scale base salaries down on non-manual open slots so PB Quỹ/KPI stays >= 0!
  if (targetAnnual.gt(0) && targetForOpen.lt(openBaselineTotal) && openSlots.length > 0) {
    const shortfall = openBaselineTotal.minus(targetForOpen);
    const scalableSlots = openSlots.filter((s) => !s.isManualBase);
    const totalScalableSalary = scalableSlots.reduce(
      (acc, s) => acc.plus(s.scalableSalary),
      new Decimal(0)
    );
    const totalScalableAllowances = scalableSlots.reduce(
      (acc, s) => acc.plus(s.scalableAllowances),
      new Decimal(0)
    );

    if (scalableSlots.length > 0 && totalScalableSalary.gt(0)) {
      if (shortfall.lt(totalScalableSalary)) {
        // Scale base salary slightly downward (floor rounded to roundUnit so residual delta >= 0 for positive KPI!)
        const ratio = totalScalableSalary.minus(shortfall).dividedBy(totalScalableSalary);
        for (const s of scalableSlots) {
          const targetBase = D(s.employee.baseSalary).times(ratio);
          const floored =
            roundUnit > 1
              ? targetBase.dividedBy(roundUnit).floor().times(roundUnit)
              : targetBase.floor();
          const finalBase = Decimal.max(D(0), floored);
          const mAdj = draftMonths[s.monthIdx].adjustments[s.employee.id];
          mAdj.baseSalaryOverride = toStr(finalBase, 0);
          mAdj.manualBaseSalary = false;
        }
      } else {
        // Budget is even lower than fixed allowances: scale both base salary and allowances proportionally
        const totalScalableBoth = totalScalableSalary.plus(totalScalableAllowances);
        const ratio = totalScalableBoth.gt(0)
          ? Decimal.max(D(0), totalScalableBoth.minus(shortfall).dividedBy(totalScalableBoth))
          : D(0);
        const allowFactor = Number(ratio.toDecimalPlaces(4, Decimal.ROUND_FLOOR).toFixed());
        for (const s of scalableSlots) {
          const targetBase = D(s.employee.baseSalary).times(ratio);
          const floored =
            roundUnit > 1
              ? targetBase.dividedBy(roundUnit).floor().times(roundUnit)
              : targetBase.floor();
          const mAdj = draftMonths[s.monthIdx].adjustments[s.employee.id];
          mAdj.baseSalaryOverride = toStr(Decimal.max(D(0), floored), 0);
          mAdj.manualBaseSalary = false;
          mAdj.allowanceScaleFactor = allowFactor;
        }
      }
    }

    // Recompute openBaselineTotal after downward scaling (now guaranteed <= targetForOpen or as close as physically possible)
    openBaselineTotal = new Decimal(0);
    for (const m of draftMonths) {
      if (m.locked) continue;
      const activeEmps = employees.filter((e) => isEmployeeActiveInMonth(e, yearPlan.year, m.month));
      for (const emp of activeEmps) {
        const row = computeEmployeeMonthRow({
          employee: emp,
          yearPlan,
          standardDays: m.standardDays,
          timesheet: m.timesheets[emp.id],
          adjustment: m.adjustments[emp.id],
          allocatedAdjustment: '0',
        });
        openBaselineTotal = openBaselineTotal.plus(metricOf(row));
      }
    }

    // If rounding still left openBaselineTotal slightly above targetForOpen, shave 1 step from largest scalable slot
    if (openBaselineTotal.gt(targetForOpen) && scalableSlots.length > 0) {
      const over = openBaselineTotal.minus(targetForOpen);
      const largest = [...scalableSlots].sort(
        (a, b) => b.monthIdx - a.monthIdx || b.scalableSalary.comparedTo(a.scalableSalary)
      )[0];
      if (largest) {
        const mAdj = draftMonths[largest.monthIdx].adjustments[largest.employee.id];
        const currBase = D(mAdj.baseSalaryOverride ?? largest.employee.baseSalary);
        const paidRatio = safeRatio(largest.paidDays, largest.standardDays);
        const neededBaseDrop = paidRatio.gt(0) ? over.dividedBy(paidRatio).ceil() : over.ceil();
        const nextBase = Decimal.max(D(0), currBase.minus(neededBaseDrop));
        mAdj.baseSalaryOverride = toStr(nextBase, 0);

        openBaselineTotal = new Decimal(0);
        for (const m of draftMonths) {
          if (m.locked) continue;
          const activeEmps = employees.filter((e) => isEmployeeActiveInMonth(e, yearPlan.year, m.month));
          for (const emp of activeEmps) {
            const row = computeEmployeeMonthRow({
              employee: emp,
              yearPlan,
              standardDays: m.standardDays,
              timesheet: m.timesheets[emp.id],
              adjustment: m.adjustments[emp.id],
              allocatedAdjustment: '0',
            });
            openBaselineTotal = openBaselineTotal.plus(metricOf(row));
          }
        }
      }
    }
  }

  // Step 2B: Distribute remaining POSITIVE delta (>= 0) proportionally into PB Quỹ/KPI
  const positiveDelta = Decimal.max(D(0), targetForOpen.minus(openBaselineTotal));
  const allocatedByMonthEmp = new Map<string, Decimal>();
  const allocatableSlots = openSlots.filter((s) => !s.hasManualAlloc);

  if (targetAnnual.gt(0) && allocatableSlots.length > 0 && positiveDelta.gt(0)) {
    const totalWeight = allocatableSlots.reduce((acc, s) => acc.plus(s.weight), new Decimal(0));
    if (totalWeight.gt(0)) {
      let distributed = new Decimal(0);

      for (const slot of allocatableSlots) {
        const rawShare = positiveDelta.times(slot.weight).dividedBy(totalWeight);
        // Floor to roundUnit so distributed <= positiveDelta and remainder is always >= 0
        const floored =
          roundUnit > 1
            ? rawShare.dividedBy(roundUnit).floor().times(roundUnit)
            : rawShare.floor();
        allocatedByMonthEmp.set(`${slot.monthIdx}:${slot.employee.id}`, floored);
        distributed = distributed.plus(floored);
      }

      // Absorb non-negative rounding remainder into the highest-weight slot of the latest open month
      const remainder = roundVND(positiveDelta.minus(distributed));
      if (remainder.gt(0)) {
        const sortedForAbsorb = [...allocatableSlots].sort(
          (a, b) => b.monthIdx - a.monthIdx || b.weight.comparedTo(a.weight)
        );
        const best = sortedForAbsorb[0];
        if (best) {
          const key = `${best.monthIdx}:${best.employee.id}`;
          const prev = allocatedByMonthEmp.get(key) ?? new Decimal(0);
          allocatedByMonthEmp.set(key, prev.plus(remainder));
        }
      }
    }
  }

  // Step 3: Final exact recomputation of all open months with scaled base + non-negative allocatedAdjustment
  const finalMonths: PayrollMonthRecord[] = draftMonths.map((m, idx) => {
    if (m.locked) return m;
    const activeEmps = employees.filter((e) => isEmployeeActiveInMonth(e, yearPlan.year, m.month));
    const rows = activeEmps.map((emp) => {
      const alloc = allocatedByMonthEmp.get(`${idx}:${emp.id}`) ?? new Decimal(0);
      return computeEmployeeMonthRow({
        employee: emp,
        yearPlan,
        standardDays: m.standardDays,
        timesheet: m.timesheets[emp.id],
        adjustment: m.adjustments[emp.id],
        allocatedAdjustment: toStr(alloc, 0),
      });
    });

    return {
      ...m,
      rows,
      updatedAt: nowIso,
    };
  });

  return finalMonths;
}

function safeRatio(paidDays: number, standardDays: number): Decimal {
  if (standardDays <= 0 || paidDays <= 0) return new Decimal(0);
  return D(paidDays).dividedBy(standardDays);
}

/**
 * Aggregate 12 monthly payroll records into Vietnamese Annual PIT Settlement Form 05/QTT-TNCN
 * (splitting 05-1/BK-QTT-TNCN progressive vs 05-2/BK-QTT-TNCN 10% flat withholding).
 */
export function buildForm05QttSummary(
  employees: PayrollEmployee[],
  yearPlan: PayrollYearPlan,
  months: PayrollMonthRecord[]
): Form05QttSummary {
  const empMap = new Map<string, PayrollEmployee>();
  for (const e of employees) empMap.set(e.id, e);

  interface Acc {
    employeeId: string;
    employeeCode: string;
    fullName: string;
    taxCode: string;
    cccd: string;
    department: string;
    position: string;
    contractType: PayrollEmployee['contractType'];
    pitMode: PayrollEmployee['pitMode'];
    commitment08: boolean;
    dependentsCount: number;
    monthsWorked: number;
    gross: Decimal;
    exempt: Decimal;
    taxable: Decimal;
    insurance: Decimal;
    pitWithheld: Decimal;
    monthlyPersonalDedSum: Decimal;
    monthlyDependentDedSum: Decimal;
  }

  const accMap = new Map<string, Acc>();

  for (const m of months) {
    for (const r of m.rows) {
      const liveEmp = empMap.get(r.employeeId);
      let acc = accMap.get(r.employeeId);
      if (!acc) {
        acc = {
          employeeId: r.employeeId,
          employeeCode: liveEmp?.code ?? r.employeeCode,
          fullName: liveEmp?.fullName ?? r.fullName,
          taxCode: liveEmp?.taxCode ?? r.taxCode,
          cccd: liveEmp?.cccd ?? r.cccd,
          department: liveEmp?.department ?? r.department,
          position: liveEmp?.position ?? r.position,
          contractType: liveEmp?.contractType ?? r.contractType,
          pitMode: liveEmp?.pitMode ?? r.pitModeApplied,
          commitment08: liveEmp?.commitment08 ?? r.commitment08Applied,
          dependentsCount: liveEmp?.dependents ?? r.dependentsCount,
          monthsWorked: 0,
          gross: new Decimal(0),
          exempt: new Decimal(0),
          taxable: new Decimal(0),
          insurance: new Decimal(0),
          pitWithheld: new Decimal(0),
          monthlyPersonalDedSum: new Decimal(0),
          monthlyDependentDedSum: new Decimal(0),
        };
        accMap.set(r.employeeId, acc);
      }

      if (r.paidDays > 0 || D(r.grossIncome).gt(0)) {
        acc.monthsWorked += 1;
      }
      acc.gross = acc.gross.plus(D(r.grossIncome));
      acc.exempt = acc.exempt.plus(D(r.exemptAllowances));
      acc.taxable = acc.taxable.plus(D(r.taxableIncome));
      acc.insurance = acc.insurance.plus(D(r.empTotalInsurance));
      acc.pitWithheld = acc.pitWithheld.plus(D(r.pitTax));
      acc.monthlyPersonalDedSum = acc.monthlyPersonalDedSum.plus(D(r.personalDeduction));
      acc.monthlyDependentDedSum = acc.monthlyDependentDedSum.plus(D(r.dependentDeduction));
    }
  }

  const bk051Rows: Form05QttRow[] = [];
  const bk052Rows: Form05QttRow[] = [];

  const defaultPitRegime = getDefaultPitRegimeForYear(yearPlan.year);
  const effectiveTariff = resolveEffectivePitTariff(yearPlan.year, yearPlan.pitSettings.tariffMode);
  const personalMonthly = D(yearPlan.pitSettings.personalDeduction || defaultPitRegime.personalDeduction);
  const dependentMonthly = D(yearPlan.pitSettings.dependentDeduction || defaultPitRegime.dependentDeduction);

  for (const acc of accMap.values()) {
    const is052 = acc.pitMode === 'FLAT_10' || acc.contractType === 'SHORT_TERM' || acc.contractType === 'PROBATION';
    const tableType: '05-1BK' | '05-2BK' = is052 ? '05-2BK' : '05-1BK';

    let annualPersonal = new Decimal(0);
    let annualDependent = new Decimal(0);
    let annualAssessable = new Decimal(0);
    let annualPitPayable = new Decimal(0);

    if (tableType === '05-1BK') {
      if (acc.pitMode === 'PROGRESSIVE') {
        // Under Circular 80/2021, authorized full-year settlement gets 12 months personal deduction
        const dedMonths = acc.monthsWorked >= 12 ? 12 : acc.monthsWorked;
        annualPersonal = personalMonthly.times(dedMonths);
        annualDependent = dependentMonthly.times(acc.dependentsCount).times(dedMonths);
        annualAssessable = Decimal.max(
          D(0),
          acc.taxable.minus(acc.insurance).minus(annualPersonal).minus(annualDependent)
        );
        annualPitPayable = calculateAnnualProgressivePit(annualAssessable, effectiveTariff);
      } else {
        annualPersonal = D(0);
        annualDependent = D(0);
        annualAssessable = D(0);
        annualPitPayable = D(0);
      }
    } else {
      // 05-2BK: flat 10% withholding table (no family deductions on form 05-2BK)
      annualAssessable = acc.taxable;
      annualPitPayable = acc.pitWithheld;
    }

    const totalDeductions = annualPersonal.plus(annualDependent).plus(acc.insurance);
    const pitDifference = annualPitPayable.minus(acc.pitWithheld);
    const missingTaxCode = !acc.taxCode || acc.taxCode.trim().length < 10;
    const missingCccd = !acc.cccd || acc.cccd.trim().length < 9;

    const row: Form05QttRow = {
      employeeId: acc.employeeId,
      employeeCode: acc.employeeCode,
      fullName: acc.fullName,
      taxCode: acc.taxCode,
      cccd: acc.cccd,
      department: acc.department,
      position: acc.position,
      contractType: acc.contractType,
      pitMode: acc.pitMode,
      commitment08: acc.commitment08,
      tableType,
      monthsWorked: acc.monthsWorked,
      dependentsCount: acc.dependentsCount,
      totalGrossIncome: toStr(acc.gross, 0),
      totalExemptIncome: toStr(acc.exempt, 0),
      totalTaxableIncome: toStr(acc.taxable, 0),
      totalInsuranceDeducted: toStr(acc.insurance, 0),
      annualPersonalDeduction: toStr(annualPersonal, 0),
      annualDependentDeduction: toStr(annualDependent, 0),
      totalDeductions: toStr(totalDeductions, 0),
      annualAssessableIncome: toStr(annualAssessable, 0),
      totalPitWithheld: toStr(acc.pitWithheld, 0),
      annualPitPayable: toStr(annualPitPayable, 0),
      pitDifference: toStr(pitDifference, 0),
      missingTaxCode,
      missingCccd,
    };

    if (tableType === '05-1BK') bk051Rows.push(row);
    else bk052Rows.push(row);
  }

  bk051Rows.sort((a, b) => a.employeeCode.localeCompare(b.employeeCode));
  bk052Rows.sort((a, b) => a.employeeCode.localeCompare(b.employeeCode));

  const all = [...bk051Rows, ...bk052Rows];
  const sumField = (picker: (r: Form05QttRow) => string): string =>
    toStr(
      all.reduce((s, r) => s.plus(D(picker(r))), new Decimal(0)),
      0
    );

  return {
    year: yearPlan.year,
    bk051Rows,
    bk052Rows,
    totals: {
      employeeCount: all.length,
      bk051Count: bk051Rows.length,
      bk052Count: bk052Rows.length,
      totalGrossIncome: sumField((r) => r.totalGrossIncome),
      totalTaxableIncome: sumField((r) => r.totalTaxableIncome),
      totalInsuranceDeducted: sumField((r) => r.totalInsuranceDeducted),
      totalDeductions: sumField((r) => r.totalDeductions),
      totalPitWithheld: sumField((r) => r.totalPitWithheld),
      totalAnnualPitPayable: sumField((r) => r.annualPitPayable),
      missingInfoCount: all.filter((r) => r.missingTaxCode || r.missingCccd).length,
    },
  };
}

/**
 * Convert integer VND amount into formal Vietnamese accounting words.
 */
export function vietnameseAmountToWords(rawAmount: string | number | Decimal): string {
  const num = roundVND(rawAmount).abs();
  if (num.isZero()) return 'Không đồng';
  const digits = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];
  const units = ['', 'nghìn', 'triệu', 'tỷ', 'nghìn tỷ', 'triệu tỷ'];

  const readTriple = (n: number, showZeroHundred: boolean): string => {
    const h = Math.floor(n / 100);
    const t = Math.floor((n % 100) / 10);
    const u = n % 10;
    const parts: string[] = [];

    if (h > 0 || showZeroHundred) {
      parts.push(`${digits[h]} trăm`);
    }
    if (t > 1) {
      parts.push(`${digits[t]} mươi`);
      if (u === 1) parts.push('mốt');
      else if (u === 4) parts.push('tư');
      else if (u === 5) parts.push('lăm');
      else if (u > 0) parts.push(digits[u]);
    } else if (t === 1) {
      parts.push('mười');
      if (u === 5) parts.push('lăm');
      else if (u > 0) parts.push(digits[u]);
    } else {
      if ((h > 0 || showZeroHundred) && u > 0) {
        parts.push('lẻ');
      }
      if (u > 0) {
        parts.push(digits[u]);
      }
    }
    return parts.join(' ');
  };

  const str = num.toFixed(0);
  const groups: number[] = [];
  for (let i = str.length; i > 0; i -= 3) {
    groups.unshift(parseInt(str.slice(Math.max(0, i - 3), i), 10));
  }

  const parts: string[] = [];
  const totalGroups = groups.length;
  for (let i = 0; i < totalGroups; i++) {
    const g = groups[i];
    if (g === 0) continue;
    const unitIdx = totalGroups - 1 - i;
    const showZeroHundred = i > 0;
    const text = readTriple(g, showZeroHundred);
    const unit = units[unitIdx] || '';
    parts.push(unit ? `${text} ${unit}` : text);
  }

  const joined = parts.join(' ').replace(/\s+/g, ' ').trim();
  const prefix = D(rawAmount).isNegative() ? 'Âm ' : '';
  const capitalized = joined.charAt(0).toUpperCase() + joined.slice(1);
  return `${prefix}${capitalized} đồng chẵn`;
}

export function computeAnnualTotals(months: PayrollMonthRecord[]) {
  let totalGross = new Decimal(0);
  let totalEmpBhxh = new Decimal(0);
  let totalEmpBhyt = new Decimal(0);
  let totalEmpBhtn = new Decimal(0);
  let totalEmpIns = new Decimal(0);
  let totalCompBhxh = new Decimal(0);
  let totalCompBhyt = new Decimal(0);
  let totalCompBhtn = new Decimal(0);
  let totalCompUnion = new Decimal(0);
  let totalCompIns = new Decimal(0);
  let totalPit = new Decimal(0);
  let totalNet = new Decimal(0);
  let totalEmployerCost = new Decimal(0);

  for (const m of months) {
    for (const r of m.rows) {
      totalGross = totalGross.plus(D(r.grossIncome));
      totalEmpBhxh = totalEmpBhxh.plus(D(r.empBhxh));
      totalEmpBhyt = totalEmpBhyt.plus(D(r.empBhyt));
      totalEmpBhtn = totalEmpBhtn.plus(D(r.empBhtn));
      totalEmpIns = totalEmpIns.plus(D(r.empTotalInsurance));
      totalCompBhxh = totalCompBhxh.plus(D(r.compBhxh));
      totalCompBhyt = totalCompBhyt.plus(D(r.compBhyt));
      totalCompBhtn = totalCompBhtn.plus(D(r.compBhtn));
      totalCompUnion = totalCompUnion.plus(D(r.compUnion));
      totalCompIns = totalCompIns.plus(D(r.compTotalInsurance));
      totalPit = totalPit.plus(D(r.pitTax));
      totalNet = totalNet.plus(D(r.netSalary));
      totalEmployerCost = totalEmployerCost.plus(D(r.employerTotalCost));
    }
  }

  return {
    totalGross: toStr(totalGross, 0),
    totalEmpBhxh: toStr(totalEmpBhxh, 0),
    totalEmpBhyt: toStr(totalEmpBhyt, 0),
    totalEmpBhtn: toStr(totalEmpBhtn, 0),
    totalEmpIns: toStr(totalEmpIns, 0),
    totalCompBhxh: toStr(totalCompBhxh, 0),
    totalCompBhyt: toStr(totalCompBhyt, 0),
    totalCompBhtn: toStr(totalCompBhtn, 0),
    totalCompUnion: toStr(totalCompUnion, 0),
    totalCompIns: toStr(totalCompIns, 0),
    totalPit: toStr(totalPit, 0),
    totalNet: toStr(totalNet, 0),
    totalEmployerCost: toStr(totalEmployerCost, 0),
  };
}

/**
 * Aggregate 3 months of a selected quarter (Q1..Q4) into Vietnamese Quarterly PIT Return
 * Form 05/KK-TNCN (TT 80/2021/TT-BTC) + detailed HTKK employee withholding list.
 */
export function buildForm05KkQuarterSummary(
  employees: PayrollEmployee[],
  yearPlan: PayrollYearPlan,
  months: PayrollMonthRecord[],
  quarter: PayrollQuarter
): Form05KkQuarterSummary {
  const startMonth = (quarter - 1) * 3 + 1;
  const monthNumbers: [number, number, number] = [startMonth, startMonth + 1, startMonth + 2];
  const quarterMonthSet = new Set<number>(monthNumbers);

  const empMap = new Map<string, PayrollEmployee>();
  for (const e of employees) empMap.set(e.id, e);

  interface QAcc {
    employeeId: string;
    employeeCode: string;
    fullName: string;
    taxCode: string;
    cccd: string;
    department: string;
    position: string;
    contractType: PayrollEmployee['contractType'];
    pitMode: PayrollEmployee['pitMode'];
    commitment08: boolean;
    dependentsCount: number;
    monthsActiveInQuarter: number;
    month1Pit: Decimal;
    month2Pit: Decimal;
    month3Pit: Decimal;
    gross: Decimal;
    exempt: Decimal;
    taxable: Decimal;
    insurance: Decimal;
    familyDed: Decimal;
    assessable: Decimal;
    pitWithheld: Decimal;
  }

  const accMap = new Map<string, QAcc>();

  for (const m of months) {
    if (!quarterMonthSet.has(m.month)) continue;
    const slotIdx = m.month - startMonth; // 0, 1, or 2
    for (const r of m.rows) {
      const liveEmp = empMap.get(r.employeeId);
      let acc = accMap.get(r.employeeId);
      if (!acc) {
        acc = {
          employeeId: r.employeeId,
          employeeCode: liveEmp?.code ?? r.employeeCode,
          fullName: liveEmp?.fullName ?? r.fullName,
          taxCode: liveEmp?.taxCode ?? r.taxCode,
          cccd: liveEmp?.cccd ?? r.cccd,
          department: liveEmp?.department ?? r.department,
          position: liveEmp?.position ?? r.position,
          contractType: liveEmp?.contractType ?? r.contractType,
          pitMode: liveEmp?.pitMode ?? r.pitModeApplied,
          commitment08: liveEmp?.commitment08 ?? r.commitment08Applied,
          dependentsCount: liveEmp?.dependents ?? r.dependentsCount,
          monthsActiveInQuarter: 0,
          month1Pit: new Decimal(0),
          month2Pit: new Decimal(0),
          month3Pit: new Decimal(0),
          gross: new Decimal(0),
          exempt: new Decimal(0),
          taxable: new Decimal(0),
          insurance: new Decimal(0),
          familyDed: new Decimal(0),
          assessable: new Decimal(0),
          pitWithheld: new Decimal(0),
        };
        accMap.set(r.employeeId, acc);
      }

      const pitDec = D(r.pitTax);
      if (r.paidDays > 0 || D(r.grossIncome).gt(0)) {
        acc.monthsActiveInQuarter += 1;
      }
      if (slotIdx === 0) acc.month1Pit = acc.month1Pit.plus(pitDec);
      else if (slotIdx === 1) acc.month2Pit = acc.month2Pit.plus(pitDec);
      else acc.month3Pit = acc.month3Pit.plus(pitDec);

      acc.gross = acc.gross.plus(D(r.grossIncome));
      acc.exempt = acc.exempt.plus(D(r.exemptAllowances));
      acc.taxable = acc.taxable.plus(D(r.taxableIncome));
      acc.insurance = acc.insurance.plus(D(r.empTotalInsurance));
      acc.familyDed = acc.familyDed.plus(D(r.personalDeduction)).plus(D(r.dependentDeduction));
      acc.assessable = acc.assessable.plus(D(r.assessableIncome));
      acc.pitWithheld = acc.pitWithheld.plus(pitDec);
    }
  }

  const rows: Form05KkEmployeeRow[] = [];
  for (const acc of accMap.values()) {
    const missingTaxCode = !acc.taxCode || acc.taxCode.trim().length < 10;
    const missingCccd = !acc.cccd || acc.cccd.trim().length < 9;
    rows.push({
      employeeId: acc.employeeId,
      employeeCode: acc.employeeCode,
      fullName: acc.fullName,
      taxCode: acc.taxCode,
      cccd: acc.cccd,
      department: acc.department,
      position: acc.position,
      contractType: acc.contractType,
      pitMode: acc.pitMode,
      commitment08: acc.commitment08,
      dependentsCount: acc.dependentsCount,
      monthsActiveInQuarter: acc.monthsActiveInQuarter,
      month1Pit: toStr(acc.month1Pit, 0),
      month2Pit: toStr(acc.month2Pit, 0),
      month3Pit: toStr(acc.month3Pit, 0),
      totalGross: toStr(acc.gross, 0),
      totalExempt: toStr(acc.exempt, 0),
      totalTaxableIncome: toStr(acc.taxable, 0),
      totalInsuranceDeducted: toStr(acc.insurance, 0),
      totalFamilyDeduction: toStr(acc.familyDed, 0),
      totalAssessableIncome: toStr(acc.assessable, 0),
      totalPitWithheld: toStr(acc.pitWithheld, 0),
      hasPitWithheld: acc.pitWithheld.gt(0),
      missingTaxCode,
      missingCccd,
    });
  }

  rows.sort((a, b) => a.employeeCode.localeCompare(b.employeeCode));
  const withheldRows = rows.filter((r) => r.hasPitWithheld);

  const sumBy = (list: Form05KkEmployeeRow[], pick: (r: Form05KkEmployeeRow) => string): string =>
    toStr(
      list.reduce((s, r) => s.plus(D(pick(r))), new Decimal(0)),
      0
    );

  const totalTaxableAll = sumBy(rows, (r) => r.totalTaxableIncome);
  const totalTaxableWithheld = sumBy(withheldRows, (r) => r.totalTaxableIncome);
  const totalPitAll = sumBy(rows, (r) => r.totalPitWithheld);

  return {
    year: yearPlan.year,
    quarter,
    monthNumbers,
    rows,
    withheldRows,
    indicators: {
      c21_totalEmployees: rows.length,
      c22_residentLongTermEmployees: rows.filter((r) => r.contractType === 'LONG_TERM').length,
      c23_totalWithheldIndividuals: withheldRows.length,
      c24_residentWithheldIndividuals: withheldRows.length,
      c25_nonResidentWithheldIndividuals: 0,
      c26_totalTaxableIncome: totalTaxableAll,
      c27_residentTaxableIncome: totalTaxableAll,
      c28_nonResidentTaxableIncome: '0',
      c29_taxableIncomeOfWithheld: totalTaxableWithheld,
      c30_residentTaxableIncomeOfWithheld: totalTaxableWithheld,
      c31_nonResidentTaxableIncomeOfWithheld: '0',
      c32_totalPitWithheld: totalPitAll,
      c33_residentPitWithheld: totalPitAll,
      c34_nonResidentPitWithheld: '0',
    },
    totals: {
      totalGross: sumBy(rows, (r) => r.totalGross),
      totalExempt: sumBy(rows, (r) => r.totalExempt),
      totalInsurance: sumBy(rows, (r) => r.totalInsuranceDeducted),
      totalFamilyDeduction: sumBy(rows, (r) => r.totalFamilyDeduction),
      totalAssessable: sumBy(rows, (r) => r.totalAssessableIncome),
      month1Pit: sumBy(rows, (r) => r.month1Pit),
      month2Pit: sumBy(rows, (r) => r.month2Pit),
      month3Pit: sumBy(rows, (r) => r.month3Pit),
      totalPitWithheld: totalPitAll,
      missingInfoCount: rows.filter((r) => r.missingTaxCode || r.missingCccd).length,
    },
  };
}
