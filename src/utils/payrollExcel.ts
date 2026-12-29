import * as XLSX from 'xlsx';
import { CompanyProfile } from '../types/inventory';
import {
  Form05KkQuarterSummary,
  Form05QttSummary,
  MisaAccountingStandard,
  MisaExportGrouping,
  PayrollContractType,
  PayrollEmployee,
  PayrollMonthRecord,
  PayrollPitMode,
  PayrollYearPlan,
} from '../types/payroll';
import {
  buildForm05KkQuarterSummary,
  computeAnnualTotals,
  resolveEffectivePitTariff,
} from '../engines/payrollEngine';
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

  const rates = yearPlan.insuranceRates;

  // 1. Sheet: TongHop_Nam (with itemized BHXH/BHYT/BHTN for both NLĐ & CT)
  const summaryRows: unknown[][] = [
    [company.name.toUpperCase()],
    [`MST: ${company.mst || '—'}`],
    [`BẢNG TỔNG HỢP QUỸ LƯƠNG, BẢO HIỂM CHI TIẾT & THUẾ TNCN NĂM ${yearPlan.year}`],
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
      `BHXH NLĐ (${rates.empBhxh}%)`,
      `BHYT NLĐ (${rates.empBhyt}%)`,
      `BHTN NLĐ (${rates.empBhtn}%)`,
      'Tổng BH NLĐ',
      'Thuế TNCN khấu trừ',
      'Tổng Thực lĩnh (Net)',
      `BHXH CT (${rates.compBhxh}%)`,
      `BHYT CT (${rates.compBhyt}%)`,
      `BHTN CT (${rates.compBhtn}%)`,
      `KPCĐ CT (${rates.compUnion}%)`,
      'Tổng BH CT',
      'Tổng BH nộp CQBH (NLĐ+CT)',
      'Tổng chi phí DN',
      'Trạng thái',
    ],
  ];

  const sortedMonths = [...months].sort((a, b) => a.month - b.month);
  for (const m of sortedMonths) {
    const gross = m.rows.reduce((s, r) => s + toNum(r.grossIncome), 0);
    const empBhxh = m.rows.reduce((s, r) => s + toNum(r.empBhxh), 0);
    const empBhyt = m.rows.reduce((s, r) => s + toNum(r.empBhyt), 0);
    const empBhtn = m.rows.reduce((s, r) => s + toNum(r.empBhtn), 0);
    const empIns = m.rows.reduce((s, r) => s + toNum(r.empTotalInsurance), 0);
    const pit = m.rows.reduce((s, r) => s + toNum(r.pitTax), 0);
    const net = m.rows.reduce((s, r) => s + toNum(r.netSalary), 0);
    const compBhxh = m.rows.reduce((s, r) => s + toNum(r.compBhxh), 0);
    const compBhyt = m.rows.reduce((s, r) => s + toNum(r.compBhyt), 0);
    const compBhtn = m.rows.reduce((s, r) => s + toNum(r.compBhtn), 0);
    const compUnion = m.rows.reduce((s, r) => s + toNum(r.compUnion), 0);
    const compIns = m.rows.reduce((s, r) => s + toNum(r.compTotalInsurance), 0);
    const totalCost = m.rows.reduce((s, r) => s + toNum(r.employerTotalCost), 0);
    summaryRows.push([
      `Tháng ${String(m.month).padStart(2, '0')}/${m.year}`,
      m.rows.length,
      m.standardDays,
      gross,
      empBhxh,
      empBhyt,
      empBhtn,
      empIns,
      pit,
      net,
      compBhxh,
      compBhyt,
      compBhtn,
      compUnion,
      compIns,
      empIns + compIns - compUnion,
      totalCost,
      m.locked ? 'Đã khóa' : 'Đang mở',
    ]);
  }

  summaryRows.push([
    'TỔNG CỘNG CẢ NĂM',
    '',
    '',
    toNum(annualTotals.totalGross),
    toNum(annualTotals.totalEmpBhxh),
    toNum(annualTotals.totalEmpBhyt),
    toNum(annualTotals.totalEmpBhtn),
    toNum(annualTotals.totalEmpIns),
    toNum(annualTotals.totalPit),
    toNum(annualTotals.totalNet),
    toNum(annualTotals.totalCompBhxh),
    toNum(annualTotals.totalCompBhyt),
    toNum(annualTotals.totalCompBhtn),
    toNum(annualTotals.totalCompUnion),
    toNum(annualTotals.totalCompIns),
    toNum(annualTotals.totalEmpIns) + toNum(annualTotals.totalCompIns) - toNum(annualTotals.totalCompUnion),
    toNum(annualTotals.totalEmployerCost),
    '',
  ]);

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary['!cols'] = [
    { wch: 20 },
    { wch: 8 },
    { wch: 11 },
    { wch: 17 },
    { wch: 15 },
    { wch: 15 },
    { wch: 14 },
    { wch: 16 },
    { wch: 17 },
    { wch: 17 },
    { wch: 15 },
    { wch: 15 },
    { wch: 14 },
    { wch: 14 },
    { wch: 16 },
    { wch: 20 },
    { wch: 18 },
    { wch: 12 },
  ];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'TongHop_Nam');

  // 2. Sheets: 05-1BK & 05-2BK
  appendForm05SheetsToWorkbook(wb, company, yearPlan, qttSummary);

  // 3. 12 Monthly Payroll Sheets (Luong_T01..T12) with full itemized BHXH/BHYT/BHTN for NLĐ & CT
  for (const m of sortedMonths) {
    const mm = String(m.month).padStart(2, '0');
    const sheetRows: unknown[][] = [
      [company.name.toUpperCase()],
      [`BẢNG THANH TOÁN TIỀN LƯƠNG & CHI TIẾT BHXH/BHYT/BHTN THÁNG ${mm}/${m.year}`],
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
        `BHXH NLĐ (${rates.empBhxh}%)`,
        `BHYT NLĐ (${rates.empBhyt}%)`,
        `BHTN NLĐ (${rates.empBhtn}%)`,
        'Tổng BH NLĐ',
        'Giảm trừ GC',
        'Thu nhập tính thuế',
        'Thuế TNCN (Auto KT)',
        'Khấu trừ khác',
        'Thực lĩnh (Net)',
        `BHXH CT (${rates.compBhxh}%)`,
        `BHYT CT (${rates.compBhyt}%)`,
        `BHTN CT (${rates.compBhtn}%)`,
        `KPCĐ CT (${rates.compUnion}%)`,
        'Tổng BH CT',
        'Tổng BH nộp CQBH (NLĐ+CT)',
        'Tổng chi phí DN',
        'Số tài khoản',
        'Ngân hàng',
      ],
    ];

    m.rows.forEach((r, idx) => {
      const empIns = toNum(r.empTotalInsurance);
      const compIns = toNum(r.compTotalInsurance);
      const compUnion = toNum(r.compUnion);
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
        toNum(r.empBhxh),
        toNum(r.empBhyt),
        toNum(r.empBhtn),
        empIns,
        toNum(r.personalDeduction) + toNum(r.dependentDeduction),
        toNum(r.assessableIncome),
        toNum(r.pitTax),
        toNum(r.otherDeduction),
        toNum(r.netSalary),
        toNum(r.compBhxh),
        toNum(r.compBhyt),
        toNum(r.compBhtn),
        compUnion,
        compIns,
        empIns + compIns - compUnion,
        toNum(r.employerTotalCost),
        r.bankAccount,
        r.bankName,
      ]);
    });

    // Total row
    const sumRow = (picker: (r: PayrollMonthRecord['rows'][number]) => string) =>
      m.rows.reduce((s, r) => s + toNum(picker(r)), 0);
    const totEmpIns = sumRow((r) => r.empTotalInsurance);
    const totCompIns = sumRow((r) => r.compTotalInsurance);
    const totCompUnion = sumRow((r) => r.compUnion);

    sheetRows.push([
      '',
      '',
      'TỔNG CỘNG',
      '',
      sumRow((r) => r.baseSalaryRate),
      '',
      sumRow((r) => r.workSalary),
      sumRow((r) => r.otSalary),
      sumRow((r) => r.exemptAllowances),
      sumRow((r) => r.taxableAllowances),
      sumRow((r) => r.allocatedAdjustment),
      sumRow((r) => r.manualBonus),
      sumRow((r) => r.grossIncome),
      sumRow((r) => r.insuranceBase),
      sumRow((r) => r.empBhxh),
      sumRow((r) => r.empBhyt),
      sumRow((r) => r.empBhtn),
      totEmpIns,
      m.rows.reduce((s, r) => s + toNum(r.personalDeduction) + toNum(r.dependentDeduction), 0),
      sumRow((r) => r.assessableIncome),
      sumRow((r) => r.pitTax),
      sumRow((r) => r.otherDeduction),
      sumRow((r) => r.netSalary),
      sumRow((r) => r.compBhxh),
      sumRow((r) => r.compBhyt),
      sumRow((r) => r.compBhtn),
      totCompUnion,
      totCompIns,
      totEmpIns + totCompIns - totCompUnion,
      sumRow((r) => r.employerTotalCost),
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
      { wch: 14 },
      { wch: 14 },
      { wch: 17 },
      { wch: 15 },
      { wch: 14 },
      { wch: 14 },
      { wch: 14 },
      { wch: 15 },
      { wch: 15 },
      { wch: 16 },
      { wch: 15 },
      { wch: 13 },
      { wch: 17 },
      { wch: 14 },
      { wch: 14 },
      { wch: 14 },
      { wch: 13 },
      { wch: 15 },
      { wch: 20 },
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

function appendForm05KkQuarterSheets(
  wb: XLSX.WorkBook,
  company: CompanyProfile,
  yearPlan: PayrollYearPlan,
  qSummary: Form05KkQuarterSummary,
  sheetPrefix = ''
): void {
  const [m1, m2, m3] = qSummary.monthNumbers;
  const ind = qSummary.indicators;
  const tierText =
    resolveEffectivePitTariff(yearPlan.year, yearPlan.pitSettings.tariffMode) === 'TIER_5'
      ? '5 bậc'
      : '7 bậc';

  // Sheet 1: Official HTKK Form 05/KK-TNCN indicators [21]..[34]
  const tokhaiRows: unknown[][] = [
    [company.name.toUpperCase()],
    [`MST: ${company.mst || '—'}`],
    [
      `TỜ KHAI KHẤU TRỪ THUẾ THU NHẬP CÁ NHÂN — MẪU 05/KK-TNCN (HTKK / TT 80/2021/TT-BTC)`,
    ],
    [
      `Kỳ tính thuế: Quý ${qSummary.quarter}/${qSummary.year} (Tháng ${m1}, ${m2}, ${m3}) | Biểu lũy tiến: ${tierText} | GTGC: ${toNum(
        yearPlan.pitSettings.personalDeduction
      ).toLocaleString('vi-VN')} / ${toNum(yearPlan.pitSettings.dependentDeduction).toLocaleString(
        'vi-VN'
      )} đ`,
    ],
    [],
    ['STT', 'Chỉ tiêu trên HTKK (05/KK-TNCN)', 'Mã chỉ tiêu', 'ĐVT', 'Số liệu kê khai'],
    [1, 'Tổng số người lao động', '[21]', 'Người', ind.c21_totalEmployees],
    [
      2,
      '   Trong đó: Cá nhân cư trú có hợp đồng lao động (≥ 3 tháng)',
      '[22]',
      'Người',
      ind.c22_residentLongTermEmployees,
    ],
    [3, 'Tổng số cá nhân đã khấu trừ thuế ([23] = [24] + [25])', '[23]', 'Người', ind.c23_totalWithheldIndividuals],
    [4, '   Cá nhân cư trú đã khấu trừ thuế', '[24]', 'Người', ind.c24_residentWithheldIndividuals],
    [5, '   Cá nhân không cư trú đã khấu trừ thuế', '[25]', 'Người', ind.c25_nonResidentWithheldIndividuals],
    [6, 'Tổng thu nhập chịu thuế (TNCT) trả cho cá nhân ([26] = [27] + [28])', '[26]', 'VNĐ', toNum(ind.c26_totalTaxableIncome)],
    [7, '   Cá nhân cư trú', '[27]', 'VNĐ', toNum(ind.c27_residentTaxableIncome)],
    [8, '   Cá nhân không cư trú', '[28]', 'VNĐ', toNum(ind.c28_nonResidentTaxableIncome)],
    [
      9,
      'Tổng TNCT trả cho cá nhân thuộc diện phải khấu trừ thuế ([29] = [30] + [31])',
      '[29]',
      'VNĐ',
      toNum(ind.c29_taxableIncomeOfWithheld),
    ],
    [10, '   Cá nhân cư trú', '[30]', 'VNĐ', toNum(ind.c30_residentTaxableIncomeOfWithheld)],
    [11, '   Cá nhân không cư trú', '[31]', 'VNĐ', toNum(ind.c31_nonResidentTaxableIncomeOfWithheld)],
    [12, 'Tổng số thuế TNCN đã khấu trừ ([32] = [33] + [34])', '[32]', 'VNĐ', toNum(ind.c32_totalPitWithheld)],
    [13, '   Cá nhân cư trú (Số thuế TNCN phải nộp NSNN trong quý)', '[33]', 'VNĐ', toNum(ind.c33_residentPitWithheld)],
    [14, '   Cá nhân không cư trú', '[34]', 'VNĐ', toNum(ind.c34_nonResidentPitWithheld)],
  ];

  const wsTk = XLSX.utils.aoa_to_sheet(tokhaiRows);
  wsTk['!cols'] = [{ wch: 6 }, { wch: 56 }, { wch: 14 }, { wch: 10 }, { wch: 22 }];
  XLSX.utils.book_append_sheet(wb, wsTk, `${sheetPrefix}05KK_Q${qSummary.quarter}_ToKhai`.slice(0, 31));

  // Sheet 2: Detailed HTKK Employee Tax Payable List (Bảng kê chi tiết danh sách số thuế phải nộp)
  const detailRows: unknown[][] = [
    [company.name.toUpperCase()],
    [`MST: ${company.mst || '—'}`],
    [
      `BẢNG KÊ CHI TIẾT DANH SÁCH CÁ NHÂN & SỐ THUẾ TNCN PHẢI NỘP — QUÝ ${qSummary.quarter}/${qSummary.year} (ĐỐI CHIẾU HTKK 05/KK-TNCN)`,
    ],
    [],
    [
      'STT',
      'Mã NV',
      'Họ và tên',
      'MST cá nhân',
      'Số CCCD/CMND',
      'Chế độ tính thuế',
      'Số tháng',
      'Số NPT',
      'Tổng Gross quý',
      'TN miễn thuế quý',
      'Tổng TNCT quý ([26])',
      'BHXH NLĐ được trừ',
      'Giảm trừ gia cảnh quý',
      'TN tính thuế quý',
      `Thuế TNCN T${m1}`,
      `Thuế TNCN T${m2}`,
      `Thuế TNCN T${m3}`,
      'Tổng thuế TNCN phải nộp ([32])',
      'Diện khấu trừ ([23])',
    ],
  ];

  const pitModeLabel = (m: PayrollPitMode, ck08: boolean) => {
    if (m === 'FLAT_10') return ck08 ? 'Khấu trừ 10% (Có CK 08)' : 'Khấu trừ 10%';
    if (m === 'EXEMPT') return 'Miễn thuế';
    return `Lũy tiến ${tierText}`;
  };

  qSummary.rows.forEach((r, idx) => {
    detailRows.push([
      idx + 1,
      r.employeeCode,
      r.fullName,
      r.taxCode,
      r.cccd,
      pitModeLabel(r.pitMode, r.commitment08),
      r.monthsActiveInQuarter,
      r.dependentsCount,
      toNum(r.totalGross),
      toNum(r.totalExempt),
      toNum(r.totalTaxableIncome),
      toNum(r.totalInsuranceDeducted),
      toNum(r.totalFamilyDeduction),
      toNum(r.totalAssessableIncome),
      toNum(r.month1Pit),
      toNum(r.month2Pit),
      toNum(r.month3Pit),
      toNum(r.totalPitWithheld),
      r.hasPitWithheld ? 'Có khấu trừ' : 'Chưa đến mức nộp',
    ]);
  });

  detailRows.push([
    '',
    '',
    'TỔNG CỘNG QUÝ',
    '',
    '',
    '',
    '',
    '',
    toNum(qSummary.totals.totalGross),
    toNum(qSummary.totals.totalExempt),
    toNum(ind.c26_totalTaxableIncome),
    toNum(qSummary.totals.totalInsurance),
    toNum(qSummary.totals.totalFamilyDeduction),
    toNum(qSummary.totals.totalAssessable),
    toNum(qSummary.totals.month1Pit),
    toNum(qSummary.totals.month2Pit),
    toNum(qSummary.totals.month3Pit),
    toNum(ind.c32_totalPitWithheld),
    `${ind.c23_totalWithheldIndividuals}/${ind.c21_totalEmployees} NLĐ`,
  ]);

  const wsDetail = XLSX.utils.aoa_to_sheet(detailRows);
  wsDetail['!cols'] = [
    { wch: 5 },
    { wch: 10 },
    { wch: 24 },
    { wch: 15 },
    { wch: 15 },
    { wch: 20 },
    { wch: 9 },
    { wch: 8 },
    { wch: 16 },
    { wch: 15 },
    { wch: 17 },
    { wch: 16 },
    { wch: 17 },
    { wch: 16 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 20 },
    { wch: 18 },
  ];
  XLSX.utils.book_append_sheet(wb, wsDetail, `${sheetPrefix}BK_Q${qSummary.quarter}_HTKK`.slice(0, 31));

  // Sheet 3: Filtered list of ONLY employees with PIT > 0 (Danh sách cá nhân phát sinh thuế phải nộp)
  const payableOnlyRows: unknown[][] = [
    [company.name.toUpperCase()],
    [`DANH SÁCH CÁ NHÂN PHÁT SINH SỐ THUẾ TNCN PHẢI NỘP — QUÝ ${qSummary.quarter}/${qSummary.year}`],
    [],
    [
      'STT',
      'Mã NV',
      'Họ và tên',
      'MST cá nhân',
      'Số CCCD/CMND',
      'Tổng TNCT ([29])',
      `Thuế TNCN T${m1}`,
      `Thuế TNCN T${m2}`,
      `Thuế TNCN T${m3}`,
      'Tổng số thuế TNCN phải nộp ([32])',
    ],
  ];

  qSummary.withheldRows.forEach((r, idx) => {
    payableOnlyRows.push([
      idx + 1,
      r.employeeCode,
      r.fullName,
      r.taxCode,
      r.cccd,
      toNum(r.totalTaxableIncome),
      toNum(r.month1Pit),
      toNum(r.month2Pit),
      toNum(r.month3Pit),
      toNum(r.totalPitWithheld),
    ]);
  });

  payableOnlyRows.push([
    '',
    '',
    `TỔNG CỘNG (${qSummary.withheldRows.length} CÁ NHÂN)`,
    '',
    '',
    toNum(ind.c29_taxableIncomeOfWithheld),
    toNum(qSummary.totals.month1Pit),
    toNum(qSummary.totals.month2Pit),
    toNum(qSummary.totals.month3Pit),
    toNum(ind.c32_totalPitWithheld),
  ]);

  const wsPayable = XLSX.utils.aoa_to_sheet(payableOnlyRows);
  wsPayable['!cols'] = [
    { wch: 5 },
    { wch: 10 },
    { wch: 24 },
    { wch: 15 },
    { wch: 15 },
    { wch: 18 },
    { wch: 15 },
    { wch: 15 },
    { wch: 15 },
    { wch: 22 },
  ];
  XLSX.utils.book_append_sheet(wb, wsPayable, `${sheetPrefix}DS_NopThue_Q${qSummary.quarter}`.slice(0, 31));
}

/**
 * Export Quarterly Form 05/KK-TNCN & HTKK detailed employee tax list Excel workbook.
 */
export function exportForm05KkQuarterExcel(
  company: CompanyProfile,
  yearPlan: PayrollYearPlan,
  qSummary: Form05KkQuarterSummary
): void {
  const wb = XLSX.utils.book_new();
  appendForm05KkQuarterSheets(wb, company, yearPlan, qSummary);
  const fileName = `HTKK_05KK_TNCN_Quy${qSummary.quarter}_${yearPlan.year}_${sanitizeFilePart(
    company.mst || company.name
  )}.xlsx`;
  XLSX.writeFile(wb, fileName);
}

/**
 * Export all 4 quarters of Form 05/KK-TNCN into a single Excel workbook for annual audit.
 */
export function exportForm05KkAllQuartersExcel(
  company: CompanyProfile,
  yearPlan: PayrollYearPlan,
  employees: PayrollEmployee[],
  months: PayrollMonthRecord[]
): void {
  const wb = XLSX.utils.book_new();
  ([1, 2, 3, 4] as const).forEach((q) => {
    const qSummary = buildForm05KkQuarterSummary(employees, yearPlan, months, q);
    appendForm05KkQuarterSheets(wb, company, yearPlan, qSummary);
  });
  const fileName = `HTKK_05KK_TNCN_4Quy_${yearPlan.year}_${sanitizeFilePart(
    company.mst || company.name
  )}.xlsx`;
  XLSX.writeFile(wb, fileName);
}

function formatEndOfMonthVN(year: number, month: number): string {
  const d = getDaysInMonth(year, month);
  return `${String(d).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
}

/**
 * Export Excel workbook formatted for direct import into MISA SME / MISA AMIS Kế toán
 * (Phân hệ Tổng hợp -> Nhập khẩu Chứng từ nghiệp vụ khác + Danh mục Nhân viên + Bảng đối chiếu).
 */
export function exportMisaAccountingExcel(params: {
  company: CompanyProfile;
  yearPlan: PayrollYearPlan;
  employees: PayrollEmployee[];
  months: PayrollMonthRecord[];
  standard: MisaAccountingStandard;
  grouping: MisaExportGrouping;
  onlyMonth?: number; // undefined => all 12 months
}): void {
  const { company, yearPlan, employees, months, standard, grouping, onlyMonth } = params;
  const targetMonths = [...months]
    .filter((m) => (onlyMonth ? m.month === onlyMonth : m.rows.length > 0))
    .sort((a, b) => a.month - b.month);

  // Account chart mapping for TT133 vs TT200 on MISA SME / AMIS
  const accSalaryExp = standard === 'TT133' ? '6422' : '6421'; // Chi phí nhân viên quản lý
  const accPayableEmp = '3341'; // Phải trả công nhân viên
  const accBhxh = '3383'; // Bảo hiểm xã hội
  const accBhyt = '3384'; // Bảo hiểm y tế
  const accBhtn = standard === 'TT133' ? '3385' : '3386'; // Bảo hiểm thất nghiệp (TT133: 3385 | TT200: 3386)
  const accUnion = '3382'; // Kinh phí công đoàn
  const accPit = '3335'; // Thuế thu nhập cá nhân
  const accAdvance = '141'; // Tạm ứng / Khấu trừ khác

  const voucherHeaders = [
    'Ngày hạch toán (*)',
    'Ngày chứng từ (*)',
    'Số chứng từ (*)',
    'Diễn giải chung',
    'Diễn giải (hạch toán)',
    'TK Nợ (*)',
    'TK Có (*)',
    'Số tiền (*)',
    'Mã đối tượng Nợ',
    'Mã đối tượng Có',
    'Đơn vị / Phòng ban',
    'Khoản mục CP',
  ];

  const voucherRows: unknown[][] = [voucherHeaders];
  const reconRows: unknown[][] = [
    [company.name.toUpperCase()],
    [`BẢNG ĐỐI CHIẾU BÚT TOÁN IMPORT MISA SME / AMIS (${standard === 'TT133' ? 'Thông tư 133' : 'Thông tư 200'})`],
    [],
    [
      'Tháng',
      'Số chứng từ',
      `Tổng Chi phí lương (${accSalaryExp})`,
      `Phải trả NLĐ Có (${accPayableEmp})`,
      `Khấu trừ Nợ (${accPayableEmp})`,
      'Còn phải trả NLĐ (= Net)',
      `Tổng BHXH (${accBhxh})`,
      `Tổng BHYT (${accBhyt})`,
      `Tổng BHTN (${accBhtn})`,
      `Tổng KPCĐ (${accUnion})`,
      `Tổng Thuế TNCN (${accPit})`,
    ],
  ];

  for (const m of targetMonths) {
    const mm = String(m.month).padStart(2, '0');
    const dateStr = formatEndOfMonthVN(m.year, m.month);
    const voucherNo = `NVK_TL_${m.year}_T${mm}`;
    const commonDesc = `Hạch toán tiền lương, BHXH và thuế TNCN tháng ${mm}/${m.year}`;

    let mGross = 0;
    let mCompBhxh = 0;
    let mCompBhyt = 0;
    let mCompBhtn = 0;
    let mCompUnion = 0;
    let mEmpBhxh = 0;
    let mEmpBhyt = 0;
    let mEmpBhtn = 0;
    let mPit = 0;
    let mOtherDed = 0;
    let mNet = 0;

    const pushLine = (
      lineDesc: string,
      debitAcc: string,
      creditAcc: string,
      amount: number,
      debitObj = '',
      creditObj = '',
      dept = '',
      costItem = ''
    ) => {
      if (amount <= 0) return;
      voucherRows.push([
        dateStr,
        dateStr,
        voucherNo,
        commonDesc,
        lineDesc,
        debitAcc,
        creditAcc,
        amount,
        debitObj,
        creditObj,
        dept,
        costItem,
      ]);
    };

    for (const r of m.rows) {
      const gross = toNum(r.grossIncome);
      const compBhxh = toNum(r.compBhxh);
      const compBhyt = toNum(r.compBhyt);
      const compBhtn = toNum(r.compBhtn);
      const compUnion = toNum(r.compUnion);
      const empBhxh = toNum(r.empBhxh);
      const empBhyt = toNum(r.empBhyt);
      const empBhtn = toNum(r.empBhtn);
      const pit = toNum(r.pitTax);
      const otherDed = toNum(r.otherDeduction);
      const net = toNum(r.netSalary);

      mGross += gross;
      mCompBhxh += compBhxh;
      mCompBhyt += compBhyt;
      mCompBhtn += compBhtn;
      mCompUnion += compUnion;
      mEmpBhxh += empBhxh;
      mEmpBhyt += empBhyt;
      mEmpBhtn += empBhtn;
      mPit += pit;
      mOtherDed += otherDed;
      mNet += net;

      if (grouping === 'BY_EMPLOYEE') {
        const tag = `${r.fullName} (${r.employeeCode})`;
        pushLine(`Chi phí lương T${mm}/${m.year} - ${tag}`, accSalaryExp, accPayableEmp, gross, '', r.employeeCode, r.department, 'CP_LUONG');
        pushLine(`Trích BHXH (DN chịu) T${mm}/${m.year} - ${tag}`, accSalaryExp, accBhxh, compBhxh, '', '', r.department, 'CP_BHXH');
        pushLine(`Trích BHYT (DN chịu) T${mm}/${m.year} - ${tag}`, accSalaryExp, accBhyt, compBhyt, '', '', r.department, 'CP_BHYT');
        pushLine(`Trích BHTN (DN chịu) T${mm}/${m.year} - ${tag}`, accSalaryExp, accBhtn, compBhtn, '', '', r.department, 'CP_BHTN');
        pushLine(`Trích KPCĐ (DN chịu) T${mm}/${m.year} - ${tag}`, accSalaryExp, accUnion, compUnion, '', '', r.department, 'CP_KPCD');
        pushLine(`Khấu trừ BHXH vào lương T${mm}/${m.year} - ${tag}`, accPayableEmp, accBhxh, empBhxh, r.employeeCode, '', r.department);
        pushLine(`Khấu trừ BHYT vào lương T${mm}/${m.year} - ${tag}`, accPayableEmp, accBhyt, empBhyt, r.employeeCode, '', r.department);
        pushLine(`Khấu trừ BHTN vào lương T${mm}/${m.year} - ${tag}`, accPayableEmp, accBhtn, empBhtn, r.employeeCode, '', r.department);
        pushLine(`Khấu trừ thuế TNCN T${mm}/${m.year} - ${tag}`, accPayableEmp, accPit, pit, r.employeeCode, '', r.department);
        pushLine(`Khấu trừ tạm ứng/khác T${mm}/${m.year} - ${tag}`, accPayableEmp, accAdvance, otherDed, r.employeeCode, r.employeeCode, r.department);
      }
    }

    if (grouping === 'MONTHLY_SUMMARY') {
      pushLine(`Hạch toán chi phí tiền lương phải trả NLĐ T${mm}/${m.year}`, accSalaryExp, accPayableEmp, mGross, '', '', '', 'CP_LUONG');
      pushLine(`Trích BHXH phần doanh nghiệp đóng T${mm}/${m.year}`, accSalaryExp, accBhxh, mCompBhxh, '', '', '', 'CP_BHXH');
      pushLine(`Trích BHYT phần doanh nghiệp đóng T${mm}/${m.year}`, accSalaryExp, accBhyt, mCompBhyt, '', '', '', 'CP_BHYT');
      pushLine(`Trích BHTN phần doanh nghiệp đóng T${mm}/${m.year}`, accSalaryExp, accBhtn, mCompBhtn, '', '', '', 'CP_BHTN');
      pushLine(`Trích kinh phí công đoàn phần DN đóng T${mm}/${m.year}`, accSalaryExp, accUnion, mCompUnion, '', '', '', 'CP_KPCD');
      pushLine(`Khấu trừ BHXH vào lương người lao động T${mm}/${m.year}`, accPayableEmp, accBhxh, mEmpBhxh);
      pushLine(`Khấu trừ BHYT vào lương người lao động T${mm}/${m.year}`, accPayableEmp, accBhyt, mEmpBhyt);
      pushLine(`Khấu trừ BHTN vào lương người lao động T${mm}/${m.year}`, accPayableEmp, accBhtn, mEmpBhtn);
      pushLine(`Khấu trừ thuế TNCN vào lương người lao động T${mm}/${m.year}`, accPayableEmp, accPit, mPit);
      pushLine(`Khấu trừ tạm ứng / khoản khác vào lương T${mm}/${m.year}`, accPayableEmp, accAdvance, mOtherDed);
    }

    const totalDeductFrom334 = mEmpBhxh + mEmpBhyt + mEmpBhtn + mPit + mOtherDed;
    reconRows.push([
      `Tháng ${mm}/${m.year}`,
      voucherNo,
      mGross + mCompBhxh + mCompBhyt + mCompBhtn + mCompUnion,
      mGross,
      totalDeductFrom334,
      mNet,
      mCompBhxh + mEmpBhxh,
      mCompBhyt + mEmpBhyt,
      mCompBhtn + mEmpBhtn,
      mCompUnion,
      mPit,
    ]);
  }

  const wb = XLSX.utils.book_new();

  const wsVoucher = XLSX.utils.aoa_to_sheet(voucherRows);
  wsVoucher['!cols'] = [
    { wch: 15 },
    { wch: 15 },
    { wch: 18 },
    { wch: 38 },
    { wch: 42 },
    { wch: 10 },
    { wch: 10 },
    { wch: 16 },
    { wch: 15 },
    { wch: 15 },
    { wch: 18 },
    { wch: 14 },
  ];
  XLSX.utils.book_append_sheet(wb, wsVoucher, 'ChungTu_NghiepVuKhac');

  // Sheet 2: MISA Employee Directory (Danh mục nhân viên)
  const empHeaders = [
    'Mã nhân viên (*)',
    'Tên nhân viên (*)',
    'Giới tính',
    'Ngày sinh',
    'Số CMND/CCCD',
    'Mã số thuế',
    'Chức danh',
    'Đơn vị / Phòng ban',
    'Lương thỏa thuận',
    'Lương đóng bảo hiểm',
    'Số người phụ thuộc',
    'Số tài khoản ngân hàng',
    'Tên ngân hàng',
  ];
  const empRows: unknown[][] = [empHeaders];
  for (const e of employees) {
    const birthVN = e.birthDate
      ? e.birthDate.split('-').reverse().join('/')
      : '';
    empRows.push([
      e.code,
      e.fullName,
      e.gender === 'NU' ? 'Nữ' : 'Nam',
      birthVN,
      e.cccd,
      e.taxCode,
      e.position,
      e.department,
      toNum(e.baseSalary),
      e.enableInsurance ? toNum(e.insuranceSalary || e.baseSalary) : 0,
      e.dependents || 0,
      e.bankAccount,
      e.bankName,
    ]);
  }
  const wsEmp = XLSX.utils.aoa_to_sheet(empRows);
  wsEmp['!cols'] = [
    { wch: 15 },
    { wch: 24 },
    { wch: 10 },
    { wch: 13 },
    { wch: 15 },
    { wch: 15 },
    { wch: 18 },
    { wch: 18 },
    { wch: 16 },
    { wch: 17 },
    { wch: 14 },
    { wch: 18 },
    { wch: 18 },
  ];
  XLSX.utils.book_append_sheet(wb, wsEmp, 'DanhMuc_NhanVien_MISA');

  // Sheet 3: Reconciliation summary
  const wsRecon = XLSX.utils.aoa_to_sheet(reconRows);
  wsRecon['!cols'] = [
    { wch: 14 },
    { wch: 18 },
    { wch: 20 },
    { wch: 20 },
    { wch: 20 },
    { wch: 20 },
    { wch: 16 },
    { wch: 16 },
    { wch: 16 },
    { wch: 15 },
    { wch: 18 },
  ];
  XLSX.utils.book_append_sheet(wb, wsRecon, 'DoiChieu_CanDoi');

  const scopePart = onlyMonth ? `T${String(onlyMonth).padStart(2, '0')}` : '12Thang';
  const fileName = `MISA_${standard}_HachToanLuong_${yearPlan.year}_${scopePart}_${sanitizeFilePart(
    company.mst || company.name
  )}.xlsx`;
  XLSX.writeFile(wb, fileName);
}
