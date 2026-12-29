import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  Database,
  FileSignature,
  FileSpreadsheet,
  Scale,
  SlidersHorizontal,
  Sparkles,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import * as db from '../db/indexedDb';
import {
  AttendanceCode,
  EmployeeMonthAdjustment,
  HrCompanySignatory,
  HrCustomTemplates,
  LaborContract,
  LaborContractAddendum,
  MisaAccountingStandard,
  MisaExportGrouping,
  PayrollEmployee,
  PayrollMonthRecord,
  PayrollQuarter,
  PayrollYearPlan,
} from '../types/payroll';
import {
  autoAllocateAnnualPayroll,
  buildForm05KkQuarterSummary,
  buildForm05QttSummary,
  computeAnnualTotals,
  createDefaultYearPlan,
  getDefaultPitRegimeForYear,
  recomputeMonthRecord,
  resolveEffectivePitTariff,
} from '../engines/payrollEngine';
import {
  generateEmployeeMonthDays,
  getVietnamHolidaysForYear,
  isEmployeeActiveInMonth,
} from '../engines/vietnamHolidays';
import {
  exportForm05KkAllQuartersExcel,
  exportForm05KkQuarterExcel,
  exportForm05QttExcel,
  exportMisaAccountingExcel,
  exportPayroll12MonthsExcel,
} from '../utils/payrollExcel';
import { D, formatVND } from '../utils/decimal';
import { createId } from '../utils/normalize';
import { PayrollBudgetTab } from '../components/payroll/PayrollBudgetTab';
import { PayrollEmployeesTab } from '../components/payroll/PayrollEmployeesTab';
import { PayrollTimesheetTab } from '../components/payroll/PayrollTimesheetTab';
import { PayrollSheetTab } from '../components/payroll/PayrollSheetTab';
import { PayrollQtt05Tab } from '../components/payroll/PayrollQtt05Tab';
import { PayrollPrintModal, PayrollPrintMode } from '../components/payroll/PayrollPrintModal';
import {
  HrQuickDraftTrigger,
  mapContractKindToPayrollType,
  PayrollHrContractsTab,
} from '../components/payroll/PayrollHrContractsTab';
import { buildDefaultSignatory, detectPendingSalaryChanges } from '../utils/hrDocuments';

type PayrollTabId = 'budget' | 'employees' | 'timesheet' | 'payroll' | 'qtt05' | 'hr-contracts';

const CURRENT_YEAR = new Date().getFullYear();
const AVAILABLE_YEARS = [
  CURRENT_YEAR - 2,
  CURRENT_YEAR - 1,
  CURRENT_YEAR,
  CURRENT_YEAR + 1,
];

function buildSampleEmployees(companyId: string, year: number): PayrollEmployee[] {
  const now = new Date().toISOString();
  const base = (
    code: string,
    fullName: string,
    gender: 'NAM' | 'NU',
    position: string,
    department: string,
    cccd: string,
    taxCode: string,
    baseSalary: string,
    insuranceSalary: string,
    weight: string,
    opts: Partial<PayrollEmployee> = {}
  ): PayrollEmployee => ({
    id: createId('emp'),
    companyId,
    code,
    fullName,
    gender,
    birthDate: '',
    cccd,
    taxCode,
    department,
    position,
    contractType: 'LONG_TERM',
    startDate: `${year}-01-01`,
    endDate: '',
    baseSalary,
    insuranceSalary,
    allocationWeight: weight,
    lunchAllowance: '730000',
    phoneAllowance: '200000',
    uniformAllowance: '400000',
    transportAllowance: '300000',
    positionAllowance: '0',
    otherAllowance: '0',
    enableInsurance: true,
    pitMode: 'PROGRESSIVE',
    commitment08: false,
    dependents: 0,
    bankName: 'Vietcombank',
    bankAccount: '',
    address: '',
    active: true,
    note: '',
    createdAt: now,
    updatedAt: now,
    ...opts,
  });

  return [
    base('NV01', 'Nguyễn Văn Minh', 'NAM', 'Giám đốc', 'Ban Giám đốc', '079086001234', '8012345678', '14000000', '9000000', '1.5', {
      phoneAllowance: '500000',
      positionAllowance: '0',
      dependents: 2,
      bankAccount: '0071001234567',
    }),
    base('NV02', 'Trần Thị Thu Hương', 'NU', 'Kế toán tổng hợp', 'Phòng Kế toán', '079192004567', '8098765432', '9500000', '6500000', '1.1', {
      phoneAllowance: '300000',
      dependents: 1,
      bankName: 'Techcombank',
      bankAccount: '19031234567890',
    }),
    base('NV03', 'Lê Hoàng Phúc', 'NAM', 'Nhân viên kinh doanh', 'Kinh doanh', '079098008899', '8122334455', '8000000', '5500000', '1.0', {
      transportAllowance: '400000',
      bankName: 'ACB',
      bankAccount: '188223344',
    }),
    base('NV04', 'Phạm Ngọc Lan', 'NU', 'Nhân viên hành chính', 'Hành chính', '079199005544', '8133445566', '7000000', '5200000', '0.9', {
      bankName: 'MB Bank',
      bankAccount: '0901122334455',
    }),
    base('NV05', 'Đặng Quốc Bảo', 'NAM', 'Nhân viên kho vận (Thời vụ)', 'Kho vận', '079201007766', '8144556677', '6000000', '0', '0.7', {
      contractType: 'SHORT_TERM',
      startDate: `${year}-03-01`,
      endDate: `${year}-10-31`,
      enableInsurance: false,
      pitMode: 'FLAT_10',
      commitment08: true,
      phoneAllowance: '0',
      uniformAllowance: '0',
      note: 'HĐ dưới 3 tháng, có cam kết 08/CK-TNCN',
    }),
  ];
}

export const PayrollView: React.FC = () => {
  const { activeCompanyId, dataset, updateCompany, notify, markSessionDirty } = useApp();
  const [activeTab, setActiveTab] = useState<PayrollTabId>('budget');
  const [selectedYear, setSelectedYear] = useState<number>(CURRENT_YEAR);
  const [selectedMonth, setSelectedMonth] = useState<number>(new Date().getMonth() + 1);
  const [loading, setLoading] = useState<boolean>(true);

  const [employees, setEmployees] = useState<PayrollEmployee[]>([]);
  const [allYearPlans, setAllYearPlans] = useState<PayrollYearPlan[]>([]);
  const [allMonthRecords, setAllMonthRecords] = useState<PayrollMonthRecord[]>([]);
  const [laborContracts, setLaborContracts] = useState<LaborContract[]>([]);
  const [laborAddenda, setLaborAddenda] = useState<LaborContractAddendum[]>([]);
  const [savedSignatory, setSavedSignatory] = useState<HrCompanySignatory | null>(null);
  const [customTemplates, setCustomTemplates] = useState<HrCustomTemplates | null>(null);
  const [hrQuickTrigger, setHrQuickTrigger] = useState<HrQuickDraftTrigger | null>(null);

  const [printModalState, setPrintModalState] = useState<{
    open: boolean;
    mode: PayrollPrintMode;
    employeeId?: string;
  }>({ open: false, mode: 'PAYROLL' });

  const [misaModalOpen, setMisaModalOpen] = useState(false);
  const [misaStandard, setMisaStandard] = useState<MisaAccountingStandard>('TT133');
  const [misaGrouping, setMisaGrouping] = useState<MisaExportGrouping>('MONTHLY_SUMMARY');
  const [misaScope, setMisaScope] = useState<'ALL_12' | 'SELECTED_MONTH'>('ALL_12');

  const loadPayroll = useCallback(async () => {
    if (!activeCompanyId) return;
    setLoading(true);
    try {
      const [data, hrData] = await Promise.all([
        db.getPayrollDataForCompany(activeCompanyId),
        db.getHrContractsDataForCompany(activeCompanyId),
      ]);

      // Auto-upgrade any legacy saved >= 2026 plan that was created before 5-tier / 15.5tr-6.2tr defaults
      const upgradedPlans: PayrollYearPlan[] = [];
      const normalizedPlans = data.yearPlans.map((p) => {
        if (
          p.year >= 2026 &&
          !p.pitSettings.pitPolicyAutoSynced &&
          p.pitSettings.personalDeduction === '11000000' &&
          p.pitSettings.dependentDeduction === '4400000'
        ) {
          const regime = getDefaultPitRegimeForYear(p.year);
          const nextPlan: PayrollYearPlan = {
            ...p,
            pitSettings: {
              ...p.pitSettings,
              tariffMode: p.pitSettings.tariffMode ?? 'AUTO',
              pitPolicyAutoSynced: true,
              personalDeduction: regime.personalDeduction,
              dependentDeduction: regime.dependentDeduction,
            },
            updatedAt: new Date().toISOString(),
          };
          upgradedPlans.push(nextPlan);
          return nextPlan;
        }
        return p;
      });

      let normalizedMonths = data.monthRecords;
      if (upgradedPlans.length > 0) {
        const upgradedPlanByYear = new Map<number, PayrollYearPlan>();
        for (const up of upgradedPlans) {
          upgradedPlanByYear.set(up.year, up);
          await db.savePayrollYearPlan(up);
        }
        const monthsToSave: PayrollMonthRecord[] = [];
        normalizedMonths = data.monthRecords.map((m) => {
          const up = upgradedPlanByYear.get(m.year);
          if (up && !m.locked && m.rows.length > 0) {
            const rec = recomputeMonthRecord(m, data.employees, up);
            monthsToSave.push(rec);
            return rec;
          }
          return m;
        });
        if (monthsToSave.length > 0) {
          await db.savePayrollMonthRecordsBulk(monthsToSave);
        }
      }

      setEmployees(data.employees);
      setAllYearPlans(normalizedPlans);
      setAllMonthRecords(normalizedMonths);
      setLaborContracts(hrData.contracts);
      setLaborAddenda(hrData.addenda);
      setSavedSignatory(hrData.signatory);
      setCustomTemplates(hrData.customTemplates);
    } catch (err) {
      notify(
        `Không tải được dữ liệu Bảng lương: ${err instanceof Error ? err.message : 'Lỗi cục bộ'}`,
        'error'
      );
    } finally {
      setLoading(false);
    }
  }, [activeCompanyId, notify]);

  useEffect(() => {
    void loadPayroll();
  }, [loadPayroll]);

  const yearPlan = useMemo<PayrollYearPlan>(() => {
    const found = allYearPlans.find((p) => p.year === selectedYear);
    return found ?? createDefaultYearPlan(activeCompanyId, selectedYear);
  }, [allYearPlans, activeCompanyId, selectedYear]);

  const effectivePitTariff = useMemo(
    () => resolveEffectivePitTariff(yearPlan.year, yearPlan.pitSettings.tariffMode),
    [yearPlan.year, yearPlan.pitSettings.tariffMode]
  );

  const monthsForYear = useMemo<PayrollMonthRecord[]>(() => {
    const map = new Map<number, PayrollMonthRecord>();
    for (const m of allMonthRecords) {
      if (m.year === selectedYear) map.set(m.month, m);
    }
    const list: PayrollMonthRecord[] = [];
    for (let m = 1; m <= 12; m++) {
      const existing = map.get(m);
      if (existing) {
        list.push(existing);
      } else {
        list.push({
          id: `${activeCompanyId}_${selectedYear}_${String(m).padStart(2, '0')}`,
          companyId: activeCompanyId,
          year: selectedYear,
          month: m,
          standardDays: yearPlan.fixedStandardDays || 26,
          locked: false,
          timesheets: {},
          adjustments: {},
          rows: [],
          updatedAt: '',
        });
      }
    }
    return list;
  }, [allMonthRecords, selectedYear, activeCompanyId, yearPlan.fixedStandardDays]);

  const annualTotals = useMemo(() => computeAnnualTotals(monthsForYear), [monthsForYear]);
  const qttSummary = useMemo(
    () => buildForm05QttSummary(employees, yearPlan, monthsForYear),
    [employees, yearPlan, monthsForYear]
  );

  const effectiveSignatory = useMemo<HrCompanySignatory>(() => {
    if (savedSignatory && savedSignatory.companyId === activeCompanyId) return savedSignatory;
    if (dataset?.company) return buildDefaultSignatory(dataset.company, employees);
    return {
      companyId: activeCompanyId,
      representativeName: '',
      representativeTitle: 'Giám đốc',
      representativeNationality: 'Việt Nam',
      companyPhone: '',
      defaultWorkPlace: '',
      defaultPayDay: 5,
      updatedAt: '',
    };
  }, [savedSignatory, activeCompanyId, dataset?.company, employees]);

  const pendingAddendaCount = useMemo(
    () =>
      detectPendingSalaryChanges({
        year: yearPlan.year,
        employees,
        contracts: laborContracts,
        addenda: laborAddenda,
        months: monthsForYear,
      }).length,
    [yearPlan.year, employees, laborContracts, laborAddenda, monthsForYear]
  );

  const persistYearPlan = useCallback(
    async (nextPlan: PayrollYearPlan) => {
      setAllYearPlans((prev) => {
        const rest = prev.filter((p) => p.id !== nextPlan.id);
        return [...rest, nextPlan].sort((a, b) => b.year - a.year);
      });
      await db.savePayrollYearPlan(nextPlan);
      markSessionDirty();
    },
    [markSessionDirty]
  );

  const persistMonthRecords = useCallback(
    async (nextYearMonths: PayrollMonthRecord[]) => {
      setAllMonthRecords((prev) => {
        const ids = new Set(nextYearMonths.map((m) => m.id));
        const kept = prev.filter((m) => !ids.has(m.id));
        return [...kept, ...nextYearMonths].sort((a, b) => a.year - b.year || a.month - b.month);
      });
      await db.savePayrollMonthRecordsBulk(nextYearMonths);
      markSessionDirty();
    },
    [markSessionDirty]
  );

  const persistSingleMonth = useCallback(
    async (nextMonth: PayrollMonthRecord) => {
      setAllMonthRecords((prev) => {
        const rest = prev.filter((m) => m.id !== nextMonth.id);
        return [...rest, nextMonth].sort((a, b) => a.year - b.year || a.month - b.month);
      });
      await db.savePayrollMonthRecord(nextMonth);
      markSessionDirty();
    },
    [markSessionDirty]
  );

  // Sync open months whenever plan settings or employee BHXH/PIT/salary change
  const recomputeOpenMonths = useCallback(
    async (nextEmployees: PayrollEmployee[], nextPlan: PayrollYearPlan, baseMonths: PayrollMonthRecord[]) => {
      const updated = baseMonths.map((m) =>
        m.locked ? m : recomputeMonthRecord(m, nextEmployees, nextPlan)
      );
      await persistMonthRecords(updated);
    },
    [persistMonthRecords]
  );

  const handleChangeYearPlan = useCallback(
    (nextPlan: PayrollYearPlan) => {
      void (async () => {
        await persistYearPlan(nextPlan);
        if (employees.length > 0 && monthsForYear.some((m) => m.rows.length > 0)) {
          await recomputeOpenMonths(employees, nextPlan, monthsForYear);
        }
      })();
    },
    [persistYearPlan, employees, monthsForYear, recomputeOpenMonths]
  );

  const handleRunAutoAllocate = useCallback(
    (options?: { forceRegenerateTimesheets?: boolean }) => {
      if (employees.length === 0) {
        notify('Vui lòng thêm ít nhất 1 nhân sự trước khi phân bổ quỹ lương.', 'error');
        setActiveTab('employees');
        return;
      }
      void (async () => {
        await persistYearPlan(yearPlan);
        const allocated = autoAllocateAnnualPayroll({
          companyId: activeCompanyId,
          employees,
          yearPlan,
          existingMonths: monthsForYear,
          forceRegenerateTimesheets: Boolean(options?.forceRegenerateTimesheets),
          clearManualAllocatedOverrides: true,
        });
        await persistMonthRecords(allocated);
        notify(
          `Đã tự động sinh chấm công khớp Lễ/Tết & phân bổ quỹ lương năm ${selectedYear} (${formatVND(
            yearPlan.targetAnnualBudget
          )} đ) ra 12 tháng.`,
          'success'
        );
      })();
    },
    [
      employees,
      yearPlan,
      activeCompanyId,
      monthsForYear,
      selectedYear,
      persistYearPlan,
      persistMonthRecords,
      notify,
    ]
  );

  const handleSaveEmployee = useCallback(
    async (emp: PayrollEmployee, options?: { silent?: boolean }) => {
      const nextList = (() => {
        const exists = employees.some((e) => e.id === emp.id);
        const list = exists ? employees.map((e) => (e.id === emp.id ? emp : e)) : [...employees, emp];
        return list.sort((a, b) => a.code.localeCompare(b.code));
      })();
      setEmployees(nextList);
      await db.savePayrollEmployee(emp);
      markSessionDirty();

      if (monthsForYear.some((m) => m.rows.length > 0)) {
        await recomputeOpenMonths(nextList, yearPlan, monthsForYear);
      }
      if (!options?.silent) {
        notify(`Đã lưu hồ sơ nhân sự ${emp.fullName}.`, 'success');
      }
    },
    [employees, monthsForYear, yearPlan, markSessionDirty, recomputeOpenMonths, notify]
  );

  const handleSaveEmployeesBulk = useCallback(
    async (incoming: PayrollEmployee[]) => {
      const map = new Map<string, PayrollEmployee>();
      for (const e of employees) map.set(e.id, e);
      for (const e of incoming) map.set(e.id, e);
      const nextList = Array.from(map.values()).sort((a, b) => a.code.localeCompare(b.code));
      setEmployees(nextList);
      await db.savePayrollEmployeesBulk(incoming);
      markSessionDirty();

      const allocated = autoAllocateAnnualPayroll({
        companyId: activeCompanyId,
        employees: nextList,
        yearPlan,
        existingMonths: monthsForYear,
        forceRegenerateTimesheets: false,
      });
      await persistYearPlan(yearPlan);
      await persistMonthRecords(allocated);
    },
    [
      employees,
      activeCompanyId,
      yearPlan,
      monthsForYear,
      markSessionDirty,
      persistYearPlan,
      persistMonthRecords,
    ]
  );

  const handleDeleteEmployee = useCallback(
    async (id: string) => {
      const target = employees.find((e) => e.id === id);
      const nextList = employees.filter((e) => e.id !== id);
      setEmployees(nextList);
      setLaborContracts((prev) => prev.filter((c) => c.employeeId !== id));
      setLaborAddenda((prev) => prev.filter((a) => a.employeeId !== id));
      await db.deletePayrollEmployee(id);
      markSessionDirty();
      if (monthsForYear.some((m) => m.rows.length > 0)) {
        await recomputeOpenMonths(nextList, yearPlan, monthsForYear);
      }
      notify(`Đã xóa nhân sự ${target?.fullName ?? ''} cùng hợp đồng & phụ lục liên quan.`, 'info');
    },
    [employees, monthsForYear, yearPlan, markSessionDirty, recomputeOpenMonths, notify]
  );

  const handleToggleResignEmployee = useCallback(
    async (params: {
      employeeId: string;
      resign: boolean;
      resignationDate?: string;
      resignationReason?: string;
      terminateActiveContracts?: boolean;
    }) => {
      const target = employees.find((e) => e.id === params.employeeId);
      if (!target) return;
      const now = new Date().toISOString();

      let updatedEmp: PayrollEmployee;
      if (params.resign) {
        const resDate = params.resignationDate || target.endDate || now.slice(0, 10);
        updatedEmp = {
          ...target,
          active: false,
          endDate: resDate,
          resignationDate: resDate,
          resignationReason: params.resignationReason ?? target.resignationReason ?? '',
          updatedAt: now,
        };
      } else {
        updatedEmp = {
          ...target,
          active: true,
          endDate: '',
          resignationDate: '',
          resignationReason: '',
          updatedAt: now,
        };
      }

      const nextList = employees
        .map((e) => (e.id === updatedEmp.id ? updatedEmp : e))
        .sort((a, b) => a.code.localeCompare(b.code));
      setEmployees(nextList);
      await db.savePayrollEmployee(updatedEmp);

      let terminatedCount = 0;
      if (params.resign && params.terminateActiveContracts) {
        const toTerminate = laborContracts.filter(
          (c) => c.employeeId === target.id && c.status === 'ACTIVE'
        );
        if (toTerminate.length > 0) {
          const updatedContracts = toTerminate.map((c) => ({
            ...c,
            status: 'TERMINATED' as const,
            updatedAt: now,
          }));
          const updatedMap = new Map(updatedContracts.map((c) => [c.id, c]));
          setLaborContracts((prev) => prev.map((c) => updatedMap.get(c.id) ?? c));
          for (const c of updatedContracts) {
            await db.saveLaborContract(c);
          }
          terminatedCount = updatedContracts.length;
        }
      }

      markSessionDirty();

      if (monthsForYear.some((m) => m.rows.length > 0)) {
        await recomputeOpenMonths(nextList, yearPlan, monthsForYear);
      }

      if (params.resign) {
        notify(
          terminatedCount > 0
            ? `Đã chuyển ${target.fullName} sang "Đã nghỉ việc (Lưu trữ lâu dài)", ngừng theo dõi hồ sơ và thanh lý ${terminatedCount} HĐLĐ đang hiệu lực.`
            : `Đã chuyển ${target.fullName} sang "Đã nghỉ việc (Lưu trữ lâu dài)" và ngừng theo dõi hồ sơ.`,
          'success'
        );
      } else {
        notify(`Đã khôi phục ${target.fullName} về trạng thái "Đang làm việc".`, 'success');
      }
    },
    [
      employees,
      laborContracts,
      monthsForYear,
      yearPlan,
      markSessionDirty,
      recomputeOpenMonths,
      notify,
    ]
  );

  const handleLoadSampleEmployees = useCallback(async () => {
    const samples = buildSampleEmployees(activeCompanyId, selectedYear);
    await handleSaveEmployeesBulk(samples);
    notify(
      `Đã nạp 5 nhân sự mẫu và tự động phân bổ bảng chấm công + bảng lương 12 tháng năm ${selectedYear}.`,
      'success'
    );
  }, [activeCompanyId, selectedYear, handleSaveEmployeesBulk, notify]);

  const handleToggleLockMonth = useCallback(
    (month: number) => {
      const target = monthsForYear.find((m) => m.month === month);
      if (!target) return;
      const next: PayrollMonthRecord = {
        ...target,
        locked: !target.locked,
        updatedAt: new Date().toISOString(),
      };
      void persistSingleMonth(next);
      notify(
        next.locked
          ? `Đã khóa sổ lương Tháng ${month}/${selectedYear}.`
          : `Đã mở khóa Tháng ${month}/${selectedYear}.`,
        'info'
      );
    },
    [monthsForYear, selectedYear, persistSingleMonth, notify]
  );

  const handleUpdateDayCell = useCallback(
    (month: number, employeeId: string, day: number, code: AttendanceCode) => {
      const target = monthsForYear.find((m) => m.month === month);
      if (!target || target.locked) return;
      const prevTs = target.timesheets[employeeId];
      if (!prevTs) return;
      const nextMonth: PayrollMonthRecord = {
        ...target,
        timesheets: {
          ...target.timesheets,
          [employeeId]: {
            ...prevTs,
            manualEdited: true,
            days: {
              ...prevTs.days,
              [day]: code,
            },
          },
        },
      };
      const recomputed = recomputeMonthRecord(nextMonth, employees, yearPlan);
      void persistSingleMonth(recomputed);
    },
    [monthsForYear, employees, yearPlan, persistSingleMonth]
  );

  const handleUpdateOtHours = useCallback(
    (month: number, employeeId: string, otHours: number) => {
      const target = monthsForYear.find((m) => m.month === month);
      if (!target || target.locked) return;
      const prevTs = target.timesheets[employeeId];
      if (!prevTs) return;
      const nextMonth: PayrollMonthRecord = {
        ...target,
        timesheets: {
          ...target.timesheets,
          [employeeId]: {
            ...prevTs,
            otHours,
            manualEdited: true,
          },
        },
      };
      const recomputed = recomputeMonthRecord(nextMonth, employees, yearPlan);
      void persistSingleMonth(recomputed);
    },
    [monthsForYear, employees, yearPlan, persistSingleMonth]
  );

  const handleRegenerateMonthTimesheet = useCallback(
    (month: number) => {
      const target = monthsForYear.find((m) => m.month === month);
      if (!target || target.locked) return;
      const holidayMap = getVietnamHolidaysForYear(
        yearPlan.year,
        yearPlan.workSchedule,
        yearPlan.extraHolidayDates
      );
      const nextTs = { ...target.timesheets };
      for (const emp of employees) {
        if (!isEmployeeActiveInMonth(emp, yearPlan.year, month)) continue;
        nextTs[emp.id] = {
          employeeId: emp.id,
          days: generateEmployeeMonthDays(emp, yearPlan.year, month, yearPlan.workSchedule, holidayMap),
          otHours: 0,
          manualEdited: false,
        };
      }
      const recomputed = recomputeMonthRecord({ ...target, timesheets: nextTs }, employees, yearPlan);
      void persistSingleMonth(recomputed);
      notify(`Đã tự sinh lại bảng chấm công Tháng ${month}/${selectedYear} khớp lịch Lễ/Tết.`, 'success');
    },
    [monthsForYear, yearPlan, employees, selectedYear, persistSingleMonth, notify]
  );

  const handleUpdateAdjustment = useCallback(
    (month: number, employeeId: string, nextAdj: EmployeeMonthAdjustment) => {
      const target = monthsForYear.find((m) => m.month === month);
      if (!target || target.locked) return;
      const nextMonth: PayrollMonthRecord = {
        ...target,
        adjustments: {
          ...target.adjustments,
          [employeeId]: nextAdj,
        },
      };
      const recomputed = recomputeMonthRecord(nextMonth, employees, yearPlan);
      void persistSingleMonth(recomputed);
    },
    [monthsForYear, employees, yearPlan, persistSingleMonth]
  );

  const handleApplySalaryForward = useCallback(
    (params: {
      fromMonth: number;
      employeeId: string;
      baseSalaryOverride?: string;
      manualBaseSalary?: boolean;
      insuranceSalaryOverride?: string;
      enableInsuranceOverride?: boolean;
    }) => {
      const updatedMonths: PayrollMonthRecord[] = [];
      for (const m of monthsForYear) {
        if (m.month < params.fromMonth || m.locked) continue;
        if (!m.rows.some((r) => r.employeeId === params.employeeId)) continue;
        const prevAdj = m.adjustments[params.employeeId] ?? {
          employeeId: params.employeeId,
          bonus: '0',
          extraAllowanceTaxable: '0',
          extraAllowanceExempt: '0',
          otherDeduction: '0',
          note: '',
        };
        const nextMonth: PayrollMonthRecord = {
          ...m,
          adjustments: {
            ...m.adjustments,
            [params.employeeId]: {
              ...prevAdj,
              baseSalaryOverride: params.baseSalaryOverride,
              manualBaseSalary: params.manualBaseSalary,
              insuranceSalaryOverride: params.insuranceSalaryOverride,
              enableInsuranceOverride: params.enableInsuranceOverride,
            },
          },
        };
        updatedMonths.push(recomputeMonthRecord(nextMonth, employees, yearPlan));
      }
      if (updatedMonths.length > 0) {
        void persistMonthRecords(updatedMonths);
        notify(
          `Đã áp dụng mức lương & BHXH mới cho ${updatedMonths.length} tháng tiếp theo (đến T12/${selectedYear}).`,
          'success'
        );
      }
    },
    [monthsForYear, employees, yearPlan, selectedYear, persistMonthRecords, notify]
  );

  const handleCopyPrevMonthAdjustments = useCallback(
    (targetMonth: number) => {
      if (targetMonth <= 1) return;
      const prevRec = monthsForYear.find((m) => m.month === targetMonth - 1);
      const currRec = monthsForYear.find((m) => m.month === targetMonth);
      if (!prevRec || !currRec || currRec.locked) return;

      const nextAdj: Record<string, EmployeeMonthAdjustment> = { ...currRec.adjustments };
      for (const emp of employees) {
        const pAdj = prevRec.adjustments[emp.id];
        if (!pAdj) continue;
        const cAdj = nextAdj[emp.id] ?? {
          employeeId: emp.id,
          bonus: '0',
          extraAllowanceTaxable: '0',
          extraAllowanceExempt: '0',
          otherDeduction: '0',
          note: '',
        };
        nextAdj[emp.id] = {
          ...cAdj,
          baseSalaryOverride: pAdj.baseSalaryOverride,
          manualBaseSalary: pAdj.manualBaseSalary,
          insuranceSalaryOverride: pAdj.insuranceSalaryOverride,
          enableInsuranceOverride: pAdj.enableInsuranceOverride,
        };
      }
      const recomputed = recomputeMonthRecord({ ...currRec, adjustments: nextAdj }, employees, yearPlan);
      void persistSingleMonth(recomputed);
      notify(`Đã sao chép mức lương & BHXH từ Tháng ${targetMonth - 1} sang Tháng ${targetMonth}.`, 'success');
    },
    [monthsForYear, employees, yearPlan, persistSingleMonth, notify]
  );

  const handleExport12MonthsExcel = useCallback(() => {
    if (!dataset?.company) return;
    if (!monthsForYear.some((m) => m.rows.length > 0)) {
      notify('Chưa có số liệu bảng lương 12 tháng để xuất Excel.', 'error');
      return;
    }
    exportPayroll12MonthsExcel({
      company: dataset.company,
      yearPlan,
      employees,
      months: monthsForYear,
      qttSummary,
    });
    notify(`Đã xuất Excel Bảng chấm công & Bảng lương chi tiết BHXH/BHYT/BHTN năm ${selectedYear}.`, 'success');
  }, [dataset?.company, monthsForYear, yearPlan, employees, qttSummary, selectedYear, notify]);

  const handleExport05KkQuarter = useCallback(
    (quarter: PayrollQuarter) => {
      if (!dataset?.company) return;
      const qSum = buildForm05KkQuarterSummary(employees, yearPlan, monthsForYear, quarter);
      exportForm05KkQuarterExcel(dataset.company, yearPlan, qSum);
      notify(`Đã xuất Excel 05/KK-TNCN & Bảng kê chi tiết HTKK Quý ${quarter}/${selectedYear}.`, 'success');
    },
    [dataset?.company, employees, yearPlan, monthsForYear, selectedYear, notify]
  );

  const handleExport05KkAllQuarters = useCallback(() => {
    if (!dataset?.company) return;
    exportForm05KkAllQuartersExcel(dataset.company, yearPlan, employees, monthsForYear);
    notify(`Đã xuất Excel 05/KK-TNCN (HTKK) cả 4 Quý năm ${selectedYear}.`, 'success');
  }, [dataset?.company, yearPlan, employees, monthsForYear, selectedYear, notify]);

  const handleExportQttExcel = useCallback(() => {
    if (!dataset?.company) return;
    exportForm05QttExcel(dataset.company, yearPlan, qttSummary);
    notify(`Đã xuất file Excel Quyết toán Thuế TNCN 05/QTT năm ${selectedYear}.`, 'success');
  }, [dataset?.company, yearPlan, qttSummary, selectedYear, notify]);

  const handleConfirmMisaExport = useCallback(() => {
    if (!dataset?.company) return;
    if (!monthsForYear.some((m) => m.rows.length > 0)) {
      notify('Chưa có số liệu bảng lương để kết xuất MISA.', 'error');
      return;
    }
    exportMisaAccountingExcel({
      company: dataset.company,
      yearPlan,
      employees,
      months: monthsForYear,
      standard: misaStandard,
      grouping: misaGrouping,
      onlyMonth: misaScope === 'SELECTED_MONTH' ? selectedMonth : undefined,
    });
    setMisaModalOpen(false);
    notify(
      `Đã xuất file Excel import MISA SME/AMIS (${misaStandard === 'TT133' ? 'Thông tư 133' : 'Thông tư 200'}).`,
      'success'
    );
  }, [
    dataset?.company,
    monthsForYear,
    yearPlan,
    employees,
    misaStandard,
    misaGrouping,
    misaScope,
    selectedMonth,
    notify,
  ]);

  const handleSaveContract = useCallback(
    async (contract: LaborContract, syncEmployeeProfile: boolean) => {
      setLaborContracts((prev) => {
        const rest = prev.filter((c) => c.id !== contract.id);
        return [...rest, contract].sort(
          (a, b) => b.effectiveDate.localeCompare(a.effectiveDate) || b.updatedAt.localeCompare(a.updatedAt)
        );
      });
      await db.saveLaborContract(contract);
      markSessionDirty();

      if (syncEmployeeProfile) {
        const emp = employees.find((e) => e.id === contract.employeeId);
        if (emp) {
          await handleSaveEmployee(
            {
              ...emp,
              position: contract.position,
              department: contract.department,
              contractType: mapContractKindToPayrollType(contract.contractKind),
              startDate: contract.effectiveDate || emp.startDate,
              baseSalary: contract.baseSalary,
              insuranceSalary: contract.insuranceSalary,
              lunchAllowance: contract.lunchAllowance,
              phoneAllowance: contract.phoneAllowance,
              uniformAllowance: contract.uniformAllowance,
              transportAllowance: contract.transportAllowance,
              positionAllowance: contract.positionAllowance,
              otherAllowance: contract.otherAllowance,
              enableInsurance: contract.enableInsurance,
              workPlace: contract.workPlace || emp.workPlace,
              updatedAt: new Date().toISOString(),
            },
            { silent: true }
          );
        }
      }
      notify(`Đã lưu Hợp đồng lao động số ${contract.contractNumber}.`, 'success');
    },
    [employees, handleSaveEmployee, markSessionDirty, notify]
  );

  const handleDeleteContract = useCallback(
    async (contractId: string) => {
      const target = laborContracts.find((c) => c.id === contractId);
      const linkedAddendaCount = laborAddenda.filter((a) => a.contractId === contractId).length;
      setLaborContracts((prev) => prev.filter((c) => c.id !== contractId));
      setLaborAddenda((prev) => prev.filter((a) => a.contractId !== contractId));
      await db.deleteLaborContract(contractId);
      markSessionDirty();
      notify(
        linkedAddendaCount > 0
          ? `Đã xóa Hợp đồng ${target?.contractNumber ?? ''} và ${linkedAddendaCount} phụ lục đính kèm.`
          : `Đã xóa Hợp đồng ${target?.contractNumber ?? ''}.`,
        'info'
      );
    },
    [laborContracts, laborAddenda, markSessionDirty, notify]
  );

  const handleSaveAddendum = useCallback(
    async (
      addendum: LaborContractAddendum,
      options: { applyToPayrollFromMonth?: number; syncEmployeeProfile?: boolean }
    ) => {
      setLaborAddenda((prev) => {
        const rest = prev.filter((a) => a.id !== addendum.id);
        return [...rest, addendum].sort(
          (a, b) => b.effectiveDate.localeCompare(a.effectiveDate) || b.updatedAt.localeCompare(a.updatedAt)
        );
      });
      await db.saveLaborContractAddendum(addendum);
      markSessionDirty();

      let nextEmployees = employees;
      const existingEmp = employees.find((e) => e.id === addendum.employeeId);

      if (options.syncEmployeeProfile && existingEmp) {
        const updatedEmp: PayrollEmployee = {
          ...existingEmp,
          position: addendum.newPosition,
          department: addendum.newDepartment,
          baseSalary: addendum.newBaseSalary,
          insuranceSalary: addendum.newInsuranceSalary,
          lunchAllowance: addendum.newLunchAllowance,
          phoneAllowance: addendum.newPhoneAllowance,
          uniformAllowance: addendum.newUniformAllowance,
          transportAllowance: addendum.newTransportAllowance,
          positionAllowance: addendum.newPositionAllowance,
          otherAllowance: addendum.newOtherAllowance,
          updatedAt: new Date().toISOString(),
        };
        nextEmployees = employees
          .map((e) => (e.id === updatedEmp.id ? updatedEmp : e))
          .sort((a, b) => a.code.localeCompare(b.code));
        setEmployees(nextEmployees);
        await db.savePayrollEmployee(updatedEmp);
      }

      const fromMonth =
        options.applyToPayrollFromMonth && options.applyToPayrollFromMonth >= 1
          ? options.applyToPayrollFromMonth
          : 0;

      if (monthsForYear.some((m) => m.rows.length > 0) && (options.syncEmployeeProfile || fromMonth >= 1)) {
        const updatedMonths: PayrollMonthRecord[] = [];
        for (const m of monthsForYear) {
          if (m.locked) continue;
          const hasEmpRow = m.rows.some((r) => r.employeeId === addendum.employeeId);
          if (!hasEmpRow) {
            if (options.syncEmployeeProfile) {
              updatedMonths.push(recomputeMonthRecord(m, nextEmployees, yearPlan));
            }
            continue;
          }

          const prevAdj = m.adjustments[addendum.employeeId] ?? {
            employeeId: addendum.employeeId,
            bonus: '0',
            extraAllowanceTaxable: '0',
            extraAllowanceExempt: '0',
            otherDeduction: '0',
            note: '',
          };

          if (fromMonth >= 1 && m.month >= fromMonth) {
            const nextMonth: PayrollMonthRecord = {
              ...m,
              adjustments: {
                ...m.adjustments,
                [addendum.employeeId]: {
                  ...prevAdj,
                  baseSalaryOverride: addendum.newBaseSalary,
                  manualBaseSalary: true,
                  insuranceSalaryOverride: addendum.newInsuranceSalary,
                },
              },
            };
            updatedMonths.push(recomputeMonthRecord(nextMonth, nextEmployees, yearPlan));
          } else if (options.syncEmployeeProfile && fromMonth > 1 && m.month < fromMonth) {
            // Preserve pre-raise salary on earlier unlocked months so a mid-year raise never overwrites prior months
            const preservedAdj: EmployeeMonthAdjustment = {
              ...prevAdj,
              baseSalaryOverride: prevAdj.manualBaseSalary
                ? prevAdj.baseSalaryOverride
                : addendum.oldBaseSalary,
              manualBaseSalary: true,
              insuranceSalaryOverride:
                prevAdj.insuranceSalaryOverride !== undefined
                  ? prevAdj.insuranceSalaryOverride
                  : addendum.oldInsuranceSalary,
            };
            const nextMonth: PayrollMonthRecord = {
              ...m,
              adjustments: {
                ...m.adjustments,
                [addendum.employeeId]: preservedAdj,
              },
            };
            updatedMonths.push(recomputeMonthRecord(nextMonth, nextEmployees, yearPlan));
          } else if (options.syncEmployeeProfile) {
            updatedMonths.push(recomputeMonthRecord(m, nextEmployees, yearPlan));
          }
        }

        if (updatedMonths.length > 0) {
          await persistMonthRecords(updatedMonths);
        }
      }

      notify(
        fromMonth >= 1
          ? `Đã lưu Phụ lục số ${addendum.addendumNumber} và áp dụng mức lương mới từ Tháng ${fromMonth}/${selectedYear}.`
          : `Đã lưu Phụ lục Hợp đồng số ${addendum.addendumNumber}.`,
        'success'
      );
    },
    [employees, monthsForYear, yearPlan, selectedYear, persistMonthRecords, markSessionDirty, notify]
  );

  const handleDeleteAddendum = useCallback(
    async (addendumId: string) => {
      const target = laborAddenda.find((a) => a.id === addendumId);
      setLaborAddenda((prev) => prev.filter((a) => a.id !== addendumId));
      await db.deleteLaborContractAddendum(addendumId);
      markSessionDirty();
      notify(`Đã xóa Phụ lục ${target?.addendumNumber ?? ''}.`, 'info');
    },
    [laborAddenda, markSessionDirty, notify]
  );

  const handleSaveSignatory = useCallback(
    async (signatory: HrCompanySignatory, companyAddress?: string) => {
      setSavedSignatory(signatory);
      await db.saveHrCompanySignatory(signatory);
      if (dataset?.company && typeof companyAddress === 'string') {
        const trimmed = companyAddress.trim();
        if (trimmed !== (dataset.company.address || '').trim()) {
          await updateCompany({
            ...dataset.company,
            address: trimmed,
          });
        }
      }
      markSessionDirty();
      notify('Đã lưu thông tin Bên A & địa chỉ trụ sở công ty.', 'success');
    },
    [dataset?.company, updateCompany, markSessionDirty, notify]
  );

  const handleSaveCustomTemplates = useCallback(
    async (next: HrCustomTemplates) => {
      setCustomTemplates(next);
      await db.saveHrCustomTemplates(next);
      markSessionDirty();
    },
    [markSessionDirty]
  );

  const actualMetric =
    yearPlan.budgetTargetMode === 'EMPLOYER_TOTAL_COST'
      ? D(annualTotals.totalEmployerCost)
      : D(annualTotals.totalGross);
  const diffBudget = actualMetric.minus(D(yearPlan.targetAnnualBudget));

  const currentMonthRecord = useMemo(
    () => monthsForYear.find((m) => m.month === selectedMonth) ?? null,
    [monthsForYear, selectedMonth]
  );

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-12 text-center text-xs text-slate-500">
        Đang tải dữ liệu Bảng lương &amp; Chấm công của doanh nghiệp...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Top Header Strip: Year Selector, Target Reconciliation KPIs & Primary Actions */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 tracking-tight">
                Bảng lương &amp; Bảng chấm công năm {selectedYear}
              </h2>
              <p className="text-xs text-slate-500">
                Đơn vị: <strong className="text-slate-700">{dataset?.company.name}</strong> ·{' '}
                <span className="num">{employees.filter((e) => e.active !== false).length}</span> nhân sự đang làm
                {employees.some((e) => e.active === false) && (
                  <>
                    {' '}
                    · <span className="num">{employees.filter((e) => e.active === false).length}</span> đã nghỉ việc (lưu trữ)
                  </>
                )}
              </p>
            </div>

            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              className="h-8 px-2.5 rounded-md border border-slate-300 bg-white text-xs font-semibold num text-slate-800"
              aria-label="Chọn năm tài chính"
            >
              {AVAILABLE_YEARS.map((y) => (
                <option key={y} value={y}>
                  Năm {y}
                </option>
              ))}
            </select>

            <span
              className={`h-7 px-2.5 rounded-md border text-[11px] font-medium inline-flex items-center whitespace-nowrap ${
                effectivePitTariff === 'TIER_5'
                  ? 'border-blue-200 bg-blue-50 text-blue-800'
                  : 'border-slate-200 bg-slate-50 text-slate-700'
              }`}
              title="Chế độ Thuế TNCN tự động áp dụng theo năm tài chính"
            >
              TNCN: {effectivePitTariff === 'TIER_5' ? '5 bậc' : '7 bậc'} · GTGC{' '}
              {formatVND(yearPlan.pitSettings.personalDeduction)} /{' '}
              {formatVND(yearPlan.pitSettings.dependentDeduction)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExport12MonthsExcel}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
              Xuất Excel 12T (BHXH chi tiết)
            </button>
            <button
              type="button"
              onClick={() => setMisaModalOpen(true)}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-blue-200 bg-blue-50 text-xs font-medium text-blue-800 hover:bg-blue-100 whitespace-nowrap"
            >
              <Database className="w-3.5 h-3.5" />
              Xuất MISA SME/AMIS
            </button>
            <button
              type="button"
              onClick={() => handleRunAutoAllocate({ forceRegenerateTimesheets: false })}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Tự động phân bổ 12 tháng
            </button>
          </div>
        </div>

        {/* 4 Compact Accounting KPI Cells */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
          <div className="px-3 py-2 rounded-md bg-slate-50 border border-slate-200/80">
            <div className="text-[11px] text-slate-500">
              Quỹ lương năm mục tiêu (
              {yearPlan.budgetTargetMode === 'EMPLOYER_TOTAL_COST' ? 'Tổng CP DN' : 'Gross'})
            </div>
            <div className="text-sm font-bold num text-slate-900 mt-0.5">
              {formatVND(yearPlan.targetAnnualBudget)} đ
            </div>
          </div>

          <div className="px-3 py-2 rounded-md bg-slate-50 border border-slate-200/80">
            <div className="text-[11px] text-slate-500">Thực tính 12 tháng &amp; Độ lệch</div>
            <div className="flex items-baseline justify-between gap-2 mt-0.5">
              <span className="text-sm font-bold num text-slate-900">{formatVND(actualMetric)} đ</span>
              <span
                className={`text-[11px] font-semibold num ${
                  diffBudget.isZero()
                    ? 'text-emerald-700'
                    : diffBudget.abs().lte(50000)
                    ? 'text-amber-700'
                    : 'text-red-700'
                }`}
              >
                {diffBudget.isZero()
                  ? 'Khớp 100%'
                  : `${diffBudget.gt(0) ? '+' : ''}${formatVND(diffBudget)} đ`}
              </span>
            </div>
          </div>

          <div className="px-3 py-2 rounded-md bg-slate-50 border border-slate-200/80">
            <div className="text-[11px] text-slate-500">Tổng Thực lĩnh (Net) 12 tháng</div>
            <div className="text-sm font-bold num text-emerald-800 mt-0.5">
              {formatVND(annualTotals.totalNet)} đ
            </div>
          </div>

          <div className="px-3 py-2 rounded-md bg-slate-50 border border-slate-200/80">
            <div className="text-[11px] text-slate-500">Tổng BHXH (NLĐ+DN) &amp; Thuế TNCN</div>
            <div className="text-xs font-semibold num text-slate-800 mt-1 flex items-center justify-between gap-2">
              <span>BH: {formatVND(D(annualTotals.totalEmpIns).plus(D(annualTotals.totalCompIns)))} đ</span>
              <span className="text-amber-800">TNCN: {formatVND(annualTotals.totalPit)} đ</span>
            </div>
          </div>
        </div>
      </div>

      {/* 6 Sub-Tabs Navigation */}
      <div className="bg-white border border-slate-200 rounded-lg p-1.5 flex flex-wrap items-center gap-1">
        {(
          [
            { id: 'budget', label: '1. Quỹ lương & Thông số', icon: SlidersHorizontal },
            {
              id: 'employees',
              label: `2. Hồ sơ nhân sự (${employees.filter((e) => e.active !== false).length})`,
              icon: Users,
            },
            { id: 'timesheet', label: '3. Bảng chấm công 12T', icon: CalendarDays },
            { id: 'payroll', label: '4. Bảng lương & Phiếu lương', icon: Wallet },
            { id: 'qtt05', label: '5. Thuế TNCN (05/KK & 05/QTT)', icon: Scale },
            {
              id: 'hr-contracts',
              label: `6. Hồ sơ & Hợp đồng LĐ (${laborContracts.length})`,
              icon: FileSignature,
              badgeCount: pendingAddendaCount,
            },
          ] as {
            id: PayrollTabId;
            label: string;
            icon: React.ComponentType<{ className?: string }>;
            badgeCount?: number;
          }[]
        ).map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${isActive ? 'text-white' : 'text-slate-400'}`} />
              <span>{tab.label}</span>
              {tab.badgeCount && tab.badgeCount > 0 ? (
                <span
                  className={`ml-0.5 px-1.5 py-0.2 rounded text-[10px] font-bold num ${
                    isActive
                      ? 'bg-amber-400 text-slate-950'
                      : 'bg-amber-100 text-amber-800 border border-amber-200'
                  }`}
                  title={`${tab.badgeCount} thay đổi mức lương chưa lập Phụ lục HĐLĐ`}
                >
                  {tab.badgeCount}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* Active Tab Content */}
      {activeTab === 'budget' && (
        <PayrollBudgetTab
          yearPlan={yearPlan}
          months={monthsForYear}
          employeeCount={employees.length}
          onChangeYearPlan={handleChangeYearPlan}
          onRunAutoAllocate={handleRunAutoAllocate}
          onToggleLockMonth={handleToggleLockMonth}
          onOpenMonthTab={(m, target) => {
            setSelectedMonth(m);
            setActiveTab(target);
          }}
        />
      )}

      {activeTab === 'employees' && (
        <PayrollEmployeesTab
          companyId={activeCompanyId}
          year={selectedYear}
          effectivePitTariff={effectivePitTariff}
          employees={employees}
          contracts={laborContracts}
          onSaveEmployee={handleSaveEmployee}
          onSaveEmployeesBulk={handleSaveEmployeesBulk}
          onDeleteEmployee={handleDeleteEmployee}
          onToggleResignEmployee={handleToggleResignEmployee}
          onLoadSampleEmployees={handleLoadSampleEmployees}
          onOpenHrContracts={(employeeId) => {
            setActiveTab('hr-contracts');
            setHrQuickTrigger({ type: 'NEW_CONTRACT', employeeId, nonce: Date.now() });
          }}
          onNotify={notify}
        />
      )}

      {activeTab === 'timesheet' && (
        <PayrollTimesheetTab
          yearPlan={yearPlan}
          months={monthsForYear}
          selectedMonth={selectedMonth}
          onSelectMonth={setSelectedMonth}
          onUpdateDayCell={handleUpdateDayCell}
          onUpdateOtHours={handleUpdateOtHours}
          onRegenerateMonth={handleRegenerateMonthTimesheet}
          onOpenPrintTimesheet={() =>
            setPrintModalState({ open: true, mode: 'TIMESHEET' })
          }
        />
      )}

      {activeTab === 'payroll' && (
        <PayrollSheetTab
          yearPlan={yearPlan}
          employees={employees}
          months={monthsForYear}
          selectedMonth={selectedMonth}
          onSelectMonth={setSelectedMonth}
          onToggleLockMonth={handleToggleLockMonth}
          onUpdateAdjustment={handleUpdateAdjustment}
          onApplySalaryForward={handleApplySalaryForward}
          onCopyPrevMonthAdjustments={handleCopyPrevMonthAdjustments}
          onOpenPrintPayroll={() =>
            setPrintModalState({ open: true, mode: 'PAYROLL' })
          }
          onOpenPrintPayslips={(employeeId) =>
            setPrintModalState({ open: true, mode: 'PAYSLIP', employeeId })
          }
          onOpenMisaExport={() => setMisaModalOpen(true)}
          onOpenSalaryAddendum={({ employeeId, month, newBaseSalary, newInsuranceSalary }) => {
            setActiveTab('hr-contracts');
            setHrQuickTrigger({
              type: 'NEW_ADDENDUM',
              employeeId,
              month,
              newBaseSalary,
              newInsuranceSalary,
              nonce: Date.now(),
            });
          }}
        />
      )}

      {activeTab === 'qtt05' && (
        <PayrollQtt05Tab
          yearPlan={yearPlan}
          employees={employees}
          months={monthsForYear}
          qttSummary={qttSummary}
          onExport05KkQuarterExcel={handleExport05KkQuarter}
          onExport05KkAllQuartersExcel={handleExport05KkAllQuarters}
          onExportQttExcel={handleExportQttExcel}
          onPrintQtt={() =>
            setPrintModalState({ open: true, mode: 'FORM_05_QTT' })
          }
        />
      )}

      {activeTab === 'hr-contracts' && dataset?.company && (
        <PayrollHrContractsTab
          company={dataset.company}
          yearPlan={yearPlan}
          employees={employees}
          months={monthsForYear}
          contracts={laborContracts}
          addenda={laborAddenda}
          signatory={effectiveSignatory}
          customTemplates={customTemplates}
          quickDraftTrigger={hrQuickTrigger}
          onSaveEmployee={handleSaveEmployee}
          onToggleResignEmployee={handleToggleResignEmployee}
          onSaveContract={handleSaveContract}
          onDeleteContract={handleDeleteContract}
          onSaveAddendum={handleSaveAddendum}
          onDeleteAddendum={handleDeleteAddendum}
          onSaveSignatory={handleSaveSignatory}
          onSaveCustomTemplates={handleSaveCustomTemplates}
          onNotify={notify}
        />
      )}

      {/* MISA SME / AMIS Excel Export Options Modal */}
      {misaModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden shadow-xl">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Kết xuất Excel import MISA SME / MISA AMIS Kế toán
                </h3>
                <p className="text-xs text-slate-500">
                  Gồm 3 sheet: Chứng từ nghiệp vụ khác (Hạch toán lương &amp; BHXH), Danh mục Nhân viên, Bảng đối chiếu cân đối.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMisaModalOpen(false)}
                className="p-1 rounded text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="space-y-1.5">
                <span className="font-medium text-slate-700 block">Chế độ kế toán đang dùng trên MISA</span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setMisaStandard('TT133')}
                    className={`p-2.5 rounded-lg border text-left transition-colors ${
                      misaStandard === 'TT133'
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-semibold">Thông tư 133 (DN nhỏ/siêu nhỏ)</div>
                    <div className={`text-[10px] mt-0.5 ${misaStandard === 'TT133' ? 'text-slate-300' : 'text-slate-500'}`}>
                      TK 6422 · 3341 · 3383/3384/3385 · 3335
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMisaStandard('TT200')}
                    className={`p-2.5 rounded-lg border text-left transition-colors ${
                      misaStandard === 'TT200'
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-semibold">Thông tư 200</div>
                    <div className={`text-[10px] mt-0.5 ${misaStandard === 'TT200' ? 'text-slate-300' : 'text-slate-500'}`}>
                      TK 6421 · 3341 · 3383/3384/3386 · 3335
                    </div>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-medium text-slate-700 block">Phạm vi kết xuất</span>
                  <select
                    value={misaScope}
                    onChange={(e) => setMisaScope(e.target.value as 'ALL_12' | 'SELECTED_MONTH')}
                    className="w-full h-8 px-2.5 rounded border border-slate-300 bg-white text-xs"
                  >
                    <option value="ALL_12">Cả năm {selectedYear} (12 tháng)</option>
                    <option value="SELECTED_MONTH">
                      Riêng Tháng {selectedMonth}/{selectedYear}
                    </option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="font-medium text-slate-700 block">Chi tiết dòng hạch toán</span>
                  <select
                    value={misaGrouping}
                    onChange={(e) => setMisaGrouping(e.target.value as MisaExportGrouping)}
                    className="w-full h-8 px-2.5 rounded border border-slate-300 bg-white text-xs"
                  >
                    <option value="MONTHLY_SUMMARY">Gộp tổng từng tháng (gọn sổ)</option>
                    <option value="BY_EMPLOYEE">Chi tiết theo từng Mã nhân viên</option>
                  </select>
                </label>
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setMisaModalOpen(false)}
                className="h-8 px-3.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                Đóng
              </button>
              <button
                type="button"
                onClick={handleConfirmMisaExport}
                className="inline-flex items-center gap-1.5 h-8 px-4 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Tải file Excel import MISA
              </button>
            </div>
          </div>
        </div>
      )}

      {/* A4 Print / PDF Modal */}
      {dataset?.company && (
        <PayrollPrintModal
          open={printModalState.open}
          onClose={() => setPrintModalState((s) => ({ ...s, open: false }))}
          initialMode={printModalState.mode}
          company={dataset.company}
          yearPlan={yearPlan}
          monthRecord={currentMonthRecord}
          qttSummary={qttSummary}
          initialEmployeeId={printModalState.employeeId}
        />
      )}
    </div>
  );
};
