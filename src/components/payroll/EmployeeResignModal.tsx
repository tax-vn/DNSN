import React, { useEffect, useState } from 'react';
import { Archive, Info, UserMinus, X } from 'lucide-react';
import { PayrollEmployee } from '../../types/payroll';

export interface ResignEmployeePayload {
  employeeId: string;
  resign: true;
  resignationDate: string;
  resignationReason: string;
  terminateActiveContracts: boolean;
}

interface EmployeeResignModalProps {
  employee: PayrollEmployee | null;
  activeContractCount?: number;
  defaultYear?: number;
  onClose: () => void;
  onConfirm: (payload: ResignEmployeePayload) => Promise<void> | void;
}

const COMMON_REASONS = [
  'Thỏa thuận chấm dứt HĐLĐ',
  'Người lao động đơn phương nghỉ việc',
  'Hết thời hạn Hợp đồng lao động',
  'Nghỉ hưu / Chuyển công tác',
];

export const EmployeeResignModal: React.FC<EmployeeResignModalProps> = ({
  employee,
  activeContractCount = 0,
  defaultYear,
  onClose,
  onConfirm,
}) => {
  const [resignationDate, setResignationDate] = useState('');
  const [resignationReason, setResignationReason] = useState('Thỏa thuận chấm dứt HĐLĐ');
  const [terminateActiveContracts, setTerminateActiveContracts] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!employee) return;
    const todayIso = new Date().toISOString().slice(0, 10);
    const fallbackDate =
      employee.resignationDate ||
      employee.endDate ||
      (defaultYear && !todayIso.startsWith(String(defaultYear)) ? `${defaultYear}-12-31` : todayIso);
    setResignationDate(fallbackDate);
    setResignationReason(employee.resignationReason || 'Thỏa thuận chấm dứt HĐLĐ');
    setTerminateActiveContracts(true);
  }, [employee, defaultYear]);

  if (!employee) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onConfirm({
        employeeId: employee.id,
        resign: true,
        resignationDate,
        resignationReason: resignationReason.trim(),
        terminateActiveContracts,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden shadow-xl"
      >
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
              <UserMinus className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-900 truncate">
                Chuyển trạng thái nghỉ việc &amp; Lưu trữ lâu dài
              </h3>
              <p className="text-xs text-slate-500 truncate">
                {employee.code} — {employee.fullName} ({employee.position})
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="p-1 rounded text-slate-400 hover:bg-slate-200 hover:text-slate-700"
            aria-label="Đóng"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          <div className="p-3 rounded-lg border border-blue-200 bg-blue-50/70 text-blue-950 flex items-start gap-2.5">
            <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
            <div className="space-y-1 leading-relaxed">
              <div className="font-semibold">Lưu trữ hồ sơ an toàn — Không xóa dữ liệu cũ</div>
              <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-blue-900">
                <li>
                  Toàn bộ thông tin cá nhân, Hợp đồng lao động, Phụ lục, Bảng chấm công, Bảng lương &amp; Quyết toán 05/QTT của các tháng đã làm được <strong>giữ nguyên để tra cứu lâu dài</strong>.
                </li>
                <li>
                  Hệ thống sẽ <strong>ngừng theo dõi hồ sơ</strong> (ẩn khỏi danh sách đang làm việc, tắt cảnh báo thiếu/hết hạn HĐLĐ &amp; phụ lục) và tự động ngừng tính lương từ các tháng sau ngày nghỉ việc.
                </li>
              </ul>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="font-medium text-slate-700 block">Ngày nghỉ việc chính thức *</span>
              <input
                type="date"
                required
                value={resignationDate}
                onChange={(e) => setResignationDate(e.target.value)}
                className="w-full h-8 px-2.5 rounded-md border border-slate-300 bg-white num text-slate-900 focus:outline-none focus:border-blue-600"
              />
            </label>

            <label className="space-y-1">
              <span className="font-medium text-slate-700 block">Gợi ý lý do nhanh</span>
              <select
                value={COMMON_REASONS.includes(resignationReason) ? resignationReason : ''}
                onChange={(e) => {
                  if (e.target.value) setResignationReason(e.target.value);
                }}
                className="w-full h-8 px-2 rounded-md border border-slate-300 bg-white text-slate-800 focus:outline-none focus:border-blue-600"
              >
                <option value="">-- Chọn lý do mẫu --</option>
                {COMMON_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="space-y-1 block">
            <span className="font-medium text-slate-700 block">Lý do nghỉ việc / Ghi chú lưu trữ</span>
            <input
              type="text"
              value={resignationReason}
              onChange={(e) => setResignationReason(e.target.value)}
              placeholder="VD: Thỏa thuận chấm dứt HĐLĐ theo Quyết định số..."
              className="w-full h-8 px-2.5 rounded-md border border-slate-300 bg-white text-slate-900 focus:outline-none focus:border-blue-600"
            />
          </label>

          <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 bg-slate-50/70 cursor-pointer">
            <input
              type="checkbox"
              checked={terminateActiveContracts}
              onChange={(e) => setTerminateActiveContracts(e.target.checked)}
              className="w-4 h-4 mt-0.5 rounded accent-slate-900"
            />
            <span className="text-slate-700 leading-snug">
              <strong className="text-slate-900">
                Tự động chuyển Hợp đồng đang hiệu lực sang trạng thái &ldquo;Đã thanh lý / Chấm dứt&rdquo;
              </strong>
              {activeContractCount > 0 ? (
                <span className="block text-[11px] text-slate-500 mt-0.5">
                  Hiện có <strong className="num text-slate-700">{activeContractCount}</strong> HĐLĐ đang hiệu lực của nhân sự này sẽ được tự động đóng lưu trữ.
                </span>
              ) : (
                <span className="block text-[11px] text-slate-500 mt-0.5">
                  Đảm bảo nhân sự không còn hiển thị cảnh báo hợp đồng sắp hết hạn hoặc thiếu phụ lục.
                </span>
              )}
            </span>
          </label>
        </div>

        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="h-8 px-3.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            Hủy
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 h-8 px-4 rounded-md bg-amber-700 text-white text-xs font-medium hover:bg-amber-800 disabled:opacity-50"
          >
            <Archive className="w-3.5 h-3.5" />
            {saving ? 'Đang lưu trữ...' : 'Xác nhận nghỉ việc (Lưu trữ)'}
          </button>
        </div>
      </form>
    </div>
  );
};
