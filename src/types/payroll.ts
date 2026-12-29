export type AttendanceCode = 'X' | 'X/2' | 'P' | 'L' | 'CN' | 'KL' | 'OT' | '';

export type PayrollPitMode = 'PROGRESSIVE' | 'FLAT_10' | 'EXEMPT';

export type PayrollContractType = 'LONG_TERM' | 'SHORT_TERM' | 'PROBATION';

export type PayrollBudgetTargetMode = 'GROSS_SALARY' | 'EMPLOYER_TOTAL_COST';

export type PayrollWorkSchedule = 'MON_FRI' | 'MON_SAT';

export interface PayrollEmployee {
  id: string;
  companyId: string;
  code: string;
  fullName: string;
  gender: 'NAM' | 'NU';
  birthDate: string; // YYYY-MM-DD or ''
  cccd: string;
  taxCode: string;
  department: string;
  position: string;
  contractType: PayrollContractType;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD or ''
  baseSalary: string; // Decimal string VND/month
  insuranceSalary: string; // Decimal string VND/month (if empty/0 defaults to baseSalary)
  allocationWeight: string; // Decimal multiplier e.g. '1'
  lunchAllowance: string; // VND/month (exempt up to cap)
  phoneAllowance: string; // VND/month (exempt)
  transportAllowance: string; // VND/month (taxable or policy allowance)
  positionAllowance: string; // VND/month (taxable)
  otherAllowance: string; // VND/month (taxable)
  enableInsurance: boolean;
  pitMode: PayrollPitMode;
  commitment08: boolean; // Cam kết 08/CK-TNCN (for FLAT_10)
  dependents: number;
  bankName: string;
  bankAccount: string;
  address: string;
  active: boolean;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface PayrollInsuranceRates {
  empBhxh: number; // default 8
  empBhyt: number; // default 1.5
  empBhtn: number; // default 1
  compBhxh: number; // default 17.5
  compBhyt: number; // default 3
  compBhtn: number; // default 1
  compUnion: number; // default 0 (optional 2%)
  capBaseSalary: string; // 20 x luong co so (e.g. 46800000 for 2.34tr base)
  capBhtnSalary: string; // 20 x luong toi thieu vung I (e.g. 99200000)
  apply14DayRule: boolean; // Khong dong BHXH neu nghi khong luong >= 14 ngay
}

export interface PayrollPitSettings {
  personalDeduction: string; // default 11000000 (editable e.g. 15500000 for 2026+)
  dependentDeduction: string; // default 4400000 (editable e.g. 6200000 for 2026+)
  lunchExemptCap: string; // default 730000
  flat10Threshold: string; // default 2000000
  otMultiplier: number; // default 1.5
}

export interface PayrollYearPlan {
  id: string; // `${companyId}_${year}`
  companyId: string;
  year: number;
  targetAnnualBudget: string; // VND target for whole year
  budgetTargetMode: PayrollBudgetTargetMode;
  workSchedule: PayrollWorkSchedule;
  useAutoStandardDays: boolean;
  fixedStandardDays: number; // e.g. 22 or 26 when useAutoStandardDays = false
  include13thMonth: boolean;
  month13ExtraWeight: number; // e.g. 1.0 adds 1 month weight to December
  monthWeights: Record<number, number>; // 1..12
  roundUnit: number; // 1000 or 1
  prorateAllowancesByDays: boolean;
  insuranceRates: PayrollInsuranceRates;
  pitSettings: PayrollPitSettings;
  extraHolidayDates: string[]; // Optional custom YYYY-MM-DD holiday dates
  createdAt: string;
  updatedAt: string;
}

export interface EmployeeMonthTimesheet {
  employeeId: string;
  days: Record<number, AttendanceCode>; // day 1..31
  otHours: number;
  manualEdited: boolean;
}

export interface EmployeeMonthAdjustment {
  employeeId: string;
  bonus: string; // Manual bonus / reward
  extraAllowanceTaxable: string;
  extraAllowanceExempt: string;
  otherDeduction: string; // Advance / union / penalty deduction from Net
  allocatedOverride?: string; // If user manually edits allocated amount
  note: string;
}

export interface PayrollComputedRow {
  employeeId: string;
  employeeCode: string;
  fullName: string;
  position: string;
  department: string;
  cccd: string;
  taxCode: string;
  contractType: PayrollContractType;
  bankName: string;
  bankAccount: string;
  standardDays: number;
  actualWorkDays: number;
  paidLeaveDays: number;
  holidayDays: number;
  unpaidLeaveDays: number;
  paidDays: number;
  otHours: number;
  baseSalaryRate: string;
  workSalary: string;
  otSalary: string;
  lunchAllowanceAmount: string;
  phoneAllowanceAmount: string;
  taxableAllowances: string;
  exemptAllowances: string;
  allocatedAdjustment: string; // Auto-balanced budget adjustment (KPI/efficiency allowance)
  manualBonus: string;
  grossIncome: string;
  insuranceBase: string;
  enableInsuranceApplied: boolean;
  insuranceSkippedBy14DayRule: boolean;
  empBhxh: string;
  empBhyt: string;
  empBhtn: string;
  empTotalInsurance: string;
  compBhxh: string;
  compBhyt: string;
  compBhtn: string;
  compUnion: string;
  compTotalInsurance: string;
  pitModeApplied: PayrollPitMode;
  commitment08Applied: boolean;
  personalDeduction: string;
  dependentDeduction: string;
  dependentsCount: number;
  taxableIncome: string; // Thu nhập chịu thuế (Gross - Miễn thuế)
  assessableIncome: string; // Thu nhập tính thuế
  pitTax: string;
  otherDeduction: string;
  netSalary: string;
  employerTotalCost: string; // Gross + compTotalInsurance
}

export interface PayrollMonthRecord {
  id: string; // `${companyId}_${year}_${MM}`
  companyId: string;
  year: number;
  month: number; // 1..12
  standardDays: number;
  locked: boolean;
  timesheets: Record<string, EmployeeMonthTimesheet>;
  adjustments: Record<string, EmployeeMonthAdjustment>;
  rows: PayrollComputedRow[];
  updatedAt: string;
}

export interface Form05QttRow {
  employeeId: string;
  employeeCode: string;
  fullName: string;
  taxCode: string;
  cccd: string;
  department: string;
  position: string;
  contractType: PayrollContractType;
  pitMode: PayrollPitMode;
  commitment08: boolean;
  tableType: '05-1BK' | '05-2BK';
  monthsWorked: number;
  dependentsCount: number;
  totalGrossIncome: string;
  totalExemptIncome: string;
  totalTaxableIncome: string; // Tổng TNCT
  totalInsuranceDeducted: string; // BHXH bắt buộc NLĐ đóng
  annualPersonalDeduction: string; // Giảm trừ bản thân
  annualDependentDeduction: string; // Giảm trừ người phụ thuộc
  totalDeductions: string;
  annualAssessableIncome: string; // Tổng TN tính thuế năm
  totalPitWithheld: string; // Tổng thuế TNCN đã khấu trừ 12 tháng
  annualPitPayable: string; // Thuế TNCN phải nộp quyết toán năm
  pitDifference: string; // > 0: nộp thêm, < 0: nộp thừa
  missingTaxCode: boolean;
  missingCccd: boolean;
}

export interface Form05QttSummary {
  year: number;
  bk051Rows: Form05QttRow[];
  bk052Rows: Form05QttRow[];
  totals: {
    employeeCount: number;
    bk051Count: number;
    bk052Count: number;
    totalGrossIncome: string;
    totalTaxableIncome: string;
    totalInsuranceDeducted: string;
    totalDeductions: string;
    totalPitWithheld: string;
    totalAnnualPitPayable: string;
    missingInfoCount: number;
  };
}
