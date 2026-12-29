import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  FileCog,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  UserCheck,
  UserMinus,
  X,
} from 'lucide-react';
import { CompanyProfile } from '../../types/inventory';
import {
  AddendumChangeReason,
  EmployeeDossierChecklist,
  HrCompanySignatory,
  HrCustomTemplateKind,
  HrCustomTemplates,
  LaborContract,
  LaborContractAddendum,
  LaborContractKind,
  LaborContractStatus,
  PayrollContractType,
  PayrollEmployee,
  PayrollMonthRecord,
  PayrollYearPlan,
} from '../../types/payroll';
import {
  ADDENDUM_REASON_DEFAULT_TEXT,
  ADDENDUM_REASON_LABELS,
  buildDefaultWorkingHoursText,
  computeContractExpiryDate,
  CONTRACT_KIND_LABELS,
  CONTRACT_KIND_SHORT,
  CONTRACT_STATUS_LABELS,
  countDossierCompleted,
  detectPendingSalaryChanges,
  DOSSIER_CHECKLIST_ITEMS,
  exportHrContractsExcel,
  formatDateVN,
  generateNextAddendumNumber,
  generateNextContractNumber,
  getActiveContractForEmployee,
  getContractExpiryWarning,
  getEffectiveContractTerms,
  PendingSalaryAddendumSuggestion,
} from '../../utils/hrDocuments';
import { D, formatVND } from '../../utils/decimal';
import { createId, normalizeMatchKey } from '../../utils/normalize';
import { HrDocumentPrintModal, HrPrintRequest } from './HrDocumentPrintModal';
import { HrCustomTemplateModal } from './HrCustomTemplateModal';
import { EmployeeResignModal } from './EmployeeResignModal';

export type HrQuickDraftTrigger =
  | { type: 'DOSSIER'; employeeId: string; nonce: number }
  | { type: 'NEW_CONTRACT'; employeeId: string; nonce: number }
  | {
      type: 'NEW_ADDENDUM';
      employeeId: string;
      month?: number;
      newBaseSalary?: string;
      newInsuranceSalary?: string;
      nonce: number;
    };

interface PayrollHrContractsTabProps {
  company: CompanyProfile;
  yearPlan: PayrollYearPlan;
  employees: PayrollEmployee[];
  months: PayrollMonthRecord[];
  contracts: LaborContract[];
  addenda: LaborContractAddendum[];
  signatory: HrCompanySignatory;
  customTemplates: HrCustomTemplates | null;
  quickDraftTrigger?: HrQuickDraftTrigger | null;
  onSaveEmployee: (emp: PayrollEmployee, options?: { silent?: boolean }) => Promise<void>;
  onToggleResignEmployee: (params: {
    employeeId: string;
    resign: boolean;
    resignationDate?: string;
    resignationReason?: string;
    terminateActiveContracts?: boolean;
  }) => Promise<void>;
  onSaveContract: (contract: LaborContract, syncEmployeeProfile: boolean) => Promise<void>;
  onDeleteContract: (contractId: string) => Promise<void>;
  onSaveAddendum: (
    addendum: LaborContractAddendum,
    options: { applyToPayrollFromMonth?: number; syncEmployeeProfile?: boolean }
  ) => Promise<void>;
  onDeleteAddendum: (addendumId: string) => Promise<void>;
  onSaveSignatory: (signatory: HrCompanySignatory, companyAddress?: string) => Promise<void>;
  onSaveCustomTemplates: (templates: HrCustomTemplates) => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

type HrSubView = 'dossier' | 'contracts' | 'addenda';

function moneyClean(raw: string): string {
  return raw.replace(/[^0-9]/g, '') || '0';
}

function mapContractKindToPayrollType(kind: LaborContractKind): PayrollContractType {
  if (kind === 'PROBATION') return 'PROBATION';
  if (kind === 'SEASONAL') return 'SHORT_TERM';
  return 'LONG_TERM';
}

function mapPayrollTypeToContractKind(type: PayrollContractType): LaborContractKind {
  if (type === 'PROBATION') return 'PROBATION';
  if (type === 'SHORT_TERM') return 'SEASONAL';
  return 'DEFINITE_12M';
}

export const PayrollHrContractsTab: React.FC<PayrollHrContractsTabProps> = ({
  company,
  yearPlan,
  employees,
  months,
  contracts,
  addenda,
  signatory,
  customTemplates,
  quickDraftTrigger,
  onSaveEmployee,
  onToggleResignEmployee,
  onSaveContract,
  onDeleteContract,
  onSaveAddendum,
  onDeleteAddendum,
  onSaveSignatory,
  onSaveCustomTemplates,
  onNotify,
}) => {
  const [subView, setSubView] = useState<HrSubView>('dossier');
  const [search, setSearch] = useState('');
  const [empStatusFilter, setEmpStatusFilter] = useState<'ACTIVE' | 'RESIGNED' | 'ALL'>('ACTIVE');
  const [statusFilter, setStatusFilter] = useState<'ALL' | LaborContractStatus>('ALL');

  const [editingDossier, setEditingDossier] = useState<PayrollEmployee | null>(null);
  const [resignTarget, setResignTarget] = useState<PayrollEmployee | null>(null);
  const [editingContract, setEditingContract] = useState<LaborContract | null>(null);
  const [syncContractToEmp, setSyncContractToEmp] = useState<boolean>(true);
  const [editingAddendum, setEditingAddendum] = useState<LaborContractAddendum | null>(null);
  const [applyAddendumToPayroll, setApplyAddendumToPayroll] = useState<boolean>(true);
  const [syncAddendumToEmp, setSyncAddendumToEmp] = useState<boolean>(false);
  const [signatoryModalOpen, setSignatoryModalOpen] = useState<boolean>(false);
  const [signatoryDraft, setSignatoryDraft] = useState<HrCompanySignatory>(signatory);
  const [companyAddressDraft, setCompanyAddressDraft] = useState<string>(company.address || '');
  const [templateModalState, setTemplateModalState] = useState<{
    open: boolean;
    tab: HrCustomTemplateKind;
  }>({ open: false, tab: 'CONTRACT' });
  const [printRequest, setPrintRequest] = useState<HrPrintRequest | null>(null);

  useEffect(() => {
    setSignatoryDraft(signatory);
  }, [signatory]);

  useEffect(() => {
    setCompanyAddressDraft(company.address || '');
  }, [company.address]);

  const empById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const contractById = useMemo(() => new Map(contracts.map((c) => [c.id, c])), [contracts]);

  const pendingSuggestions = useMemo(
    () =>
      detectPendingSalaryChanges({
        year: yearPlan.year,
        employees,
        contracts,
        addenda,
        months,
      }),
    [yearPlan.year, employees, contracts, addenda, months]
  );

  // Open new contract modal pre-filled for an employee
  const openNewContractForEmployee = (emp?: PayrollEmployee) => {
    const targetEmp = emp ?? employees.find((e) => e.active !== false) ?? employees[0];
    if (!targetEmp) {
      onNotify('Vui lòng thêm ít nhất 1 nhân sự trước khi lập Hợp đồng lao động.', 'error');
      return;
    }
    const kind = mapPayrollTypeToContractKind(targetEmp.contractType);
    const effDate = targetEmp.startDate || `${yearPlan.year}-01-01`;
    const expDate = computeContractExpiryDate(effDate, kind);
    const now = new Date().toISOString();
    const draft: LaborContract = {
      id: createId('hdld'),
      companyId: company.id,
      employeeId: targetEmp.id,
      contractNumber: generateNextContractNumber(targetEmp, yearPlan.year, contracts),
      contractKind: kind,
      status: 'ACTIVE',
      signedDate: effDate,
      effectiveDate: effDate,
      expiryDate: expDate,
      representativeName: signatory.representativeName,
      representativeTitle: signatory.representativeTitle || 'Giám đốc',
      workPlace: targetEmp.workPlace || signatory.defaultWorkPlace || company.address || '',
      department: targetEmp.department || 'Văn phòng',
      position: targetEmp.position || 'Nhân viên',
      jobDescription: `Thực hiện các công việc chuyên môn thuộc vị trí ${targetEmp.position || 'Nhân viên'} tại ${targetEmp.department || 'Công ty'} theo phân công của Ban Giám đốc.`,
      workingHours: buildDefaultWorkingHoursText(yearPlan.workSchedule),
      payDay: signatory.defaultPayDay || 5,
      payMethod: targetEmp.bankAccount ? 'BANK_TRANSFER' : 'CASH',
      probationSalaryPercent: kind === 'PROBATION' ? 85 : 100,
      baseSalary: targetEmp.baseSalary || '0',
      insuranceSalary: targetEmp.insuranceSalary || targetEmp.baseSalary || '0',
      lunchAllowance: targetEmp.lunchAllowance || '0',
      phoneAllowance: targetEmp.phoneAllowance || '0',
      uniformAllowance: targetEmp.uniformAllowance || '0',
      transportAllowance: targetEmp.transportAllowance || '0',
      positionAllowance: targetEmp.positionAllowance || '0',
      otherAllowance: targetEmp.otherAllowance || '0',
      enableInsurance: targetEmp.enableInsurance,
      note: '',
      createdAt: now,
      updatedAt: now,
    };
    setSyncContractToEmp(true);
    setEditingContract(draft);
  };

  // Open new addendum modal pre-filled from contract or salary-change suggestion
  const openNewAddendum = (opts?: {
    employee?: PayrollEmployee;
    contract?: LaborContract;
    suggestion?: PendingSalaryAddendumSuggestion;
    month?: number;
    newBaseSalary?: string;
    newInsuranceSalary?: string;
  }) => {
    const targetEmp = opts?.suggestion?.employee ?? opts?.employee ?? employees[0];
    if (!targetEmp) {
      onNotify('Chưa có nhân sự nào để lập Phụ lục hợp đồng.', 'error');
      return;
    }
    const targetContract =
      opts?.suggestion?.contract ?? opts?.contract ?? getActiveContractForEmployee(targetEmp.id, contracts);
    if (!targetContract) {
      onNotify(
        `Nhân sự ${targetEmp.fullName} chưa có Hợp đồng lao động gốc. Hãy lập HĐLĐ trước khi lập Phụ lục.`,
        'info'
      );
      openNewContractForEmployee(targetEmp);
      return;
    }
    const terms = getEffectiveContractTerms(targetContract, addenda);
    const todayIso = new Date().toISOString().slice(0, 10);
    const effectiveDate =
      opts?.suggestion?.effectiveDate ??
      (opts?.month
        ? `${yearPlan.year}-${String(opts.month).padStart(2, '0')}-01`
        : todayIso.startsWith(String(yearPlan.year))
        ? todayIso
        : `${yearPlan.year}-01-01`);
    const oldBase = opts?.suggestion?.oldBaseSalary ?? terms.baseSalary;
    const newBase = opts?.suggestion?.newBaseSalary ?? opts?.newBaseSalary ?? terms.baseSalary;
    const oldIns = opts?.suggestion?.oldInsuranceSalary ?? terms.insuranceSalary;
    const newIns = opts?.suggestion?.newInsuranceSalary ?? opts?.newInsuranceSalary ?? terms.insuranceSalary;
    const reasonType: AddendumChangeReason = opts?.suggestion?.reasonType ?? 'SALARY_ADJUSTMENT';
    const reasonText =
      opts?.suggestion?.reasonText ??
      (opts?.month
        ? `Điều chỉnh mức lương áp dụng từ Tháng ${opts.month}/${yearPlan.year} theo kết quả đánh giá năng lực.`
        : ADDENDUM_REASON_DEFAULT_TEXT[reasonType]);
    const now = new Date().toISOString();

    const draft: LaborContractAddendum = {
      id: createId('plhd'),
      companyId: company.id,
      employeeId: targetEmp.id,
      contractId: targetContract.id,
      contractNumberRef: targetContract.contractNumber,
      contractSignedDateRef: targetContract.signedDate,
      addendumNumber: generateNextAddendumNumber(targetContract, addenda),
      signedDate: effectiveDate,
      effectiveDate,
      reasonType,
      reasonText,
      oldPosition: terms.position,
      oldDepartment: terms.department,
      oldBaseSalary: oldBase,
      oldInsuranceSalary: oldIns,
      oldLunchAllowance: terms.lunchAllowance,
      oldPhoneAllowance: terms.phoneAllowance,
      oldUniformAllowance: terms.uniformAllowance,
      oldTransportAllowance: terms.transportAllowance,
      oldPositionAllowance: terms.positionAllowance,
      oldOtherAllowance: terms.otherAllowance,
      newPosition: targetEmp.position || terms.position,
      newDepartment: targetEmp.department || terms.department,
      newBaseSalary: newBase,
      newInsuranceSalary: newIns,
      newLunchAllowance: terms.lunchAllowance,
      newPhoneAllowance: terms.phoneAllowance,
      newUniformAllowance: terms.uniformAllowance,
      newTransportAllowance: terms.transportAllowance,
      newPositionAllowance: terms.positionAllowance,
      newOtherAllowance: terms.otherAllowance,
      representativeName: signatory.representativeName || targetContract.representativeName,
      representativeTitle: signatory.representativeTitle || targetContract.representativeTitle || 'Giám đốc',
      otherTerms: '',
      appliedToPayroll: Boolean(opts?.suggestion?.source === 'MONTHLY_PAYROLL'),
      createdAt: now,
      updatedAt: now,
    };
    setApplyAddendumToPayroll(true);
    setSyncAddendumToEmp(false);
    setEditingAddendum(draft);
  };

  // Handle quick cross-tab trigger from Tab 2 (Hồ sơ nhân sự) or Tab 4 (Bảng lương)
  useEffect(() => {
    if (!quickDraftTrigger) return;
    const emp = empById.get(quickDraftTrigger.employeeId);
    if (!emp) return;
    if (quickDraftTrigger.type === 'DOSSIER') {
      setSubView('dossier');
      setEditingDossier({ ...emp });
    } else if (quickDraftTrigger.type === 'NEW_CONTRACT') {
      setSubView('contracts');
      openNewContractForEmployee(emp);
    } else if (quickDraftTrigger.type === 'NEW_ADDENDUM') {
      setSubView('addenda');
      openNewAddendum({
        employee: emp,
        month: quickDraftTrigger.month,
        newBaseSalary: quickDraftTrigger.newBaseSalary,
        newInsuranceSalary: quickDraftTrigger.newInsuranceSalary,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickDraftTrigger?.nonce]);

  // Summary metrics (chỉ theo dõi nhân sự đang làm việc; nhân sự đã nghỉ việc được tách sang kho lưu trữ lâu dài)
  const stats = useMemo(() => {
    let activeEmployeesCount = 0;
    let resignedEmployeesCount = 0;
    let activeContractsCount = 0;
    let expiringOrExpiredCount = 0;
    let noContractCount = 0;
    let completeDossierCount = 0;
    for (const emp of employees) {
      if (emp.active === false) {
        resignedEmployeesCount++;
        continue;
      }
      activeEmployeesCount++;
      if (countDossierCompleted(emp.dossierChecklist) === DOSSIER_CHECKLIST_ITEMS.length) {
        completeDossierCount++;
      }
      const c = getActiveContractForEmployee(emp.id, contracts);
      const warn = getContractExpiryWarning(c);
      if (warn.kind === 'NONE') {
        noContractCount++;
      } else if (warn.kind === 'EXPIRING_SOON' || warn.kind === 'EXPIRED') {
        expiringOrExpiredCount++;
        if (c?.status === 'ACTIVE') activeContractsCount++;
      } else {
        activeContractsCount++;
      }
    }
    return {
      activeEmployeesCount,
      resignedEmployeesCount,
      activeContractsCount,
      expiringOrExpiredCount,
      noContractCount,
      completeDossierCount,
    };
  }, [employees, contracts]);

  const searchKey = normalizeMatchKey(search);

  const filteredEmployees = useMemo(() => {
    return employees.filter((e) => {
      if (empStatusFilter === 'ACTIVE' && e.active === false) return false;
      if (empStatusFilter === 'RESIGNED' && e.active !== false) return false;
      if (!searchKey) return true;
      return normalizeMatchKey(
        `${e.code} ${e.fullName} ${e.position} ${e.department} ${e.cccd} ${e.phone || ''} ${e.socialInsuranceNo || ''}`
      ).includes(searchKey);
    });
  }, [employees, empStatusFilter, searchKey]);

  const filteredContracts = useMemo(() => {
    return contracts.filter((c) => {
      if (statusFilter !== 'ALL' && c.status !== statusFilter) return false;
      if (!searchKey) return true;
      const emp = empById.get(c.employeeId);
      return normalizeMatchKey(
        `${c.contractNumber} ${c.position} ${c.department} ${emp?.code || ''} ${emp?.fullName || ''}`
      ).includes(searchKey);
    });
  }, [contracts, statusFilter, searchKey, empById]);

  const filteredAddenda = useMemo(() => {
    if (!searchKey) return addenda;
    return addenda.filter((a) => {
      const emp = empById.get(a.employeeId);
      return normalizeMatchKey(
        `${a.addendumNumber} ${a.contractNumberRef} ${a.reasonText} ${emp?.code || ''} ${emp?.fullName || ''}`
      ).includes(searchKey);
    });
  }, [addenda, searchKey, empById]);

  // Handlers
  const handleSubmitDossier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDossier) return;
    if (!editingDossier.fullName.trim()) {
      onNotify('Vui lòng nhập Họ và tên nhân sự.', 'error');
      return;
    }
    await onSaveEmployee({
      ...editingDossier,
      fullName: editingDossier.fullName.trim(),
      updatedAt: new Date().toISOString(),
    });
    setEditingDossier(null);
  };

  const handleSubmitContract = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingContract) return;
    if (!editingContract.contractNumber.trim()) {
      onNotify('Vui lòng nhập Số Hợp đồng lao động.', 'error');
      return;
    }
    if (!editingContract.employeeId) {
      onNotify('Vui lòng chọn nhân sự ký hợp đồng.', 'error');
      return;
    }
    const saved: LaborContract = {
      ...editingContract,
      contractNumber: editingContract.contractNumber.trim(),
      updatedAt: new Date().toISOString(),
    };
    await onSaveContract(saved, syncContractToEmp);
    setEditingContract(null);
  };

  const handleSubmitAddendum = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAddendum) return;
    if (!editingAddendum.addendumNumber.trim()) {
      onNotify('Vui lòng nhập Số Phụ lục hợp đồng.', 'error');
      return;
    }
    if (!editingAddendum.contractId) {
      onNotify('Vui lòng chọn Hợp đồng lao động gốc.', 'error');
      return;
    }
    const effParts = (editingAddendum.effectiveDate || '').split('-');
    const effYear = Number(effParts[0]);
    const effMonth = Number(effParts[1]);
    const canApplyMonth =
      applyAddendumToPayroll && effYear === yearPlan.year && effMonth >= 1 && effMonth <= 12
        ? effMonth
        : undefined;

    const saved: LaborContractAddendum = {
      ...editingAddendum,
      addendumNumber: editingAddendum.addendumNumber.trim(),
      appliedToPayroll: Boolean(canApplyMonth) || editingAddendum.appliedToPayroll,
      updatedAt: new Date().toISOString(),
    };
    await onSaveAddendum(saved, {
      applyToPayrollFromMonth: canApplyMonth,
      syncEmployeeProfile: syncAddendumToEmp,
    });
    setEditingAddendum(null);
  };

  const handleSubmitSignatory = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedAddr = companyAddressDraft.trim();
    const nextWorkPlace = signatoryDraft.defaultWorkPlace.trim() || trimmedAddr;
    await onSaveSignatory(
      {
        ...signatoryDraft,
        companyId: company.id,
        defaultWorkPlace: nextWorkPlace,
        updatedAt: new Date().toISOString(),
      },
      trimmedAddr
    );
    setSignatoryModalOpen(false);
  };

  const handleExportExcel = () => {
    exportHrContractsExcel({ company, employees, contracts, addenda });
    onNotify('Đã xuất Excel Hồ sơ nhân sự, Danh sách HĐLĐ & Lịch sử Phụ lục lương.', 'success');
  };

  const toggleChecklist = (key: keyof EmployeeDossierChecklist) => {
    if (!editingDossier) return;
    const prev = editingDossier.dossierChecklist ?? {};
    setEditingDossier({
      ...editingDossier,
      dossierChecklist: { ...prev, [key]: !prev[key] },
    });
  };

  const handleSelectEmployeeInContractModal = (empId: string) => {
    if (!editingContract) return;
    const emp = empById.get(empId);
    if (!emp) return;
    const kind = mapPayrollTypeToContractKind(emp.contractType);
    const effDate = emp.startDate || editingContract.effectiveDate || `${yearPlan.year}-01-01`;
    setEditingContract({
      ...editingContract,
      employeeId: emp.id,
      contractNumber: generateNextContractNumber(emp, yearPlan.year, contracts),
      contractKind: kind,
      effectiveDate: effDate,
      signedDate: effDate,
      expiryDate: computeContractExpiryDate(effDate, kind),
      department: emp.department || 'Văn phòng',
      position: emp.position || 'Nhân viên',
      workPlace: emp.workPlace || signatory.defaultWorkPlace || company.address || '',
      payMethod: emp.bankAccount ? 'BANK_TRANSFER' : 'CASH',
      baseSalary: emp.baseSalary || '0',
      insuranceSalary: emp.insuranceSalary || emp.baseSalary || '0',
      lunchAllowance: emp.lunchAllowance || '0',
      phoneAllowance: emp.phoneAllowance || '0',
      uniformAllowance: emp.uniformAllowance || '0',
      transportAllowance: emp.transportAllowance || '0',
      positionAllowance: emp.positionAllowance || '0',
      otherAllowance: emp.otherAllowance || '0',
      enableInsurance: emp.enableInsurance,
    });
  };

  const handleSelectContractInAddendumModal = (contractId: string) => {
    if (!editingAddendum) return;
    const c = contractById.get(contractId);
    if (!c) return;
    const emp = empById.get(c.employeeId);
    const terms = getEffectiveContractTerms(c, addenda);
    setEditingAddendum({
      ...editingAddendum,
      employeeId: c.employeeId,
      contractId: c.id,
      contractNumberRef: c.contractNumber,
      contractSignedDateRef: c.signedDate,
      addendumNumber: generateNextAddendumNumber(c, addenda),
      oldPosition: terms.position,
      oldDepartment: terms.department,
      oldBaseSalary: terms.baseSalary,
      oldInsuranceSalary: terms.insuranceSalary,
      oldLunchAllowance: terms.lunchAllowance,
      oldPhoneAllowance: terms.phoneAllowance,
      oldUniformAllowance: terms.uniformAllowance,
      oldTransportAllowance: terms.transportAllowance,
      oldPositionAllowance: terms.positionAllowance,
      oldOtherAllowance: terms.otherAllowance,
      newPosition: emp?.position || terms.position,
      newDepartment: emp?.department || terms.department,
      newBaseSalary: emp?.baseSalary || terms.baseSalary,
      newInsuranceSalary: emp?.insuranceSalary || terms.insuranceSalary,
      newLunchAllowance: terms.lunchAllowance,
      newPhoneAllowance: terms.phoneAllowance,
      newUniformAllowance: terms.uniformAllowance,
      newTransportAllowance: terms.transportAllowance,
      newPositionAllowance: terms.positionAllowance,
      newOtherAllowance: terms.otherAllowance,
    });
  };

  return (
    <div className="space-y-3.5">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500">Hồ sơ đang theo dõi</div>
          <div className="mt-0.5 flex items-baseline justify-between gap-2">
            <span className="text-base font-bold num text-slate-900">{stats.activeEmployeesCount}</span>
            <span className="text-[11px] text-slate-500 num">
              Đủ 7/7: <strong className="text-emerald-700">{stats.completeDossierCount}</strong>
              {stats.resignedEmployeesCount > 0 && (
                <> · Lưu trữ: <strong className="text-slate-700">{stats.resignedEmployeesCount}</strong></>
              )}
            </span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500">Hợp đồng đang hiệu lực</div>
          <div className="mt-0.5 flex items-baseline justify-between gap-2">
            <span className="text-base font-bold num text-emerald-700">{stats.activeContractsCount}</span>
            <span className="text-[11px] text-slate-500 num">
              Chưa có HĐ: <strong className={stats.noContractCount > 0 ? 'text-amber-700' : 'text-slate-700'}>{stats.noContractCount}</strong>
            </span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500">HĐ sắp hết hạn / Quá hạn</div>
          <div className="mt-0.5 flex items-baseline justify-between gap-2">
            <span
              className={`text-base font-bold num ${
                stats.expiringOrExpiredCount > 0 ? 'text-red-700' : 'text-slate-900'
              }`}
            >
              {stats.expiringOrExpiredCount}
            </span>
            <span className="text-[11px] text-slate-500">Cảnh báo trước 30 ngày</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500">Phụ lục điều chỉnh lương</div>
          <div className="mt-0.5 flex items-baseline justify-between gap-2">
            <span className="text-base font-bold num text-blue-800">{addenda.length}</span>
            <span className="text-[11px] num">
              {pendingSuggestions.length > 0 ? (
                <strong className="text-amber-700">{pendingSuggestions.length} thay đổi chờ lập PL</strong>
              ) : (
                <span className="text-emerald-700">Đã khớp lương</span>
              )}
            </span>
          </div>
        </div>
      </div>

      {/* Smart Alert Strip: Pending Salary Changes Detected from Payroll or Employee Profile */}
      {pendingSuggestions.length > 0 && (
        <div className="bg-amber-50/90 border border-amber-200 rounded-xl p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-950">
              <Sparkles className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                Phát hiện <strong className="num">{pendingSuggestions.length}</strong> thay đổi mức lương / BHXH chưa lập
                Phụ lục Hợp đồng lao động
              </span>
            </div>
            <span className="text-[11px] text-amber-800">
              Tự động đối chiếu giữa HĐLĐ hiện hành và Bảng lương năm {yearPlan.year}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {pendingSuggestions.map((s) => (
              <div
                key={s.key}
                className="bg-white border border-amber-200/80 rounded-lg px-3 py-2 flex items-center justify-between gap-2.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 truncate">
                    {s.employee.code} — {s.employee.fullName}
                    <span className="ml-1.5 text-[11px] font-normal text-slate-500">
                      (HĐ {s.contract.contractNumber} · Hiệu lực {formatDateVN(s.effectiveDate)})
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 num mt-0.5 flex flex-wrap gap-x-3">
                    {!D(s.oldBaseSalary).eq(D(s.newBaseSalary)) && (
                      <span>
                        Lương CB: {formatVND(s.oldBaseSalary)} →{' '}
                        <strong className="text-blue-700">{formatVND(s.newBaseSalary)}</strong>
                      </span>
                    )}
                    {!D(s.oldInsuranceSalary).eq(D(s.newInsuranceSalary)) && (
                      <span>
                        BHXH: {formatVND(s.oldInsuranceSalary)} →{' '}
                        <strong className="text-emerald-700">{formatVND(s.newInsuranceSalary)}</strong>
                      </span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => openNewAddendum({ suggestion: s })}
                  className="shrink-0 inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-slate-900 text-white text-[11px] font-medium hover:bg-slate-800 whitespace-nowrap"
                >
                  <FilePlus2 className="w-3 h-3" />
                  Lập Phụ lục
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main Card: Sub-tabs + Toolbar + Content */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/60">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'dossier', label: `Hồ sơ nhân sự (${stats.activeEmployeesCount})`, icon: UserCheck },
                { id: 'contracts', label: `Hợp đồng lao động (${contracts.length})`, icon: FileCheck2 },
                { id: 'addenda', label: `Phụ lục điều chỉnh lương (${addenda.length})`, icon: FileText },
              ] as { id: HrSubView; label: string; icon: React.ComponentType<{ className?: string }> }[]
            ).map((t) => {
              const Icon = t.icon;
              const active = subView === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSubView(t.id)}
                  className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className={`w-3.5 h-3.5 ${active ? 'text-white' : 'text-slate-400'}`} />
                  {t.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setCompanyAddressDraft(company.address || '');
                setSignatoryModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              title="Cấu hình Địa chỉ trụ sở & Người đại diện pháp luật (Bên A) ký Hợp đồng & Phụ lục"
            >
              <Building2 className="w-3.5 h-3.5 text-slate-500" />
              Bên A &amp; Địa chỉ
            </button>
            <button
              type="button"
              onClick={() =>
                setTemplateModalState({
                  open: true,
                  tab: subView === 'addenda' ? 'ADDENDUM' : 'CONTRACT',
                })
              }
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-md border text-xs font-medium whitespace-nowrap ${
                customTemplates?.contractTemplate?.enabled ||
                customTemplates?.addendumTemplate?.enabled
                  ? 'border-blue-300 bg-blue-50 text-blue-800 hover:bg-blue-100'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
              title="Nhập form Hợp đồng lao động / Phụ lục riêng của Công ty (.docx / .html / .txt)"
            >
              <FileCog className="w-3.5 h-3.5" />
              Mẫu HĐ riêng
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
              Xuất Excel HĐ &amp; Phụ lục
            </button>
            {subView === 'addenda' ? (
              <button
                type="button"
                onClick={() => openNewAddendum()}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Lập Phụ lục điều chỉnh
              </button>
            ) : (
              <button
                type="button"
                onClick={() => openNewContractForEmployee()}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Lập Hợp đồng LĐ
              </button>
            )}
          </div>
        </div>

        {/* Search & Filter Row */}
        <div className="px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
            {subView === 'dossier' && (
              <div className="inline-flex rounded-md border border-slate-200 bg-slate-50/70 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setEmpStatusFilter('ACTIVE')}
                  className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                    empStatusFilter === 'ACTIVE'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Đang theo dõi ({stats.activeEmployeesCount})
                </button>
                <button
                  type="button"
                  onClick={() => setEmpStatusFilter('RESIGNED')}
                  className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap inline-flex items-center gap-1 ${
                    empStatusFilter === 'RESIGNED'
                      ? 'bg-amber-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Archive className="w-3 h-3" />
                  Đã nghỉ · Lưu trữ ({stats.resignedEmployeesCount})
                </button>
                <button
                  type="button"
                  onClick={() => setEmpStatusFilter('ALL')}
                  className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                    empStatusFilter === 'ALL'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Tất cả ({employees.length})
                </button>
              </div>
            )}

            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm tên nhân sự, mã NV, số HĐ, CCCD, chức danh..."
                className="w-full h-7 pl-8 pr-2.5 rounded-md border border-slate-200 bg-white text-xs focus:outline-none focus:border-blue-600"
              />
            </div>
          </div>

          {subView === 'contracts' && (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-500">Trạng thái:</span>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'ALL' | LaborContractStatus)}
                className="h-7 px-2 rounded-md border border-slate-200 bg-white text-xs text-slate-700"
              >
                <option value="ALL">Tất cả</option>
                <option value="ACTIVE">Đang hiệu lực</option>
                <option value="EXPIRED">Đã hết hạn</option>
                <option value="TERMINATED">Đã thanh lý</option>
                <option value="DRAFT">Bản nháp</option>
              </select>
            </div>
          )}

          <div className="text-[11px] text-slate-500">
            Người đại diện ký:{' '}
            <strong className="text-slate-700">
              {signatory.representativeName || 'Chưa cấu hình (bấm Bên A & Địa chỉ)'}
            </strong>
          </div>
        </div>

        {/* SUB-VIEW 1: HỒ SƠ NHÂN SỰ CHI TIẾT */}
        {subView === 'dossier' && (
          <div className="overflow-x-auto">
            {filteredEmployees.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500">
                {empStatusFilter === 'RESIGNED'
                  ? 'Chưa có nhân sự nào ở trạng thái Đã nghỉ việc (Lưu trữ lâu dài).'
                  : 'Chưa có nhân sự nào phù hợp. Hãy thêm nhân sự tại tab 2. Hồ sơ nhân sự hoặc đổi bộ lọc.'}
              </div>
            ) : (
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-[11px]">
                    <th className="px-3 py-2.5 text-left font-semibold">Mã / Họ và tên</th>
                    <th className="px-2.5 py-2.5 text-left font-semibold">CCCD / BHXH / SĐT</th>
                    <th className="px-2.5 py-2.5 text-left font-semibold">Chức danh / Bộ phận</th>
                    <th className="px-2.5 py-2.5 text-left font-semibold">Hợp đồng hiện hành</th>
                    <th className="px-2.5 py-2.5 text-center font-semibold">Hồ sơ giấy tờ</th>
                    <th className="px-2.5 py-2.5 text-right font-semibold">Lương CB / BHXH</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80">
                  {filteredEmployees.map((emp) => {
                    const isResigned = emp.active === false;
                    const activeContract = getActiveContractForEmployee(emp.id, contracts);
                    const warn = getContractExpiryWarning(activeContract);
                    const completedDocs = countDossierCompleted(emp.dossierChecklist);
                    const empContractsCount = contracts.filter((c) => c.employeeId === emp.id).length;
                    const empAddendaCount = addenda.filter((a) => a.employeeId === emp.id).length;

                    return (
                      <tr
                        key={emp.id}
                        className={isResigned ? 'bg-slate-50/85 text-slate-600' : 'hover:bg-slate-50/70'}
                      >
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-slate-900">{emp.fullName}</span>
                            {isResigned && (
                              <span
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-700 text-[10px] font-semibold"
                                title={emp.resignationReason || 'Đã nghỉ việc — lưu trữ lâu dài'}
                              >
                                Đã nghỉ
                                {emp.resignationDate || emp.endDate
                                  ? ` · ${formatDateVN(emp.resignationDate || emp.endDate)}`
                                  : ''}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 num">
                            {emp.code} · {emp.gender === 'NU' ? 'Nữ' : 'Nam'}
                            {emp.birthDate ? ` · ${formatDateVN(emp.birthDate)}` : ''}
                          </div>
                        </td>

                        <td className="px-2.5 py-2.5 text-[11px] text-slate-600 space-y-0.5 num">
                          <div>CCCD: {emp.cccd || <span className="text-amber-600">Thiếu</span>}</div>
                          <div>
                            BHXH: {emp.socialInsuranceNo || '—'} · SĐT: {emp.phone || '—'}
                          </div>
                        </td>

                        <td className="px-2.5 py-2.5">
                          <div className="font-medium text-slate-800">{emp.position}</div>
                          <div className="text-[11px] text-slate-500">{emp.department}</div>
                        </td>

                        <td className="px-2.5 py-2.5">
                          {isResigned ? (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-[11px] font-medium text-slate-600">
                                <Archive className="w-3 h-3" />
                                Lưu trữ · Ngừng theo dõi
                              </span>
                              <div className="text-[11px] text-slate-500 num">
                                {empContractsCount} HĐLĐ · {empAddendaCount} Phụ lục
                                {emp.resignationReason ? ` · ${emp.resignationReason}` : ''}
                              </div>
                            </div>
                          ) : activeContract ? (
                            <div className="space-y-0.5">
                              <div className="font-semibold text-slate-900 num">
                                {activeContract.contractNumber}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                <span className="text-slate-600">
                                  {CONTRACT_KIND_SHORT[activeContract.contractKind]}
                                </span>
                                <span
                                  className={`px-1.5 py-0.5 rounded font-medium ${
                                    warn.kind === 'EXPIRED'
                                      ? 'bg-red-50 text-red-700 border border-red-200'
                                      : warn.kind === 'EXPIRING_SOON'
                                      ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                      : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  }`}
                                >
                                  {warn.label}
                                </span>
                                {empAddendaCount > 0 && (
                                  <span className="text-blue-700 font-medium">· {empAddendaCount} PL</span>
                                )}
                              </div>
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-[11px] font-medium text-amber-800">
                              <AlertTriangle className="w-3 h-3" />
                              Chưa có HĐLĐ
                            </span>
                          )}
                        </td>

                        <td className="px-2.5 py-2.5 text-center">
                          <button
                            type="button"
                            onClick={() => setEditingDossier({ ...emp })}
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-semibold num transition-colors ${
                              completedDocs === DOSSIER_CHECKLIST_ITEMS.length
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
                                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                            }`}
                            title="Cập nhật hồ sơ chi tiết & tích giấy tờ đã nộp"
                          >
                            <ClipboardCheck className="w-3 h-3" />
                            {completedDocs}/{DOSSIER_CHECKLIST_ITEMS.length}
                          </button>
                        </td>

                        <td className="px-2.5 py-2.5 text-right num">
                          <div className="font-semibold text-slate-900">{formatVND(emp.baseSalary)}</div>
                          <div className="text-[11px] text-slate-500">
                            BH: {emp.enableInsurance ? formatVND(emp.insuranceSalary || emp.baseSalary) : 'Không'}
                          </div>
                        </td>

                        <td className="px-3 py-2.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => setEditingDossier({ ...emp })}
                              className="h-7 px-2 rounded border border-slate-200 bg-white text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                            >
                              Hồ sơ
                            </button>
                            {!isResigned && (
                              <button
                                type="button"
                                onClick={() => openNewContractForEmployee(emp)}
                                className="h-7 px-2 rounded border border-blue-200 bg-blue-50 text-[11px] font-medium text-blue-800 hover:bg-blue-100 whitespace-nowrap"
                              >
                                + HĐLĐ
                              </button>
                            )}
                            {!isResigned && activeContract && (
                              <button
                                type="button"
                                onClick={() => openNewAddendum({ employee: emp, contract: activeContract })}
                                className="h-7 px-2 rounded border border-emerald-200 bg-emerald-50 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
                              >
                                + Phụ lục
                              </button>
                            )}
                            {isResigned ? (
                              <button
                                type="button"
                                onClick={() =>
                                  void onToggleResignEmployee({ employeeId: emp.id, resign: false })
                                }
                                title="Khôi phục trạng thái Đang làm việc & theo dõi lại hồ sơ"
                                className="inline-flex items-center gap-1 h-7 px-2 rounded border border-emerald-200 bg-emerald-50 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
                              >
                                <RotateCcw className="w-3 h-3" />
                                Khôi phục
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setResignTarget(emp)}
                                title="Chuyển trạng thái Đã nghỉ việc (lưu trữ lâu dài, ngừng theo dõi hồ sơ)"
                                className="p-1.5 rounded border border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
                              >
                                <UserMinus className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setPrintRequest({ kind: 'DOSSIER', employee: emp })}
                              title="Xem / In PDF & Word Phiếu Hồ sơ nhân sự"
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
              </table>
            )}
          </div>
        )}

        {/* SUB-VIEW 2: DANH SÁCH HỢP ĐỒNG LAO ĐỘNG */}
        {subView === 'contracts' && (
          <div className="overflow-x-auto">
            {filteredContracts.length === 0 ? (
              <div className="p-10 text-center space-y-2.5">
                <div className="text-sm font-semibold text-slate-900">Chưa có Hợp đồng lao động nào</div>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Bấm <strong>+ Lập Hợp đồng LĐ</strong> để tự động điền thông tin từ Hồ sơ nhân sự, lưu lịch sử hợp
                  đồng và xuất bản in PDF A4 / Word (.doc) chuẩn Bộ luật Lao động 2019.
                </p>
                <button
                  type="button"
                  onClick={() => openNewContractForEmployee()}
                  className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Lập Hợp đồng đầu tiên
                </button>
              </div>
            ) : (
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-[11px]">
                    <th className="px-3 py-2.5 text-left font-semibold">Số HĐLĐ / Ngày ký</th>
                    <th className="px-2.5 py-2.5 text-left font-semibold">Người lao động</th>
                    <th className="px-2.5 py-2.5 text-left font-semibold">Loại HĐ &amp; Thời hạn</th>
                    <th className="px-2.5 py-2.5 text-left font-semibold">Chức danh</th>
                    <th className="px-2.5 py-2.5 text-right font-semibold">Lương CB / BHXH</th>
                    <th className="px-2.5 py-2.5 text-center font-semibold">Trạng thái</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80">
                  {filteredContracts.map((c) => {
                    const emp = empById.get(c.employeeId);
                    const terms = getEffectiveContractTerms(c, addenda);
                    const warn = getContractExpiryWarning(c);
                    const hasAddendum = terms.addendumCount > 0;

                    return (
                      <tr key={c.id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-slate-900 num">{c.contractNumber}</div>
                          <div className="text-[11px] text-slate-500 num">Ký: {formatDateVN(c.signedDate)}</div>
                        </td>

                        <td className="px-2.5 py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-slate-900">
                              {emp?.fullName || 'Nhân sự đã xóa'}
                            </span>
                            {emp?.active === false && (
                              <span className="px-1.5 py-0.2 rounded bg-slate-200 text-slate-700 text-[10px] font-medium">
                                Đã nghỉ
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 num">{emp?.code || '—'}</div>
                        </td>

                        <td className="px-2.5 py-2.5">
                          <div className="font-medium text-slate-800">{CONTRACT_KIND_SHORT[c.contractKind]}</div>
                          <div className="text-[11px] text-slate-500 num">
                            {formatDateVN(c.effectiveDate)} →{' '}
                            {c.expiryDate ? formatDateVN(c.expiryDate) : 'Không XĐTH'}
                          </div>
                        </td>

                        <td className="px-2.5 py-2.5">
                          <div className="text-slate-800">{terms.position}</div>
                          <div className="text-[11px] text-slate-500">{terms.department}</div>
                        </td>

                        <td className="px-2.5 py-2.5 text-right num">
                          <div className="font-semibold text-slate-900">
                            {formatVND(terms.baseSalary)}
                            {hasAddendum && (
                              <span
                                className="ml-1 text-[10px] font-medium text-blue-700"
                                title={`Đã điều chỉnh qua ${terms.addendumCount} Phụ lục (HĐ gốc: ${formatVND(c.baseSalary)})`}
                              >
                                ({terms.addendumCount} PL)
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            BH: {c.enableInsurance ? formatVND(terms.insuranceSalary || terms.baseSalary) : 'Không'}
                          </div>
                        </td>

                        <td className="px-2.5 py-2.5 text-center">
                          <span
                            className={`inline-block px-2 py-0.5 rounded text-[11px] font-semibold border ${
                              c.status === 'ACTIVE' && warn.kind === 'OK'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : c.status === 'ACTIVE' && warn.kind === 'EXPIRING_SOON'
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : c.status === 'DRAFT'
                                ? 'bg-slate-100 text-slate-700 border-slate-200'
                                : 'bg-red-50 text-red-700 border-red-200'
                            }`}
                          >
                            {c.status === 'ACTIVE' && warn.kind !== 'OK'
                              ? warn.label
                              : CONTRACT_STATUS_LABELS[c.status]}
                          </span>
                        </td>

                        <td className="px-3 py-2.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1">
                            {emp && (
                              <button
                                type="button"
                                onClick={() => setPrintRequest({ kind: 'CONTRACT', employee: emp, contract: c })}
                                className="inline-flex items-center gap-1 h-7 px-2 rounded border border-slate-200 bg-white text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                                title="Xem, In PDF A4 hoặc tải Word (.doc)"
                              >
                                <Printer className="w-3 h-3" />
                                In / Word
                              </button>
                            )}
                            {emp && (
                              <button
                                type="button"
                                onClick={() => openNewAddendum({ employee: emp, contract: c })}
                                className="h-7 px-2 rounded border border-emerald-200 bg-emerald-50 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
                                title="Lập Phụ lục điều chỉnh mức lương / phụ cấp cho HĐ này"
                              >
                                + Phụ lục
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setSyncContractToEmp(false);
                                setEditingContract({ ...c });
                              }}
                              className="p-1.5 rounded border border-slate-200 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                              title="Sửa hợp đồng"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void onDeleteContract(c.id)}
                              className="p-1.5 rounded text-slate-400 hover:bg-red-50 hover:text-red-600"
                              title="Xóa hợp đồng"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* SUB-VIEW 3: PHỤ LỤC HỢP ĐỒNG ĐIỀU CHỈNH LƯƠNG */}
        {subView === 'addenda' && (
          <div className="overflow-x-auto">
            {filteredAddenda.length === 0 ? (
              <div className="p-10 text-center space-y-2.5">
                <div className="text-sm font-semibold text-slate-900">Chưa có Phụ lục Hợp đồng nào</div>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Khi nhân sự tăng lương, đổi mức đóng BHXH, đổi phụ cấp hoặc thăng chức, bấm{' '}
                  <strong>+ Lập Phụ lục điều chỉnh</strong> để tạo Phụ lục HĐLĐ chuẩn pháp lý và tự động đồng bộ vào
                  Bảng lương các tháng tiếp theo.
                </p>
                <button
                  type="button"
                  onClick={() => openNewAddendum()}
                  className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Lập Phụ lục điều chỉnh lương
                </button>
              </div>
            ) : (
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-[11px]">
                    <th className="px-3 py-2.5 text-left font-semibold">Số Phụ lục / HĐ gốc</th>
                    <th className="px-2.5 py-2.5 text-left font-semibold">Người lao động</th>
                    <th className="px-2.5 py-2.5 text-center font-semibold">Ngày hiệu lực</th>
                    <th className="px-2.5 py-2.5 text-right font-semibold">Lương CB (Cũ → Mới)</th>
                    <th className="px-2.5 py-2.5 text-right font-semibold">Lương BHXH (Cũ → Mới)</th>
                    <th className="px-2.5 py-2.5 text-left font-semibold">Lý do</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80">
                  {filteredAddenda.map((a) => {
                    const emp = empById.get(a.employeeId);
                    const baseContract = contractById.get(a.contractId);
                    const diffBase = D(a.newBaseSalary || '0').minus(D(a.oldBaseSalary || '0'));
                    const diffIns = D(a.newInsuranceSalary || '0').minus(D(a.oldInsuranceSalary || '0'));

                    return (
                      <tr key={a.id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-slate-900 num">{a.addendumNumber}</div>
                          <div className="text-[11px] text-slate-500 num">HĐ gốc: {a.contractNumberRef}</div>
                        </td>

                        <td className="px-2.5 py-2.5">
                          <div className="font-semibold text-slate-900">{emp?.fullName || 'Nhân sự đã xóa'}</div>
                          <div className="text-[11px] text-slate-500">
                            {emp?.code || '—'} · {a.newPosition}
                          </div>
                        </td>

                        <td className="px-2.5 py-2.5 text-center num">
                          <div className="font-semibold text-slate-900">{formatDateVN(a.effectiveDate)}</div>
                          {a.appliedToPayroll && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] text-emerald-700 font-medium">
                              <CheckCircle2 className="w-2.5 h-2.5" />
                              Đã áp Bảng lương
                            </span>
                          )}
                        </td>

                        <td className="px-2.5 py-2.5 text-right num">
                          <div className="text-[11px] text-slate-500 line-through">
                            {formatVND(a.oldBaseSalary)}
                          </div>
                          <div className="font-semibold text-slate-900">
                            {formatVND(a.newBaseSalary)}
                            {!diffBase.isZero() && (
                              <span
                                className={`ml-1 text-[10px] font-semibold ${
                                  diffBase.gt(0) ? 'text-emerald-700' : 'text-red-700'
                                }`}
                              >
                                ({diffBase.gt(0) ? '+' : ''}
                                {formatVND(diffBase)})
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="px-2.5 py-2.5 text-right num">
                          <div className="text-[11px] text-slate-500">{formatVND(a.oldInsuranceSalary)}</div>
                          <div className="font-semibold text-slate-800">
                            {formatVND(a.newInsuranceSalary)}
                            {!diffIns.isZero() && (
                              <span
                                className={`ml-1 text-[10px] font-semibold ${
                                  diffIns.gt(0) ? 'text-blue-700' : 'text-amber-700'
                                }`}
                              >
                                ({diffIns.gt(0) ? '+' : ''}
                                {formatVND(diffIns)})
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="px-2.5 py-2.5 max-w-[210px]">
                          <div className="font-medium text-slate-800 truncate">
                            {ADDENDUM_REASON_LABELS[a.reasonType]}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate" title={a.reasonText}>
                            {a.reasonText}
                          </div>
                        </td>

                        <td className="px-3 py-2.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1">
                            {emp && baseContract && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPrintRequest({
                                    kind: 'ADDENDUM',
                                    employee: emp,
                                    contract: baseContract,
                                    addendum: a,
                                  })
                                }
                                className="inline-flex items-center gap-1 h-7 px-2 rounded border border-slate-200 bg-white text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                              >
                                <Printer className="w-3 h-3" />
                                In / Word
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setApplyAddendumToPayroll(false);
                                setSyncAddendumToEmp(false);
                                setEditingAddendum({ ...a });
                              }}
                              className="p-1.5 rounded border border-slate-200 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                              title="Sửa phụ lục"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void onDeleteAddendum(a.id)}
                              className="p-1.5 rounded text-slate-400 hover:bg-red-50 hover:text-red-600"
                              title="Xóa phụ lục"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      {/* MODAL 1: HỒ SƠ NHÂN SỰ CHI TIẾT + CHECKLIST GIẤY TỜ */}
      {editingDossier && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleSubmitDossier(e)}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden shadow-xl"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Hồ sơ nhân sự chi tiết — {editingDossier.code} · {editingDossier.fullName}
                </h3>
                <p className="text-xs text-slate-500">
                  Thông tin cá nhân, giấy tờ pháp lý (tự động điền vào Hợp đồng lao động &amp; Phụ lục) và danh mục hồ sơ đã nộp.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingDossier(null)}
                className="p-1 rounded text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="space-y-1">
                  <span className="text-slate-700 font-medium block">Họ và tên *</span>
                  <input
                    type="text"
                    required
                    value={editingDossier.fullName}
                    onChange={(e) => setEditingDossier({ ...editingDossier, fullName: e.target.value })}
                    className="w-full h-8 px-2.5 rounded border border-slate-300"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Giới tính</span>
                  <select
                    value={editingDossier.gender}
                    onChange={(e) =>
                      setEditingDossier({ ...editingDossier, gender: e.target.value as 'NAM' | 'NU' })
                    }
                    className="w-full h-8 px-2 rounded border border-slate-300 bg-white"
                  >
                    <option value="NAM">Nam</option>
                    <option value="NU">Nữ</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Ngày sinh</span>
                  <input
                    type="date"
                    value={editingDossier.birthDate}
                    onChange={(e) => setEditingDossier({ ...editingDossier, birthDate: e.target.value })}
                    className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Số CCCD/CMND</span>
                  <input
                    type="text"
                    value={editingDossier.cccd}
                    onChange={(e) => setEditingDossier({ ...editingDossier, cccd: e.target.value })}
                    className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Ngày cấp CCCD</span>
                  <input
                    type="date"
                    value={editingDossier.cccdIssueDate || ''}
                    onChange={(e) => setEditingDossier({ ...editingDossier, cccdIssueDate: e.target.value })}
                    className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Nơi cấp CCCD</span>
                  <input
                    type="text"
                    value={editingDossier.cccdIssuePlace || ''}
                    onChange={(e) => setEditingDossier({ ...editingDossier, cccdIssuePlace: e.target.value })}
                    placeholder="Cục Cảnh sát QLHC về TTXH"
                    className="w-full h-8 px-2.5 rounded border border-slate-300"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Số điện thoại</span>
                  <input
                    type="text"
                    value={editingDossier.phone || ''}
                    onChange={(e) => setEditingDossier({ ...editingDossier, phone: e.target.value })}
                    placeholder="090..."
                    className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Email cá nhân</span>
                  <input
                    type="email"
                    value={editingDossier.email || ''}
                    onChange={(e) => setEditingDossier({ ...editingDossier, email: e.target.value })}
                    className="w-full h-8 px-2.5 rounded border border-slate-300"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Trình độ chuyên môn</span>
                  <input
                    type="text"
                    value={editingDossier.education || ''}
                    onChange={(e) => setEditingDossier({ ...editingDossier, education: e.target.value })}
                    placeholder="VD: Đại học Kế toán"
                    className="w-full h-8 px-2.5 rounded border border-slate-300"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Mã số thuế TNCN</span>
                  <input
                    type="text"
                    value={editingDossier.taxCode}
                    onChange={(e) => setEditingDossier({ ...editingDossier, taxCode: e.target.value })}
                    className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Mã số BHXH / Sổ BHXH</span>
                  <input
                    type="text"
                    value={editingDossier.socialInsuranceNo || ''}
                    onChange={(e) => setEditingDossier({ ...editingDossier, socialInsuranceNo: e.target.value })}
                    placeholder="10 chữ số BHXH"
                    className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Quốc tịch</span>
                  <input
                    type="text"
                    value={editingDossier.nationality || 'Việt Nam'}
                    onChange={(e) => setEditingDossier({ ...editingDossier, nationality: e.target.value })}
                    className="w-full h-8 px-2.5 rounded border border-slate-300"
                  />
                </label>

                <label className="sm:col-span-3 space-y-1">
                  <span className="text-slate-700 block">Hộ khẩu thường trú</span>
                  <input
                    type="text"
                    value={editingDossier.permanentAddress || ''}
                    onChange={(e) => setEditingDossier({ ...editingDossier, permanentAddress: e.target.value })}
                    className="w-full h-8 px-2.5 rounded border border-slate-300"
                  />
                </label>

                <label className="sm:col-span-3 space-y-1">
                  <span className="text-slate-700 block">Chỗ ở hiện tại</span>
                  <input
                    type="text"
                    value={editingDossier.address}
                    onChange={(e) => setEditingDossier({ ...editingDossier, address: e.target.value })}
                    className="w-full h-8 px-2.5 rounded border border-slate-300"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Ngân hàng nhận lương</span>
                  <input
                    type="text"
                    value={editingDossier.bankName}
                    onChange={(e) => setEditingDossier({ ...editingDossier, bankName: e.target.value })}
                    className="w-full h-8 px-2.5 rounded border border-slate-300"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Số tài khoản</span>
                  <input
                    type="text"
                    value={editingDossier.bankAccount}
                    onChange={(e) => setEditingDossier({ ...editingDossier, bankAccount: e.target.value })}
                    className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Địa điểm làm việc</span>
                  <input
                    type="text"
                    value={editingDossier.workPlace || ''}
                    onChange={(e) => setEditingDossier({ ...editingDossier, workPlace: e.target.value })}
                    placeholder={signatory.defaultWorkPlace || company.address}
                    className="w-full h-8 px-2.5 rounded border border-slate-300"
                  />
                </label>
              </div>

              {/* Trạng thái làm việc & Lưu trữ nghỉ việc */}
              <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70 space-y-2.5">
                <div className="font-semibold text-slate-900">Trạng thái làm việc &amp; Theo dõi hồ sơ</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="space-y-1 sm:col-span-2">
                    <span className="text-slate-700 block">Trạng thái nhân sự</span>
                    <select
                      value={editingDossier.active === false ? 'RESIGNED' : 'ACTIVE'}
                      onChange={(e) => {
                        const nextActive = e.target.value === 'ACTIVE';
                        const todayIso = new Date().toISOString().slice(0, 10);
                        setEditingDossier({
                          ...editingDossier,
                          active: nextActive,
                          endDate: nextActive
                            ? ''
                            : editingDossier.endDate || editingDossier.resignationDate || todayIso,
                          resignationDate: nextActive
                            ? ''
                            : editingDossier.resignationDate || editingDossier.endDate || todayIso,
                        });
                      }}
                      className="w-full h-8 px-2 rounded border border-slate-300 bg-white"
                    >
                      <option value="ACTIVE">Đang làm việc — Theo dõi hồ sơ &amp; Hợp đồng</option>
                      <option value="RESIGNED">Đã nghỉ việc — Lưu trữ lâu dài, ngừng theo dõi hồ sơ</option>
                    </select>
                  </label>

                  {editingDossier.active === false && (
                    <label className="space-y-1">
                      <span className="text-slate-700 block">Ngày nghỉ việc</span>
                      <input
                        type="date"
                        value={editingDossier.resignationDate || editingDossier.endDate || ''}
                        onChange={(e) =>
                          setEditingDossier({
                            ...editingDossier,
                            endDate: e.target.value,
                            resignationDate: e.target.value,
                          })
                        }
                        className="w-full h-8 px-2.5 rounded border border-slate-300 bg-white num"
                      />
                    </label>
                  )}

                  {editingDossier.active === false && (
                    <label className="space-y-1 sm:col-span-3">
                      <span className="text-slate-700 block">Lý do nghỉ việc / Ghi chú lưu trữ</span>
                      <input
                        type="text"
                        value={editingDossier.resignationReason || ''}
                        onChange={(e) =>
                          setEditingDossier({ ...editingDossier, resignationReason: e.target.value })
                        }
                        placeholder="VD: Thỏa thuận chấm dứt HĐLĐ, hết hạn hợp đồng..."
                        className="w-full h-8 px-2.5 rounded border border-slate-300 bg-white"
                      />
                    </label>
                  )}
                </div>
              </div>

              {/* 7-Item HR Paperwork Checklist */}
              <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">
                    Danh mục giấy tờ hồ sơ đã tiếp nhận ({countDossierCompleted(editingDossier.dossierChecklist)}/
                    {DOSSIER_CHECKLIST_ITEMS.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const allChecked =
                        countDossierCompleted(editingDossier.dossierChecklist) ===
                        DOSSIER_CHECKLIST_ITEMS.length;
                      const next: EmployeeDossierChecklist = {};
                      for (const item of DOSSIER_CHECKLIST_ITEMS) next[item.key] = !allChecked;
                      setEditingDossier({ ...editingDossier, dossierChecklist: next });
                    }}
                    className="text-[11px] font-medium text-blue-700 hover:underline"
                  >
                    {countDossierCompleted(editingDossier.dossierChecklist) === DOSSIER_CHECKLIST_ITEMS.length
                      ? 'Bỏ chọn tất cả'
                      : 'Tích đủ tất cả'}
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {DOSSIER_CHECKLIST_ITEMS.map((item) => (
                    <label
                      key={item.key}
                      className="flex items-center gap-2 px-2.5 py-1.5 rounded border border-slate-200 bg-white cursor-pointer hover:bg-slate-50"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(editingDossier.dossierChecklist?.[item.key])}
                        onChange={() => toggleChecklist(item.key)}
                        className="w-3.5 h-3.5 rounded accent-slate-900"
                      />
                      <span className="text-slate-700">{item.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingDossier(null)}
                className="h-8 px-3.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="h-8 px-4 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
              >
                Lưu hồ sơ nhân sự
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL 2: LẬP / SỬA HỢP ĐỒNG LAO ĐỘNG */}
      {editingContract && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleSubmitContract(e)}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden shadow-xl"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {contracts.some((c) => c.id === editingContract.id)
                    ? `Chỉnh sửa Hợp đồng lao động — ${editingContract.contractNumber}`
                    : 'Lập Hợp đồng lao động mới (chuẩn Bộ luật Lao động 2019)'}
                </h3>
                <p className="text-xs text-slate-500">
                  Tự động nạp sẵn mức lương, phụ cấp và thông tin từ Hồ sơ nhân sự; có thể in PDF A4 hoặc tải Word (.doc) ngay sau khi lưu.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingContract(null)}
                className="p-1 rounded text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="space-y-1">
                  <span className="text-slate-700 font-medium block">Nhân sự ký hợp đồng *</span>
                  <select
                    required
                    value={editingContract.employeeId}
                    onChange={(e) => handleSelectEmployeeInContractModal(e.target.value)}
                    className="w-full h-8 px-2 rounded border border-slate-300 bg-white font-medium"
                  >
                    {employees.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.code} — {e.fullName} ({e.position})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 font-medium block">Số Hợp đồng *</span>
                  <input
                    type="text"
                    required
                    value={editingContract.contractNumber}
                    onChange={(e) =>
                      setEditingContract({ ...editingContract, contractNumber: e.target.value })
                    }
                    className="w-full h-8 px-2.5 rounded border border-slate-300 num font-semibold"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 font-medium block">Trạng thái</span>
                  <select
                    value={editingContract.status}
                    onChange={(e) =>
                      setEditingContract({
                        ...editingContract,
                        status: e.target.value as LaborContractStatus,
                      })
                    }
                    className="w-full h-8 px-2 rounded border border-slate-300 bg-white"
                  >
                    <option value="ACTIVE">Đang hiệu lực</option>
                    <option value="DRAFT">Bản nháp</option>
                    <option value="EXPIRED">Đã hết hạn</option>
                    <option value="TERMINATED">Đã thanh lý</option>
                  </select>
                </label>

                <label className="sm:col-span-2 space-y-1">
                  <span className="text-slate-700 font-medium block">Loại Hợp đồng lao động</span>
                  <select
                    value={editingContract.contractKind}
                    onChange={(e) => {
                      const nextKind = e.target.value as LaborContractKind;
                      setEditingContract({
                        ...editingContract,
                        contractKind: nextKind,
                        expiryDate: computeContractExpiryDate(editingContract.effectiveDate, nextKind),
                        probationSalaryPercent: nextKind === 'PROBATION' ? 85 : 100,
                      });
                    }}
                    className="w-full h-8 px-2 rounded border border-slate-300 bg-white"
                  >
                    {(Object.keys(CONTRACT_KIND_LABELS) as LaborContractKind[]).map((k) => (
                      <option key={k} value={k}>
                        {CONTRACT_KIND_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Ngày ký hợp đồng</span>
                  <input
                    type="date"
                    value={editingContract.signedDate}
                    onChange={(e) => setEditingContract({ ...editingContract, signedDate: e.target.value })}
                    className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 font-medium block">Ngày bắt đầu hiệu lực</span>
                  <input
                    type="date"
                    value={editingContract.effectiveDate}
                    onChange={(e) => {
                      const eff = e.target.value;
                      setEditingContract({
                        ...editingContract,
                        effectiveDate: eff,
                        expiryDate: computeContractExpiryDate(eff, editingContract.contractKind),
                      });
                    }}
                    className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">
                    Ngày hết hạn {editingContract.contractKind === 'INDEFINITE' ? '(Bỏ trống)' : ''}
                  </span>
                  <input
                    type="date"
                    disabled={editingContract.contractKind === 'INDEFINITE'}
                    value={editingContract.expiryDate}
                    onChange={(e) => setEditingContract({ ...editingContract, expiryDate: e.target.value })}
                    className="w-full h-8 px-2.5 rounded border border-slate-300 num disabled:bg-slate-100"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Ngày trả lương / Hình thức</span>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      min={1}
                      max={31}
                      value={editingContract.payDay}
                      onChange={(e) =>
                        setEditingContract({
                          ...editingContract,
                          payDay: Math.max(1, Math.min(31, Number(e.target.value) || 5)),
                        })
                      }
                      className="w-16 h-8 px-2 rounded border border-slate-300 num text-center"
                      title="Ngày trả lương hằng tháng"
                    />
                    <select
                      value={editingContract.payMethod}
                      onChange={(e) =>
                        setEditingContract({
                          ...editingContract,
                          payMethod: e.target.value as 'BANK_TRANSFER' | 'CASH',
                        })
                      }
                      className="flex-1 h-8 px-2 rounded border border-slate-300 bg-white"
                    >
                      <option value="BANK_TRANSFER">Chuyển khoản</option>
                      <option value="CASH">Tiền mặt</option>
                    </select>
                  </div>
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Chức danh công việc</span>
                  <input
                    type="text"
                    value={editingContract.position}
                    onChange={(e) => setEditingContract({ ...editingContract, position: e.target.value })}
                    className="w-full h-8 px-2.5 rounded border border-slate-300"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Phòng ban / Bộ phận</span>
                  <input
                    type="text"
                    value={editingContract.department}
                    onChange={(e) => setEditingContract({ ...editingContract, department: e.target.value })}
                    className="w-full h-8 px-2.5 rounded border border-slate-300"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Người đại diện ký (Bên A)</span>
                  <input
                    type="text"
                    value={editingContract.representativeName}
                    onChange={(e) =>
                      setEditingContract({ ...editingContract, representativeName: e.target.value })
                    }
                    placeholder="Họ tên Giám đốc"
                    className="w-full h-8 px-2.5 rounded border border-slate-300"
                  />
                </label>

                <label className="sm:col-span-2 space-y-1">
                  <span className="text-slate-700 block">Địa điểm làm việc</span>
                  <input
                    type="text"
                    value={editingContract.workPlace}
                    onChange={(e) => setEditingContract({ ...editingContract, workPlace: e.target.value })}
                    className="w-full h-8 px-2.5 rounded border border-slate-300"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Chức vụ đại diện Bên A</span>
                  <input
                    type="text"
                    value={editingContract.representativeTitle}
                    onChange={(e) =>
                      setEditingContract({ ...editingContract, representativeTitle: e.target.value })
                    }
                    className="w-full h-8 px-2.5 rounded border border-slate-300"
                  />
                </label>

                <label className="sm:col-span-3 space-y-1">
                  <span className="text-slate-700 block">Thời giờ làm việc</span>
                  <input
                    type="text"
                    value={editingContract.workingHours}
                    onChange={(e) => setEditingContract({ ...editingContract, workingHours: e.target.value })}
                    className="w-full h-8 px-2.5 rounded border border-slate-300"
                  />
                </label>

                <label className="sm:col-span-3 space-y-1">
                  <span className="text-slate-700 block">Mô tả công việc chính</span>
                  <textarea
                    rows={2}
                    value={editingContract.jobDescription}
                    onChange={(e) => setEditingContract({ ...editingContract, jobDescription: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300"
                  />
                </label>
              </div>

              {/* Compensation Section */}
              <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">Mức lương &amp; Phụ cấp trên Hợp đồng</span>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editingContract.enableInsurance}
                      onChange={(e) =>
                        setEditingContract({ ...editingContract, enableInsurance: e.target.checked })
                      }
                      className="rounded accent-slate-900"
                    />
                    <span className="text-slate-700 font-medium">Tham gia BHXH bắt buộc</span>
                  </label>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <label className="space-y-1">
                    <span className="text-slate-700 font-medium block">Lương cơ bản</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={formatVND(editingContract.baseSalary)}
                      onChange={(e) =>
                        setEditingContract({ ...editingContract, baseSalary: moneyClean(e.target.value) })
                      }
                      className="w-full h-8 px-2.5 rounded border border-slate-300 bg-white num text-right font-semibold"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-700 font-medium block">Lương đóng BHXH</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      disabled={!editingContract.enableInsurance}
                      value={formatVND(editingContract.insuranceSalary)}
                      onChange={(e) =>
                        setEditingContract({
                          ...editingContract,
                          insuranceSalary: moneyClean(e.target.value),
                        })
                      }
                      className="w-full h-8 px-2.5 rounded border border-slate-300 bg-white num text-right disabled:opacity-50"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-700 block">PC Ăn trưa</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={formatVND(editingContract.lunchAllowance)}
                      onChange={(e) =>
                        setEditingContract({ ...editingContract, lunchAllowance: moneyClean(e.target.value) })
                      }
                      className="w-full h-8 px-2.5 rounded border border-slate-300 bg-white num text-right"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-700 block">PC Điện thoại</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={formatVND(editingContract.phoneAllowance)}
                      onChange={(e) =>
                        setEditingContract({ ...editingContract, phoneAllowance: moneyClean(e.target.value) })
                      }
                      className="w-full h-8 px-2.5 rounded border border-slate-300 bg-white num text-right"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-700 block">PC Trang phục</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={formatVND(editingContract.uniformAllowance)}
                      onChange={(e) =>
                        setEditingContract({ ...editingContract, uniformAllowance: moneyClean(e.target.value) })
                      }
                      className="w-full h-8 px-2.5 rounded border border-slate-300 bg-white num text-right"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-700 block">PC Xăng xe</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={formatVND(editingContract.transportAllowance)}
                      onChange={(e) =>
                        setEditingContract({
                          ...editingContract,
                          transportAllowance: moneyClean(e.target.value),
                        })
                      }
                      className="w-full h-8 px-2.5 rounded border border-slate-300 bg-white num text-right"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-700 block">PC Chức vụ</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={formatVND(editingContract.positionAllowance)}
                      onChange={(e) =>
                        setEditingContract({
                          ...editingContract,
                          positionAllowance: moneyClean(e.target.value),
                        })
                      }
                      className="w-full h-8 px-2.5 rounded border border-slate-300 bg-white num text-right"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-700 block">Phụ cấp khác</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={formatVND(editingContract.otherAllowance)}
                      onChange={(e) =>
                        setEditingContract({ ...editingContract, otherAllowance: moneyClean(e.target.value) })
                      }
                      className="w-full h-8 px-2.5 rounded border border-slate-300 bg-white num text-right"
                    />
                  </label>
                </div>
              </div>

              <label className="inline-flex items-center gap-2 cursor-pointer text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={syncContractToEmp}
                  onChange={(e) => setSyncContractToEmp(e.target.checked)}
                  className="rounded accent-slate-900"
                />
                <span>
                  Đồng bộ mức lương, phụ cấp, chức danh &amp; loại HĐ này về <strong>Hồ sơ nhân sự</strong> (Tab 2)
                </span>
              </label>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingContract(null)}
                className="h-8 px-3.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="h-8 px-4 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
              >
                Lưu Hợp đồng lao động
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL 3: LẬP / SỬA PHỤ LỤC HỢP ĐỒNG ĐIỀU CHỈNH LƯƠNG */}
      {editingAddendum && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleSubmitAddendum(e)}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden shadow-xl"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {addenda.some((a) => a.id === editingAddendum.id)
                    ? `Chỉnh sửa Phụ lục HĐLĐ — ${editingAddendum.addendumNumber}`
                    : 'Lập Phụ lục Hợp đồng lao động (Điều chỉnh lương / BHXH / Phụ cấp)'}
                </h3>
                <p className="text-xs text-slate-500">
                  Tự động đối chiếu mức cũ → mức mới và đồng bộ trực tiếp sang Bảng lương từ tháng hiệu lực.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingAddendum(null)}
                className="p-1 rounded text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="sm:col-span-2 space-y-1">
                  <span className="text-slate-700 font-medium block">Hợp đồng lao động gốc *</span>
                  <select
                    required
                    value={editingAddendum.contractId}
                    onChange={(e) => handleSelectContractInAddendumModal(e.target.value)}
                    className="w-full h-8 px-2 rounded border border-slate-300 bg-white font-medium"
                  >
                    {contracts.map((c) => {
                      const emp = empById.get(c.employeeId);
                      return (
                        <option key={c.id} value={c.id}>
                          {c.contractNumber} — {emp?.code} {emp?.fullName} ({CONTRACT_KIND_SHORT[c.contractKind]})
                        </option>
                      );
                    })}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 font-medium block">Số Phụ lục *</span>
                  <input
                    type="text"
                    required
                    value={editingAddendum.addendumNumber}
                    onChange={(e) =>
                      setEditingAddendum({ ...editingAddendum, addendumNumber: e.target.value })
                    }
                    className="w-full h-8 px-2.5 rounded border border-slate-300 num font-semibold"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Ngày ký Phụ lục</span>
                  <input
                    type="date"
                    value={editingAddendum.signedDate}
                    onChange={(e) => setEditingAddendum({ ...editingAddendum, signedDate: e.target.value })}
                    className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 font-medium block">Ngày hiệu lực áp dụng *</span>
                  <input
                    type="date"
                    required
                    value={editingAddendum.effectiveDate}
                    onChange={(e) =>
                      setEditingAddendum({ ...editingAddendum, effectiveDate: e.target.value })
                    }
                    className="w-full h-8 px-2.5 rounded border border-slate-300 num font-semibold"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 font-medium block">Nhóm lý do điều chỉnh</span>
                  <select
                    value={editingAddendum.reasonType}
                    onChange={(e) => {
                      const rt = e.target.value as AddendumChangeReason;
                      setEditingAddendum({
                        ...editingAddendum,
                        reasonType: rt,
                        reasonText: ADDENDUM_REASON_DEFAULT_TEXT[rt],
                      });
                    }}
                    className="w-full h-8 px-2 rounded border border-slate-300 bg-white"
                  >
                    {(Object.keys(ADDENDUM_REASON_LABELS) as AddendumChangeReason[]).map((k) => (
                      <option key={k} value={k}>
                        {ADDENDUM_REASON_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="sm:col-span-3 space-y-1">
                  <span className="text-slate-700 block">Lý do chi tiết (hiển thị trên văn bản Phụ lục)</span>
                  <input
                    type="text"
                    value={editingAddendum.reasonText}
                    onChange={(e) => setEditingAddendum({ ...editingAddendum, reasonText: e.target.value })}
                    className="w-full h-8 px-2.5 rounded border border-slate-300"
                  />
                </label>
              </div>

              {/* Old vs New Salary Comparison Table */}
              <div className="rounded-lg border border-slate-200 overflow-hidden">
                <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 font-semibold text-slate-900">
                  Bảng đối chiếu mức cũ → mức mới áp dụng
                </div>
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50/70 border-b border-slate-200 text-[11px] text-slate-600">
                      <th className="px-3 py-2 text-left">Khoản mục</th>
                      <th className="px-3 py-2 text-right w-40">Mức cũ (HĐ hiện hành)</th>
                      <th className="px-3 py-2 text-right w-44">Mức mới áp dụng</th>
                      <th className="px-3 py-2 text-right w-36">Chênh lệch</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    <tr>
                      <td className="px-3 py-2 font-medium text-slate-800">Chức danh / Phòng ban</td>
                      <td className="px-3 py-2 text-right text-slate-500">
                        {editingAddendum.oldPosition} · {editingAddendum.oldDepartment}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex gap-1">
                          <input
                            type="text"
                            value={editingAddendum.newPosition}
                            onChange={(e) =>
                              setEditingAddendum({ ...editingAddendum, newPosition: e.target.value })
                            }
                            placeholder="Chức danh"
                            className="w-1/2 h-7 px-2 rounded border border-slate-300 text-xs"
                          />
                          <input
                            type="text"
                            value={editingAddendum.newDepartment}
                            onChange={(e) =>
                              setEditingAddendum({ ...editingAddendum, newDepartment: e.target.value })
                            }
                            placeholder="Phòng ban"
                            className="w-1/2 h-7 px-2 rounded border border-slate-300 text-xs"
                          />
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right text-[11px] text-slate-500">
                        {editingAddendum.oldPosition !== editingAddendum.newPosition ? 'Thay đổi' : 'Giữ nguyên'}
                      </td>
                    </tr>
                    {(
                      [
                        ['Lương cơ bản (VNĐ/tháng)', 'oldBaseSalary', 'newBaseSalary', true],
                        ['Lương đóng BHXH (VNĐ/tháng)', 'oldInsuranceSalary', 'newInsuranceSalary', true],
                        ['PC Ăn trưa', 'oldLunchAllowance', 'newLunchAllowance', false],
                        ['PC Điện thoại', 'oldPhoneAllowance', 'newPhoneAllowance', false],
                        ['PC Trang phục', 'oldUniformAllowance', 'newUniformAllowance', false],
                        ['PC Xăng xe / đi lại', 'oldTransportAllowance', 'newTransportAllowance', false],
                        ['PC Chức vụ', 'oldPositionAllowance', 'newPositionAllowance', false],
                        ['Phụ cấp khác', 'oldOtherAllowance', 'newOtherAllowance', false],
                      ] as [
                        string,
                        keyof LaborContractAddendum,
                        keyof LaborContractAddendum,
                        boolean
                      ][]
                    ).map(([label, oldKey, newKey, highlight]) => {
                      const oldVal = String(editingAddendum[oldKey] ?? '0');
                      const newVal = String(editingAddendum[newKey] ?? '0');
                      const diff = D(newVal).minus(D(oldVal));
                      return (
                        <tr key={oldKey} className={highlight ? 'bg-blue-50/30' : ''}>
                          <td className={`px-3 py-1.5 ${highlight ? 'font-semibold text-slate-900' : 'text-slate-700'}`}>
                            {label}
                          </td>
                          <td className="px-3 py-1.5 text-right num text-slate-500">{formatVND(oldVal)}</td>
                          <td className="px-3 py-1.5">
                            <input
                              type="text"
                              inputMode="numeric"
                              value={formatVND(newVal)}
                              onChange={(e) =>
                                setEditingAddendum({
                                  ...editingAddendum,
                                  [newKey]: moneyClean(e.target.value),
                                })
                              }
                              className={`w-full h-7 px-2 rounded border border-slate-300 bg-white num text-right ${
                                highlight ? 'font-semibold text-slate-900' : 'text-slate-800'
                              }`}
                            />
                          </td>
                          <td
                            className={`px-3 py-1.5 text-right num font-semibold ${
                              diff.gt(0)
                                ? 'text-emerald-700'
                                : diff.lt(0)
                                ? 'text-red-700'
                                : 'text-slate-400'
                            }`}
                          >
                            {diff.isZero() ? '—' : `${diff.gt(0) ? '+' : ''}${formatVND(diff)}`}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <label className="block space-y-1">
                <span className="text-slate-700 block">Điều khoản bổ sung khác (không bắt buộc)</span>
                <textarea
                  rows={2}
                  value={editingAddendum.otherTerms}
                  onChange={(e) => setEditingAddendum({ ...editingAddendum, otherTerms: e.target.value })}
                  placeholder="VD: Thưởng KPI theo quy chế mới, gia hạn thêm 12 tháng..."
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300"
                />
              </label>

              {/* Sync Checkboxes */}
              {(() => {
                const effParts = (editingAddendum.effectiveDate || '').split('-');
                const effY = Number(effParts[0]);
                const effM = Number(effParts[1]);
                const isSameYear = effY === yearPlan.year && effM >= 1 && effM <= 12;
                return (
                  <div className="p-3 rounded-lg border border-blue-200 bg-blue-50/60 space-y-2 text-blue-950">
                    {isSameYear && (
                      <label className="flex items-start gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={applyAddendumToPayroll}
                          onChange={(e) => setApplyAddendumToPayroll(e.target.checked)}
                          className="mt-0.5 rounded accent-slate-900"
                        />
                        <span>
                          Tự động áp dụng <strong>Lương CB &amp; Lương BHXH mới</strong> vào Bảng lương năm{' '}
                          <strong>{yearPlan.year}</strong> từ <strong>Tháng {effM} → Tháng 12</strong> (bỏ qua các tháng
                          đã khóa).
                        </span>
                      </label>
                    )}
                    <label className="flex items-start gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={syncAddendumToEmp}
                        onChange={(e) => setSyncAddendumToEmp(e.target.checked)}
                        className="mt-0.5 rounded accent-slate-900"
                      />
                      <span>
                        Cập nhật luôn mức lương, phụ cấp &amp; chức danh mới vào <strong>Hồ sơ nhân sự gốc</strong> (Tab 2).
                      </span>
                    </label>
                  </div>
                );
              })()}
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingAddendum(null)}
                className="h-8 px-3.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="h-8 px-4 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
              >
                Lưu Phụ lục Hợp đồng
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL 4: CẤU HÌNH NGƯỜI ĐẠI DIỆN PHÁP LUẬT (BÊN A) */}
      {signatoryModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleSubmitSignatory(e)}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden shadow-xl"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Thông tin Người đại diện ký (Bên A)
                </h3>
                <p className="text-xs text-slate-500">
                  Tự động điền sẵn khi lập Hợp đồng lao động và Phụ lục cho toàn doanh nghiệp.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSignatoryModalOpen(false)}
                className="p-1 rounded text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="sm:col-span-2 space-y-1">
                <span className="text-slate-700 font-medium block">
                  Địa chỉ trụ sở công ty (đồng bộ với Hồ sơ doanh nghiệp)
                </span>
                <input
                  type="text"
                  value={companyAddressDraft}
                  onChange={(e) => setCompanyAddressDraft(e.target.value)}
                  placeholder="VD: Số 123 Đường Nguyễn Huệ, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh"
                  className="w-full h-8 px-2.5 rounded border border-slate-300"
                />
              </label>

              <label className="space-y-1">
                <span className="text-slate-700 font-medium block">Họ tên Người đại diện pháp luật</span>
                <input
                  type="text"
                  value={signatoryDraft.representativeName}
                  onChange={(e) =>
                    setSignatoryDraft({ ...signatoryDraft, representativeName: e.target.value })
                  }
                  placeholder="VD: Nguyễn Văn Minh"
                  className="w-full h-8 px-2.5 rounded border border-slate-300"
                />
              </label>

              <label className="space-y-1">
                <span className="text-slate-700 font-medium block">Chức vụ</span>
                <input
                  type="text"
                  value={signatoryDraft.representativeTitle}
                  onChange={(e) =>
                    setSignatoryDraft({ ...signatoryDraft, representativeTitle: e.target.value })
                  }
                  placeholder="Giám đốc"
                  className="w-full h-8 px-2.5 rounded border border-slate-300"
                />
              </label>

              <label className="space-y-1">
                <span className="text-slate-700 block">Quốc tịch</span>
                <input
                  type="text"
                  value={signatoryDraft.representativeNationality}
                  onChange={(e) =>
                    setSignatoryDraft({ ...signatoryDraft, representativeNationality: e.target.value })
                  }
                  className="w-full h-8 px-2.5 rounded border border-slate-300"
                />
              </label>

              <label className="space-y-1">
                <span className="text-slate-700 block">Điện thoại công ty</span>
                <input
                  type="text"
                  value={signatoryDraft.companyPhone}
                  onChange={(e) =>
                    setSignatoryDraft({ ...signatoryDraft, companyPhone: e.target.value })
                  }
                  className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                />
              </label>

              <label className="sm:col-span-2 space-y-1">
                <span className="text-slate-700 block">Địa điểm làm việc mặc định</span>
                <input
                  type="text"
                  value={signatoryDraft.defaultWorkPlace}
                  onChange={(e) =>
                    setSignatoryDraft({ ...signatoryDraft, defaultWorkPlace: e.target.value })
                  }
                  placeholder={companyAddressDraft || company.address || 'Tại trụ sở Công ty'}
                  className="w-full h-8 px-2.5 rounded border border-slate-300"
                />
              </label>

              <label className="space-y-1">
                <span className="text-slate-700 block">Ngày trả lương hằng tháng</span>
                <input
                  type="number"
                  min={1}
                  max={31}
                  value={signatoryDraft.defaultPayDay}
                  onChange={(e) =>
                    setSignatoryDraft({
                      ...signatoryDraft,
                      defaultPayDay: Math.max(1, Math.min(31, Number(e.target.value) || 5)),
                    })
                  }
                  className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                />
              </label>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSignatoryModalOpen(false)}
                className="h-8 px-3.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="h-8 px-4 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
              >
                Lưu thông tin Bên A
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL 5: NHẬP & QUẢN LÝ FORM HỢP ĐỒNG LAO ĐỘNG RIÊNG CỦA CÔNG TY */}
      <HrCustomTemplateModal
        open={templateModalState.open}
        initialTab={templateModalState.tab}
        onClose={() => setTemplateModalState((s) => ({ ...s, open: false }))}
        company={company}
        signatory={signatory}
        sampleEmployee={employees[0]}
        sampleContract={contracts[0]}
        sampleAddendum={addenda[0]}
        customTemplates={customTemplates}
        onSaveCustomTemplates={onSaveCustomTemplates}
        onNotify={onNotify}
      />

      {/* A4 PRINT / PDF & WORD (.doc) PREVIEW MODAL */}
      <HrDocumentPrintModal
        request={printRequest}
        onClose={() => setPrintRequest(null)}
        company={company}
        signatory={signatory}
        contracts={contracts}
        addenda={addenda}
        customTemplates={customTemplates}
        onOpenTemplateManager={(tab) => setTemplateModalState({ open: true, tab })}
        onNotify={onNotify}
      />

      {/* MODAL 6: CHUYỂN TRẠNG THÁI NGHỈ VIỆC & LƯU TRỮ LÂU DÀI */}
      <EmployeeResignModal
        employee={resignTarget}
        defaultYear={yearPlan.year}
        activeContractCount={
          resignTarget
            ? contracts.filter((c) => c.employeeId === resignTarget.id && c.status === 'ACTIVE').length
            : 0
        }
        onClose={() => setResignTarget(null)}
        onConfirm={onToggleResignEmployee}
      />
    </div>
  );
};

export { mapContractKindToPayrollType };
