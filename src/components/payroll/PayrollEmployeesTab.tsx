import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Download,
  FileSignature,
  FileSpreadsheet,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  LaborContract,
  PayrollContractType,
  PayrollEmployee,
  PayrollPitMode,
} from '../../types/payroll';
import {
  downloadEmployeeTemplateExcel,
  EmployeeExcelImportPreview,
  parseEmployeeExcelFile,
} from '../../utils/payrollExcel';
import { getDaysInMonth } from '../../engines/vietnamHolidays';
import { formatDateVN } from '../../utils/hrDocuments';
import { formatVND } from '../../utils/decimal';
import { createId, normalizeMatchKey } from '../../utils/normalize';
import { EmployeeResignModal } from './EmployeeResignModal';

interface PayrollEmployeesTabProps {
  companyId: string;
  year: number;
  effectivePitTariff: 'TIER_5' | 'TIER_7';
  employees: PayrollEmployee[];
  contracts?: LaborContract[];
  onSaveEmployee: (emp: PayrollEmployee, options?: { silent?: boolean }) => Promise<void>;
  onSaveEmployeesBulk: (emps: PayrollEmployee[]) => Promise<void>;
  onDeleteEmployee: (id: string) => Promise<void>;
  onToggleResignEmployee: (params: {
    employeeId: string;
    resign: boolean;
    resignationDate?: string;
    resignationReason?: string;
    terminateActiveContracts?: boolean;
  }) => Promise<void>;
  onLoadSampleEmployees: () => Promise<void>;
  onOpenHrContracts?: (employeeId: string) => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

function getPitLabels(tariff: 'TIER_5' | 'TIER_7'): Record<PayrollPitMode, string> {
  return {
    PROGRESSIVE: tariff === 'TIER_5' ? 'Lũy tiến 5 bậc' : 'Lũy tiến 7 bậc',
    FLAT_10: 'Khấu trừ 10%',
    EXEMPT: 'Miễn / Tắt',
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function getStartMonthForYear(emp: PayrollEmployee, year: number): number {
  if (!emp.startDate) return 1;
  const [yStr, mStr] = emp.startDate.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (!y || !m) return 1;
  if (y < year) return 1;
  if (y > year) return 12;
  return Math.max(1, Math.min(12, m));
}

function getEndMonthForYear(emp: PayrollEmployee, year: number): number {
  if (!emp.endDate) return 12;
  const [yStr, mStr] = emp.endDate.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (!y || !m) return 12;
  if (y > year) return 12;
  if (y < year) return 1;
  return Math.max(1, Math.min(12, m));
}

function createBlankEmployee(companyId: string, nextSeq: number, year: number): PayrollEmployee {
  const now = new Date().toISOString();
  return {
    id: createId('emp'),
    companyId,
    code: `NV${String(nextSeq).padStart(2, '0')}`,
    fullName: `Nhân sự ${nextSeq}`,
    gender: 'NAM',
    birthDate: '',
    cccd: '',
    taxCode: '',
    department: 'Văn phòng',
    position: 'Nhân viên',
    contractType: 'LONG_TERM',
    startDate: `${year}-01-01`,
    endDate: '',
    baseSalary: '9000000',
    insuranceSalary: '5500000',
    allocationWeight: '1',
    lunchAllowance: '730000',
    phoneAllowance: '300000',
    uniformAllowance: '400000',
    transportAllowance: '300000',
    positionAllowance: '0',
    otherAllowance: '0',
    enableInsurance: true,
    pitMode: 'PROGRESSIVE',
    commitment08: false,
    dependents: 0,
    bankName: '',
    bankAccount: '',
    address: '',
    active: true,
    note: '',
    createdAt: now,
    updatedAt: now,
  };
}

export const PayrollEmployeesTab: React.FC<PayrollEmployeesTabProps> = ({
  companyId,
  year,
  effectivePitTariff,
  employees,
  contracts = [],
  onSaveEmployee,
  onSaveEmployeesBulk,
  onDeleteEmployee,
  onToggleResignEmployee,
  onLoadSampleEmployees,
  onOpenHrContracts,
  onNotify,
}) => {
  const pitLabels = useMemo(() => getPitLabels(effectivePitTariff), [effectivePitTariff]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'RESIGNED' | 'ALL'>('ACTIVE');
  const [editing, setEditing] = useState<PayrollEmployee | null>(null);
  const [resignTarget, setResignTarget] = useState<PayrollEmployee | null>(null);
  const [importPreview, setImportPreview] = useState<EmployeeExcelImportPreview | null>(null);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeCount = useMemo(() => employees.filter((e) => e.active !== false).length, [employees]);
  const resignedCount = useMemo(() => employees.filter((e) => e.active === false).length, [employees]);

  const filtered = useMemo(() => {
    const q = normalizeMatchKey(search);
    return employees.filter((e) => {
      if (statusFilter === 'ACTIVE' && e.active === false) return false;
      if (statusFilter === 'RESIGNED' && e.active !== false) return false;
      if (!q) return true;
      return normalizeMatchKey(
        `${e.code} ${e.fullName} ${e.position} ${e.department} ${e.cccd} ${e.taxCode}`
      ).includes(q);
    });
  }, [employees, search, statusFilter]);

  const moneyClean = (raw: string) => raw.replace(/[^0-9]/g, '') || '0';

  const patchEmployeeInline = (emp: PayrollEmployee, patch: Partial<PayrollEmployee>) => {
    void onSaveEmployee(
      {
        ...emp,
        ...patch,
        updatedAt: new Date().toISOString(),
      },
      { silent: true }
    );
  };

  const handleQuickAddRow = async () => {
    const next = createBlankEmployee(companyId, employees.length + 1, year);
    await onSaveEmployee(next, { silent: false });
  };

  const handleChangeMonthRange = (emp: PayrollEmployee, fromMonth: number, toMonth: number) => {
    const safeFrom = Math.max(1, Math.min(12, fromMonth));
    const safeTo = Math.max(safeFrom, Math.min(12, toMonth));
    const lastDay = getDaysInMonth(year, safeTo);
    const startDate = `${year}-${pad2(safeFrom)}-01`;
    const endDate = safeTo === 12 ? '' : `${year}-${pad2(safeTo)}-${pad2(lastDay)}`;
    patchEmployeeInline(emp, { startDate, endDate });
  };

  const handleExcelFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const preview = await parseEmployeeExcelFile(file, companyId, employees);
      if (preview.rows.length === 0) {
        onNotify('Không tìm thấy dòng nhân sự hợp lệ trong file Excel.', 'error');
        return;
      }
      setImportPreview(preview);
    } catch (err) {
      onNotify(`Không đọc được file Excel: ${err instanceof Error ? err.message : 'Lỗi định dạng'}`, 'error');
    }
  };

  const handleConfirmImport = async () => {
    if (!importPreview) return;
    const validRows = importPreview.rows.filter((r) => r.errors.length === 0).map((r) => r.employee);
    if (validRows.length === 0) {
      onNotify('Không có dòng hợp lệ để nhập.', 'error');
      return;
    }
    setImporting(true);
    try {
      await onSaveEmployeesBulk(validRows);
      onNotify(`Đã nhập thành công ${validRows.length} nhân sự từ Excel.`, 'success');
      setImportPreview(null);
    } finally {
      setImporting(false);
    }
  };

  const handleSaveModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    if (!editing.fullName.trim()) {
      onNotify('Vui lòng nhập Họ và tên nhân sự.', 'error');
      return;
    }
    await onSaveEmployee({
      ...editing,
      code: editing.code.trim().toUpperCase() || `NV${String(employees.length + 1).padStart(2, '0')}`,
      fullName: editing.fullName.trim(),
      updatedAt: new Date().toISOString(),
    });
    setEditing(null);
  };

  return (
    <div className="space-y-3.5">
      {/* Main Card Container */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {/* Top Header matching clean spreadsheet UX */}
        <div className="px-4 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Danh sách nhân sự ({activeCount} đang làm
              {resignedCount > 0 ? ` · ${resignedCount} đã nghỉ việc` : ''})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Sửa trực tiếp từng ô thông tin, mức lương đóng BHXH và thuế TNCN. Khi nhân sự nghỉ việc, bấm nút <strong>Nghỉ việc (Lưu trữ)</strong> để lưu hồ sơ lâu dài thay vì xóa.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void onLoadSampleEmployees()}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <UserPlus className="w-3.5 h-3.5 text-slate-500" />
              Gợi ý từ hồ sơ DN
            </button>

            <button
              type="button"
              onClick={downloadEmployeeTemplateExcel}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-slate-500" />
              Tải mẫu Excel
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={(e) => void handleExcelFilePicked(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5 text-slate-500" />
              Nhập Excel
            </button>

            <button
              type="button"
              onClick={() => void handleQuickAddRow()}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Thêm nhân sự
            </button>
          </div>
        </div>

        {/* Filter & Status Tabs Bar */}
        {employees.length > 0 && (
          <div className="px-4 py-2 bg-slate-50/70 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setStatusFilter('ACTIVE')}
                  className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                    statusFilter === 'ACTIVE'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Đang làm việc ({activeCount})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('RESIGNED')}
                  className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap inline-flex items-center gap-1 ${
                    statusFilter === 'RESIGNED'
                      ? 'bg-amber-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Archive className="w-3 h-3" />
                  Đã nghỉ việc · Lưu trữ ({resignedCount})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('ALL')}
                  className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                    statusFilter === 'ALL'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Tất cả ({employees.length})
                </button>
              </div>

              <div className="relative min-w-[200px] sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Lọc nhanh tên, mã NV, CCCD..."
                  className="w-full h-7 pl-8 pr-2.5 rounded-md border border-slate-200 bg-white text-xs focus:outline-none focus:border-blue-600"
                />
              </div>
            </div>

            <div className="text-[11px] text-slate-500 hidden xl:block">
              Mẹo: Nhân sự <strong>Đã nghỉ việc</strong> vẫn giữ nguyên bảng lương &amp; 05/QTT cũ nhưng tự động ngừng theo dõi hồ sơ.
            </div>
          </div>
        )}

        {/* Empty State or Inline Editable Spreadsheet Table */}
        {employees.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <div className="w-11 h-11 rounded-lg bg-slate-100 border border-slate-200 mx-auto flex items-center justify-center">
              <Users className="w-5 h-5 text-slate-500" />
            </div>
            <div className="space-y-1">
              <h4 className="text-sm font-semibold text-slate-900">Chưa có nhân sự nào</h4>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Bấm <strong>Gợi ý từ hồ sơ DN</strong> để nạp nhanh bộ nhân sự mẫu, nhập từ file Excel có sẵn, hoặc bấm <strong>+ Thêm nhân sự</strong> để gõ trực tiếp từng dòng.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void onLoadSampleEmployees()}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Gợi ý từ hồ sơ DN &amp; tự tính 12 tháng
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                Nhập từ file Excel
              </button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50/90 border-b border-slate-200 text-slate-600 text-[11px]">
                  <th className="px-3 py-2.5 text-left font-semibold min-w-[165px]">Mã / Họ và tên</th>
                  <th className="px-2 py-2.5 text-left font-semibold min-w-[138px]">CCCD / MST</th>
                  <th className="px-2 py-2.5 text-left font-semibold min-w-[160px]">Chức danh / Phòng ban</th>
                  <th className="px-2 py-2.5 text-center font-semibold w-[68px]">Hệ số</th>
                  <th className="px-2 py-2.5 text-center font-semibold min-w-[126px]">Tháng làm</th>
                  <th className="px-2 py-2.5 text-center font-semibold w-[56px]">BHXH</th>
                  <th className="px-2 py-2.5 text-left font-semibold min-w-[136px]">Thuế TNCN / NPT</th>
                  <th className="px-2 py-2.5 text-right font-semibold min-w-[142px]">Lương CB / Lương BHXH</th>
                  <th className="px-2 py-2.5 text-right font-semibold min-w-[106px]">PC Ăn trưa</th>
                  <th className="px-2 py-2.5 text-right font-semibold min-w-[148px]">PC ĐT / TP / Xăng</th>
                  <th className="px-2 py-2.5 text-center font-semibold w-[64px]">Khác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="px-4 py-10 text-center text-xs text-slate-500">
                      {statusFilter === 'RESIGNED'
                        ? 'Chưa có nhân sự nào ở trạng thái Đã nghỉ việc (Lưu trữ).'
                        : 'Không tìm thấy nhân sự phù hợp với bộ lọc hiện tại.'}
                    </td>
                  </tr>
                ) : (
                  filtered.map((emp) => {
                  const startM = getStartMonthForYear(emp, year);
                  const endM = getEndMonthForYear(emp, year);
                  const isResigned = emp.active === false;
                  return (
                    <tr
                      key={emp.id}
                      className={`align-top ${
                        isResigned ? 'bg-slate-50/85 text-slate-600' : 'hover:bg-slate-50/50'
                      }`}
                    >
                      {/* 1. Mã / Họ và tên */}
                      <td className="px-3 py-2.5 space-y-1.5">
                        <input
                          type="text"
                          value={emp.fullName}
                          onChange={(e) => patchEmployeeInline(emp, { fullName: e.target.value })}
                          placeholder="Họ và tên"
                          className="w-full h-8 px-2.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-900 focus:outline-none focus:border-blue-600"
                        />
                        <div className="flex flex-wrap items-center gap-1.5">
                          <input
                            type="text"
                            value={emp.code}
                            onChange={(e) => patchEmployeeInline(emp, { code: e.target.value.toUpperCase() })}
                            placeholder="Mã NV"
                            className="w-20 h-7 px-2 rounded-md border border-slate-200 bg-slate-50/70 text-[11px] num text-slate-600 focus:outline-none focus:border-blue-600 focus:bg-white"
                          />
                          {isResigned && (
                            <span
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-700 text-[10px] font-semibold"
                              title={emp.resignationReason || 'Đã nghỉ việc — lưu trữ lâu dài, không theo dõi hồ sơ'}
                            >
                              Đã nghỉ
                              {emp.resignationDate || emp.endDate
                                ? ` · ${formatDateVN(emp.resignationDate || emp.endDate)}`
                                : ''}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* 2. CCCD / MST */}
                      <td className="px-2 py-2.5 space-y-1.5">
                        <input
                          type="text"
                          value={emp.cccd}
                          onChange={(e) => patchEmployeeInline(emp, { cccd: e.target.value })}
                          placeholder="Số CCCD/CMND"
                          className="w-full h-8 px-2.5 rounded-md border border-slate-300 bg-white text-xs num text-slate-800 focus:outline-none focus:border-blue-600"
                        />
                        <input
                          type="text"
                          value={emp.taxCode}
                          onChange={(e) => patchEmployeeInline(emp, { taxCode: e.target.value })}
                          placeholder="MST cá nhân"
                          className="w-full h-7 px-2.5 rounded-md border border-slate-200 bg-slate-50/70 text-[11px] num text-slate-600 focus:outline-none focus:border-blue-600 focus:bg-white"
                        />
                      </td>

                      {/* 3. Chức danh / Phòng ban */}
                      <td className="px-2 py-2.5 space-y-1.5">
                        <input
                          type="text"
                          value={emp.position}
                          onChange={(e) => patchEmployeeInline(emp, { position: e.target.value })}
                          placeholder="Chức danh"
                          className="w-full h-8 px-2.5 rounded-md border border-slate-300 bg-white text-xs text-slate-800 focus:outline-none focus:border-blue-600"
                        />
                        <input
                          type="text"
                          value={emp.department}
                          onChange={(e) => patchEmployeeInline(emp, { department: e.target.value })}
                          placeholder="Phòng ban"
                          className="w-full h-7 px-2.5 rounded-md border border-slate-200 bg-slate-50/70 text-[11px] text-slate-600 focus:outline-none focus:border-blue-600 focus:bg-white"
                        />
                      </td>

                      {/* 4. Hệ số */}
                      <td className="px-2 py-2.5">
                        <input
                          type="number"
                          step="0.1"
                          min="0.1"
                          max="10"
                          value={emp.allocationWeight}
                          onChange={(e) =>
                            patchEmployeeInline(emp, { allocationWeight: e.target.value || '1' })
                          }
                          className="w-16 h-8 px-2 rounded-md border border-slate-300 bg-white text-xs num text-center text-slate-900 focus:outline-none focus:border-blue-600"
                        />
                      </td>

                      {/* 5. Tháng làm (T1 - T12) */}
                      <td className="px-2 py-2.5">
                        <div className="flex items-center justify-center gap-1">
                          <select
                            value={startM}
                            onChange={(e) =>
                              handleChangeMonthRange(emp, Number(e.target.value), endM)
                            }
                            className="h-8 px-1.5 rounded-md border border-slate-300 bg-white text-xs num text-slate-800"
                          >
                            {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                              <option key={m} value={m}>
                                T{m}
                              </option>
                            ))}
                          </select>
                          <span className="text-slate-400">–</span>
                          <select
                            value={endM}
                            onChange={(e) =>
                              handleChangeMonthRange(emp, startM, Number(e.target.value))
                            }
                            className="h-8 px-1.5 rounded-md border border-slate-300 bg-white text-xs num text-slate-800"
                          >
                            {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                              <option key={m} value={m}>
                                T{m}
                              </option>
                            ))}
                          </select>
                        </div>
                      </td>

                      {/* 6. BHXH Checkbox */}
                      <td className="px-2 py-2.5 text-center">
                        <label className="inline-flex flex-col items-center gap-1 cursor-pointer select-none pt-1">
                          <input
                            type="checkbox"
                            checked={emp.enableInsurance}
                            onChange={(e) =>
                              patchEmployeeInline(emp, { enableInsurance: e.target.checked })
                            }
                            className="w-4 h-4 rounded border-slate-300 text-slate-900 accent-slate-900 cursor-pointer"
                          />
                          <span
                            className={`text-[11px] font-medium ${
                              emp.enableInsurance ? 'text-slate-800' : 'text-slate-400'
                            }`}
                          >
                            {emp.enableInsurance ? 'Có' : 'Không'}
                          </span>
                        </label>
                      </td>

                      {/* 7. Thuế TNCN / NPT */}
                      <td className="px-2 py-2.5 space-y-1.5">
                        <select
                          value={emp.pitMode}
                          onChange={(e) =>
                            patchEmployeeInline(emp, { pitMode: e.target.value as PayrollPitMode })
                          }
                          className="w-full h-8 px-2 rounded-md border border-slate-300 bg-white text-xs text-slate-800"
                        >
                          <option value="PROGRESSIVE">{pitLabels.PROGRESSIVE}</option>
                          <option value="FLAT_10">{pitLabels.FLAT_10}</option>
                          <option value="EXEMPT">{pitLabels.EXEMPT}</option>
                        </select>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] text-slate-500">NPT:</span>
                          <input
                            type="number"
                            min={0}
                            max={15}
                            value={emp.dependents}
                            onChange={(e) =>
                              patchEmployeeInline(emp, {
                                dependents: Math.max(0, Math.min(15, Number(e.target.value) || 0)),
                              })
                            }
                            className="w-14 h-7 px-2 rounded-md border border-slate-200 bg-white text-xs num text-center text-slate-800"
                          />
                        </div>
                      </td>

                      {/* 8. Lương cơ bản / Lương đóng BHXH */}
                      <td className="px-2 py-2.5 space-y-1.5">
                        <input
                          type="text"
                          inputMode="numeric"
                          value={formatVND(emp.baseSalary)}
                          onChange={(e) =>
                            patchEmployeeInline(emp, { baseSalary: moneyClean(e.target.value) })
                          }
                          title="Lương cơ bản định mức (VNĐ/tháng)"
                          className="w-full h-8 px-2.5 rounded-md border border-slate-300 bg-white text-xs num text-right font-semibold text-slate-900 focus:outline-none focus:border-blue-600"
                        />
                        <div className="flex items-center gap-1">
                          <span className="text-[10px] text-slate-400 shrink-0">BH:</span>
                          <input
                            type="text"
                            inputMode="numeric"
                            disabled={!emp.enableInsurance}
                            value={formatVND(emp.insuranceSalary)}
                            onChange={(e) =>
                              patchEmployeeInline(emp, {
                                insuranceSalary: moneyClean(e.target.value),
                              })
                            }
                            title="Mức lương đóng BHXH riêng (có thể khác lương cơ bản)"
                            placeholder="Mức BHXH"
                            className="w-full h-7 px-2 rounded-md border border-slate-200 bg-slate-50/70 text-[11px] num text-right text-slate-700 focus:outline-none focus:border-blue-600 focus:bg-white disabled:opacity-45"
                          />
                        </div>
                      </td>

                      {/* 9. PC Ăn trưa */}
                      <td className="px-2 py-2.5">
                        <input
                          type="text"
                          inputMode="numeric"
                          value={formatVND(emp.lunchAllowance)}
                          onChange={(e) =>
                            patchEmployeeInline(emp, { lunchAllowance: moneyClean(e.target.value) })
                          }
                          className="w-full h-8 px-2.5 rounded-md border border-slate-300 bg-white text-xs num text-right text-slate-800 focus:outline-none focus:border-blue-600"
                        />
                      </td>

                      {/* 10. PC ĐT / TP / Xăng */}
                      <td className="px-2 py-2.5 space-y-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] text-slate-500 w-7 shrink-0">ĐT:</span>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={formatVND(emp.phoneAllowance)}
                            onChange={(e) =>
                              patchEmployeeInline(emp, {
                                phoneAllowance: moneyClean(e.target.value),
                              })
                            }
                            className="w-full h-6 px-2 rounded border border-slate-200 bg-white text-[11px] num text-right text-slate-800 focus:outline-none focus:border-blue-600"
                          />
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] text-slate-500 w-7 shrink-0" title="Phụ cấp trang phục (miễn thuế đến 5tr/năm)">
                            TP:
                          </span>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={formatVND(emp.uniformAllowance ?? '0')}
                            onChange={(e) =>
                              patchEmployeeInline(emp, {
                                uniformAllowance: moneyClean(e.target.value),
                              })
                            }
                            className="w-full h-6 px-2 rounded border border-slate-200 bg-white text-[11px] num text-right text-slate-800 focus:outline-none focus:border-blue-600"
                          />
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] text-slate-500 w-7 shrink-0">Xăng:</span>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={formatVND(emp.transportAllowance)}
                            onChange={(e) =>
                              patchEmployeeInline(emp, {
                                transportAllowance: moneyClean(e.target.value),
                              })
                            }
                            className="w-full h-6 px-2 rounded border border-slate-200 bg-white text-[11px] num text-right text-slate-800 focus:outline-none focus:border-blue-600"
                          />
                        </div>
                      </td>

                      {/* 11. Chi tiết / Nghỉ việc / Xóa */}
                      <td className="px-2 py-2.5 text-center">
                        <div className="flex flex-col items-center gap-1.5 pt-0.5">
                          <button
                            type="button"
                            onClick={() => setEditing({ ...emp })}
                            title="Mở hồ sơ chi tiết (Ngân hàng, Hợp đồng, PC chức vụ, Cam kết 08...)"
                            className="p-1.5 rounded-md border border-slate-200 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                          </button>
                          {onOpenHrContracts && (
                            <button
                              type="button"
                              onClick={() => onOpenHrContracts(emp.id)}
                              title="Hồ sơ nhân sự & Hợp đồng lao động"
                              className="p-1.5 rounded-md border border-blue-200 bg-blue-50/70 text-blue-700 hover:bg-blue-100"
                            >
                              <FileSignature className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {isResigned ? (
                            <button
                              type="button"
                              onClick={() =>
                                void onToggleResignEmployee({ employeeId: emp.id, resign: false })
                              }
                              title="Khôi phục trạng thái Đang làm việc"
                              className="p-1.5 rounded-md border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setResignTarget(emp)}
                              title="Chuyển trạng thái Đã nghỉ việc (lưu trữ lâu dài, ngừng theo dõi hồ sơ)"
                              className="p-1.5 rounded-md border border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
                            >
                              <UserMinus className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void onDeleteEmployee(emp.id)}
                            title="Xóa vĩnh viễn nhân sự (chỉ dùng khi nhập nhầm; nếu đã nghỉ việc hãy dùng nút Lưu trữ phía trên)"
                            className="p-1.5 rounded-md text-slate-400 hover:bg-red-50 hover:text-red-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                }))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Full Details Modal (Bank account, exact dates, Contract Type, Position/Other allowances, Cam kết 08) */}
      {editing && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleSaveModal(e)}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Chi tiết mở rộng nhân sự — {editing.fullName || editing.code}
              </h3>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="p-1 rounded text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="space-y-1">
                  <span className="text-slate-700 font-medium block">Loại hợp đồng</span>
                  <select
                    value={editing.contractType}
                    onChange={(e) =>
                      setEditing({ ...editing, contractType: e.target.value as PayrollContractType })
                    }
                    className="w-full h-8 px-2 rounded border border-slate-300 bg-white"
                  >
                    <option value="LONG_TERM">Hợp đồng ≥ 3 tháng</option>
                    <option value="SHORT_TERM">Hợp đồng &lt; 3 tháng / Thời vụ</option>
                    <option value="PROBATION">Thử việc</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Ngày vào làm (chi tiết)</span>
                  <input
                    type="date"
                    value={editing.startDate}
                    onChange={(e) => setEditing({ ...editing, startDate: e.target.value })}
                    className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Ngày nghỉ việc (bỏ trống nếu đang làm)</span>
                  <input
                    type="date"
                    value={editing.endDate}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        endDate: e.target.value,
                        resignationDate: editing.active === false ? e.target.value : editing.resignationDate,
                      })
                    }
                    className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                  />
                </label>

                <label className="space-y-1 sm:col-span-2">
                  <span className="text-slate-700 font-medium block">Trạng thái theo dõi hồ sơ</span>
                  <select
                    value={editing.active === false ? 'RESIGNED' : 'ACTIVE'}
                    onChange={(e) => {
                      const nextActive = e.target.value === 'ACTIVE';
                      const todayIso = new Date().toISOString().slice(0, 10);
                      setEditing({
                        ...editing,
                        active: nextActive,
                        endDate: nextActive ? '' : editing.endDate || editing.resignationDate || todayIso,
                        resignationDate: nextActive
                          ? ''
                          : editing.resignationDate || editing.endDate || todayIso,
                      });
                    }}
                    className="w-full h-8 px-2 rounded border border-slate-300 bg-white"
                  >
                    <option value="ACTIVE">Đang làm việc — Theo dõi hồ sơ &amp; Hợp đồng</option>
                    <option value="RESIGNED">Đã nghỉ việc — Lưu trữ lâu dài, ngừng theo dõi hồ sơ</option>
                  </select>
                </label>

                {editing.active === false && (
                  <label className="space-y-1">
                    <span className="text-slate-700 block">Lý do nghỉ việc</span>
                    <input
                      type="text"
                      value={editing.resignationReason || ''}
                      onChange={(e) =>
                        setEditing({ ...editing, resignationReason: e.target.value })
                      }
                      placeholder="VD: Thỏa thuận chấm dứt HĐLĐ"
                      className="w-full h-8 px-2.5 rounded border border-slate-300"
                    />
                  </label>
                )}

                <label className="space-y-1">
                  <span className="text-slate-700 block">Ngày sinh</span>
                  <input
                    type="date"
                    value={editing.birthDate}
                    onChange={(e) => setEditing({ ...editing, birthDate: e.target.value })}
                    className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Tên ngân hàng</span>
                  <input
                    type="text"
                    value={editing.bankName}
                    onChange={(e) => setEditing({ ...editing, bankName: e.target.value })}
                    placeholder="VD: Vietcombank"
                    className="w-full h-8 px-2.5 rounded border border-slate-300"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Số tài khoản nhận lương</span>
                  <input
                    type="text"
                    value={editing.bankAccount}
                    onChange={(e) => setEditing({ ...editing, bankAccount: e.target.value })}
                    className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">PC Chức vụ (VNĐ/tháng)</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={formatVND(editing.positionAllowance)}
                    onChange={(e) =>
                      setEditing({ ...editing, positionAllowance: moneyClean(e.target.value) })
                    }
                    className="w-full h-8 px-2.5 rounded border border-slate-300 num text-right"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Phụ cấp khác (VNĐ/tháng)</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={formatVND(editing.otherAllowance)}
                    onChange={(e) =>
                      setEditing({ ...editing, otherAllowance: moneyClean(e.target.value) })
                    }
                    className="w-full h-8 px-2.5 rounded border border-slate-300 num text-right"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-700 block">Ghi chú</span>
                  <input
                    type="text"
                    value={editing.note}
                    onChange={(e) => setEditing({ ...editing, note: e.target.value })}
                    className="w-full h-8 px-2.5 rounded border border-slate-300"
                  />
                </label>

                {editing.pitMode === 'FLAT_10' && (
                  <label className="sm:col-span-3 inline-flex items-center gap-2 cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={editing.commitment08}
                      onChange={(e) =>
                        setEditing({ ...editing, commitment08: e.target.checked })
                      }
                      className="rounded border-slate-300 text-slate-900"
                    />
                    <span className="text-slate-700 font-medium">
                      Nhân sự đã nộp Cam kết 08/CK-TNCN (tạm không khấu trừ 10%)
                    </span>
                  </label>
                )}
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="h-8 px-3.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="h-8 px-4 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
              >
                Lưu chi tiết
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Excel Import Preview Modal */}
      {importPreview && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[88vh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Xem trước nhập nhân sự từ Excel — {importPreview.fileName}
                </h3>
                <p className="text-xs text-slate-500">
                  Hợp lệ: <strong className="text-emerald-700 num">{importPreview.validCount}</strong> dòng · Lỗi:{' '}
                  <strong className="text-red-700 num">{importPreview.errorCount}</strong> dòng
                </p>
              </div>
              <button
                type="button"
                onClick={() => setImportPreview(null)}
                className="p-1 rounded text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-auto p-4">
              <table className="w-full text-xs border border-slate-200">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="px-2.5 py-2 text-center">Dòng</th>
                    <th className="px-2.5 py-2 text-left">Hành động</th>
                    <th className="px-2.5 py-2 text-left">Mã NV</th>
                    <th className="px-2.5 py-2 text-left">Họ và tên</th>
                    <th className="px-2.5 py-2 text-left">Chức danh</th>
                    <th className="px-2.5 py-2 text-right">Lương CB</th>
                    <th className="px-2.5 py-2 text-right">Lương BHXH</th>
                    <th className="px-2.5 py-2 text-left">Thuế TNCN</th>
                    <th className="px-2.5 py-2 text-left">Cảnh báo / Lỗi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {importPreview.rows.map((r) => (
                    <tr
                      key={r.rowNumber}
                      className={r.errors.length > 0 ? 'bg-red-50/60' : ''}
                    >
                      <td className="px-2.5 py-1.5 text-center num text-slate-500">{r.rowNumber}</td>
                      <td className="px-2.5 py-1.5">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                            r.action === 'UPDATE'
                              ? 'bg-amber-50 text-amber-800 border border-amber-200'
                              : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          }`}
                        >
                          {r.action === 'UPDATE' ? 'Cập nhật' : 'Thêm mới'}
                        </span>
                      </td>
                      <td className="px-2.5 py-1.5 num font-medium">{r.employee.code}</td>
                      <td className="px-2.5 py-1.5 font-medium text-slate-900">{r.employee.fullName}</td>
                      <td className="px-2.5 py-1.5 text-slate-600">{r.employee.position}</td>
                      <td className="px-2.5 py-1.5 text-right num">{formatVND(r.employee.baseSalary)}</td>
                      <td className="px-2.5 py-1.5 text-right num">
                        {r.employee.enableInsurance ? formatVND(r.employee.insuranceSalary) : 'Không'}
                      </td>
                      <td className="px-2.5 py-1.5">{pitLabels[r.employee.pitMode]}</td>
                      <td className="px-2.5 py-1.5 text-[11px]">
                        {r.errors.length > 0 ? (
                          <span className="text-red-700 font-medium">{r.errors.join('; ')}</span>
                        ) : r.warnings.length > 0 ? (
                          <span className="text-amber-700 inline-flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                            {r.warnings[0]}
                          </span>
                        ) : (
                          <span className="text-emerald-700">Hợp lệ</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setImportPreview(null)}
                className="h-8 px-3.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                Đóng
              </button>
              <button
                type="button"
                disabled={importing || importPreview.validCount === 0}
                onClick={() => void handleConfirmImport()}
                className="h-8 px-4 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-40"
              >
                {importing
                  ? 'Đang nhập...'
                  : `Xác nhận nhập ${importPreview.validCount} nhân sự`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Resign & Long-term Archive Modal */}
      <EmployeeResignModal
        employee={resignTarget}
        defaultYear={year}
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
