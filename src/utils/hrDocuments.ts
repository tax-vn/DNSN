import * as XLSX from 'xlsx';
import { CompanyProfile } from '../types/inventory';
import {
  AddendumChangeReason,
  EmployeeDossierChecklist,
  HrCompanySignatory,
  LaborContract,
  LaborContractAddendum,
  LaborContractKind,
  LaborContractStatus,
  PayrollEmployee,
  PayrollMonthRecord,
  PayrollWorkSchedule,
} from '../types/payroll';
import { vietnameseAmountToWords } from '../engines/payrollEngine';
import { D, formatVND } from './decimal';
import {
  getDefaultStarterMergeTemplateHtml,
  renderHrTemplateWithTokens,
} from './hrTemplateEngine';

export const CONTRACT_KIND_LABELS: Record<LaborContractKind, string> = {
  INDEFINITE: 'HĐLĐ không xác định thời hạn',
  DEFINITE_12M: 'HĐLĐ xác định thời hạn (12 tháng)',
  DEFINITE_24M: 'HĐLĐ xác định thời hạn (24 tháng)',
  DEFINITE_36M: 'HĐLĐ xác định thời hạn (36 tháng)',
  PROBATION: 'Hợp đồng thử việc (≤ 60 ngày)',
  SEASONAL: 'HĐLĐ thời vụ / dưới 3 tháng',
};

export const CONTRACT_KIND_SHORT: Record<LaborContractKind, string> = {
  INDEFINITE: 'Không XĐTH',
  DEFINITE_12M: 'XĐTH 12T',
  DEFINITE_24M: 'XĐTH 24T',
  DEFINITE_36M: 'XĐTH 36T',
  PROBATION: 'Thử việc',
  SEASONAL: 'Thời vụ <3T',
};

export const CONTRACT_STATUS_LABELS: Record<LaborContractStatus, string> = {
  ACTIVE: 'Đang hiệu lực',
  EXPIRED: 'Đã hết hạn',
  TERMINATED: 'Đã thanh lý',
  DRAFT: 'Bản nháp',
};

export const ADDENDUM_REASON_LABELS: Record<AddendumChangeReason, string> = {
  SALARY_ADJUSTMENT: 'Điều chỉnh mức lương cơ bản',
  INSURANCE_ADJUSTMENT: 'Điều chỉnh mức lương đóng BHXH',
  POSITION_AND_SALARY: 'Thay đổi chức danh & mức lương',
  ALLOWANCE_ADJUSTMENT: 'Điều chỉnh các khoản phụ cấp',
  CONTRACT_EXTENSION: 'Gia hạn / sửa đổi điều khoản HĐ',
  OTHER: 'Điều chỉnh khác',
};

export const ADDENDUM_REASON_DEFAULT_TEXT: Record<AddendumChangeReason, string> = {
  SALARY_ADJUSTMENT:
    'Điều chỉnh mức lương chính theo kết quả đánh giá năng lực và chính sách tiền lương của Công ty.',
  INSURANCE_ADJUSTMENT:
    'Điều chỉnh mức tiền lương làm căn cứ đóng BHXH, BHYT, BHTN theo quy định hiện hành.',
  POSITION_AND_SALARY:
    'Điều chỉnh chức danh công việc, bộ phận công tác và mức lương, phụ cấp tương ứng.',
  ALLOWANCE_ADJUSTMENT:
    'Điều chỉnh các khoản phụ cấp (ăn trưa, điện thoại, trang phục, xăng xe, chức vụ) theo quy chế Công ty.',
  CONTRACT_EXTENSION:
    'Sửa đổi, bổ sung thời hạn và các điều khoản liên quan của Hợp đồng lao động đã ký.',
  OTHER: 'Thỏa thuận sửa đổi, bổ sung một số điều khoản trong Hợp đồng lao động.',
};

export const DOSSIER_CHECKLIST_ITEMS: { key: keyof EmployeeDossierChecklist; label: string }[] = [
  { key: 'resume', label: 'Sơ yếu lý lịch có xác nhận' },
  { key: 'cccdCopy', label: 'Bản sao CCCD/CMND công chứng' },
  { key: 'degreeCopy', label: 'Bản sao Bằng cấp / Chứng chỉ' },
  { key: 'healthCert', label: 'Giấy khám sức khỏe' },
  { key: 'photo', label: 'Ảnh thẻ 3x4 / 4x6' },
  { key: 'socialBook', label: 'Sổ BHXH / Tờ rời quá trình đóng' },
  { key: 'taxDependentDocs', label: 'Hồ sơ MST / Người phụ thuộc' },
];

export function countDossierCompleted(checklist?: EmployeeDossierChecklist): number {
  if (!checklist) return 0;
  return DOSSIER_CHECKLIST_ITEMS.reduce((acc, item) => acc + (checklist[item.key] ? 1 : 0), 0);
}

export function formatDateVN(isoDate?: string): string {
  if (!isoDate) return '—';
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function formatDateLongVN(isoDate?: string): string {
  if (!isoDate) return 'ngày ...... tháng ...... năm ......';
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `ngày ${parts[2]} tháng ${parts[1]} năm ${parts[0]}`;
}

export function computeContractExpiryDate(effectiveDate: string, kind: LaborContractKind): string {
  if (!effectiveDate || kind === 'INDEFINITE') return '';
  const [yStr, mStr, dStr] = effectiveDate.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  if (!y || !m || !d) return '';
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (kind === 'DEFINITE_12M') {
    dt.setUTCFullYear(dt.getUTCFullYear() + 1);
    dt.setUTCDate(dt.getUTCDate() - 1);
  } else if (kind === 'DEFINITE_24M') {
    dt.setUTCFullYear(dt.getUTCFullYear() + 2);
    dt.setUTCDate(dt.getUTCDate() - 1);
  } else if (kind === 'DEFINITE_36M') {
    dt.setUTCFullYear(dt.getUTCFullYear() + 3);
    dt.setUTCDate(dt.getUTCDate() - 1);
  } else if (kind === 'PROBATION') {
    dt.setUTCDate(dt.getUTCDate() + 59);
  } else if (kind === 'SEASONAL') {
    dt.setUTCDate(dt.getUTCDate() + 88);
  }
  const ey = dt.getUTCFullYear();
  const em = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const ed = String(dt.getUTCDate()).padStart(2, '0');
  return `${ey}-${em}-${ed}`;
}

export function getContractExpiryWarning(
  contract: LaborContract | null | undefined,
  todayIso: string = new Date().toISOString().slice(0, 10)
): {
  kind: 'NONE' | 'EXPIRED' | 'EXPIRING_SOON' | 'OK';
  daysLeft?: number;
  label: string;
} {
  if (!contract) return { kind: 'NONE', label: 'Chưa có HĐLĐ' };
  if (contract.status === 'TERMINATED') return { kind: 'EXPIRED', label: 'Đã thanh lý' };
  if (contract.status === 'EXPIRED') return { kind: 'EXPIRED', label: 'Đã hết hạn' };
  if (!contract.expiryDate || contract.contractKind === 'INDEFINITE') {
    return { kind: 'OK', label: 'Không XĐTH' };
  }
  const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
  const expMs = Date.parse(`${contract.expiryDate}T00:00:00Z`);
  if (Number.isNaN(todayMs) || Number.isNaN(expMs)) return { kind: 'OK', label: 'Đang hiệu lực' };
  const daysLeft = Math.floor((expMs - todayMs) / 86400000);
  if (daysLeft < 0) {
    return { kind: 'EXPIRED', daysLeft, label: `Quá hạn ${Math.abs(daysLeft)} ngày` };
  }
  if (daysLeft <= 30) {
    return { kind: 'EXPIRING_SOON', daysLeft, label: `Còn ${daysLeft} ngày` };
  }
  return { kind: 'OK', daysLeft, label: `Đến ${formatDateVN(contract.expiryDate)}` };
}

export function buildDefaultSignatory(
  company: CompanyProfile,
  employees: PayrollEmployee[]
): HrCompanySignatory {
  const director = employees.find((e) =>
    /giám đốc|giam doc|chủ tịch|chu tich|đại diện/i.test(e.position || '')
  );
  return {
    companyId: company.id,
    representativeName: director?.fullName || '',
    representativeTitle: director?.position || 'Giám đốc',
    representativeNationality: 'Việt Nam',
    companyPhone: '',
    defaultWorkPlace: company.address || '',
    defaultPayDay: 5,
    updatedAt: new Date().toISOString(),
  };
}

export function buildDefaultWorkingHoursText(schedule: PayrollWorkSchedule): string {
  return schedule === 'MON_FRI'
    ? '08 giờ/ngày, 40 giờ/tuần (từ Thứ 2 đến Thứ 6, nghỉ Thứ 7 và Chủ nhật)'
    : '08 giờ/ngày, 48 giờ/tuần (từ Thứ 2 đến Thứ 7, nghỉ Chủ nhật)';
}

export function generateNextContractNumber(
  employee: PayrollEmployee,
  year: number,
  existingContracts: LaborContract[]
): string {
  const seq = existingContracts.filter((c) => c.effectiveDate.startsWith(String(year))).length + 1;
  const code = (employee.code || 'NV').replace(/[^A-Za-z0-9]/g, '');
  return `${String(seq).padStart(2, '0')}/${year}/HĐLĐ-${code}`;
}

export function generateNextAddendumNumber(
  contract: LaborContract,
  existingAddenda: LaborContractAddendum[]
): string {
  const countForContract = existingAddenda.filter((a) => a.contractId === contract.id).length + 1;
  const cleanContractNo = (contract.contractNumber || 'HD').replace(/\//g, '-');
  return `PL${String(countForContract).padStart(2, '0')}/${cleanContractNo}`;
}

export function getActiveContractForEmployee(
  employeeId: string,
  contracts: LaborContract[]
): LaborContract | null {
  const empContracts = contracts
    .filter((c) => c.employeeId === employeeId)
    .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate));
  return empContracts.find((c) => c.status === 'ACTIVE') ?? empContracts[0] ?? null;
}

export function getEffectiveContractTerms(
  contract: LaborContract,
  addenda: LaborContractAddendum[]
): {
  position: string;
  department: string;
  baseSalary: string;
  insuranceSalary: string;
  lunchAllowance: string;
  phoneAllowance: string;
  uniformAllowance: string;
  transportAllowance: string;
  positionAllowance: string;
  otherAllowance: string;
  latestEffectiveDate: string;
  addendumCount: number;
} {
  const matching = addenda
    .filter((a) => a.contractId === contract.id)
    .sort(
      (a, b) =>
        b.effectiveDate.localeCompare(a.effectiveDate) || b.updatedAt.localeCompare(a.updatedAt)
    );
  const latest = matching[0];
  if (!latest) {
    return {
      position: contract.position,
      department: contract.department,
      baseSalary: contract.baseSalary,
      insuranceSalary: contract.insuranceSalary,
      lunchAllowance: contract.lunchAllowance,
      phoneAllowance: contract.phoneAllowance,
      uniformAllowance: contract.uniformAllowance,
      transportAllowance: contract.transportAllowance,
      positionAllowance: contract.positionAllowance,
      otherAllowance: contract.otherAllowance,
      latestEffectiveDate: contract.effectiveDate,
      addendumCount: 0,
    };
  }
  return {
    position: latest.newPosition,
    department: latest.newDepartment,
    baseSalary: latest.newBaseSalary,
    insuranceSalary: latest.newInsuranceSalary,
    lunchAllowance: latest.newLunchAllowance,
    phoneAllowance: latest.newPhoneAllowance,
    uniformAllowance: latest.newUniformAllowance,
    transportAllowance: latest.newTransportAllowance,
    positionAllowance: latest.newPositionAllowance,
    otherAllowance: latest.newOtherAllowance,
    latestEffectiveDate: latest.effectiveDate,
    addendumCount: matching.length,
  };
}

export interface PendingSalaryAddendumSuggestion {
  key: string;
  employee: PayrollEmployee;
  contract: LaborContract;
  source: 'MONTHLY_PAYROLL' | 'EMPLOYEE_PROFILE';
  month?: number;
  effectiveDate: string;
  oldBaseSalary: string;
  newBaseSalary: string;
  oldInsuranceSalary: string;
  newInsuranceSalary: string;
  reasonType: AddendumChangeReason;
  reasonText: string;
}

/**
 * Automatically detects salary or BHXH salary changes in 12-month payroll overrides
 * (or updated employee profiles) that do not yet have a corresponding Labor Contract Addendum.
 */
export function detectPendingSalaryChanges(params: {
  year: number;
  employees: PayrollEmployee[];
  contracts: LaborContract[];
  addenda: LaborContractAddendum[];
  months: PayrollMonthRecord[];
}): PendingSalaryAddendumSuggestion[] {
  const { year, employees, contracts, addenda, months } = params;
  const suggestions: PendingSalaryAddendumSuggestion[] = [];
  const sortedMonths = [...months].filter((m) => m.year === year).sort((a, b) => a.month - b.month);

  for (const emp of employees) {
    // Ngừng theo dõi & không cảnh báo lập Phụ lục đối với nhân sự đã nghỉ việc (lưu trữ)
    if (emp.active === false) continue;
    const activeContract = getActiveContractForEmployee(emp.id, contracts);
    if (!activeContract || activeContract.status === 'TERMINATED') continue;

    const empAddenda = addenda
      .filter((a) => a.contractId === activeContract.id)
      .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));

    let runningBase = D(activeContract.baseSalary || '0');
    let runningIns = D(activeContract.insuranceSalary || '0');
    let foundMonthlyChange = false;

    for (const m of sortedMonths) {
      const monthStart = `${year}-${String(m.month).padStart(2, '0')}-01`;
      // Advance running terms with any addenda effective on or before this month
      for (const add of empAddenda) {
        if (add.effectiveDate <= monthStart) {
          runningBase = D(add.newBaseSalary || '0');
          runningIns = D(add.newInsuranceSalary || '0');
        }
      }

      const adj = m.adjustments[emp.id];
      const row = m.rows.find((r) => r.employeeId === emp.id);
      if (!row) continue;

      const hasManualBase = Boolean(adj?.manualBaseSalary && adj.baseSalaryOverride);
      const hasManualIns = Boolean(adj?.insuranceSalaryOverride);
      if (!hasManualBase && !hasManualIns) continue;

      const nextBase = hasManualBase ? D(adj!.baseSalaryOverride!) : runningBase;
      const nextIns = hasManualIns ? D(adj!.insuranceSalaryOverride!) : runningIns;

      const baseChanged = !nextBase.eq(runningBase);
      const insChanged = !nextIns.eq(runningIns);

      if (baseChanged || insChanged) {
        // Check if an addendum already exists in this month matching these numbers
        const monthPrefix = `${year}-${String(m.month).padStart(2, '0')}`;
        const alreadyCovered = empAddenda.some(
          (a) =>
            a.effectiveDate.startsWith(monthPrefix) &&
            D(a.newBaseSalary || '0').eq(nextBase) &&
            D(a.newInsuranceSalary || '0').eq(nextIns)
        );
        if (!alreadyCovered) {
          const reasonType: AddendumChangeReason =
            baseChanged ? 'SALARY_ADJUSTMENT' : 'INSURANCE_ADJUSTMENT';
          suggestions.push({
            key: `m_${emp.id}_${year}_${m.month}`,
            employee: emp,
            contract: activeContract,
            source: 'MONTHLY_PAYROLL',
            month: m.month,
            effectiveDate: monthStart,
            oldBaseSalary: runningBase.toFixed(0),
            newBaseSalary: nextBase.toFixed(0),
            oldInsuranceSalary: runningIns.toFixed(0),
            newInsuranceSalary: nextIns.toFixed(0),
            reasonType,
            reasonText:
              baseChanged && insChanged
                ? `Điều chỉnh mức lương cơ bản và mức lương đóng BHXH áp dụng từ Tháng ${m.month}/${year}.`
                : baseChanged
                ? `Điều chỉnh mức lương cơ bản áp dụng từ Tháng ${m.month}/${year}.`
                : `Điều chỉnh mức lương tham gia BHXH áp dụng từ Tháng ${m.month}/${year}.`,
          });
          foundMonthlyChange = true;
        }
        runningBase = nextBase;
        runningIns = nextIns;
      }
    }

    // Also check if employee master profile baseSalary / insuranceSalary differs from latest contract/addendum
    if (!foundMonthlyChange) {
      const effectiveTerms = getEffectiveContractTerms(activeContract, addenda);
      const empBase = D(emp.baseSalary || '0');
      const empIns = D(emp.insuranceSalary || '0');
      const effBase = D(effectiveTerms.baseSalary || '0');
      const effIns = D(effectiveTerms.insuranceSalary || '0');
      const baseChanged = !empBase.eq(effBase);
      const insChanged = emp.enableInsurance && !empIns.eq(effIns);

      if (baseChanged || insChanged) {
        const todayIso = new Date().toISOString().slice(0, 10);
        const effMonthStart = `${year}-${String(new Date().getMonth() + 1).padStart(2, '0')}-01`;
        const effectiveDate = todayIso.startsWith(String(year)) ? effMonthStart : `${year}-01-01`;
        const reasonType: AddendumChangeReason = baseChanged
          ? 'SALARY_ADJUSTMENT'
          : 'INSURANCE_ADJUSTMENT';
        suggestions.push({
          key: `p_${emp.id}_${activeContract.id}`,
          employee: emp,
          contract: activeContract,
          source: 'EMPLOYEE_PROFILE',
          effectiveDate,
          oldBaseSalary: effBase.toFixed(0),
          newBaseSalary: empBase.toFixed(0),
          oldInsuranceSalary: effIns.toFixed(0),
          newInsuranceSalary: empIns.toFixed(0),
          reasonType,
          reasonText: ADDENDUM_REASON_DEFAULT_TEXT[reasonType],
        });
      }
    }
  }

  return suggestions;
}

function escapeHtml(text: string | undefined | null): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sumAllowances(obj: {
  lunchAllowance?: string;
  phoneAllowance?: string;
  uniformAllowance?: string;
  transportAllowance?: string;
  positionAllowance?: string;
  otherAllowance?: string;
}): string {
  return D(obj.lunchAllowance || '0')
    .plus(D(obj.phoneAllowance || '0'))
    .plus(D(obj.uniformAllowance || '0'))
    .plus(D(obj.transportAllowance || '0'))
    .plus(D(obj.positionAllowance || '0'))
    .plus(D(obj.otherAllowance || '0'))
    .toFixed(0);
}

export function extractProvinceFromAddress(address?: string): string {
  const clean = (address || '').trim();
  if (!clean) return '……';
  const parts = clean
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) return '……';
  const last = parts[parts.length - 1];
  // Avoid returning "Việt Nam" if country is at the end
  if (/^vi[ệe]t\s*nam$/i.test(last) && parts.length >= 2) {
    return parts[parts.length - 2];
  }
  return last.length <= 42 ? last : '……';
}

const LEGAL_DOC_STYLES = `
  @page { size: A4 portrait; margin: 16mm 16mm 16mm 22mm; }
  * { box-sizing: border-box; }
  body {
    font-family: "Times New Roman", Times, Georgia, serif;
    font-size: 12.5pt;
    line-height: 1.48;
    color: #111827;
    margin: 0;
    padding: 0;
    background: #ffffff;
  }
  .doc-wrap { max-width: 100%; }
  .header-grid { width: 100%; border-collapse: collapse; table-layout: fixed; margin-bottom: 10px; }
  .header-grid td { vertical-align: top; padding: 0 4px; }
  .org-name { font-size: 11pt; font-weight: bold; text-transform: uppercase; text-align: center; line-height: 1.35; }
  .doc-no { font-size: 11.5pt; text-align: center; margin-top: 4px; }
  .motto-top { font-size: 11pt; font-weight: bold; text-transform: uppercase; text-align: center; line-height: 1.35; }
  .motto-sub { font-size: 12pt; font-weight: bold; text-align: center; margin-top: 2px; }
  .motto-line { width: 155px; height: 1px; background: #111827; margin: 4px auto 0; }
  .date-place { font-size: 11.5pt; font-style: italic; text-align: right; margin: 10px 0 8px; }
  .doc-title { font-size: 14.5pt; font-weight: bold; text-transform: uppercase; text-align: center; margin: 6px 0 3px; letter-spacing: 0.3px; }
  .doc-subtitle { font-size: 12pt; font-style: italic; text-align: center; margin: 0 0 12px; }
  .legal-basis { font-style: italic; margin: 3px 0; text-indent: 22px; text-align: justify; }
  .party-heading { font-weight: bold; text-transform: uppercase; margin: 11px 0 5px; font-size: 12pt; }
  .info-table { width: 100%; border-collapse: collapse; table-layout: fixed; margin: 2px 0 7px; }
  .info-table td { padding: 2.5px 6px 2.5px 0; vertical-align: top; font-size: 12pt; word-wrap: break-word; }
  .info-label { color: #1f2937; white-space: nowrap; }
  .article-title { font-weight: bold; margin: 11px 0 4px; font-size: 12.5pt; }
  p { margin: 3px 0 5px; text-align: justify; }
  ul.clause-list { margin: 3px 0 6px 20px; padding: 0; }
  ul.clause-list li { margin-bottom: 3.5px; text-align: justify; }
  .data-table { width: 100%; border-collapse: collapse; margin: 8px 0 10px; font-size: 11.5pt; }
  .data-table th, .data-table td { border: 1px solid #334155; padding: 5px 7px; vertical-align: middle; }
  .data-table th { background: #f1f5f9; font-weight: bold; text-align: center; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .center { text-align: center; }
  .bold { font-weight: bold; }
  .sign-table { width: 100%; border-collapse: collapse; margin-top: 20px; page-break-inside: avoid; }
  .sign-table td { width: 50%; text-align: center; vertical-align: top; padding: 4px 10px; }
  .sign-title { font-weight: bold; text-transform: uppercase; font-size: 12pt; }
  .sign-sub { font-style: italic; font-size: 10.5pt; color: #374151; }
  .sign-space { height: 76px; }
  .sign-name { font-weight: bold; font-size: 12pt; }
  .badge-ok { color: #065f46; font-weight: bold; }
  .badge-miss { color: #991b1b; }
`;

export function wrapStandaloneLegalDocHtml(title: string, bodyHtml: string): string {
  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title)}</title>
  <style>${LEGAL_DOC_STYLES}</style>
</head>
<body>
  <div class="doc-wrap">${bodyHtml}</div>
</body>
</html>`;
}

function buildContractCompensationTableHtml(contract: LaborContract): {
  tableHtml: string;
  totalAllow: string;
  totalComp: string;
} {
  const totalAllow = sumAllowances(contract);
  const totalComp = D(contract.baseSalary || '0').plus(D(totalAllow)).toFixed(0);
  const isProbation = contract.contractKind === 'PROBATION';

  const allowanceRows = [
    ['Phụ cấp ăn trưa', contract.lunchAllowance],
    ['Phụ cấp điện thoại', contract.phoneAllowance],
    ['Phụ cấp trang phục', contract.uniformAllowance],
    ['Phụ cấp xăng xe / đi lại', contract.transportAllowance],
    ['Phụ cấp chức vụ', contract.positionAllowance],
    ['Phụ cấp khác', contract.otherAllowance],
  ].filter(([, amt]) => D(amt || '0').gt(0));

  const tableHtml = `<table class="data-table">
      <thead>
        <tr>
          <th style="width: 8%">STT</th>
          <th>Khoản mục thu nhập / căn cứ đóng BHXH</th>
          <th style="width: 28%">Mức áp dụng (VNĐ/tháng)</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td class="center">1</td>
          <td><strong>Mức lương chính (Lương cơ bản)</strong>${isProbation && contract.probationSalaryPercent ? ` (${contract.probationSalaryPercent}% lương chính thức)` : ''}</td>
          <td class="num bold">${formatVND(contract.baseSalary)}</td>
        </tr>
        ${allowanceRows
          .map(
            ([label, amt], idx) => `<tr>
          <td class="center">${idx + 2}</td>
          <td>${escapeHtml(label)}</td>
          <td class="num">${formatVND(amt)}</td>
        </tr>`
          )
          .join('')}
        <tr>
          <td colspan="2" class="bold">Tổng thu nhập định mức hàng tháng (chưa gồm thưởng KPI/OT)</td>
          <td class="num bold">${formatVND(totalComp)}</td>
        </tr>
        <tr>
          <td colspan="2"><em>Mức tiền lương làm căn cứ đóng BHXH, BHYT, BHTN</em></td>
          <td class="num">${contract.enableInsurance ? formatVND(contract.insuranceSalary || contract.baseSalary) : 'Không thuộc diện đóng'}</td>
        </tr>
      </tbody>
    </table>`;

  return { tableHtml, totalAllow, totalComp };
}

export function buildLaborContractBodyHtml(params: {
  company: CompanyProfile;
  signatory: HrCompanySignatory;
  employee: PayrollEmployee;
  contract: LaborContract;
  customTemplateHtml?: string;
}): string {
  const { company, signatory, employee, contract, customTemplateHtml } = params;
  const { tableHtml, totalAllow, totalComp } = buildContractCompensationTableHtml(contract);
  const isProbation = contract.contractKind === 'PROBATION';
  const docHeading = isProbation ? 'HỢP ĐỒNG THỬ VIỆC' : 'HỢP ĐỒNG LAO ĐỘNG';
  const repName = contract.representativeName || signatory.representativeName || '........................................';
  const repTitle = contract.representativeTitle || signatory.representativeTitle || 'Giám đốc';
  const workPlace = contract.workPlace || signatory.defaultWorkPlace || company.address || 'Tại trụ sở Công ty';
  const province = extractProvinceFromAddress(company.address || workPlace);

  if (customTemplateHtml && customTemplateHtml.trim()) {
    const tokens: Record<string, string> = {
      '{{TEN_CONG_TY}}': company.name || '—',
      '{{TEN_CONG_TY_IN_HOA}}': (company.name || '—').toUpperCase(),
      '{{MST_CONG_TY}}': company.mst || '—',
      '{{DIA_CHI_CONG_TY}}': company.address || '—',
      '{{TINH_THANH}}': province,
      '{{DIEN_THOAI_CONG_TY}}': signatory.companyPhone || '—',
      '{{DAI_DIEN_BEN_A}}': repName,
      '{{CHUC_VU_BEN_A}}': repTitle,
      '{{QUOC_TICH_BEN_A}}': signatory.representativeNationality || 'Việt Nam',
      '{{SO_HOP_DONG}}': contract.contractNumber || '—',
      '{{LOAI_HOP_DONG}}': CONTRACT_KIND_LABELS[contract.contractKind],
      '{{NGAY_KY}}': formatDateVN(contract.signedDate),
      '{{NGAY_KY_CHU}}': formatDateLongVN(contract.signedDate),
      '{{NGAY_HIEU_LUC}}': formatDateVN(contract.effectiveDate),
      '{{NGAY_HET_HAN}}': contract.expiryDate ? formatDateVN(contract.expiryDate) : 'Không xác định thời hạn',
      '{{CHUC_DANH}}': contract.position || '—',
      '{{PHONG_BAN}}': contract.department || 'Văn phòng',
      '{{DIA_DIEM_LAM_VIEC}}': workPlace,
      '{{THOI_GIAN_LAM_VIEC}}': contract.workingHours || '08 giờ/ngày, từ Thứ 2 đến Thứ 7 (nghỉ Chủ nhật)',
      '{{MO_TA_CONG_VIEC}}':
        contract.jobDescription ||
        `Thực hiện các nhiệm vụ chuyên môn theo chức danh ${contract.position} và sự phân công hợp pháp của Ban Giám đốc.`,
      '{{NGAY_TRA_LUONG}}': String(contract.payDay || 5).padStart(2, '0'),
      '{{HINH_THUC_TRA_LUONG}}': contract.payMethod === 'CASH' ? 'tiền mặt' : 'chuyển khoản ngân hàng',
      '{{HO_TEN_NLD}}': employee.fullName || '—',
      '{{HO_TEN_NLD_IN_HOA}}': (employee.fullName || '—').toUpperCase(),
      '{{MA_NV}}': employee.code || '—',
      '{{GIOI_TINH}}': employee.gender === 'NU' ? 'Nữ' : 'Nam',
      '{{NGAY_SINH}}': formatDateVN(employee.birthDate),
      '{{QUOC_TICH_NLD}}': employee.nationality || 'Việt Nam',
      '{{SO_CCCD}}': employee.cccd || '—',
      '{{NGAY_CAP_CCCD}}': formatDateVN(employee.cccdIssueDate),
      '{{NOI_CAP_CCCD}}': employee.cccdIssuePlace || 'Cục Cảnh sát QLHC về TTXH',
      '{{THUONG_TRU}}': employee.permanentAddress || employee.address || '—',
      '{{CHO_O_HIEN_TAI}}': employee.address || employee.permanentAddress || '—',
      '{{TRINH_DO}}': employee.education || '—',
      '{{SDT_NLD}}': employee.phone || '—',
      '{{EMAIL_NLD}}': employee.email || '—',
      '{{MST_CA_NHAN}}': employee.taxCode || '—',
      '{{SO_BHXH}}': employee.socialInsuranceNo || '—',
      '{{STK_NGAN_HANG}}': employee.bankAccount
        ? `${employee.bankAccount}${employee.bankName ? ` — ${employee.bankName}` : ''}`
        : '—',
      '{{LUONG_CO_BAN}}': `${formatVND(contract.baseSalary)} đ`,
      '{{LUONG_CO_BAN_BANG_CHU}}': vietnameseAmountToWords(contract.baseSalary),
      '{{LUONG_BHXH}}': contract.enableInsurance
        ? `${formatVND(contract.insuranceSalary || contract.baseSalary)} đ`
        : 'Không thuộc diện đóng',
      '{{PC_AN_TRUA}}': `${formatVND(contract.lunchAllowance)} đ`,
      '{{PC_DIEN_THOAI}}': `${formatVND(contract.phoneAllowance)} đ`,
      '{{PC_TRANG_PHUC}}': `${formatVND(contract.uniformAllowance)} đ`,
      '{{PC_XANG_XE}}': `${formatVND(contract.transportAllowance)} đ`,
      '{{PC_CHUC_VU}}': `${formatVND(contract.positionAllowance)} đ`,
      '{{PC_KHAC}}': `${formatVND(contract.otherAllowance)} đ`,
      '{{TONG_PHU_CAP}}': `${formatVND(totalAllow)} đ`,
      '{{TONG_THU_NHAP}}': `${formatVND(totalComp)} đ`,
      '{{TONG_THU_NHAP_BANG_CHU}}': vietnameseAmountToWords(totalComp),
    };
    return renderHrTemplateWithTokens(customTemplateHtml, tokens, {
      '{{BANG_LUONG_PHU_CAP}}': tableHtml,
    });
  }

  return `<table class="header-grid">
      <tr>
        <td style="width: 45%">
          <div class="org-name">${escapeHtml(company.name)}</div>
          <div class="doc-no">Số: <strong>${escapeHtml(contract.contractNumber)}</strong></div>
        </td>
        <td style="width: 55%">
          <div class="motto-top">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</div>
          <div class="motto-sub">Độc lập – Tự do – Hạnh phúc</div>
          <div class="motto-line"></div>
        </td>
      </tr>
    </table>

    <div class="date-place">${escapeHtml(province)}, ${escapeHtml(formatDateLongVN(contract.signedDate))}</div>
    <div class="doc-title">${escapeHtml(docHeading)}</div>
    <div class="doc-subtitle">(${escapeHtml(CONTRACT_KIND_LABELS[contract.contractKind])})</div>

    <p class="legal-basis">- Căn cứ Bộ luật Lao động số 45/2019/QH14 ngày 20/11/2019 và các văn bản hướng dẫn thi hành;</p>
    <p class="legal-basis">- Căn cứ nhu cầu công việc và năng lực, thỏa thuận tự nguyện của hai bên.</p>

    <p>Hôm nay, ${escapeHtml(formatDateLongVN(contract.signedDate))}, tại ${escapeHtml(company.name)}, chúng tôi gồm có:</p>

    <div class="party-heading">I. BÊN SỬ DỤNG LAO ĐỘNG (BÊN A): ${escapeHtml(company.name)}</div>
    <table class="info-table">
      <colgroup>
        <col style="width: 24%" />
        <col style="width: 34%" />
        <col style="width: 16%" />
        <col style="width: 26%" />
      </colgroup>
      <tr>
        <td class="info-label">Mã số thuế:</td>
        <td><strong>${escapeHtml(company.mst || '—')}</strong></td>
        <td class="info-label">Điện thoại:</td>
        <td>${escapeHtml(signatory.companyPhone || '—')}</td>
      </tr>
      <tr>
        <td class="info-label">Địa chỉ trụ sở:</td>
        <td colspan="3">${escapeHtml(company.address || '—')}</td>
      </tr>
      <tr>
        <td class="info-label">Người đại diện:</td>
        <td><strong>${escapeHtml(repName)}</strong></td>
        <td class="info-label">Chức vụ:</td>
        <td>${escapeHtml(repTitle)}</td>
      </tr>
      <tr>
        <td class="info-label">Quốc tịch:</td>
        <td colspan="3">${escapeHtml(signatory.representativeNationality || 'Việt Nam')}</td>
      </tr>
    </table>

    <div class="party-heading">II. NGƯỜI LAO ĐỘNG (BÊN B): ${escapeHtml(employee.fullName)}</div>
    <table class="info-table">
      <colgroup>
        <col style="width: 24%" />
        <col style="width: 34%" />
        <col style="width: 16%" />
        <col style="width: 26%" />
      </colgroup>
      <tr>
        <td class="info-label">Mã nhân sự:</td>
        <td><strong>${escapeHtml(employee.code)}</strong></td>
        <td class="info-label">Giới tính:</td>
        <td>${employee.gender === 'NU' ? 'Nữ' : 'Nam'}</td>
      </tr>
      <tr>
        <td class="info-label">Ngày sinh:</td>
        <td>${escapeHtml(formatDateVN(employee.birthDate))}</td>
        <td class="info-label">Quốc tịch:</td>
        <td>${escapeHtml(employee.nationality || 'Việt Nam')}</td>
      </tr>
      <tr>
        <td class="info-label">Số CCCD/CMND:</td>
        <td><strong>${escapeHtml(employee.cccd || '—')}</strong></td>
        <td class="info-label">Ngày cấp:</td>
        <td>${escapeHtml(formatDateVN(employee.cccdIssueDate))}</td>
      </tr>
      <tr>
        <td class="info-label">Nơi cấp CCCD:</td>
        <td colspan="3">${escapeHtml(employee.cccdIssuePlace || 'Cục Cảnh sát QLHC về TTXH')}</td>
      </tr>
      <tr>
        <td class="info-label">Hộ khẩu thường trú:</td>
        <td colspan="3">${escapeHtml(employee.permanentAddress || employee.address || '—')}</td>
      </tr>
      <tr>
        <td class="info-label">Chỗ ở hiện tại:</td>
        <td colspan="3">${escapeHtml(employee.address || employee.permanentAddress || '—')}</td>
      </tr>
      <tr>
        <td class="info-label">Trình độ chuyên môn:</td>
        <td>${escapeHtml(employee.education || '—')}</td>
        <td class="info-label">Điện thoại:</td>
        <td>${escapeHtml(employee.phone || '—')}</td>
      </tr>
      <tr>
        <td class="info-label">Mã số thuế cá nhân:</td>
        <td>${escapeHtml(employee.taxCode || '—')}</td>
        <td class="info-label">Mã số BHXH:</td>
        <td>${escapeHtml(employee.socialInsuranceNo || '—')}</td>
      </tr>
      <tr>
        <td class="info-label">Tài khoản nhận lương:</td>
        <td colspan="3">${escapeHtml(employee.bankAccount ? `${employee.bankAccount}${employee.bankName ? ` — ${employee.bankName}` : ''}` : '—')}</td>
      </tr>
    </table>

    <p>Hai bên cùng thỏa thuận ký kết ${escapeHtml(docHeading)} và cam kết thực hiện đúng các điều khoản sau đây:</p>

    <div class="article-title">Điều 1. Thời hạn và công việc hợp đồng</div>
    <ul class="clause-list">
      <li><strong>Loại hợp đồng:</strong> ${escapeHtml(CONTRACT_KIND_LABELS[contract.contractKind])}.</li>
      <li><strong>Thời hạn hiệu lực:</strong> Từ ngày <strong>${escapeHtml(formatDateVN(contract.effectiveDate))}</strong>${contract.expiryDate ? ` đến hết ngày <strong>${escapeHtml(formatDateVN(contract.expiryDate))}</strong>` : ' (không xác định thời hạn)'}.</li>
      <li><strong>Địa điểm làm việc:</strong> ${escapeHtml(workPlace)}.</li>
      <li><strong>Chức danh / Bộ phận:</strong> <strong>${escapeHtml(contract.position)}</strong> — ${escapeHtml(contract.department || 'Văn phòng')}.</li>
      <li><strong>Công việc phải làm:</strong> ${escapeHtml(contract.jobDescription || `Thực hiện các nhiệm vụ chuyên môn theo chức danh ${contract.position} và sự phân công hợp pháp của Ban Giám đốc / quản lý trực tiếp.`)}.</li>
    </ul>

    <div class="article-title">Điều 2. Chế độ làm việc và thời giờ nghỉ ngơi</div>
    <ul class="clause-list">
      <li><strong>Thời giờ làm việc:</strong> ${escapeHtml(contract.workingHours || '08 giờ/ngày, từ Thứ 2 đến Thứ 7 (nghỉ Chủ nhật)')}.</li>
      <li><strong>Chế độ nghỉ ngơi:</strong> Nghỉ hàng tuần, nghỉ Lễ, Tết và nghỉ phép năm có hưởng lương (12 ngày/năm đối với người làm đủ 12 tháng) theo quy định của Bộ luật Lao động 2019 và Nội quy Công ty.</li>
      <li>Được trang bị phương tiện, công cụ, dụng cụ cần thiết để hoàn thành công việc được giao.</li>
    </ul>

    <div class="article-title">Điều 3. Tiền lương, phụ cấp và chế độ thanh toán</div>
    ${tableHtml}
    <p><em>(Bằng chữ tổng thu nhập định mức: <strong>${escapeHtml(vietnameseAmountToWords(totalComp))}</strong>).</em></p>
    <ul class="clause-list">
      <li><strong>Hình thức &amp; Kỳ hạn trả lương:</strong> Thanh toán 01 lần/tháng bằng ${contract.payMethod === 'CASH' ? 'tiền mặt' : 'chuyển khoản ngân hàng'} vào ngày <strong>${String(contract.payDay || 5).padStart(2, '0')}</strong> hàng tháng (nếu trùng ngày nghỉ sẽ chuyển vào ngày làm việc kế tiếp).</li>
      <li><strong>Chế độ nâng lương &amp; thưởng:</strong> Xem xét điều chỉnh lương định kỳ theo hiệu quả công việc và tình hình sản xuất kinh doanh của Công ty; mọi thay đổi về lương/phụ cấp sẽ được hai bên lập thành <strong>Phụ lục Hợp đồng lao động</strong>.</li>
    </ul>

    <div class="article-title">Điều 4. Bảo hiểm xã hội, Bảo hiểm y tế, Bảo hiểm thất nghiệp và Thuế TNCN</div>
    <ul class="clause-list">
      <li>${
        contract.enableInsurance
          ? `Hai bên thực hiện trích nộp đầy đủ BHXH, BHYT, BHTN theo quy định pháp luật hiện hành trên mức lương đóng BHXH là <strong>${formatVND(contract.insuranceSalary || contract.baseSalary)} đ/tháng</strong> (NLĐ chịu 10,5%; Công ty đóng 21,5%).`
          : 'Người lao động hiện không thuộc đối tượng tham gia BHXH bắt buộc tại Công ty theo loại hợp đồng đã thỏa thuận (hoặc đã tham gia tại đơn vị khác).'
      }</li>
      <li><strong>Thuế thu nhập cá nhân (TNCN):</strong> Bên A có trách nhiệm khấu trừ, kê khai và nộp thay thuế TNCN (nếu phát sinh) theo quy định pháp luật thuế hiện hành.</li>
    </ul>

    <div class="article-title">Điều 5. Quyền lợi và nghĩa vụ của Người lao động (Bên B)</div>
    <ul class="clause-list">
      <li>Được hưởng đầy đủ tiền lương, phụ cấp, ngày nghỉ và các chế độ phúc lợi theo thỏa thuận tại Hợp đồng này và quy chế Công ty.</li>
      <li>Hoàn thành công việc được giao đúng tiến độ, chất lượng; chấp hành nghiêm Nội quy lao động, quy trình an toàn lao động và bảo mật tuyệt đối thông tin kinh doanh, dữ liệu khách hàng, tài chính của Công ty.</li>
      <li>Thông báo kịp thời khi thay đổi thông tin cá nhân, số tài khoản ngân hàng hoặc hồ sơ giảm trừ người phụ thuộc.</li>
    </ul>

    <div class="article-title">Điều 6. Quyền lợi và nghĩa vụ của Người sử dụng lao động (Bên A)</div>
    <ul class="clause-list">
      <li>Bảo đảm việc làm và thực hiện đầy đủ các cam kết về tiền lương, bảo hiểm, điều kiện làm việc cho Người lao động.</li>
      <li>Có quyền điều hành, phân công công việc, đánh giá hiệu quả và xử lý kỷ luật lao động hoặc chấm dứt hợp đồng theo đúng quy định của Bộ luật Lao động 2019 và Nội quy Công ty.</li>
    </ul>

    <div class="article-title">Điều 7. Điều khoản thi hành</div>
    <ul class="clause-list">
      <li>Những vấn đề về lao động không ghi trong Hợp đồng này được áp dụng theo Nội quy lao động của Công ty và Bộ luật Lao động hiện hành.</li>
      <li>Hợp đồng này được lập thành <strong>02 (hai) bản</strong> có giá trị pháp lý như nhau, mỗi bên giữ 01 (một) bản và có hiệu lực kể từ ngày <strong>${escapeHtml(formatDateVN(contract.effectiveDate))}</strong>.</li>
      ${contract.note ? `<li><strong>Ghi chú thêm:</strong> ${escapeHtml(contract.note)}</li>` : ''}
    </ul>

    <table class="sign-table">
      <tr>
        <td>
          <div class="sign-title">NGƯỜI LAO ĐỘNG (BÊN B)</div>
          <div class="sign-sub">(Ký, ghi rõ họ tên)</div>
          <div class="sign-space"></div>
          <div class="sign-name">${escapeHtml(employee.fullName)}</div>
        </td>
        <td>
          <div class="sign-title">NGƯỜI SỬ DỤNG LAO ĐỘNG (BÊN A)</div>
          <div class="sign-sub">(Ký tên, ghi rõ họ tên và đóng dấu)</div>
          <div class="sign-space"></div>
          <div class="sign-name">${escapeHtml(repName)}</div>
        </td>
      </tr>
    </table>`;
}

export function buildLaborContractHtml(params: {
  company: CompanyProfile;
  signatory: HrCompanySignatory;
  employee: PayrollEmployee;
  contract: LaborContract;
  customTemplateHtml?: string;
}): string {
  const docHeading =
    params.contract.contractKind === 'PROBATION' ? 'HỢP ĐỒNG THỬ VIỆC' : 'HỢP ĐỒNG LAO ĐỘNG';
  const bodyHtml = buildLaborContractBodyHtml(params);
  return wrapStandaloneLegalDocHtml(`${docHeading} - ${params.contract.contractNumber}`, bodyHtml);
}

function buildAddendumCompareTableHtml(addendum: LaborContractAddendum): {
  tableHtml: string;
  oldTotalComp: string;
  newTotalComp: string;
} {
  const oldTotalAllow = sumAllowances({
    lunchAllowance: addendum.oldLunchAllowance,
    phoneAllowance: addendum.oldPhoneAllowance,
    uniformAllowance: addendum.oldUniformAllowance,
    transportAllowance: addendum.oldTransportAllowance,
    positionAllowance: addendum.oldPositionAllowance,
    otherAllowance: addendum.oldOtherAllowance,
  });
  const newTotalAllow = sumAllowances({
    lunchAllowance: addendum.newLunchAllowance,
    phoneAllowance: addendum.newPhoneAllowance,
    uniformAllowance: addendum.newUniformAllowance,
    transportAllowance: addendum.newTransportAllowance,
    positionAllowance: addendum.newPositionAllowance,
    otherAllowance: addendum.newOtherAllowance,
  });
  const oldTotalComp = D(addendum.oldBaseSalary || '0').plus(D(oldTotalAllow));
  const newTotalComp = D(addendum.newBaseSalary || '0').plus(D(newTotalAllow));

  const compareRows: { label: string; oldVal: string; newVal: string; isMoney: boolean }[] = [];
  if (addendum.oldPosition !== addendum.newPosition || addendum.oldDepartment !== addendum.newDepartment) {
    compareRows.push({
      label: 'Chức danh / Phòng ban',
      oldVal: `${addendum.oldPosition}${addendum.oldDepartment ? ` (${addendum.oldDepartment})` : ''}`,
      newVal: `${addendum.newPosition}${addendum.newDepartment ? ` (${addendum.newDepartment})` : ''}`,
      isMoney: false,
    });
  }
  compareRows.push({
    label: 'Mức lương cơ bản (VNĐ/tháng)',
    oldVal: addendum.oldBaseSalary || '0',
    newVal: addendum.newBaseSalary || '0',
    isMoney: true,
  });
  compareRows.push({
    label: 'Mức lương đóng BHXH (VNĐ/tháng)',
    oldVal: addendum.oldInsuranceSalary || '0',
    newVal: addendum.newInsuranceSalary || '0',
    isMoney: true,
  });

  const allowanceComparePairs: [string, string, string][] = [
    ['Phụ cấp ăn trưa', addendum.oldLunchAllowance, addendum.newLunchAllowance],
    ['Phụ cấp điện thoại', addendum.oldPhoneAllowance, addendum.newPhoneAllowance],
    ['Phụ cấp trang phục', addendum.oldUniformAllowance, addendum.newUniformAllowance],
    ['Phụ cấp xăng xe / đi lại', addendum.oldTransportAllowance, addendum.newTransportAllowance],
    ['Phụ cấp chức vụ', addendum.oldPositionAllowance, addendum.newPositionAllowance],
    ['Phụ cấp khác', addendum.oldOtherAllowance, addendum.newOtherAllowance],
  ];
  for (const [label, o, n] of allowanceComparePairs) {
    if (!D(o || '0').eq(D(n || '0')) || D(n || '0').gt(0)) {
      compareRows.push({ label, oldVal: o || '0', newVal: n || '0', isMoney: true });
    }
  }

  const totalDiff = newTotalComp.minus(oldTotalComp);
  const totalDiffText = totalDiff.isZero()
    ? '0'
    : `${totalDiff.gt(0) ? '+' : ''}${formatVND(totalDiff)}`;

  const tableHtml = `<table class="data-table">
      <thead>
        <tr>
          <th style="width: 34%">Nội dung điều chỉnh</th>
          <th style="width: 22%">Mức cũ</th>
          <th style="width: 22%">Mức mới áp dụng</th>
          <th style="width: 22%">Chênh lệch</th>
        </tr>
      </thead>
      <tbody>
        ${compareRows
          .map((r) => {
            if (!r.isMoney) {
              return `<tr>
                <td><strong>${escapeHtml(r.label)}</strong></td>
                <td>${escapeHtml(r.oldVal)}</td>
                <td class="bold">${escapeHtml(r.newVal)}</td>
                <td class="center">Thay đổi</td>
              </tr>`;
            }
            const diff = D(r.newVal).minus(D(r.oldVal));
            const diffText = diff.isZero()
              ? 'Không đổi'
              : `${diff.gt(0) ? '+' : ''}${formatVND(diff)}`;
            return `<tr>
              <td>${escapeHtml(r.label)}</td>
              <td class="num">${formatVND(r.oldVal)}</td>
              <td class="num bold">${formatVND(r.newVal)}</td>
              <td class="num ${diff.gt(0) ? 'badge-ok' : ''}">${diffText}</td>
            </tr>`;
          })
          .join('')}
        <tr>
          <td class="bold">Tổng thu nhập định mức (Lương CB + Phụ cấp)</td>
          <td class="num bold">${formatVND(oldTotalComp)}</td>
          <td class="num bold">${formatVND(newTotalComp)}</td>
          <td class="num bold">${totalDiffText}</td>
        </tr>
      </tbody>
    </table>`;

  return {
    tableHtml,
    oldTotalComp: oldTotalComp.toFixed(0),
    newTotalComp: newTotalComp.toFixed(0),
  };
}

export function buildContractAddendumBodyHtml(params: {
  company: CompanyProfile;
  signatory: HrCompanySignatory;
  employee: PayrollEmployee;
  contract: LaborContract;
  addendum: LaborContractAddendum;
  customTemplateHtml?: string;
}): string {
  const { company, signatory, employee, contract, addendum, customTemplateHtml } = params;
  const repName = addendum.representativeName || signatory.representativeName || '........................................';
  const repTitle = addendum.representativeTitle || signatory.representativeTitle || 'Giám đốc';
  const province = extractProvinceFromAddress(company.address || signatory.defaultWorkPlace);
  const { tableHtml, oldTotalComp, newTotalComp } = buildAddendumCompareTableHtml(addendum);

  if (customTemplateHtml && customTemplateHtml.trim()) {
    const tokens: Record<string, string> = {
      '{{TEN_CONG_TY}}': company.name || '—',
      '{{TEN_CONG_TY_IN_HOA}}': (company.name || '—').toUpperCase(),
      '{{MST_CONG_TY}}': company.mst || '—',
      '{{DIA_CHI_CONG_TY}}': company.address || '—',
      '{{TINH_THANH}}': province,
      '{{DIEN_THOAI_CONG_TY}}': signatory.companyPhone || '—',
      '{{DAI_DIEN_BEN_A}}': repName,
      '{{CHUC_VU_BEN_A}}': repTitle,
      '{{QUOC_TICH_BEN_A}}': signatory.representativeNationality || 'Việt Nam',
      '{{HO_TEN_NLD}}': employee.fullName || '—',
      '{{HO_TEN_NLD_IN_HOA}}': (employee.fullName || '—').toUpperCase(),
      '{{MA_NV}}': employee.code || '—',
      '{{GIOI_TINH}}': employee.gender === 'NU' ? 'Nữ' : 'Nam',
      '{{NGAY_SINH}}': formatDateVN(employee.birthDate),
      '{{QUOC_TICH_NLD}}': employee.nationality || 'Việt Nam',
      '{{SO_CCCD}}': employee.cccd || '—',
      '{{NGAY_CAP_CCCD}}': formatDateVN(employee.cccdIssueDate),
      '{{NOI_CAP_CCCD}}': employee.cccdIssuePlace || 'Cục Cảnh sát QLHC về TTXH',
      '{{THUONG_TRU}}': employee.permanentAddress || employee.address || '—',
      '{{CHO_O_HIEN_TAI}}': employee.address || employee.permanentAddress || '—',
      '{{TRINH_DO}}': employee.education || '—',
      '{{SDT_NLD}}': employee.phone || '—',
      '{{EMAIL_NLD}}': employee.email || '—',
      '{{MST_CA_NHAN}}': employee.taxCode || '—',
      '{{SO_BHXH}}': employee.socialInsuranceNo || '—',
      '{{STK_NGAN_HANG}}': employee.bankAccount
        ? `${employee.bankAccount}${employee.bankName ? ` — ${employee.bankName}` : ''}`
        : '—',
      '{{SO_PHU_LUC}}': addendum.addendumNumber || '—',
      '{{SO_HD_GOC}}': addendum.contractNumberRef || contract.contractNumber || '—',
      '{{NGAY_KY_HD_GOC}}': formatDateVN(addendum.contractSignedDateRef || contract.signedDate),
      '{{NGAY_KY}}': formatDateVN(addendum.signedDate),
      '{{NGAY_KY_CHU}}': formatDateLongVN(addendum.signedDate),
      '{{NGAY_HIEU_LUC}}': formatDateVN(addendum.effectiveDate),
      '{{LY_DO_DIEU_CHINH}}': addendum.reasonText || ADDENDUM_REASON_DEFAULT_TEXT[addendum.reasonType],
      '{{CHUC_DANH_CU}}': `${addendum.oldPosition}${addendum.oldDepartment ? ` (${addendum.oldDepartment})` : ''}`,
      '{{CHUC_DANH_MOI}}': `${addendum.newPosition}${addendum.newDepartment ? ` (${addendum.newDepartment})` : ''}`,
      '{{LUONG_CU}}': `${formatVND(addendum.oldBaseSalary)} đ`,
      '{{LUONG_MOI}}': `${formatVND(addendum.newBaseSalary)} đ`,
      '{{LUONG_MOI_BANG_CHU}}': vietnameseAmountToWords(addendum.newBaseSalary),
      '{{BHXH_CU}}': `${formatVND(addendum.oldInsuranceSalary)} đ`,
      '{{BHXH_MOI}}': `${formatVND(addendum.newInsuranceSalary)} đ`,
      '{{TONG_THU_NHAP_CU}}': `${formatVND(oldTotalComp)} đ`,
      '{{TONG_THU_NHAP_MOI}}': `${formatVND(newTotalComp)} đ`,
      '{{TONG_THU_NHAP_MOI_BANG_CHU}}': vietnameseAmountToWords(newTotalComp),
      '{{DIEU_KHOAN_KHAC}}': addendum.otherTerms || '',
    };
    return renderHrTemplateWithTokens(customTemplateHtml, tokens, {
      '{{BANG_SO_SANH_LUONG}}': tableHtml,
    });
  }

  return `<table class="header-grid">
      <tr>
        <td style="width: 45%">
          <div class="org-name">${escapeHtml(company.name)}</div>
          <div class="doc-no">Số: <strong>${escapeHtml(addendum.addendumNumber)}</strong></div>
        </td>
        <td style="width: 55%">
          <div class="motto-top">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</div>
          <div class="motto-sub">Độc lập – Tự do – Hạnh phúc</div>
          <div class="motto-line"></div>
        </td>
      </tr>
    </table>

    <div class="date-place">${escapeHtml(province)}, ${escapeHtml(formatDateLongVN(addendum.signedDate))}</div>
    <div class="doc-title">PHỤ LỤC HỢP ĐỒNG LAO ĐỘNG</div>
    <div class="doc-subtitle">(V/v: ${escapeHtml(ADDENDUM_REASON_LABELS[addendum.reasonType])})</div>

    <p class="legal-basis">- Căn cứ Bộ luật Lao động số 45/2019/QH14 ngày 20/11/2019;</p>
    <p class="legal-basis">- Căn cứ Hợp đồng lao động số <strong>${escapeHtml(addendum.contractNumberRef || contract.contractNumber)}</strong> ký ngày <strong>${escapeHtml(formatDateVN(addendum.contractSignedDateRef || contract.signedDate))}</strong> giữa ${escapeHtml(company.name)} và Ông/Bà <strong>${escapeHtml(employee.fullName)}</strong>;</p>
    <p class="legal-basis">- Căn cứ nhu cầu thực tế và thỏa thuận thống nhất giữa hai bên.</p>

    <p>Hôm nay, ${escapeHtml(formatDateLongVN(addendum.signedDate))}, tại ${escapeHtml(company.name)}, chúng tôi gồm có:</p>

    <div class="party-heading">I. BÊN SỬ DỤNG LAO ĐỘNG (BÊN A): ${escapeHtml(company.name)}</div>
    <table class="info-table">
      <colgroup>
        <col style="width: 24%" />
        <col style="width: 34%" />
        <col style="width: 16%" />
        <col style="width: 26%" />
      </colgroup>
      <tr>
        <td class="info-label">Mã số thuế:</td>
        <td><strong>${escapeHtml(company.mst || '—')}</strong></td>
        <td class="info-label">Điện thoại:</td>
        <td>${escapeHtml(signatory.companyPhone || '—')}</td>
      </tr>
      <tr>
        <td class="info-label">Địa chỉ trụ sở:</td>
        <td colspan="3">${escapeHtml(company.address || '—')}</td>
      </tr>
      <tr>
        <td class="info-label">Người đại diện:</td>
        <td><strong>${escapeHtml(repName)}</strong></td>
        <td class="info-label">Chức vụ:</td>
        <td>${escapeHtml(repTitle)}</td>
      </tr>
    </table>

    <div class="party-heading">II. NGƯỜI LAO ĐỘNG (BÊN B): ${escapeHtml(employee.fullName)}</div>
    <table class="info-table">
      <colgroup>
        <col style="width: 24%" />
        <col style="width: 34%" />
        <col style="width: 16%" />
        <col style="width: 26%" />
      </colgroup>
      <tr>
        <td class="info-label">Mã nhân sự:</td>
        <td><strong>${escapeHtml(employee.code)}</strong></td>
        <td class="info-label">Ngày sinh:</td>
        <td>${escapeHtml(formatDateVN(employee.birthDate))}</td>
      </tr>
      <tr>
        <td class="info-label">Số CCCD/CMND:</td>
        <td><strong>${escapeHtml(employee.cccd || '—')}</strong></td>
        <td class="info-label">Ngày cấp:</td>
        <td>${escapeHtml(formatDateVN(employee.cccdIssueDate))}</td>
      </tr>
      <tr>
        <td class="info-label">Chức danh / Bộ phận:</td>
        <td colspan="3">${escapeHtml(addendum.newPosition)} — ${escapeHtml(addendum.newDepartment || 'Văn phòng')}</td>
      </tr>
    </table>

    <p>Hai bên thống nhất ký kết Phụ lục Hợp đồng lao động này để sửa đổi, bổ sung một số nội dung của Hợp đồng lao động số <strong>${escapeHtml(addendum.contractNumberRef || contract.contractNumber)}</strong> như sau:</p>

    <div class="article-title">Điều 1. Lý do và nội dung điều chỉnh</div>
    <p><strong>Lý do điều chỉnh:</strong> ${escapeHtml(addendum.reasonText || ADDENDUM_REASON_DEFAULT_TEXT[addendum.reasonType])}</p>
    <p><strong>Chi tiết các khoản mục thay đổi:</strong></p>

    ${tableHtml}
    <p><em>(Bằng chữ mức lương cơ bản mới: <strong>${escapeHtml(vietnameseAmountToWords(addendum.newBaseSalary))}</strong>; tổng thu nhập định mức mới: <strong>${escapeHtml(vietnameseAmountToWords(newTotalComp))}</strong>).</em></p>

    ${
      addendum.otherTerms
        ? `<div class="article-title">Điều 2. Thỏa thuận bổ sung khác</div><p>${escapeHtml(addendum.otherTerms)}</p>`
        : ''
    }

    <div class="article-title">Điều ${addendum.otherTerms ? '3' : '2'}. Thời điểm thực hiện và hiệu lực thi hành</div>
    <ul class="clause-list">
      <li>Nội dung điều chỉnh tại Điều 1 có hiệu lực áp dụng kể từ ngày <strong>${escapeHtml(formatDateVN(addendum.effectiveDate))}</strong>.</li>
      <li>Phụ lục này là một bộ phận không tách rời của Hợp đồng lao động số <strong>${escapeHtml(addendum.contractNumberRef || contract.contractNumber)}</strong> ký ngày <strong>${escapeHtml(formatDateVN(addendum.contractSignedDateRef || contract.signedDate))}</strong>. Các điều khoản khác không đề cập tại Phụ lục này vẫn giữ nguyên hiệu lực thi hành.</li>
      <li>Phụ lục được lập thành <strong>02 (hai) bản</strong> có giá trị pháp lý như nhau, mỗi bên giữ 01 (một) bản làm căn cứ thực hiện.</li>
    </ul>

    <table class="sign-table">
      <tr>
        <td>
          <div class="sign-title">NGƯỜI LAO ĐỘNG (BÊN B)</div>
          <div class="sign-sub">(Ký, ghi rõ họ tên)</div>
          <div class="sign-space"></div>
          <div class="sign-name">${escapeHtml(employee.fullName)}</div>
        </td>
        <td>
          <div class="sign-title">NGƯỜI SỬ DỤNG LAO ĐỘNG (BÊN A)</div>
          <div class="sign-sub">(Ký tên, ghi rõ họ tên và đóng dấu)</div>
          <div class="sign-space"></div>
          <div class="sign-name">${escapeHtml(repName)}</div>
        </td>
      </tr>
    </table>`;
}

export function buildContractAddendumHtml(params: {
  company: CompanyProfile;
  signatory: HrCompanySignatory;
  employee: PayrollEmployee;
  contract: LaborContract;
  addendum: LaborContractAddendum;
  customTemplateHtml?: string;
}): string {
  const bodyHtml = buildContractAddendumBodyHtml(params);
  return wrapStandaloneLegalDocHtml(
    `PHỤ LỤC HỢP ĐỒNG LAO ĐỘNG - ${params.addendum.addendumNumber}`,
    bodyHtml
  );
}

export function buildEmployeeDossierBodyHtml(params: {
  company: CompanyProfile;
  employee: PayrollEmployee;
  contracts: LaborContract[];
  addenda: LaborContractAddendum[];
}): string {
  const { company, employee, contracts, addenda } = params;
  const empContracts = contracts
    .filter((c) => c.employeeId === employee.id)
    .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));
  const empAddenda = addenda
    .filter((a) => a.employeeId === employee.id)
    .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));
  const completedCount = countDossierCompleted(employee.dossierChecklist);

  return `<table class="header-grid">
      <tr>
        <td style="width: 46%">
          <div class="org-name">${escapeHtml(company.name)}</div>
          <div class="doc-no">MST: ${escapeHtml(company.mst || '—')}</div>
        </td>
        <td style="width: 54%">
          <div class="motto-top">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</div>
          <div class="motto-sub">Độc lập – Tự do – Hạnh phúc</div>
          <div class="motto-line"></div>
        </td>
      </tr>
    </table>

    <div class="doc-title">PHIẾU HỒ SƠ NHÂN SỰ &amp; QUÁ TRÌNH HỢP ĐỒNG</div>
    <div class="doc-subtitle">Mã nhân sự: <strong>${escapeHtml(employee.code)}</strong> · Họ và tên: <strong>${escapeHtml(employee.fullName)}</strong></div>

    <div class="article-title">I. Thông tin cá nhân &amp; Liên hệ</div>
    <table class="data-table">
      <tbody>
        <tr>
          <td style="width: 24%" class="bold">Họ và tên</td>
          <td style="width: 26%"><strong>${escapeHtml(employee.fullName)}</strong></td>
          <td style="width: 24%" class="bold">Giới tính / Ngày sinh</td>
          <td style="width: 26%">${employee.gender === 'NU' ? 'Nữ' : 'Nam'} · ${escapeHtml(formatDateVN(employee.birthDate))}</td>
        </tr>
        <tr>
          <td class="bold">Số CCCD/CMND</td>
          <td>${escapeHtml(employee.cccd || '—')}</td>
          <td class="bold">Ngày cấp / Nơi cấp</td>
          <td>${escapeHtml(formatDateVN(employee.cccdIssueDate))} · ${escapeHtml(employee.cccdIssuePlace || '—')}</td>
        </tr>
        <tr>
          <td class="bold">Mã số thuế TNCN</td>
          <td>${escapeHtml(employee.taxCode || '—')} (NPT: ${employee.dependents})</td>
          <td class="bold">Mã số BHXH</td>
          <td>${escapeHtml(employee.socialInsuranceNo || '—')}</td>
        </tr>
        <tr>
          <td class="bold">Điện thoại / Email</td>
          <td>${escapeHtml(employee.phone || '—')} / ${escapeHtml(employee.email || '—')}</td>
          <td class="bold">Trình độ chuyên môn</td>
          <td>${escapeHtml(employee.education || '—')}</td>
        </tr>
        <tr>
          <td class="bold">Chức danh / Phòng ban</td>
          <td>${escapeHtml(employee.position)} — ${escapeHtml(employee.department)}</td>
          <td class="bold">Ngày vào làm</td>
          <td>${escapeHtml(formatDateVN(employee.startDate))}${employee.endDate ? ` → ${escapeHtml(formatDateVN(employee.endDate))}` : ''}</td>
        </tr>
        <tr>
          <td class="bold">Hộ khẩu thường trú</td>
          <td colspan="3">${escapeHtml(employee.permanentAddress || '—')}</td>
        </tr>
        <tr>
          <td class="bold">Chỗ ở hiện tại</td>
          <td colspan="3">${escapeHtml(employee.address || '—')}</td>
        </tr>
        <tr>
          <td class="bold">Trạng thái làm việc</td>
          <td colspan="3">
            ${
              employee.active === false
                ? `<strong class="badge-miss">Đã nghỉ việc (Lưu trữ lâu dài — ngừng theo dõi hồ sơ)</strong>${
                    employee.resignationDate || employee.endDate
                      ? ` · Ngày nghỉ: <strong>${escapeHtml(formatDateVN(employee.resignationDate || employee.endDate))}</strong>`
                      : ''
                  }${employee.resignationReason ? ` · Lý do: ${escapeHtml(employee.resignationReason)}` : ''}`
                : '<strong class="badge-ok">Đang làm việc</strong>'
            }
          </td>
        </tr>
        <tr>
          <td class="bold">Tài khoản nhận lương</td>
          <td colspan="3">${escapeHtml(employee.bankAccount ? `${employee.bankAccount} — ${employee.bankName}` : '—')}</td>
        </tr>
      </tbody>
    </table>

    <div class="article-title">II. Tình trạng hồ sơ giấy tờ đã nộp (${completedCount}/${DOSSIER_CHECKLIST_ITEMS.length})</div>
    <table class="data-table">
      <thead>
        <tr>
          <th style="width: 10%">STT</th>
          <th>Danh mục giấy tờ hồ sơ nhân sự</th>
          <th style="width: 24%">Tình trạng</th>
        </tr>
      </thead>
      <tbody>
        ${DOSSIER_CHECKLIST_ITEMS.map((item, idx) => {
          const ok = Boolean(employee.dossierChecklist?.[item.key]);
          return `<tr>
            <td class="center">${idx + 1}</td>
            <td>${escapeHtml(item.label)}</td>
            <td class="center ${ok ? 'badge-ok' : 'badge-miss'}">${ok ? '✓ Đã nộp đủ' : 'Chưa nộp'}</td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>

    <div class="article-title">III. Lịch sử Hợp đồng lao động (${empContracts.length})</div>
    <table class="data-table">
      <thead>
        <tr>
          <th>Số HĐLĐ</th>
          <th>Loại hợp đồng</th>
          <th>Hiệu lực</th>
          <th>Chức danh</th>
          <th>Lương CB</th>
          <th>Lương BHXH</th>
          <th>Trạng thái</th>
        </tr>
      </thead>
      <tbody>
        ${
          empContracts.length === 0
            ? '<tr><td colspan="7" class="center">Chưa lập Hợp đồng lao động</td></tr>'
            : empContracts
                .map(
                  (c) => `<tr>
                <td class="bold">${escapeHtml(c.contractNumber)}</td>
                <td>${escapeHtml(CONTRACT_KIND_SHORT[c.contractKind])}</td>
                <td class="center">${escapeHtml(formatDateVN(c.effectiveDate))}${c.expiryDate ? ` – ${escapeHtml(formatDateVN(c.expiryDate))}` : ''}</td>
                <td>${escapeHtml(c.position)}</td>
                <td class="num">${formatVND(c.baseSalary)}</td>
                <td class="num">${c.enableInsurance ? formatVND(c.insuranceSalary || c.baseSalary) : 'Không'}</td>
                <td class="center">${escapeHtml(CONTRACT_STATUS_LABELS[c.status])}</td>
              </tr>`
                )
                .join('')
        }
      </tbody>
    </table>

    <div class="article-title">IV. Lịch sử Phụ lục điều chỉnh lương (${empAddenda.length})</div>
    <table class="data-table">
      <thead>
        <tr>
          <th>Số Phụ lục</th>
          <th>Ngày hiệu lực</th>
          <th>Lý do điều chỉnh</th>
          <th>Lương CB cũ → mới</th>
          <th>BHXH cũ → mới</th>
        </tr>
      </thead>
      <tbody>
        ${
          empAddenda.length === 0
            ? '<tr><td colspan="5" class="center">Chưa phát sinh Phụ lục điều chỉnh</td></tr>'
            : empAddenda
                .map(
                  (a) => `<tr>
                <td class="bold">${escapeHtml(a.addendumNumber)}</td>
                <td class="center">${escapeHtml(formatDateVN(a.effectiveDate))}</td>
                <td>${escapeHtml(ADDENDUM_REASON_LABELS[a.reasonType])}</td>
                <td class="num">${formatVND(a.oldBaseSalary)} → <strong>${formatVND(a.newBaseSalary)}</strong></td>
                <td class="num">${formatVND(a.oldInsuranceSalary)} → <strong>${formatVND(a.newInsuranceSalary)}</strong></td>
              </tr>`
                )
                .join('')
        }
      </tbody>
    </table>`;
}

export function buildEmployeeDossierHtml(params: {
  company: CompanyProfile;
  employee: PayrollEmployee;
  contracts: LaborContract[];
  addenda: LaborContractAddendum[];
}): string {
  const bodyHtml = buildEmployeeDossierBodyHtml(params);
  return wrapStandaloneLegalDocHtml(
    `HỒ SƠ NHÂN SỰ - ${params.employee.code} ${params.employee.fullName}`,
    bodyHtml
  );
}

export function downloadHtmlAsWordDoc(html: string, fileName: string): void {
  const safeName = fileName.endsWith('.doc') ? fileName : `${fileName}.doc`;
  const wordHtml = `\uFEFF${html}`;
  const blob = new Blob([wordHtml], { type: 'application/msword;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function downloadStarterMergeTemplateDoc(kind: 'CONTRACT' | 'ADDENDUM'): void {
  const bodyHtml = getDefaultStarterMergeTemplateHtml(kind);
  const title =
    kind === 'ADDENDUM'
      ? 'Mau_PhuLuc_HDLD_BienTron'
      : 'Mau_HopDongLaoDong_BienTron';
  const fullHtml = wrapStandaloneLegalDocHtml(title, bodyHtml);
  downloadHtmlAsWordDoc(fullHtml, `${title}.doc`);
}

export function exportHrContractsExcel(params: {
  company: CompanyProfile;
  employees: PayrollEmployee[];
  contracts: LaborContract[];
  addenda: LaborContractAddendum[];
}): void {
  const { company, employees, contracts, addenda } = params;
  const empById = new Map(employees.map((e) => [e.id, e]));
  const wb = XLSX.utils.book_new();

  // Sheet 1: HoSo_NhanSu
  const dossierRows = employees.map((e, idx) => {
    const activeContract = getActiveContractForEmployee(e.id, contracts);
    const warn = getContractExpiryWarning(activeContract);
    return {
      STT: idx + 1,
      'Mã NV': e.code,
      'Họ và tên': e.fullName,
      'Giới tính': e.gender === 'NU' ? 'Nữ' : 'Nam',
      'Ngày sinh': formatDateVN(e.birthDate),
      'Số CCCD': e.cccd,
      'Ngày cấp CCCD': formatDateVN(e.cccdIssueDate),
      'Nơi cấp CCCD': e.cccdIssuePlace || '',
      'MST cá nhân': e.taxCode,
      'Mã số BHXH': e.socialInsuranceNo || '',
      'Điện thoại': e.phone || '',
      Email: e.email || '',
      'Trình độ': e.education || '',
      'Chức danh': e.position,
      'Phòng ban': e.department,
      'Trạng thái': e.active === false ? 'Đã nghỉ việc (Lưu trữ)' : 'Đang làm việc',
      'Ngày vào làm': formatDateVN(e.startDate),
      'Ngày nghỉ việc': e.active === false ? formatDateVN(e.resignationDate || e.endDate) : '',
      'Lý do nghỉ việc': e.active === false ? e.resignationReason || '' : '',
      'HĐLĐ hiện hành':
        e.active === false
          ? 'Đã ngừng theo dõi'
          : activeContract
          ? activeContract.contractNumber
          : 'Chưa có',
      'Loại HĐ': activeContract ? CONTRACT_KIND_SHORT[activeContract.contractKind] : '',
      'Hạn HĐ': e.active === false ? 'Lưu trữ' : warn.label,
      'Lương cơ bản': Number(D(e.baseSalary || '0').toFixed(0)),
      'Lương đóng BHXH': e.enableInsurance ? Number(D(e.insuranceSalary || e.baseSalary || '0').toFixed(0)) : 0,
      'Hồ sơ giấy tờ': `${countDossierCompleted(e.dossierChecklist)}/${DOSSIER_CHECKLIST_ITEMS.length}`,
      'Hộ khẩu thường trú': e.permanentAddress || '',
      'Chỗ ở hiện tại': e.address || '',
      'Ngân hàng': e.bankName,
      'Số tài khoản': e.bankAccount,
    };
  });
  const ws1 = XLSX.utils.json_to_sheet(dossierRows);
  XLSX.utils.book_append_sheet(wb, ws1, 'HoSo_NhanSu');

  // Sheet 2: DanhSach_HopDong
  const contractRows = contracts.map((c, idx) => {
    const emp = empById.get(c.employeeId);
    const terms = getEffectiveContractTerms(c, addenda);
    return {
      STT: idx + 1,
      'Số HĐLĐ': c.contractNumber,
      'Mã NV': emp?.code || '',
      'Họ và tên': emp?.fullName || '',
      'Loại hợp đồng': CONTRACT_KIND_LABELS[c.contractKind],
      'Ngày ký': formatDateVN(c.signedDate),
      'Ngày hiệu lực': formatDateVN(c.effectiveDate),
      'Ngày hết hạn': c.expiryDate ? formatDateVN(c.expiryDate) : 'Không XĐTH',
      'Trạng thái': CONTRACT_STATUS_LABELS[c.status],
      'Chức danh hiện tại': terms.position,
      'Phòng ban': terms.department,
      'Lương CB khi ký': Number(D(c.baseSalary || '0').toFixed(0)),
      'Lương CB hiện tại': Number(D(terms.baseSalary || '0').toFixed(0)),
      'Lương BHXH hiện tại': c.enableInsurance ? Number(D(terms.insuranceSalary || terms.baseSalary || '0').toFixed(0)) : 0,
      'Số Phụ lục': terms.addendumCount,
      'Người đại diện ký': c.representativeName,
    };
  });
  const ws2 = XLSX.utils.json_to_sheet(contractRows);
  XLSX.utils.book_append_sheet(wb, ws2, 'DanhSach_HopDong');

  // Sheet 3: LichSu_PhuLuc_Luong
  const addendumRows = addenda.map((a, idx) => {
    const emp = empById.get(a.employeeId);
    const diffBase = D(a.newBaseSalary || '0').minus(D(a.oldBaseSalary || '0'));
    const diffIns = D(a.newInsuranceSalary || '0').minus(D(a.oldInsuranceSalary || '0'));
    return {
      STT: idx + 1,
      'Số Phụ lục': a.addendumNumber,
      'Số HĐ gốc': a.contractNumberRef,
      'Mã NV': emp?.code || '',
      'Họ và tên': emp?.fullName || '',
      'Ngày ký': formatDateVN(a.signedDate),
      'Ngày hiệu lực': formatDateVN(a.effectiveDate),
      'Lý do': ADDENDUM_REASON_LABELS[a.reasonType],
      'Lương CB cũ': Number(D(a.oldBaseSalary || '0').toFixed(0)),
      'Lương CB mới': Number(D(a.newBaseSalary || '0').toFixed(0)),
      'Chênh lệch Lương CB': Number(diffBase.toFixed(0)),
      'Lương BHXH cũ': Number(D(a.oldInsuranceSalary || '0').toFixed(0)),
      'Lương BHXH mới': Number(D(a.newInsuranceSalary || '0').toFixed(0)),
      'Chênh lệch BHXH': Number(diffIns.toFixed(0)),
      'Chi tiết lý do': a.reasonText,
    };
  });
  const ws3 = XLSX.utils.json_to_sheet(addendumRows);
  XLSX.utils.book_append_sheet(wb, ws3, 'LichSu_PhuLuc_Luong');

  const safeMst = (company.mst || company.name || 'DN').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24);
  XLSX.writeFile(wb, `HoSo_HopDong_PhuLuc_${safeMst}.xlsx`);
}
