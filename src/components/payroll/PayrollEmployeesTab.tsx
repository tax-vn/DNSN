import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Edit3,
  FileSpreadsheet,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  PayrollContractType,
  PayrollEmployee,
  PayrollPitMode,
} from '../../types/payroll';
import {
  downloadEmployeeTemplateExcel,
  EmployeeExcelImportPreview,
  parseEmployeeExcelFile,
} from '../../utils/payrollExcel';
import { D, formatVND } from '../../utils/decimal';
import { createId, normalizeMatchKey } from '../../utils/normalize';

interface PayrollEmployeesTabProps {
  companyId: string;
  year: number;
  employees: PayrollEmployee[];
  onSaveEmployee: (emp: PayrollEmployee) => Promise<void>;
  onSaveEmployeesBulk: (emps: PayrollEmployee[]) => Promise<void>;
  onDeleteEmployee: (id: string) => Promise<void>;
  onLoadSampleEmployees: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const PIT_LABELS: Record<PayrollPitMode, string> = {
  PROGRESSIVE: 'Lũy tiến',
  FLAT_10: 'Khấu trừ 10%',
  EXEMPT: 'Miễn / Tắt',
};

const CONTRACT_LABELS: Record<PayrollContractType, string> = {
  LONG_TERM: 'HĐ ≥ 3 tháng',
  SHORT_TERM: 'HĐ < 3 tháng',
  PROBATION: 'Thử việc',
};

function createBlankEmployee(companyId: string, nextSeq: number, year: number): PayrollEmployee {
  const now = new Date().toISOString();
  return {
    id: createId('emp'),
    companyId,
    code: `NV${String(nextSeq).padStart(3, '0')}`,
    fullName: '',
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
    insuranceSalary: '6000000',
    allocationWeight: '1',
    lunchAllowance: '730000',
    phoneAllowance: '200000',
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
  employees,
  onSaveEmployee,
  onSaveEmployeesBulk,
  onDeleteEmployee,
  onLoadSampleEmployees,
  onNotify,
}) => {
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<PayrollEmployee | null>(null);
  const [importPreview, setImportPreview] = useState<EmployeeExcelImportPreview | null>(null);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => {
    const q = normalizeMatchKey(search);
    if (!q) return employees;
    return employees.filter((e) =>
      normalizeMatchKey(`${e.code} ${e.fullName} ${e.position} ${e.department} ${e.cccd} ${e.taxCode}`).includes(q)
    );
  }, [employees, search]);

  const handleToggleInsurance = async (emp: PayrollEmployee) => {
    await onSaveEmployee({
      ...emp,
      enableInsurance: !emp.enableInsurance,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleChangePitMode = async (emp: PayrollEmployee, mode: PayrollPitMode) => {
    await onSaveEmployee({
      ...emp,
      pitMode: mode,
      updatedAt: new Date().toISOString(),
    });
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
      code: editing.code.trim().toUpperCase() || `NV${String(employees.length + 1).padStart(3, '0')}`,
      fullName: editing.fullName.trim(),
      updatedAt: new Date().toISOString(),
    });
    setEditing(null);
  };

  const moneyClean = (raw: string) => raw.replace(/[^0-9]/g, '') || '0';

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo mã NV, họ tên, chức danh, CCCD, MST..."
            className="w-full h-8 pl-8 pr-3 rounded-md border border-slate-200 text-xs focus:outline-none focus:border-blue-600"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={downloadEmployeeTemplateExcel}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="w-3.5 h-3.5 text-slate-500" />
            Tải file Excel mẫu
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
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-blue-200 bg-blue-50 text-xs font-medium text-blue-800 hover:bg-blue-100"
          >
            <Upload className="w-3.5 h-3.5" />
            Nhập nhân sự từ Excel
          </button>

          <button
            type="button"
            onClick={() => setEditing(createBlankEmployee(companyId, employees.length + 1, year))}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
          >
            <Plus className="w-3.5 h-3.5" />
            Thêm nhân sự
          </button>
        </div>
      </div>

      {/* Empty State or Table */}
      {employees.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center space-y-3">
          <div className="w-11 h-11 rounded-lg bg-slate-100 border border-slate-200 mx-auto flex items-center justify-center">
            <Users className="w-5 h-5 text-slate-500" />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-slate-900">Chưa có danh sách nhân sự</h3>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Nhập nhanh từ file Excel có sẵn, tự thêm từng nhân sự, hoặc nạp bộ nhân sự mẫu (5 người) để trải nghiệm ngay phân bổ quỹ lương 12 tháng.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => void onLoadSampleEmployees()}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Nạp bộ 5 nhân sự mẫu &amp; tự tính 12 tháng
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
              Nhập từ file Excel
            </button>
            <button
              type="button"
              onClick={() => setEditing(createBlankEmployee(companyId, 1, year))}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Plus className="w-3.5 h-3.5" />
              Thêm thủ công
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="px-3 py-2.5 text-left font-semibold">Mã NV</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Họ và tên / Chức danh</th>
                  <th className="px-3 py-2.5 text-left font-semibold">CCCD / MST</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Hợp đồng &amp; Thời gian</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Lương CB</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Phụ cấp</th>
                  <th className="px-3 py-2.5 text-center font-semibold">Hệ số</th>
                  <th className="px-3 py-2.5 text-center font-semibold">BHXH</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Thuế TNCN</th>
                  <th className="px-3 py-2.5 text-center font-semibold">NPT</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((emp) => {
                  const totalAllow = D(emp.lunchAllowance)
                    .plus(D(emp.phoneAllowance))
                    .plus(D(emp.transportAllowance))
                    .plus(D(emp.positionAllowance))
                    .plus(D(emp.otherAllowance));
                  return (
                    <tr
                      key={emp.id}
                      className={`hover:bg-slate-50/70 ${!emp.active ? 'opacity-50' : ''}`}
                    >
                      <td className="px-3 py-2 font-semibold num text-slate-800 whitespace-nowrap">
                        {emp.code}
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-semibold text-slate-900">{emp.fullName}</div>
                        <div className="text-[11px] text-slate-500">
                          {emp.position} {emp.department ? `· ${emp.department}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-2 num text-[11px]">
                        <div className={emp.cccd ? 'text-slate-700' : 'text-red-600'}>
                          CCCD: {emp.cccd || 'Thiếu'}
                        </div>
                        <div className={emp.taxCode ? 'text-slate-500' : 'text-amber-700'}>
                          MST: {emp.taxCode || 'Thiếu'}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-[11px] whitespace-nowrap">
                        <div className="font-medium text-slate-700">
                          {CONTRACT_LABELS[emp.contractType]}
                        </div>
                        <div className="num text-slate-500">
                          {emp.startDate || '—'} → {emp.endDate || 'Nay'}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right num font-medium text-slate-900 whitespace-nowrap">
                        {formatVND(emp.baseSalary)}
                        {emp.enableInsurance && (
                          <div className="text-[10px] text-slate-400">
                            BH: {formatVND(D(emp.insuranceSalary).gt(0) ? emp.insuranceSalary : emp.baseSalary)}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right num text-slate-700 whitespace-nowrap">
                        {formatVND(totalAllow)}
                      </td>
                      <td className="px-3 py-2 text-center num font-medium text-slate-700">
                        {emp.allocationWeight}
                      </td>
                      <td className="px-3 py-2 text-center">
                        <button
                          type="button"
                          onClick={() => void handleToggleInsurance(emp)}
                          title="Bấm để bật/tắt đóng BHXH bắt buộc cho nhân sự này"
                          className={`px-2 py-0.5 rounded border text-[11px] font-medium transition-colors ${
                            emp.enableInsurance
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                              : 'bg-slate-100 border-slate-200 text-slate-500 hover:bg-slate-200'
                          }`}
                        >
                          {emp.enableInsurance ? 'Đang bật' : 'Đã tắt'}
                        </button>
                      </td>
                      <td className="px-3 py-2">
                        <select
                          value={emp.pitMode}
                          onChange={(e) =>
                            void handleChangePitMode(emp, e.target.value as PayrollPitMode)
                          }
                          className="h-7 px-2 rounded border border-slate-200 bg-white text-[11px] text-slate-800"
                        >
                          <option value="PROGRESSIVE">{PIT_LABELS.PROGRESSIVE}</option>
                          <option value="FLAT_10">{PIT_LABELS.FLAT_10}</option>
                          <option value="EXEMPT">{PIT_LABELS.EXEMPT}</option>
                        </select>
                      </td>
                      <td className="px-3 py-2 text-center num font-medium text-slate-700">
                        {emp.dependents}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setEditing({ ...emp })}
                            className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-100"
                            title="Chỉnh sửa hồ sơ"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void onDeleteEmployee(emp.id)}
                            className="p-1.5 rounded border border-slate-200 text-red-600 hover:bg-red-50"
                            title="Xóa nhân sự"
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
          </div>
        </div>
      )}

      {/* Add / Edit Employee Modal */}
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
                Hồ sơ cá nhân &amp; Thông số lương — {editing.fullName || 'Nhân sự mới'}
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
              {/* Personal Info */}
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-2">
                  1. Thông tin cá nhân &amp; Hợp đồng
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="space-y-1">
                    <span className="text-slate-700 font-medium block">Mã nhân viên</span>
                    <input
                      type="text"
                      value={editing.code}
                      onChange={(e) => setEditing({ ...editing, code: e.target.value })}
                      className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                    />
                  </label>
                  <label className="sm:col-span-2 space-y-1">
                    <span className="text-slate-700 font-medium block">Họ và tên (*)</span>
                    <input
                      type="text"
                      required
                      value={editing.fullName}
                      onChange={(e) => setEditing({ ...editing, fullName: e.target.value })}
                      placeholder="VD: Nguyễn Văn An"
                      className="w-full h-8 px-2.5 rounded border border-slate-300"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-700 block">Số CCCD/CMND</span>
                    <input
                      type="text"
                      value={editing.cccd}
                      onChange={(e) => setEditing({ ...editing, cccd: e.target.value })}
                      className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-700 block">MST cá nhân</span>
                    <input
                      type="text"
                      value={editing.taxCode}
                      onChange={(e) => setEditing({ ...editing, taxCode: e.target.value })}
                      className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                    />
                  </label>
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
                    <span className="text-slate-700 block">Chức danh</span>
                    <input
                      type="text"
                      value={editing.position}
                      onChange={(e) => setEditing({ ...editing, position: e.target.value })}
                      className="w-full h-8 px-2.5 rounded border border-slate-300"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-700 block">Phòng ban</span>
                    <input
                      type="text"
                      value={editing.department}
                      onChange={(e) => setEditing({ ...editing, department: e.target.value })}
                      className="w-full h-8 px-2.5 rounded border border-slate-300"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-700 block">Loại hợp đồng</span>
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
                    <span className="text-slate-700 block">Ngày vào làm</span>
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
                      onChange={(e) => setEditing({ ...editing, endDate: e.target.value })}
                      className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-700 block">Ngân hàng / Số tài khoản</span>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        placeholder="Bank"
                        value={editing.bankName}
                        onChange={(e) => setEditing({ ...editing, bankName: e.target.value })}
                        className="w-24 h-8 px-2 rounded border border-slate-300"
                      />
                      <input
                        type="text"
                        placeholder="Số TK"
                        value={editing.bankAccount}
                        onChange={(e) => setEditing({ ...editing, bankAccount: e.target.value })}
                        className="flex-1 h-8 px-2 rounded border border-slate-300 num"
                      />
                    </div>
                  </label>
                </div>
              </div>

              {/* Salary & Allowances */}
              <div className="pt-3 border-t border-slate-100">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-2">
                  2. Lương định mức, Phụ cấp &amp; Hệ số phân bổ
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <label className="space-y-1">
                    <span className="text-slate-700 font-medium block">Lương cơ bản (VNĐ)</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={formatVND(editing.baseSalary)}
                      onChange={(e) =>
                        setEditing({ ...editing, baseSalary: moneyClean(e.target.value) })
                      }
                      className="w-full h-8 px-2.5 rounded border border-slate-300 num font-semibold"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-700 block">Lương đóng BHXH (VNĐ)</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={formatVND(editing.insuranceSalary)}
                      onChange={(e) =>
                        setEditing({ ...editing, insuranceSalary: moneyClean(e.target.value) })
                      }
                      className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-700 block">Hệ số phân bổ quỹ</span>
                    <input
                      type="number"
                      step="0.1"
                      min="0.1"
                      max="10"
                      value={editing.allocationWeight}
                      onChange={(e) => setEditing({ ...editing, allocationWeight: e.target.value })}
                      className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-700 block">PC Ăn trưa (miễn thuế)</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={formatVND(editing.lunchAllowance)}
                      onChange={(e) =>
                        setEditing({ ...editing, lunchAllowance: moneyClean(e.target.value) })
                      }
                      className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-700 block">PC Điện thoại (miễn thuế)</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={formatVND(editing.phoneAllowance)}
                      onChange={(e) =>
                        setEditing({ ...editing, phoneAllowance: moneyClean(e.target.value) })
                      }
                      className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-700 block">PC Xăng xe</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={formatVND(editing.transportAllowance)}
                      onChange={(e) =>
                        setEditing({ ...editing, transportAllowance: moneyClean(e.target.value) })
                      }
                      className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-700 block">PC Chức vụ</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={formatVND(editing.positionAllowance)}
                      onChange={(e) =>
                        setEditing({ ...editing, positionAllowance: moneyClean(e.target.value) })
                      }
                      className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-700 block">Phụ cấp khác</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={formatVND(editing.otherAllowance)}
                      onChange={(e) =>
                        setEditing({ ...editing, otherAllowance: moneyClean(e.target.value) })
                      }
                      className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                    />
                  </label>
                </div>
              </div>

              {/* BHXH & PIT toggles */}
              <div className="pt-3 border-t border-slate-100">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-2">
                  3. Cơ chế BHXH &amp; Thuế TNCN riêng cho nhân sự này
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
                  <label className="flex items-center gap-2 p-2.5 rounded border border-slate-200 bg-slate-50 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editing.enableInsurance}
                      onChange={(e) =>
                        setEditing({ ...editing, enableInsurance: e.target.checked })
                      }
                      className="rounded border-slate-300 text-slate-900"
                    />
                    <span className="font-medium text-slate-800">Tham gia đóng BHXH bắt buộc</span>
                  </label>

                  <label className="space-y-1">
                    <span className="text-slate-700 block">Chế độ tính Thuế TNCN</span>
                    <select
                      value={editing.pitMode}
                      onChange={(e) =>
                        setEditing({ ...editing, pitMode: e.target.value as PayrollPitMode })
                      }
                      className="w-full h-8 px-2 rounded border border-slate-300 bg-white"
                    >
                      <option value="PROGRESSIVE">Biểu lũy tiến từng phần (7 bậc)</option>
                      <option value="FLAT_10">Khấu trừ 10% tại nguồn</option>
                      <option value="EXEMPT">Tắt / Miễn thuế TNCN</option>
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-slate-700 block">Số người phụ thuộc (NPT)</span>
                    <input
                      type="number"
                      min={0}
                      max={15}
                      value={editing.dependents}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          dependents: Math.max(0, Math.min(15, Number(e.target.value) || 0)),
                        })
                      }
                      className="w-full h-8 px-2.5 rounded border border-slate-300 num"
                    />
                  </label>

                  {editing.pitMode === 'FLAT_10' && (
                    <label className="sm:col-span-3 inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editing.commitment08}
                        onChange={(e) =>
                          setEditing({ ...editing, commitment08: e.target.checked })
                        }
                        className="rounded border-slate-300 text-slate-900"
                      />
                      <span className="text-slate-700">
                        Nhân sự đã nộp Cam kết 08/CK-TNCN (tạm không khấu trừ 10%)
                      </span>
                    </label>
                  )}
                </div>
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
                Lưu hồ sơ nhân sự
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
                    <th className="px-2.5 py-2 text-center">BHXH</th>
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
                      <td className="px-2.5 py-1.5 text-center">
                        {r.employee.enableInsurance ? 'Có' : 'Không'}
                      </td>
                      <td className="px-2.5 py-1.5">{PIT_LABELS[r.employee.pitMode]}</td>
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
    </div>
  );
};
