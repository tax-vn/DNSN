import Decimal from 'decimal.js';
import {
  AttendanceCode,
  EmployeeMonthAdjustment,
  EmployeeMonthTimesheet,
  Form05QttRow,
  Form05QttSummary,
  PayrollComputedRow,
  PayrollEmployee,
  PayrollMonthRecord,
  PayrollYearPlan,
} from '../types/payroll';
import { add, D, div, mul, roundVND, sub, toStr } from '../utils/decimal';
import {
  computeStandardWorkingDays,
  generateEmployeeMonthDays,
  getVietnamHolidaysForYear,
  isEmployeeActiveInMonth,
} from './vietnamHolidays';

export function createDefaultYearPlan(companyId: string, year: number): PayrollYearPlan {
  const now = new Date().toISOString();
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
      personalDeduction: '11000000',
      dependentDeduction: '4400000',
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
 * Standard Vietnam 7-tier progressive monthly Personal Income Tax (Biểu lũy tiến từng phần).
 */
export function calculateMonthlyProgressivePit(assessableIncomeInput: Decimal | string | number): Decimal {
  const income = D(assessableIncomeInput);
  if (income.lte(0)) return new Decimal(0);

  const brackets: { limit: number; rate: number }[] = [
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
export function calculateAnnualProgressivePit(annualAssessableInput: Decimal | string | number): Decimal {
  const annual = D(annualAssessableInput);
  if (annual.lte(0)) return new Decimal(0);
  const monthlyAvg = annual.dividedBy(12);
  return roundVND(calculateMonthlyProgressivePit(monthlyAvg).times(12));
}

function roundToUnit(val: Decimal, roundUnit: number): Decimal {
  if (!roundUnit || roundUnit <= 1) return roundVND(val);
  return val.dividedBy(roundUnit).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).times(roundUnit);
}

/**
 * Computes a single employee's monthly payroll row given attendance, adjustments, year plan, and optional allocated adjustment.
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
  const baseSalaryRate = D(employee.baseSalary);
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

  const allowanceFactor = yearPlan.prorateAllowancesByDays ? Decimal.min(D(1), payRatio) : D(1);
  const hasAnyPaidDays = att.paidDays > 0;
  const effectiveFactor = hasAnyPaidDays ? allowanceFactor : D(0);

  const lunchAmount = roundVND(mul(D(employee.lunchAllowance), effectiveFactor));
  const phoneAmount = roundVND(mul(D(employee.phoneAllowance), effectiveFactor));
  const transportAmount = roundVND(mul(D(employee.transportAllowance), effectiveFactor));
  const positionAmount = roundVND(mul(D(employee.positionAllowance), effectiveFactor));
  const otherAllowanceAmount = roundVND(mul(D(employee.otherAllowance), effectiveFactor));

  const extraTaxable = roundVND(D(adj.extraAllowanceTaxable));
  const extraExempt = roundVND(D(adj.extraAllowanceExempt));
  const manualBonus = roundVND(D(adj.bonus));

  const allocatedAdj = roundVND(
    D(
      adj.allocatedOverride !== undefined && adj.allocatedOverride !== ''
        ? adj.allocatedOverride
        : params.allocatedAdjustment ?? '0'
    )
  );

  // Exempt allowances: lunch up to cap + phone + extra exempt + OT exempt premium
  const lunchCap = D(yearPlan.pitSettings.lunchExemptCap || '730000');
  const lunchExempt = Decimal.min(lunchAmount, lunchCap);
  const lunchTaxable = Decimal.max(D(0), lunchAmount.minus(lunchCap));

  const exemptAllowances = add(add(add(lunchExempt, phoneAmount), extraExempt), otExemptPortion);
  const taxableAllowances = add(
    add(add(add(lunchTaxable, transportAmount), positionAmount), otherAllowanceAmount),
    extraTaxable
  );

  const grossIncome = roundVND(
    workSalary
      .plus(otSalary)
      .plus(lunchAmount)
      .plus(phoneAmount)
      .plus(transportAmount)
      .plus(positionAmount)
      .plus(otherAllowanceAmount)
      .plus(extraTaxable)
      .plus(extraExempt)
      .plus(manualBonus)
      .plus(allocatedAdj)
  );

  // Compulsory Insurance (BHXH/BHYT/BHTN)
  const skippedBy14 =
    yearPlan.insuranceRates.apply14DayRule && (att.unpaidLeaveDays >= 14 || att.paidDays === 0);
  const enableInsuranceApplied = Boolean(employee.enableInsurance) && !skippedBy14;

  const rawInsSalary = D(employee.insuranceSalary).gt(0) ? D(employee.insuranceSalary) : baseSalaryRate;
  const capBase = D(yearPlan.insuranceRates.capBaseSalary || '46800000');
  const capBhtn = D(yearPlan.insuranceRates.capBhtnSalary || '99200000');

  const insBaseBhxhBhyt = enableInsuranceApplied ? Decimal.min(rawInsSalary, capBase) : D(0);
  const insBaseBhtn = enableInsuranceApplied ? Decimal.min(rawInsSalary, capBhtn) : D(0);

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

  if (employee.pitMode === 'PROGRESSIVE') {
    personalDeduction = D(yearPlan.pitSettings.personalDeduction || '11000000');
    dependentDeduction = mul(D(yearPlan.pitSettings.dependentDeduction || '4400000'), employee.dependents || 0);
    assessableIncome = Decimal.max(
      D(0),
      taxableIncome.minus(empTotalInsurance).minus(personalDeduction).minus(dependentDeduction)
    );
    pitTax = calculateMonthlyProgressivePit(assessableIncome);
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
    insuranceSkippedBy14DayRule: Boolean(employee.enableInsurance) && skippedBy14,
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
 * allocate the annual target salary budget across all open months and active employees
 * weighted by role/baseSalary, allocationWeight, allowances, worked days, and monthly weights.
 * Reconciles cleanly so total 12-month cost equals targetAnnualBudget (difference = 0 đ when open months exist).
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

  // Step 1: Prepare 12 month skeletons and baseline calculations (allocatedAdjustment = 0)
  const draftMonths: PayrollMonthRecord[] = [];
  interface AllocationSlot {
    monthIdx: number; // 0..11
    employeeId: string;
    weight: Decimal;
    baselineMetric: Decimal; // gross or employerTotalCost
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
        lockedTotal = lockedTotal.plus(
          yearPlan.budgetTargetMode === 'EMPLOYER_TOTAL_COST'
            ? D(r.employerTotalCost)
            : D(r.grossIncome)
        );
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
      const adj: EmployeeMonthAdjustment = clearManualAllocatedOverrides
        ? { ...prevAdj, allocatedOverride: undefined }
        : { ...prevAdj };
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

      const baselineMetric =
        yearPlan.budgetTargetMode === 'EMPLOYER_TOTAL_COST'
          ? D(baseRow.employerTotalCost)
          : D(baseRow.grossIncome);
      openBaselineTotal = openBaselineTotal.plus(baselineMetric);

      // Weight combines role base salary, individual allocationWeight, actual paid days ratio, and monthly weight
      const empWeight = Decimal.max(D(0.1), D(emp.allocationWeight || '1'));
      const paidRatio = safeRatio(baseRow.paidDays, standardDays);
      const salaryScale = Decimal.max(D(1_000_000), D(emp.baseSalary));
      const slotWeight = salaryScale.times(empWeight).times(paidRatio).times(effectiveMonthWeight);

      if (paidRatio.gt(0) && !adj.allocatedOverride) {
        openSlots.push({
          monthIdx: month - 1,
          employeeId: emp.id,
          weight: slotWeight,
          baselineMetric,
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

  // Step 2: Reconcile residual delta against targetAnnualBudget
  const targetAnnual = roundVND(D(yearPlan.targetAnnualBudget));
  const targetForOpen = targetAnnual.minus(lockedTotal);
  const delta = targetForOpen.minus(openBaselineTotal);

  const allocatedByMonthEmp = new Map<string, Decimal>();

  if (targetAnnual.gt(0) && openSlots.length > 0 && !delta.isZero()) {
    const totalWeight = openSlots.reduce((acc, s) => acc.plus(s.weight), new Decimal(0));
    if (totalWeight.gt(0)) {
      let distributed = new Decimal(0);
      const roundUnit = yearPlan.roundUnit || 1000;

      for (const slot of openSlots) {
        const rawShare = delta.times(slot.weight).dividedBy(totalWeight);
        // Prevent negative total gross if budget is lower than baseline
        const minAllowed = slot.baselineMetric.negated().plus(D(100_000));
        const clamped = Decimal.max(minAllowed, rawShare);
        const rounded = roundToUnit(clamped, roundUnit);
        allocatedByMonthEmp.set(`${slot.monthIdx}:${slot.employeeId}`, rounded);
        distributed = distributed.plus(rounded);
      }

      // Absorb any rounding residual into the highest-weight slot of the latest open month
      const remainder = roundVND(delta.minus(distributed));
      if (!remainder.isZero()) {
        const sortedForAbsorb = [...openSlots].sort(
          (a, b) => b.monthIdx - a.monthIdx || b.weight.comparedTo(a.weight)
        );
        const best = sortedForAbsorb[0];
        if (best) {
          const key = `${best.monthIdx}:${best.employeeId}`;
          const prev = allocatedByMonthEmp.get(key) ?? new Decimal(0);
          allocatedByMonthEmp.set(key, prev.plus(remainder));
        }
      }
    }
  }

  // Step 3: Final exact recomputation of all open months with allocatedAdjustment applied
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

  const personalMonthly = D(yearPlan.pitSettings.personalDeduction || '11000000');
  const dependentMonthly = D(yearPlan.pitSettings.dependentDeduction || '4400000');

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
        annualPitPayable = calculateAnnualProgressivePit(annualAssessable);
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
  let totalEmpIns = new Decimal(0);
  let totalCompIns = new Decimal(0);
  let totalPit = new Decimal(0);
  let totalNet = new Decimal(0);
  let totalEmployerCost = new Decimal(0);

  for (const m of months) {
    for (const r of m.rows) {
      totalGross = totalGross.plus(D(r.grossIncome));
      totalEmpIns = totalEmpIns.plus(D(r.empTotalInsurance));
      totalCompIns = totalCompIns.plus(D(r.compTotalInsurance));
      totalPit = totalPit.plus(D(r.pitTax));
      totalNet = totalNet.plus(D(r.netSalary));
      totalEmployerCost = totalEmployerCost.plus(D(r.employerTotalCost));
    }
  }

  return {
    totalGross: toStr(totalGross, 0),
    totalEmpIns: toStr(totalEmpIns, 0),
    totalCompIns: toStr(totalCompIns, 0),
    totalPit: toStr(totalPit, 0),
    totalNet: toStr(totalNet, 0),
    totalEmployerCost: toStr(totalEmployerCost, 0),
  };
}
