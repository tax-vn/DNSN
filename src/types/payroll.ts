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
  uniformAllowance?: string; // VND/month (PC Trang phục, exempt up to 5tr/year ~ 416.667/month)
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
  // Extended HR dossier fields (optional for backward compatibility)
  cccdIssueDate?: string; // YYYY-MM-DD
  cccdIssuePlace?: string;
  phone?: string;
  email?: string;
  permanentAddress?: string;
  education?: string;
  socialInsuranceNo?: string;
  nationality?: string;
  workPlace?: string;
  dossierChecklist?: EmployeeDossierChecklist;
  active: boolean; // true = Đang làm việc; false = Đã nghỉ việc (lưu trữ lâu dài, ngừng theo dõi hồ sơ)
  resignationDate?: string; // YYYY-MM-DD (ngày nghỉ việc chính thức)
  resignationReason?: string; // Lý do nghỉ việc / thanh lý HĐLĐ
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface EmployeeDossierChecklist {
  resume?: boolean; // Sơ yếu lý lịch
  cccdCopy?: boolean; // Bản sao CCCD công chứng
  degreeCopy?: boolean; // Bằng cấp / chứng chỉ
  healthCert?: boolean; // Giấy khám sức khỏe
  photo?: boolean; // Ảnh 3x4 / 4x6
  socialBook?: boolean; // Sổ BHXH / Tờ rời
  taxDependentDocs?: boolean; // Hồ sơ người phụ thuộc / MST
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

export type PitTariffMode = 'AUTO' | 'TIER_7' | 'TIER_5';

export interface PayrollPitSettings {
  tariffMode?: PitTariffMode; // default 'AUTO': <=2025 => 7 bậc, >=2026 => 5 bậc
  pitPolicyAutoSynced?: boolean; // internal flag so legacy saved 2026 plans auto-upgrade once to 15.5tr/6.2tr
  personalDeduction: string; // <=2025: 11000000, >=2026: 15500000
  dependentDeduction: string; // <=2025: 4400000, >=2026: 6200000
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
  baseSalaryOverride?: string; // Monthly base salary override (manual or auto-scaled when budget < baseline)
  manualBaseSalary?: boolean; // True when user explicitly edited this month's base salary
  insuranceSalaryOverride?: string; // Monthly social insurance base salary override (independent per month)
  enableInsuranceOverride?: boolean; // Optional per-month BHXH on/off override
  allowanceScaleFactor?: number; // Optional proportional scale (0..1) if budget is lower than fixed allowances
  bonus: string; // Manual bonus / reward
  extraAllowanceTaxable: string;
  extraAllowanceExempt: string;
  otherDeduction: string; // Advance / union / penalty deduction from Net
  allocatedOverride?: string; // Manual override for PB Quỹ/KPI (>= 0)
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
  isBaseSalaryOverridden?: boolean;
  isInsuranceSalaryOverridden?: boolean;
  configuredInsuranceSalary: string; // Raw monthly insurance salary before statutory cap
  workSalary: string;
  otSalary: string;
  lunchAllowanceAmount: string;
  phoneAllowanceAmount: string;
  taxableAllowances: string;
  exemptAllowances: string;
  allocatedAdjustment: string; // Auto-balanced KPI/budget adjustment (always >= 0)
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

export type PayrollQuarter = 1 | 2 | 3 | 4;

export interface Form05KkEmployeeRow {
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
  dependentsCount: number;
  monthsActiveInQuarter: number;
  month1Pit: string;
  month2Pit: string;
  month3Pit: string;
  totalGross: string;
  totalExempt: string;
  totalTaxableIncome: string; // Tổng TNCT quý
  totalInsuranceDeducted: string; // BHXH bắt buộc NLĐ đóng trong quý
  totalFamilyDeduction: string; // Tổng GTGC bản thân + NPT trong quý
  totalAssessableIncome: string; // Tổng TN tính thuế trong quý
  totalPitWithheld: string; // Tổng thuế TNCN đã khấu trừ / phải nộp trong quý
  hasPitWithheld: boolean;
  missingTaxCode: boolean;
  missingCccd: boolean;
}

export interface Form05KkQuarterSummary {
  year: number;
  quarter: PayrollQuarter;
  monthNumbers: [number, number, number];
  rows: Form05KkEmployeeRow[];
  withheldRows: Form05KkEmployeeRow[]; // Danh sách cá nhân có phát sinh thuế TNCN phải nộp (> 0)
  // Official HTKK Form 05/KK-TNCN (TT 80/2021/TT-BTC) indicators
  indicators: {
    c21_totalEmployees: number; // [21] Tổng số người lao động
    c22_residentLongTermEmployees: number; // [22] Trong đó: Cá nhân cư trú có HĐLĐ (>= 3 tháng)
    c23_totalWithheldIndividuals: number; // [23] Tổng số cá nhân đã khấu trừ thuế (= [24] + [25])
    c24_residentWithheldIndividuals: number; // [24] Cá nhân cư trú đã khấu trừ thuế
    c25_nonResidentWithheldIndividuals: number; // [25] Cá nhân không cư trú (0)
    c26_totalTaxableIncome: string; // [26] Tổng TNCT trả cho cá nhân (= [27] + [28])
    c27_residentTaxableIncome: string; // [27] Cá nhân cư trú
    c28_nonResidentTaxableIncome: string; // [28] Cá nhân không cư trú (0)
    c29_taxableIncomeOfWithheld: string; // [29] Tổng TNCT trả cho cá nhân thuộc diện phải khấu trừ thuế (= [30] + [31])
    c30_residentTaxableIncomeOfWithheld: string; // [30] Cá nhân cư trú
    c31_nonResidentTaxableIncomeOfWithheld: string; // [31] Cá nhân không cư trú (0)
    c32_totalPitWithheld: string; // [32] Tổng số thuế TNCN đã khấu trừ (= [33] + [34])
    c33_residentPitWithheld: string; // [33] Cá nhân cư trú
    c34_nonResidentPitWithheld: string; // [34] Cá nhân không cư trú (0)
  };
  totals: {
    totalGross: string;
    totalExempt: string;
    totalInsurance: string;
    totalFamilyDeduction: string;
    totalAssessable: string;
    month1Pit: string;
    month2Pit: string;
    month3Pit: string;
    totalPitWithheld: string;
    missingInfoCount: number;
  };
}

export type MisaAccountingStandard = 'TT133' | 'TT200';
export type MisaExportGrouping = 'MONTHLY_SUMMARY' | 'BY_EMPLOYEE';

// --- HR Dossier, Labor Contract & Salary Addendum Types ---

export type LaborContractKind =
  | 'INDEFINITE'
  | 'DEFINITE_12M'
  | 'DEFINITE_24M'
  | 'DEFINITE_36M'
  | 'PROBATION'
  | 'SEASONAL';

export type LaborContractStatus = 'ACTIVE' | 'EXPIRED' | 'TERMINATED' | 'DRAFT';

export interface HrCompanySignatory {
  companyId: string;
  representativeName: string; // Đại diện Bên A (VD: Nguyễn Văn Minh)
  representativeTitle: string; // Chức vụ đại diện (VD: Giám đốc)
  representativeNationality: string; // Quốc tịch (VD: Việt Nam)
  companyPhone: string;
  defaultWorkPlace: string; // Địa điểm làm việc mặc định
  defaultPayDay: number; // Ngày trả lương hằng tháng (VD: 5)
  updatedAt: string;
}

export interface LaborContract {
  id: string;
  companyId: string;
  employeeId: string;
  contractNumber: string; // VD: 01/2026/HĐLĐ-NV01
  contractKind: LaborContractKind;
  status: LaborContractStatus;
  signedDate: string; // YYYY-MM-DD
  effectiveDate: string; // YYYY-MM-DD
  expiryDate: string; // YYYY-MM-DD or '' for INDEFINITE
  // Party A snapshot
  representativeName: string;
  representativeTitle: string;
  workPlace: string;
  // Job & schedule
  department: string;
  position: string;
  jobDescription: string;
  workingHours: string; // VD: 08 giờ/ngày, từ Thứ 2 đến Thứ 7 (nghỉ Chủ nhật)
  payDay: number; // Ngày trả lương hàng tháng
  payMethod: 'BANK_TRANSFER' | 'CASH';
  probationSalaryPercent?: number; // VD: 85 nếu thử việc, 100 nếu chính thức
  // Compensation at signing
  baseSalary: string;
  insuranceSalary: string;
  lunchAllowance: string;
  phoneAllowance: string;
  uniformAllowance: string;
  transportAllowance: string;
  positionAllowance: string;
  otherAllowance: string;
  enableInsurance: boolean;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export type AddendumChangeReason =
  | 'SALARY_ADJUSTMENT'
  | 'INSURANCE_ADJUSTMENT'
  | 'POSITION_AND_SALARY'
  | 'ALLOWANCE_ADJUSTMENT'
  | 'CONTRACT_EXTENSION'
  | 'OTHER';

export interface LaborContractAddendum {
  id: string;
  companyId: string;
  employeeId: string;
  contractId: string;
  contractNumberRef: string; // Snapshot số HĐ gốc
  contractSignedDateRef: string; // Snapshot ngày ký HĐ gốc
  addendumNumber: string; // VD: PL01/01-2026-HĐLĐ
  signedDate: string; // YYYY-MM-DD
  effectiveDate: string; // YYYY-MM-DD
  reasonType: AddendumChangeReason;
  reasonText: string; // Lý do chi tiết hiển thị trên văn bản
  // Old values snapshot
  oldPosition: string;
  oldDepartment: string;
  oldBaseSalary: string;
  oldInsuranceSalary: string;
  oldLunchAllowance: string;
  oldPhoneAllowance: string;
  oldUniformAllowance: string;
  oldTransportAllowance: string;
  oldPositionAllowance: string;
  oldOtherAllowance: string;
  // New values
  newPosition: string;
  newDepartment: string;
  newBaseSalary: string;
  newInsuranceSalary: string;
  newLunchAllowance: string;
  newPhoneAllowance: string;
  newUniformAllowance: string;
  newTransportAllowance: string;
  newPositionAllowance: string;
  newOtherAllowance: string;
  // Party A snapshot
  representativeName: string;
  representativeTitle: string;
  otherTerms: string; // Điều khoản bổ sung khác (nếu có)
  appliedToPayroll: boolean;
  createdAt: string;
  updatedAt: string;
}

export type HrCustomTemplateKind = 'CONTRACT' | 'ADDENDUM';

export interface HrCustomTemplateItem {
  name: string;
  sourceFileName: string;
  htmlContent: string;
  enabled: boolean;
  updatedAt: string;
}

export interface HrCustomTemplates {
  companyId: string;
  contractTemplate?: HrCustomTemplateItem;
  addendumTemplate?: HrCustomTemplateItem;
  updatedAt: string;
}


