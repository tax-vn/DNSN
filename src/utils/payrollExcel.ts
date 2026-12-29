import * as XLSX from 'xlsx';
import { CompanyProfile } from '../types/inventory';
import {
  Form05QttSummary,
  PayrollContractType,
  PayrollEmployee,
  PayrollMonthRecord,
  PayrollPitMode,
  PayrollYearPlan,
} from '../types/payroll';
import { computeAnnualTotals, resolveEffectivePitTariff } from '../engines/payrollEngine';
import { getDaysInMonth } from '../engines/vietnamHolidays';
import { D, parseLocaleDecimal } from './decimal';
import { createId, normalizeMatchKey, normalizeSpaces, parseVietnameseDate } from './normalize';

export interface ParsedEmployeeImportRow {
  rowNumber: number;
  employee: PayrollEmployee;
  matchedExistingId?: string;
  action: 'CREATE' | 'UPDATE';
  errors: string[];
  warnings: string[];
}

export interface EmployeeExcelImportPreview {
  fileName: string;
  sheetName: string;
  rows: ParsedEmployeeImportRow[];
  validCount: number;
  errorCount: number;
}

function parseYesNo(raw: unknown, defaultVal: boolean): boolean {
  const k = normalizeMatchKey(raw);
  if (!k) return defaultVal;
  if (['co', 'yes', 'true', '1', 'x', 'bat', 'dong', 'tham gia'].includes(k)) return true;
  if (['khong', 'no', 'false', '0', 'tat', 'mien', 'khong dong'].includes(k)) return false;
  return defaultVal;
}

function parsePitMode(raw: unknown): PayrollPitMode {
  const k = normalizeMatchKey(raw);
  if (!k) return 'PROGRESSIVE';
  if (k.includes('10') || k.includes('vang lai') || k.includes('khoan')) return 'FLAT_10';
  if (k.includes('mien') || k.includes('khong') || k.includes('exempt')) return 'EXEMPT';
  return 'PROGRESSIVE';
}

function parseContractType(raw: unknown): PayrollContractType {
  const k = normalizeMatchKey(raw);
  if (!k) return 'LONG_TERM';
  if (k.includes('thu viec') || k.includes('probation')) return 'PROBATION';
  if (k.includes('duoi 3') || k.includes('<3') || k.includes('ngan han') || k.includes('thoi vu')) {
    return 'SHORT_TERM';
  }
  return 'LONG_TERM';
}

function parseGender(raw: unknown): 'NAM' | 'NU' {
  const k = normalizeMatchKey(raw);
  if (k === 'nu' || k === 'female' || k === 'f') return 'NU';
  return 'NAM';
}

function parseMoney(raw: unknown): string {
  const res = parseLocaleDecimal(raw);
  if (!res.valid) return '0';
  const d = D(res.value);
  return d.isNegative() ? '0' : d.toDecimalPlaces(0).toFixed();
}

function parseWeight(raw: unknown): string {
  const res = parseLocaleDecimal(raw);
  if (!res.valid) return '1';
  const d = D(res.value);
  return d.lte(0) ? '1' : d.toDecimalPlaces(2).toFixed();
}

function findColumnIndex(headers: string[], patterns: string[]): number {
  for (let i = 0; i < headers.length; i++) {
    const h = headers[i];
    if (!h) continue;
    for (const p of patterns) {
      if (h === p || h.includes(p)) return i;
    }
  }
  return -1;
}

/**
 * Download standardized Excel template for quick employee onboarding.
 */
export function downloadEmployeeTemplateExcel(): void {
  const headers = [
    'Mã NV',
    'Họ và tên (*)',
    'Giới tính',
    'Ngày sinh',
    'Số CCCD/CMND',
    'MST cá nhân',
    'Phòng ban',
    'Chức danh',
    'Loại hợp đồng (Dài hạn / Dưới 3 tháng / Thử việc)',
    'Ngày vào làm',
    'Ngày nghỉ việc',
    'Lương cơ bản (VNĐ)',
    'Lương đóng BHXH (VNĐ)',
    'Hệ số phân bổ',
    'PC Ăn trưa',
    'PC Điện thoại',
    'PC Trang phục',
    'PC Xăng xe',
    'PC Chức vụ',
    'PC Khác',
    'Đóng BHXH (Có/Không)',
    'Thuế TNCN (Lũy tiến / 10% / Miễn)',
    'Cam kết 08 (Có/Không)',
    'Số người phụ thuộc',
    'Tên ngân hàng',
    'Số tài khoản',
    'Địa chỉ',
    'Ghi chú',
  ];

  const sampleRows = [
    [
      'NV001',
      'Nguyễn Văn Minh',
      'Nam',
      '15/05/1986',
      '079086001234',
      '8012345678',
      'Ban Giám đốc',
      'Giám đốc',
      'Dài hạn',
      '01/01/2024',
      '',
      18000000,
      10000000,
      1.3,
      730000,
      500000,
      400000,
      300000,
      2000000,
      0,
      'Có',
      'Lũy tiến',
      'Không',
      2,
      'Vietcombank',
      '0071001234567',
      'Quận 1, TP. Hồ Chí Minh',
      'Giám đốc điều hành',
    ],
    [
      'NV002',
      'Trần Thị Thu Hương',
      'Nữ',
      '22/08/1992',
      '079192004567',
      '8098765432',
      'Kế toán - Hành chính',
      'Kế toán tổng hợp',
      'Dài hạn',
      '01/01/2024',
      '',
      12000000,
      7000000,
      1.0,
      730000,
      300000,
      400000,
      300000,
      500000,
      0,
      'Có',
      'Lũy tiến',
      'Không',
      1,
      'Techcombank',
      '19031234567890',
      'Quận Bình Thạnh, TP. Hồ Chí Minh',
      '',
    ],
    [
      'NV003',
      'Lê Hoàng Phúc',
      'Nam',
      '10/11/1998',
      '079098008899',
      '8122334455',
      'Kinh doanh',
      'Nhân viên kinh doanh',
      'Dài hạn',
      '01/03/2025',
      '',
      9000000,
      5500000,
      0.9,
      730000,
      200000,
      400000,
      300000,
      0,
      0,
      'Có',
      'Lũy tiến',
      'Không',
      0,
      'ACB',
      '188223344',
      'TP. Thủ Đức, TP. Hồ Chí Minh',
      '',
    ],
    [
      'NV004',
      'Phạm Gia Bảo',
      'Nam',
      '03/04/2001',
      '079201007766',
      '',
      'Kho vận',
      'Nhân viên giao nhận (Thời vụ)',
      'Dưới 3 tháng',
      '01/06/2025',
      '31/08/2025',
      7500000,
      0,
      0.7,
      730000,
      0,
      0,
      300000,
      0,
      0,
      'Không',
      '10%',
      'Có',
      0,
      'MB Bank',
      '0901122334455',
      'Quận 12, TP. Hồ Chí Minh',
      'Đã nộp cam kết 08/CK-TNCN',
    ],
  ];

  const ws = XLSX.utils.aoa_to_sheet([headers, ...sampleRows]);
  ws['!cols'] = headers.map((h) => ({ wch: Math.max(14, Math.min(28, h.length + 3)) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'DanhSachNhanSu');
  XLSX.writeFile(wb, 'Mau_Nhap_Danh_Sach_Nhan_Su.xlsx');
}

/**
 * Parse an uploaded Excel file containing employee personal info & salary parameters.
 */
export async function parseEmployeeExcelFile(
  file: File,
  companyId: string,
  existingEmployees: PayrollEmployee[]
): Promise<EmployeeExcelImportPreview> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const sheetName = wb.SheetNames[0];
  const ws = wb.Sheets[sheetName];
  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });

  // Locate header row (first row containing "ho ten" / "ho va ten" / "ten nhan vien")
  let headerRowIdx = 0;
  for (let i = 0; i < Math.min(10, rawRows.length); i++) {
    const joined = (rawRows[i] || []).map((c) => normalizeMatchKey(c)).join('|');
    if (joined.includes('ho va ten') || joined.includes('ho ten') || joined.includes('ten nhan vien')) {
      headerRowIdx = i;
      break;
    }
  }

  const headerNorm = (rawRows[headerRowIdx] || []).map((c) => normalizeMatchKey(c));

  const idxCode = findColumnIndex(headerNorm, ['ma nv', 'ma nhan vien', 'code', 'mnv']);
  const idxName = findColumnIndex(headerNorm, ['ho va ten', 'ho ten', 'ten nhan vien', 'nhan su']);
  const idxGender = findColumnIndex(headerNorm, ['gioi tinh', 'gender']);
  const idxBirth = findColumnIndex(headerNorm, ['ngay sinh', 'nam sinh', 'dob']);
  const idxCccd = findColumnIndex(headerNorm, ['cccd', 'cmnd', 'can cuoc']);
  const idxTax = findColumnIndex(headerNorm, ['mst', 'ma so thue']);
  const idxDept = findColumnIndex(headerNorm, ['phong ban', 'bo phan', 'department']);
  const idxPos = findColumnIndex(headerNorm, ['chuc danh', 'chuc vu', 'vi tri']);
  const idxContract = findColumnIndex(headerNorm, ['loai hop dong', 'hop dong', 'hdld']);
  const idxStart = findColumnIndex(headerNorm, ['ngay vao', 'ngay bat dau', 'thu viec']);
  const idxEnd = findColumnIndex(headerNorm, ['ngay nghi', 'ngay ket thuc', 'thoi viec']);
  const idxBase = findColumnIndex(headerNorm, ['luong co ban', 'luong chinh', 'muc luong', 'luong thoa thuan']);
  const idxInsSal = findColumnIndex(headerNorm, ['luong dong bhxh', 'muc dong bhxh', 'luong bhxh']);
  const idxWeight = findColumnIndex(headerNorm, ['he so', 'trong so']);
  const idxLunch = findColumnIndex(headerNorm, ['an trua', 'tien an', 'com trua']);
  const idxPhone = findColumnIndex(headerNorm, ['dien thoai']);
  const idxUniform = findColumnIndex(headerNorm, ['trang phuc', 'dong phuc']);
  const idxTrans = findColumnIndex(headerNorm, ['xang xe', 'di lai']);
  const idxPosAll = findColumnIndex(headerNorm, ['pc chuc vu', 'phu cap chuc vu']);
  const idxOtherAll = findColumnIndex(headerNorm, ['pc khac', 'phu cap khac']);
  const idxEnableIns = findColumnIndex(headerNorm, ['dong bhxh', 'bhxh', 'bao hiem']);
  const idxPitMode = findColumnIndex(headerNorm, ['thue tncn', 'tncn', 'che do thue']);
  const idxCamKet = findColumnIndex(headerNorm, ['cam ket 08', 'cam ket', '08/ck']);
  const idxDep = findColumnIndex(headerNorm, ['nguoi phu thuoc', 'phu thuoc', 'npt']);
  const idxBank = findColumnIndex(headerNorm, ['ngan hang', 'bank']);
  const idxAcc = findColumnIndex(headerNorm, ['so tai khoan', 'stk', 'tai khoan']);
  const idxAddr = findColumnIndex(headerNorm, ['dia chi', 'address']);
  const idxNote = findColumnIndex(headerNorm, ['ghi chu', 'note']);

  const existingByCode = new Map<string, PayrollEmployee>();
  const existingByCccd = new Map<string, PayrollEmployee>();
  for (const e of existingEmployees) {
    if (e.code) existingByCode.set(e.code.trim().toUpperCase(), e);
    if (e.cccd) existingByCccd.set(e.cccd.trim(), e);
  }

  const nowIso = new Date().toISOString();
  const parsed: ParsedEmployeeImportRow[] = [];
  let seq = existingEmployees.length + 1;

  for (let r = headerRowIdx + 1; r < rawRows.length; r++) {
    const row = rawRows[r] || [];
    const hasAnyValue = row.some((c) => normalizeSpaces(c) !== '');
    if (!hasAnyValue) continue;

    const getCell = (idx: number): unknown => (idx >= 0 ? row[idx] : '');
    const fullName = normalizeSpaces(getCell(idxName));
    const rawCode = normalizeSpaces(getCell(idxCode)).toUpperCase();
    const cccd = normalizeSpaces(getCell(idxCccd)).replace(/\s+/g, '');
    const taxCode = normalizeSpaces(getCell(idxTax)).replace(/\s+/g, '');

    if (!fullName && !rawCode && !cccd) continue;

    const errors: string[] = [];
    const warnings: string[] = [];
    if (!fullName) errors.push('Thiếu Họ và tên');

    const matched =
      (rawCode && existingByCode.get(rawCode)) || (cccd && existingByCccd.get(cccd)) || undefined;

    const code = rawCode || matched?.code || `NV${String(seq++).padStart(3, '0')}`;
    const baseSalary = parseMoney(getCell(idxBase));
    if (D(baseSalary).lte(0)) {
      warnings.push('Lương cơ bản bằng 0 — hệ thống sẽ dùng mặc định 6.000.000 đ');
    }
    const finalBase = D(baseSalary).gt(0) ? baseSalary : '6000000';
    const rawInsSal = parseMoney(getCell(idxInsSal));
    const insuranceSalary = D(rawInsSal).gt(0) ? rawInsSal : finalBase;

    const startDate = parseVietnameseDate(getCell(idxStart)) || `${new Date().getFullYear()}-01-01`;
    const endDate = parseVietnameseDate(getCell(idxEnd)) || '';
    const birthDate = parseVietnameseDate(getCell(idxBirth)) || '';

    const depNum = Math.max(0, Math.min(20, Math.floor(Number(parseLocaleDecimal(getCell(idxDep)).value) || 0)));
    const enableInsurance = parseYesNo(getCell(idxEnableIns), true);
    const pitMode = parsePitMode(getCell(idxPitMode));
    const contractType = parseContractType(getCell(idxContract));
    const commitment08 = parseYesNo(getCell(idxCamKet), false);

    if (!taxCode && !cccd) {
      warnings.push('Thiếu MST cá nhân và CCCD (cần bổ sung để quyết toán 05/QTT)');
    }

    const employee: PayrollEmployee = {
      id: matched?.id ?? createId('emp'),
      companyId,
      code,
      fullName: fullName || '(Chưa đặt tên)',
      gender: parseGender(getCell(idxGender)),
      birthDate,
      cccd,
      taxCode,
      department: normalizeSpaces(getCell(idxDept)) || 'Văn phòng',
      position: normalizeSpaces(getCell(idxPos)) || 'Nhân viên',
      contractType,
      startDate,
      endDate,
      baseSalary: finalBase,
      insuranceSalary,
      allocationWeight: parseWeight(getCell(idxWeight)),
      lunchAllowance: parseMoney(getCell(idxLunch)),
      phoneAllowance: parseMoney(getCell(idxPhone)),
      uniformAllowance: parseMoney(getCell(idxUniform)),
      transportAllowance: parseMoney(getCell(idxTrans)),
      positionAllowance: parseMoney(getCell(idxPosAll)),
      otherAllowance: parseMoney(getCell(idxOtherAll)),
      enableInsurance,
      pitMode,
      commitment08,
      dependents: depNum,
      bankName: normalizeSpaces(getCell(idxBank)),
      bankAccount: normalizeSpaces(getCell(idxAcc)),
      address: normalizeSpaces(getCell(idxAddr)),
      active: true,
      note: normalizeSpaces(getCell(idxNote)),
      createdAt: matched?.createdAt ?? nowIso,
      updatedAt: nowIso,
    };

    parsed.push({
      rowNumber: r + 1,
      employee,
      matchedExistingId: matched?.id,
      action: matched ? 'UPDATE' : 'CREATE',
      errors,
      warnings,
    });
  }

  return {
    fileName: file.name,
    sheetName,
    rows: parsed,
    validCount: parsed.filter((r) => r.errors.length === 0).length,
    errorCount: parsed.filter((r) => r.errors.length > 0).length,
  };
}

function toNum(v: string): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function sanitizeFilePart(s: string): string {
  return normalizeMatchKey(s)
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32) || 'CongTy';
}

/**
 * Export complete 12-month Timesheet + Payroll + Annual Summary + Form 05/QTT-TNCN Excel workbook.
 */
export function exportPayroll12MonthsExcel(params: {
  company: CompanyProfile;
  yearPlan: PayrollYearPlan;
  employees: PayrollEmployee[];
  months: PayrollMonthRecord[];
  qttSummary: Form05QttSummary;
}): void {
  const { company, yearPlan, months, qttSummary } = params;
  const wb = XLSX.utils.book_new();
  const annualTotals = computeAnnualTotals(months);

  // 1. Sheet: TongHop_Nam
  const summaryRows: unknown[][] = [
    [company.name.toUpperCase()],
    [`MST: ${company.mst || '—'} | Địa chỉ: ${company.address || '—'}`],
    [`BẢNG TỔNG HỢP QUỸ LƯƠNG & CHI PHÍ NHÂN CÔNG NĂM ${yearPlan.year}`],
    [
      `Mục tiêu quỹ lương năm (${
        yearPlan.budgetTargetMode === 'EMPLOYER_TOTAL_COST' ? 'Tổng chi phí DN' : 'Tổng thu nhập Gross'
      }):`,
      toNum(yearPlan.targetAnnualBudget),
      'Thực tế 12 tháng:',
      toNum(
        yearPlan.budgetTargetMode === 'EMPLOYER_TOTAL_COST'
          ? annualTotals.totalEmployerCost
          : annualTotals.totalGross
      ),
    ],
    [],
    [
      'Tháng',
      'Số NV',
      'Công chuẩn',
      'Tổng Lương Gross',
      'BHXH NLĐ (10,5%)',
      'Thuế TNCN khấu trừ',
      'Tổng Thực lĩnh (Net)',
      'BHXH DN (21,5%+)',
      'Tổng chi phí DN',
      'Trạng thái',
    ],
  ];

  const sortedMonths = [...months].sort((a, b) => a.month - b.month);
  for (const m of sortedMonths) {
    const gross = m.rows.reduce((s, r) => s + toNum(r.grossIncome), 0);
    const empIns = m.rows.reduce((s, r) => s + toNum(r.empTotalInsurance), 0);
    const pit = m.rows.reduce((s, r) => s + toNum(r.pitTax), 0);
    const net = m.rows.reduce((s, r) => s + toNum(r.netSalary), 0);
    const compIns = m.rows.reduce((s, r) => s + toNum(r.compTotalInsurance), 0);
    const totalCost = m.rows.reduce((s, r) => s + toNum(r.employerTotalCost), 0);
    summaryRows.push([
      `Tháng ${String(m.month).padStart(2, '0')}/${m.year}`,
      m.rows.length,
      m.standardDays,
      gross,
      empIns,
      pit,
      net,
      compIns,
      totalCost,
      m.locked ? 'Đã khóa' : 'Đang mở',
    ]);
  }

  summaryRows.push([
    'TỔNG CỘNG CẢ NĂM',
    '',
    '',
    toNum(annualTotals.totalGross),
    toNum(annualTotals.totalEmpIns),
    toNum(annualTotals.totalPit),
    toNum(annualTotals.totalNet),
    toNum(annualTotals.totalCompIns),
    toNum(annualTotals.totalEmployerCost),
    '',
  ]);

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary['!cols'] = [
    { wch: 22 },
    { wch: 10 },
    { wch: 12 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
    { wch: 20 },
    { wch: 14 },
  ];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'TongHop_Nam');

  // 2. Sheets: 05-1BK & 05-2BK
  appendForm05SheetsToWorkbook(wb, company, yearPlan, qttSummary);

  // 3. 12 Monthly Payroll Sheets (Luong_T01..T12)
  for (const m of sortedMonths) {
    const mm = String(m.month).padStart(2, '0');
    const sheetRows: unknown[][] = [
      [company.name.toUpperCase()],
      [`BẢNG THANH TOÁN TIỀN LƯƠNG THÁNG ${mm}/${m.year}`],
      [`Công chuẩn: ${m.standardDays} ngày | Số nhân sự: ${m.rows.length}`],
      [],
      [
        'STT',
        'Mã NV',
        'Họ và tên',
        'Chức danh',
        'Lương cơ bản',
        'Công TT',
        'Lương theo công',
        'Lương OT',
        'PC miễn thuế',
        'PC chịu thuế',
        'Phân bổ / KPI',
        'Thưởng thêm',
        'Tổng thu nhập (Gross)',
        'Lương đóng BHXH',
        'BHXH NLĐ',
        'Giảm trừ GC',
        'Thu nhập tính thuế',
        'Thuế TNCN',
        'Khấu trừ khác',
        'Thực lĩnh (Net)',
        'BHXH DN đóng',
        'Tổng chi phí DN',
        'Số tài khoản',
        'Ngân hàng',
      ],
    ];

    m.rows.forEach((r, idx) => {
      sheetRows.push([
        idx + 1,
        r.employeeCode,
        r.fullName,
        r.position,
        toNum(r.baseSalaryRate),
        r.paidDays,
        toNum(r.workSalary),
        toNum(r.otSalary),
        toNum(r.exemptAllowances),
        toNum(r.taxableAllowances),
        toNum(r.allocatedAdjustment),
        toNum(r.manualBonus),
        toNum(r.grossIncome),
        toNum(r.insuranceBase),
        toNum(r.empTotalInsurance),
        toNum(r.personalDeduction) + toNum(r.dependentDeduction),
        toNum(r.assessableIncome),
        toNum(r.pitTax),
        toNum(r.otherDeduction),
        toNum(r.netSalary),
        toNum(r.compTotalInsurance),
        toNum(r.employerTotalCost),
        r.bankAccount,
        r.bankName,
      ]);
    });

    // Total row
    sheetRows.push([
      '',
      '',
      'TỔNG CỘNG',
      '',
      m.rows.reduce((s, r) => s + toNum(r.baseSalaryRate), 0),
      '',
      m.rows.reduce((s, r) => s + toNum(r.workSalary), 0),
      m.rows.reduce((s, r) => s + toNum(r.otSalary), 0),
      m.rows.reduce((s, r) => s + toNum(r.exemptAllowances), 0),
      m.rows.reduce((s, r) => s + toNum(r.taxableAllowances), 0),
      m.rows.reduce((s, r) => s + toNum(r.allocatedAdjustment), 0),
      m.rows.reduce((s, r) => s + toNum(r.manualBonus), 0),
      m.rows.reduce((s, r) => s + toNum(r.grossIncome), 0),
      m.rows.reduce((s, r) => s + toNum(r.insuranceBase), 0),
      m.rows.reduce((s, r) => s + toNum(r.empTotalInsurance), 0),
      m.rows.reduce((s, r) => s + toNum(r.personalDeduction) + toNum(r.dependentDeduction), 0),
      m.rows.reduce((s, r) => s + toNum(r.assessableIncome), 0),
      m.rows.reduce((s, r) => s + toNum(r.pitTax), 0),
      m.rows.reduce((s, r) => s + toNum(r.otherDeduction), 0),
      m.rows.reduce((s, r) => s + toNum(r.netSalary), 0),
      m.rows.reduce((s, r) => s + toNum(r.compTotalInsurance), 0),
      m.rows.reduce((s, r) => s + toNum(r.employerTotalCost), 0),
      '',
      '',
    ]);

    const wsPay = XLSX.utils.aoa_to_sheet(sheetRows);
    wsPay['!cols'] = [
      { wch: 5 },
      { wch: 10 },
      { wch: 24 },
      { wch: 18 },
      { wch: 15 },
      { wch: 9 },
      { wch: 15 },
      { wch: 13 },
      { wch: 14 },
      { wch: 14 },
      { wch: 15 },
      { wch: 14 },
      { wch: 17 },
      { wch: 15 },
      { wch: 14 },
      { wch: 15 },
      { wch: 16 },
      { wch: 14 },
      { wch: 13 },
      { wch: 17 },
      { wch: 15 },
      { wch: 17 },
      { wch: 18 },
      { wch: 16 },
    ];
    XLSX.utils.book_append_sheet(wb, wsPay, `Luong_T${mm}`);
  }

  // 4. 12 Monthly Daily Timesheets (ChamCong_T01..T12)
  for (const m of sortedMonths) {
    const mm = String(m.month).padStart(2, '0');
    const daysInMonth = getDaysInMonth(m.year, m.month);
    const dayCols = Array.from({ length: daysInMonth }, (_, i) => String(i + 1));

    const tsRows: unknown[][] = [
      [company.name.toUpperCase()],
      [`BẢNG CHẤM CÔNG THÁNG ${mm}/${m.year}`],
      [`Ký hiệu: X = Đủ công | X/2 = Nửa công | P = Nghỉ phép | L = Nghỉ lễ | KL = Không lương | CN = Cuối tuần | OT = Tăng ca`],
      [],
      [
        'STT',
        'Mã NV',
        'Họ và tên',
        'Chức danh',
        ...dayCols,
        'Công đi làm',
        'Phép (P)',
        'Lễ (L)',
        'Không lương (KL)',
        'Tổng công hưởng lương',
        'Giờ OT',
      ],
    ];

    m.rows.forEach((r, idx) => {
      const ts = m.timesheets[r.employeeId];
      const cells = Array.from({ length: daysInMonth }, (_, i) => ts?.days?.[i + 1] ?? '');
      tsRows.push([
        idx + 1,
        r.employeeCode,
        r.fullName,
        r.position,
        ...cells,
        r.actualWorkDays,
        r.paidLeaveDays,
        r.holidayDays,
        r.unpaidLeaveDays,
        r.paidDays,
        r.otHours,
      ]);
    });

    const wsTs = XLSX.utils.aoa_to_sheet(tsRows);
    wsTs['!cols'] = [
      { wch: 5 },
      { wch: 10 },
      { wch: 24 },
      { wch: 18 },
      ...dayCols.map(() => ({ wch: 4.5 })),
      { wch: 11 },
      { wch: 9 },
      { wch: 8 },
      { wch: 13 },
      { wch: 16 },
      { wch: 9 },
    ];
    XLSX.utils.book_append_sheet(wb, wsTs, `ChamCong_T${mm}`);
  }

  const fileName = `BangLuong_ChamCong_${yearPlan.year}_${sanitizeFilePart(company.mst || company.name)}.xlsx`;
  XLSX.writeFile(wb, fileName);
}

function appendForm05SheetsToWorkbook(
  wb: XLSX.WorkBook,
  company: CompanyProfile,
  yearPlan: PayrollYearPlan,
  qttSummary: Form05QttSummary
): void {
  const tierLabel =
    resolveEffectivePitTariff(yearPlan.year, yearPlan.pitSettings.tariffMode) === 'TIER_5'
      ? '5 BẬC'
      : '7 BẬC';
  const bk051Header = [
    [company.name.toUpperCase()],
    [`MST: ${company.mst || '—'}`],
    [
      `BẢNG KÊ CHI TIẾT CÁ NHÂN THUỘC DIỆN TÍNH THUẾ THEO BIỂU LŨY TIẾN ${tierLabel} (MẪU 05-1/BK-QTT-TNCN) - NĂM ${yearPlan.year}`,
    ],
    [],
    [
      'STT',
      'Mã NV',
      'Họ và tên',
      'MST cá nhân',
      'Số CCCD/CMND',
      'Số tháng làm việc',
      'Số NPT',
      'Tổng thu nhập (Gross)',
      'Thu nhập miễn thuế',
      'Tổng TN chịu thuế (TNCT)',
      'BHXH bắt buộc được trừ',
      'Giảm trừ bản thân',
      'Giảm trừ người phụ thuộc',
      'Tổng các khoản giảm trừ',
      'Thu nhập tính thuế năm',
      'Thuế TNCN đã khấu trừ',
      'Thuế TNCN phải nộp cả năm',
      'Chênh lệch (+Nộp thêm / -Nộp thừa)',
    ],
  ];

  const bk051Body = qttSummary.bk051Rows.map((r, idx) => [
    idx + 1,
    r.employeeCode,
    r.fullName,
    r.taxCode,
    r.cccd,
    r.monthsWorked,
    r.dependentsCount,
    toNum(r.totalGrossIncome),
    toNum(r.totalExemptIncome),
    toNum(r.totalTaxableIncome),
    toNum(r.totalInsuranceDeducted),
    toNum(r.annualPersonalDeduction),
    toNum(r.annualDependentDeduction),
    toNum(r.totalDeductions),
    toNum(r.annualAssessableIncome),
    toNum(r.totalPitWithheld),
    toNum(r.annualPitPayable),
    toNum(r.pitDifference),
  ]);

  const ws051 = XLSX.utils.aoa_to_sheet([...bk051Header, ...bk051Body]);
  ws051['!cols'] = [
    { wch: 5 },
    { wch: 10 },
    { wch: 24 },
    { wch: 15 },
    { wch: 15 },
    { wch: 12 },
    { wch: 8 },
    { wch: 17 },
    { wch: 15 },
    { wch: 18 },
    { wch: 16 },
    { wch: 16 },
    { wch: 16 },
    { wch: 17 },
    { wch: 17 },
    { wch: 16 },
    { wch: 17 },
    { wch: 18 },
  ];
  XLSX.utils.book_append_sheet(wb, ws051, '05-1BK_QTT_TNCN');

  const bk052Header = [
    [company.name.toUpperCase()],
    [`MST: ${company.mst || '—'}`],
    [`BẢNG KÊ CHI TIẾT CÁ NHÂN THUỘC DIỆN TÍNH THUẾ THEO THUẾ SUẤT TOÀN PHẦN 10% (MẪU 05-2/BK-QTT-TNCN) - NĂM ${yearPlan.year}`],
    [],
    [
      'STT',
      'Mã NV',
      'Họ và tên',
      'MST cá nhân',
      'Số CCCD/CMND',
      'Số tháng làm việc',
      'Cam kết 08/CK',
      'Tổng thu nhập (Gross)',
      'Tổng TN chịu thuế (TNCT)',
      'Thuế TNCN đã khấu trừ (10%)',
    ],
  ];

  const bk052Body = qttSummary.bk052Rows.map((r, idx) => [
    idx + 1,
    r.employeeCode,
    r.fullName,
    r.taxCode,
    r.cccd,
    r.monthsWorked,
    r.commitment08 ? 'Có' : 'Không',
    toNum(r.totalGrossIncome),
    toNum(r.totalTaxableIncome),
    toNum(r.totalPitWithheld),
  ]);

  const ws052 = XLSX.utils.aoa_to_sheet([...bk052Header, ...bk052Body]);
  ws052['!cols'] = [
    { wch: 5 },
    { wch: 10 },
    { wch: 24 },
    { wch: 15 },
    { wch: 15 },
    { wch: 12 },
    { wch: 14 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
  ];
  XLSX.utils.book_append_sheet(wb, ws052, '05-2BK_QTT_TNCN');
}

/**
 * Export standalone Form 05/QTT-TNCN Excel workbook.
 */
export function exportForm05QttExcel(
  company: CompanyProfile,
  yearPlan: PayrollYearPlan,
  qttSummary: Form05QttSummary
): void {
  const wb = XLSX.utils.book_new();
  appendForm05SheetsToWorkbook(wb, company, yearPlan, qttSummary);
  const fileName = `QuyetToan_05QTT_TNCN_${yearPlan.year}_${sanitizeFilePart(company.mst || company.name)}.xlsx`;
  XLSX.writeFile(wb, fileName);
}
