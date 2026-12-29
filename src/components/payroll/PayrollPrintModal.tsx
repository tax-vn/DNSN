import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X } from 'lucide-react';
import { CompanyProfile } from '../../types/inventory';
import {
  Form05QttSummary,
  PayrollMonthRecord,
  PayrollYearPlan,
} from '../../types/payroll';
import {
  resolveEffectivePitTariff,
  vietnameseAmountToWords,
} from '../../engines/payrollEngine';
import { getDayOfWeek, getDaysInMonth, getVietnameseWeekdayShort } from '../../engines/vietnamHolidays';
import { D, formatVND } from '../../utils/decimal';

export type PayrollPrintMode = 'TIMESHEET' | 'PAYROLL' | 'PAYSLIP' | 'FORM_05_QTT';

interface PayrollPrintModalProps {
  open: boolean;
  onClose: () => void;
  initialMode: PayrollPrintMode;
  company: CompanyProfile;
  yearPlan: PayrollYearPlan;
  monthRecord: PayrollMonthRecord | null;
  qttSummary: Form05QttSummary;
  initialEmployeeId?: string;
}

export const PayrollPrintModal: React.FC<PayrollPrintModalProps> = ({
  open,
  onClose,
  initialMode,
  company,
  yearPlan,
  monthRecord,
  qttSummary,
  initialEmployeeId,
}) => {
  const [mode, setMode] = useState<PayrollPrintMode>(initialMode);
  const [selectedEmpId, setSelectedEmpId] = useState<string>(initialEmployeeId || 'ALL');
  const [qttTable, setQttTable] = useState<'05-1BK' | '05-2BK'>('05-1BK');

  React.useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  React.useEffect(() => {
    setSelectedEmpId(initialEmployeeId || 'ALL');
  }, [initialEmployeeId]);

  const isLandscape = mode !== 'PAYSLIP';

  const payslipRows = useMemo(() => {
    if (!monthRecord) return [];
    if (selectedEmpId === 'ALL') return monthRecord.rows;
    return monthRecord.rows.filter((r) => r.employeeId === selectedEmpId);
  }, [monthRecord, selectedEmpId]);

  const payslipPairs = useMemo(() => {
    const pairs: typeof payslipRows[] = [];
    for (let i = 0; i < payslipRows.length; i += 2) {
      pairs.push(payslipRows.slice(i, i + 2));
    }
    return pairs;
  }, [payslipRows]);

  useEffect(() => {
    if (!open) return;
    document.body.classList.add('payroll-doc-printing');
    return () => {
      document.body.classList.remove('payroll-doc-printing');
    };
  }, [open]);

  if (!open) return null;

  const handlePrint = () => {
    document.body.classList.add('payroll-doc-printing');
    window.requestAnimationFrame(() => {
      window.print();
    });
  };

  const mm = monthRecord ? String(monthRecord.month).padStart(2, '0') : '01';
  const daysInMonth = monthRecord ? getDaysInMonth(monthRecord.year, monthRecord.month) : 31;
  const dayNumbers = Array.from({ length: daysInMonth }, (_, i) => i + 1);

  const monthTotals = monthRecord
    ? monthRecord.rows.reduce(
        (acc, r) => ({
          base: acc.base.plus(D(r.baseSalaryRate)),
          work: acc.work.plus(D(r.workSalary)),
          ot: acc.ot.plus(D(r.otSalary)),
          exempt: acc.exempt.plus(D(r.exemptAllowances)),
          taxableAll: acc.taxableAll.plus(D(r.taxableAllowances)),
          alloc: acc.alloc.plus(D(r.allocatedAdjustment)),
          bonus: acc.bonus.plus(D(r.manualBonus)),
          gross: acc.gross.plus(D(r.grossIncome)),
          empIns: acc.empIns.plus(D(r.empTotalInsurance)),
          pit: acc.pit.plus(D(r.pitTax)),
          otherDed: acc.otherDed.plus(D(r.otherDeduction)),
          net: acc.net.plus(D(r.netSalary)),
          compIns: acc.compIns.plus(D(r.compTotalInsurance)),
          empCost: acc.empCost.plus(D(r.employerTotalCost)),
        }),
        {
          base: D(0),
          work: D(0),
          ot: D(0),
          exempt: D(0),
          taxableAll: D(0),
          alloc: D(0),
          bonus: D(0),
          gross: D(0),
          empIns: D(0),
          pit: D(0),
          otherDed: D(0),
          net: D(0),
          compIns: D(0),
          empCost: D(0),
        }
      )
    : null;

  const qttRows = qttTable === '05-1BK' ? qttSummary.bk051Rows : qttSummary.bk052Rows;

  const printableBody = (
    <>
            {/* ==================== MODE 1: MONTHLY PAYROLL SHEET ==================== */}
            {mode === 'PAYROLL' && monthRecord && monthTotals && (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-4 border-b border-slate-300 pb-3">
                  <div className="text-[11px] space-y-0.5">
                    <div className="font-bold text-xs uppercase">{company.name}</div>
                    <div>MST: {company.mst || '—'}</div>
                  </div>
                  <div className="text-right text-[11px]">
                    <div className="font-semibold">Mẫu số: 02-LĐTL</div>
                    <div className="italic text-slate-600">(Ban hành theo TT 133/2016/TT-BTC)</div>
                  </div>
                </div>

                <div className="text-center space-y-1">
                  <h2 className="text-base font-bold uppercase tracking-tight">
                    BẢNG THANH TOÁN TIỀN LƯƠNG THÁNG {mm}/{monthRecord.year}
                  </h2>
                  <p className="text-[11px] text-slate-600">
                    Công chuẩn tháng: <strong className="num">{monthRecord.standardDays}</strong> ngày · Đơn vị tính: VNĐ
                  </p>
                </div>

                <table className="w-full border-collapse text-[10px]">
                  <thead>
                    <tr className="bg-slate-100 text-slate-800">
                      <th className="border border-slate-400 px-1 py-1.5 text-center w-7">STT</th>
                      <th className="border border-slate-400 px-1.5 py-1.5 text-left">Họ và tên</th>
                      <th className="border border-slate-400 px-1.5 py-1.5 text-left">Chức danh</th>
                      <th className="border border-slate-400 px-1 py-1.5 text-right">Lương CB</th>
                      <th className="border border-slate-400 px-1 py-1.5 text-center">Công</th>
                      <th className="border border-slate-400 px-1 py-1.5 text-right">Lương công</th>
                      <th className="border border-slate-400 px-1 py-1.5 text-right">Phụ cấp</th>
                      <th className="border border-slate-400 px-1 py-1.5 text-right">Thưởng/PB</th>
                      <th className="border border-slate-400 px-1 py-1.5 text-right font-bold">Tổng Gross</th>
                      <th className="border border-slate-400 px-1 py-1.5 text-right">BHXH NLĐ</th>
                      <th className="border border-slate-400 px-1 py-1.5 text-right">Thuế TNCN</th>
                      <th className="border border-slate-400 px-1 py-1.5 text-right font-bold">Thực lĩnh</th>
                      <th className="border border-slate-400 px-1 py-1.5 text-center w-20">Ký nhận</th>
                    </tr>
                  </thead>
                  <tbody>
                    {monthRecord.rows.map((r, idx) => {
                      const allAllowance = D(r.exemptAllowances).plus(D(r.taxableAllowances));
                      const bonusAndAlloc = D(r.allocatedAdjustment).plus(D(r.manualBonus)).plus(D(r.otSalary));
                      return (
                        <tr key={r.employeeId}>
                          <td className="border border-slate-300 px-1 py-1 text-center num">{idx + 1}</td>
                          <td className="border border-slate-300 px-1.5 py-1 font-medium">{r.fullName}</td>
                          <td className="border border-slate-300 px-1.5 py-1 text-slate-600">{r.position}</td>
                          <td className="border border-slate-300 px-1 py-1 text-right num">{formatVND(r.baseSalaryRate)}</td>
                          <td className="border border-slate-300 px-1 py-1 text-center num">{r.paidDays}</td>
                          <td className="border border-slate-300 px-1 py-1 text-right num">{formatVND(r.workSalary)}</td>
                          <td className="border border-slate-300 px-1 py-1 text-right num">{formatVND(allAllowance)}</td>
                          <td className="border border-slate-300 px-1 py-1 text-right num">{formatVND(bonusAndAlloc)}</td>
                          <td className="border border-slate-300 px-1 py-1 text-right num font-semibold">
                            {formatVND(r.grossIncome)}
                          </td>
                          <td className="border border-slate-300 px-1 py-1 text-right num">{formatVND(r.empTotalInsurance)}</td>
                          <td className="border border-slate-300 px-1 py-1 text-right num">{formatVND(r.pitTax)}</td>
                          <td className="border border-slate-300 px-1 py-1 text-right num font-bold">
                            {formatVND(r.netSalary)}
                          </td>
                          <td className="border border-slate-300 px-1 py-1 h-7" />
                        </tr>
                      );
                    })}
                    <tr className="bg-slate-100 font-bold">
                      <td colSpan={3} className="border border-slate-400 px-1.5 py-1.5 text-center">
                        TỔNG CỘNG
                      </td>
                      <td className="border border-slate-400 px-1 py-1.5 text-right num">{formatVND(monthTotals.base)}</td>
                      <td className="border border-slate-400 px-1 py-1.5" />
                      <td className="border border-slate-400 px-1 py-1.5 text-right num">{formatVND(monthTotals.work)}</td>
                      <td className="border border-slate-400 px-1 py-1.5 text-right num">
                        {formatVND(monthTotals.exempt.plus(monthTotals.taxableAll))}
                      </td>
                      <td className="border border-slate-400 px-1 py-1.5 text-right num">
                        {formatVND(monthTotals.alloc.plus(monthTotals.bonus).plus(monthTotals.ot))}
                      </td>
                      <td className="border border-slate-400 px-1 py-1.5 text-right num">{formatVND(monthTotals.gross)}</td>
                      <td className="border border-slate-400 px-1 py-1.5 text-right num">{formatVND(monthTotals.empIns)}</td>
                      <td className="border border-slate-400 px-1 py-1.5 text-right num">{formatVND(monthTotals.pit)}</td>
                      <td className="border border-slate-400 px-1 py-1.5 text-right num">{formatVND(monthTotals.net)}</td>
                      <td className="border border-slate-400 px-1 py-1.5" />
                    </tr>
                  </tbody>
                </table>

                <div className="text-[11px] space-y-1 pt-1">
                  <div>
                    <strong>Tổng số tiền thực lĩnh (bằng chữ):</strong>{' '}
                    <span className="italic">{vietnameseAmountToWords(monthTotals.net)}.</span>
                  </div>
                  <div className="text-slate-600">
                    Phần BHXH doanh nghiệp đóng (21,5%+):{' '}
                    <strong className="num text-slate-900">{formatVND(monthTotals.compIns)} đ</strong> · Tổng chi phí tiền lương hạch toán:{' '}
                    <strong className="num text-slate-900">{formatVND(monthTotals.empCost)} đ</strong>.
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-6 pt-5 text-center text-[11px] payroll-avoid-break">
                  <div>
                    <div className="font-bold">Người lập biểu</div>
                    <div className="italic text-slate-500 text-[10px]">(Ký, họ tên)</div>
                    <div className="h-14" />
                  </div>
                  <div>
                    <div className="font-bold">Kế toán trưởng</div>
                    <div className="italic text-slate-500 text-[10px]">(Ký, họ tên)</div>
                    <div className="h-14" />
                  </div>
                  <div>
                    <div className="italic text-slate-600 text-[10px] mb-0.5">
                      Ngày ..... tháng {mm} năm {monthRecord.year}
                    </div>
                    <div className="font-bold">Giám đốc</div>
                    <div className="italic text-slate-500 text-[10px]">(Ký, họ tên, đóng dấu)</div>
                    <div className="h-14" />
                  </div>
                </div>
              </div>
            )}

            {/* ==================== MODE 2: MONTHLY TIMESHEET ==================== */}
            {mode === 'TIMESHEET' && monthRecord && (
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-4 border-b border-slate-300 pb-2.5">
                  <div className="text-[11px] space-y-0.5">
                    <div className="font-bold text-xs uppercase">{company.name}</div>
                    <div>MST: {company.mst || '—'} · Địa chỉ: {company.address || '—'}</div>
                  </div>
                  <div className="text-right text-[11px]">
                    <div className="font-semibold">Mẫu số: 01a-LĐTL</div>
                    <div className="italic text-slate-600">(Ban hành theo TT 133/2016/TT-BTC)</div>
                  </div>
                </div>

                <div className="text-center space-y-0.5">
                  <h2 className="text-base font-bold uppercase">
                    BẢNG CHẤM CÔNG THÁNG {mm}/{monthRecord.year}
                  </h2>
                  <p className="text-[10px] text-slate-600">
                    Công chuẩn: <strong className="num">{monthRecord.standardDays}</strong> ngày · Ký hiệu: X = Đủ công, X/2 = Nửa công, P = Phép, L = Lễ/Tết, KL = Không lương, CN = Cuối tuần, OT = Tăng ca
                  </p>
                </div>

                <table className="w-full border-collapse text-[8.5px]">
                  <thead>
                    <tr className="bg-slate-100">
                      <th rowSpan={2} className="border border-slate-400 px-1 py-1 text-center w-6">STT</th>
                      <th rowSpan={2} className="border border-slate-400 px-1 py-1 text-left min-w-[115px]">Họ và tên</th>
                      {dayNumbers.map((d) => {
                        const dow = getDayOfWeek(monthRecord.year, monthRecord.month, d);
                        return (
                          <th
                            key={d}
                            className={`border border-slate-400 px-0.5 py-0.5 text-center num ${
                              dow === 0 ? 'bg-slate-200' : ''
                            }`}
                          >
                            {d}
                          </th>
                        );
                      })}
                      <th rowSpan={2} className="border border-slate-400 px-1 py-1 text-center w-8">Làm</th>
                      <th rowSpan={2} className="border border-slate-400 px-1 py-1 text-center w-7">P/L</th>
                      <th rowSpan={2} className="border border-slate-400 px-1 py-1 text-center w-7">KL</th>
                      <th rowSpan={2} className="border border-slate-400 px-1 py-1 text-center w-9 font-bold">Tổng</th>
                    </tr>
                    <tr className="bg-slate-50 text-[7.5px] text-slate-500">
                      {dayNumbers.map((d) => {
                        const dow = getDayOfWeek(monthRecord.year, monthRecord.month, d);
                        return (
                          <th
                            key={d}
                            className={`border border-slate-400 px-0.5 py-0.5 text-center ${
                              dow === 0 ? 'bg-slate-200 text-slate-700' : ''
                            }`}
                          >
                            {getVietnameseWeekdayShort(dow)}
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {monthRecord.rows.map((r, idx) => {
                      const ts = monthRecord.timesheets[r.employeeId];
                      return (
                        <tr key={r.employeeId}>
                          <td className="border border-slate-300 px-1 py-1 text-center num">{idx + 1}</td>
                          <td className="border border-slate-300 px-1 py-1 font-medium whitespace-nowrap">
                            {r.fullName}
                          </td>
                          {dayNumbers.map((d) => {
                            const code = ts?.days?.[d] ?? '';
                            const cellBg =
                              code === 'CN'
                                ? 'bg-slate-100 text-slate-400'
                                : code === 'L'
                                ? 'bg-amber-50 font-semibold'
                                : code === 'KL'
                                ? 'bg-red-50 text-red-700 font-semibold'
                                : '';
                            return (
                              <td
                                key={d}
                                className={`border border-slate-300 px-0.5 py-1 text-center num ${cellBg}`}
                              >
                                {code}
                              </td>
                            );
                          })}
                          <td className="border border-slate-300 px-1 py-1 text-center num">{r.actualWorkDays}</td>
                          <td className="border border-slate-300 px-1 py-1 text-center num">
                            {Number((r.paidLeaveDays + r.holidayDays).toFixed(1))}
                          </td>
                          <td className="border border-slate-300 px-1 py-1 text-center num">{r.unpaidLeaveDays}</td>
                          <td className="border border-slate-300 px-1 py-1 text-center num font-bold">{r.paidDays}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                <div className="grid grid-cols-3 gap-6 pt-5 text-center text-[11px] payroll-avoid-break">
                  <div>
                    <div className="font-bold">Người chấm công</div>
                    <div className="italic text-slate-500 text-[10px]">(Ký, họ tên)</div>
                    <div className="h-14" />
                  </div>
                  <div>
                    <div className="font-bold">Phụ trách bộ phận</div>
                    <div className="italic text-slate-500 text-[10px]">(Ký, họ tên)</div>
                    <div className="h-14" />
                  </div>
                  <div>
                    <div className="italic text-slate-600 text-[10px] mb-0.5">
                      Ngày ..... tháng {mm} năm {monthRecord.year}
                    </div>
                    <div className="font-bold">Người duyệt</div>
                    <div className="italic text-slate-500 text-[10px]">(Ký, họ tên)</div>
                    <div className="h-14" />
                  </div>
                </div>
              </div>
            )}

            {/* ==================== MODE 3: INDIVIDUAL SIGNED PAYSLIPS (2 PER A4 PORTRAIT) ==================== */}
            {mode === 'PAYSLIP' && monthRecord && (
              <div className="space-y-6">
                {payslipPairs.length === 0 ? (
                  <div className="text-center py-10 text-xs text-slate-500">
                    Chưa có nhân sự trong bảng lương tháng này.
                  </div>
                ) : (
                  payslipPairs.map((pair, pageIdx) => (
                    <div
                      key={pageIdx}
                      className={`space-y-6 ${pageIdx < payslipPairs.length - 1 ? 'payroll-page-break' : ''}`}
                    >
                      {pair.map((r, slipIdx) => (
                        <div
                          key={r.employeeId}
                          className={`border border-slate-400 rounded-md p-4 space-y-3 payroll-avoid-break ${
                            slipIdx === 0 && pair.length === 2 ? 'border-b-2' : ''
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3 border-b border-slate-300 pb-2">
                            <div className="text-[11px]">
                              <div className="font-bold uppercase text-xs">{company.name}</div>
                              <div className="text-slate-600">MST: {company.mst || '—'}</div>
                            </div>
                            <div className="text-right">
                              <div className="text-sm font-bold uppercase">
                                PHIẾU LƯƠNG THÁNG {mm}/{monthRecord.year}
                              </div>
                              <div className="text-[10px] text-slate-500">Đơn vị tính: VNĐ</div>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-[11px] bg-slate-50 border border-slate-200 rounded p-2.5">
                            <div>
                              Họ và tên: <strong>{r.fullName}</strong> ({r.employeeCode})
                            </div>
                            <div>
                              Chức danh: <strong>{r.position}</strong> {r.department ? `· ${r.department}` : ''}
                            </div>
                            <div>
                              CCCD: <span className="num">{r.cccd || '—'}</span> · MST:{' '}
                              <span className="num">{r.taxCode || '—'}</span>
                            </div>
                            <div>
                              Ngày công: <strong className="num">{r.paidDays}/{r.standardDays}</strong> công
                              {r.otHours > 0 ? ` · OT: ${r.otHours}h` : ''}
                            </div>
                            <div className="col-span-2">
                              Tài khoản nhận lương:{' '}
                              <span className="num font-medium">{r.bankAccount || 'Tiền mặt'}</span>
                              {r.bankName ? ` — ${r.bankName}` : ''}
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-4 text-[11px]">
                            {/* Left: Earnings */}
                            <table className="w-full border-collapse">
                              <thead>
                                <tr className="bg-slate-100">
                                  <th className="border border-slate-300 px-2 py-1 text-left">1. Các khoản thu nhập</th>
                                  <th className="border border-slate-300 px-2 py-1 text-right">Số tiền</th>
                                </tr>
                              </thead>
                              <tbody>
                                <tr>
                                  <td className="border border-slate-300 px-2 py-1">Lương cơ bản định mức</td>
                                  <td className="border border-slate-300 px-2 py-1 text-right num">
                                    {formatVND(r.baseSalaryRate)}
                                  </td>
                                </tr>
                                <tr>
                                  <td className="border border-slate-300 px-2 py-1">Lương theo ngày công thực tế</td>
                                  <td className="border border-slate-300 px-2 py-1 text-right num">
                                    {formatVND(r.workSalary)}
                                  </td>
                                </tr>
                                <tr>
                                  <td className="border border-slate-300 px-2 py-1">Phụ cấp (miễn thuế &amp; chịu thuế)</td>
                                  <td className="border border-slate-300 px-2 py-1 text-right num">
                                    {formatVND(D(r.exemptAllowances).plus(D(r.taxableAllowances)))}
                                  </td>
                                </tr>
                                <tr>
                                  <td className="border border-slate-300 px-2 py-1">Thưởng / Hiệu quả / OT</td>
                                  <td className="border border-slate-300 px-2 py-1 text-right num">
                                    {formatVND(
                                      D(r.allocatedAdjustment).plus(D(r.manualBonus)).plus(D(r.otSalary))
                                    )}
                                  </td>
                                </tr>
                                <tr className="bg-slate-50 font-bold">
                                  <td className="border border-slate-300 px-2 py-1">Tổng thu nhập (Gross)</td>
                                  <td className="border border-slate-300 px-2 py-1 text-right num">
                                    {formatVND(r.grossIncome)}
                                  </td>
                                </tr>
                              </tbody>
                            </table>

                            {/* Right: Deductions */}
                            <table className="w-full border-collapse">
                              <thead>
                                <tr className="bg-slate-100">
                                  <th className="border border-slate-300 px-2 py-1 text-left">2. Các khoản khấu trừ</th>
                                  <th className="border border-slate-300 px-2 py-1 text-right">Số tiền</th>
                                </tr>
                              </thead>
                              <tbody>
                                <tr>
                                  <td className="border border-slate-300 px-2 py-1">BHXH (8%)</td>
                                  <td className="border border-slate-300 px-2 py-1 text-right num">
                                    {formatVND(r.empBhxh)}
                                  </td>
                                </tr>
                                <tr>
                                  <td className="border border-slate-300 px-2 py-1">BHYT (1,5%) &amp; BHTN (1%)</td>
                                  <td className="border border-slate-300 px-2 py-1 text-right num">
                                    {formatVND(D(r.empBhyt).plus(D(r.empBhtn)))}
                                  </td>
                                </tr>
                                <tr>
                                  <td className="border border-slate-300 px-2 py-1">Thuế TNCN khấu trừ</td>
                                  <td className="border border-slate-300 px-2 py-1 text-right num">
                                    {formatVND(r.pitTax)}
                                  </td>
                                </tr>
                                <tr>
                                  <td className="border border-slate-300 px-2 py-1">Tạm ứng / Khấu trừ khác</td>
                                  <td className="border border-slate-300 px-2 py-1 text-right num">
                                    {formatVND(r.otherDeduction)}
                                  </td>
                                </tr>
                                <tr className="bg-slate-50 font-bold">
                                  <td className="border border-slate-300 px-2 py-1">Tổng khấu trừ</td>
                                  <td className="border border-slate-300 px-2 py-1 text-right num">
                                    {formatVND(
                                      D(r.empTotalInsurance).plus(D(r.pitTax)).plus(D(r.otherDeduction))
                                    )}
                                  </td>
                                </tr>
                              </tbody>
                            </table>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-100 border border-slate-300 rounded px-3 py-2 text-xs">
                            <div>
                              <strong>THỰC LĨNH (NET):</strong>{' '}
                              <span className="italic text-[11px] text-slate-700">
                                ({vietnameseAmountToWords(r.netSalary)})
                              </span>
                            </div>
                            <div className="text-sm font-bold num text-slate-900">
                              {formatVND(r.netSalary)} đ
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-6 pt-1 text-center text-[11px]">
                            <div>
                              <div className="font-semibold">Người lập phiếu / Kế toán</div>
                              <div className="italic text-[10px] text-slate-500">(Ký, ghi rõ họ tên)</div>
                              <div className="h-11" />
                            </div>
                            <div>
                              <div className="font-semibold">Người lao động ký nhận</div>
                              <div className="italic text-[10px] text-slate-500">
                                (Đã nhận đủ số tiền trên — Ký, ghi rõ họ tên)
                              </div>
                              <div className="h-11" />
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ))
                )}
              </div>
            )}

            {/* ==================== MODE 4: ANNUAL FORM 05/QTT-TNCN ==================== */}
            {mode === 'FORM_05_QTT' && (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-4 border-b border-slate-300 pb-3">
                  <div className="text-[11px] space-y-0.5">
                    <div className="font-bold text-xs uppercase">{company.name}</div>
                    <div>MST: {company.mst || '—'} · Địa chỉ: {company.address || '—'}</div>
                  </div>
                  <div className="text-right text-[11px]">
                    <div className="font-semibold">
                      Mẫu số: {qttTable === '05-1BK' ? '05-1/BK-QTT-TNCN' : '05-2/BK-QTT-TNCN'}
                    </div>
                    <div className="italic text-slate-600">(Kèm theo Tờ khai 05/QTT-TNCN)</div>
                  </div>
                </div>

                <div className="text-center space-y-1">
                  <h2 className="text-sm font-bold uppercase">
                    {qttTable === '05-1BK'
                      ? `BẢNG TỔNG HỢP THU NHẬP & THUẾ TNCN NĂM ${yearPlan.year} (BIỂU LŨY TIẾN ${
                          resolveEffectivePitTariff(yearPlan.year, yearPlan.pitSettings.tariffMode) === 'TIER_5'
                            ? '5 BẬC'
                            : '7 BẬC'
                        })`
                      : `BẢNG TỔNG HỢP THU NHẬP & THUẾ TNCN NĂM ${yearPlan.year} (KHẤU TRỪ 10%)`}
                  </h2>
                  <p className="text-[11px] text-slate-600">
                    Đơn vị tính: VNĐ · GTGC: {formatVND(yearPlan.pitSettings.personalDeduction)} đ/tháng (bản thân),{' '}
                    {formatVND(yearPlan.pitSettings.dependentDeduction)} đ/tháng (NPT)
                  </p>
                </div>

                <table className="w-full border-collapse text-[10px]">
                  <thead>
                    <tr className="bg-slate-100">
                      <th className="border border-slate-400 px-1 py-1.5 text-center w-7">STT</th>
                      <th className="border border-slate-400 px-1.5 py-1.5 text-left">Họ và tên</th>
                      <th className="border border-slate-400 px-1.5 py-1.5 text-left">MST cá nhân</th>
                      <th className="border border-slate-400 px-1.5 py-1.5 text-left">Số CCCD</th>
                      <th className="border border-slate-400 px-1 py-1.5 text-center">Tháng</th>
                      <th className="border border-slate-400 px-1.5 py-1.5 text-right">Tổng TNCT</th>
                      {qttTable === '05-1BK' && (
                        <>
                          <th className="border border-slate-400 px-1.5 py-1.5 text-right">BHXH được trừ</th>
                          <th className="border border-slate-400 px-1.5 py-1.5 text-right">Giảm trừ GC</th>
                          <th className="border border-slate-400 px-1.5 py-1.5 text-right">TN tính thuế</th>
                        </>
                      )}
                      <th className="border border-slate-400 px-1.5 py-1.5 text-right font-bold">Thuế đã khấu trừ</th>
                      {qttTable === '05-1BK' && (
                        <th className="border border-slate-400 px-1.5 py-1.5 text-right font-bold">Thuế phải nộp năm</th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {qttRows.map((r, idx) => (
                      <tr key={r.employeeId}>
                        <td className="border border-slate-300 px-1 py-1 text-center num">{idx + 1}</td>
                        <td className="border border-slate-300 px-1.5 py-1 font-medium">{r.fullName}</td>
                        <td className="border border-slate-300 px-1.5 py-1 num">{r.taxCode || '—'}</td>
                        <td className="border border-slate-300 px-1.5 py-1 num">{r.cccd || '—'}</td>
                        <td className="border border-slate-300 px-1 py-1 text-center num">{r.monthsWorked}</td>
                        <td className="border border-slate-300 px-1.5 py-1 text-right num">
                          {formatVND(r.totalTaxableIncome)}
                        </td>
                        {qttTable === '05-1BK' && (
                          <>
                            <td className="border border-slate-300 px-1.5 py-1 text-right num">
                              {formatVND(r.totalInsuranceDeducted)}
                            </td>
                            <td className="border border-slate-300 px-1.5 py-1 text-right num">
                              {formatVND(
                                D(r.annualPersonalDeduction).plus(D(r.annualDependentDeduction))
                              )}
                            </td>
                            <td className="border border-slate-300 px-1.5 py-1 text-right num">
                              {formatVND(r.annualAssessableIncome)}
                            </td>
                          </>
                        )}
                        <td className="border border-slate-300 px-1.5 py-1 text-right num font-semibold">
                          {formatVND(r.totalPitWithheld)}
                        </td>
                        {qttTable === '05-1BK' && (
                          <td className="border border-slate-300 px-1.5 py-1 text-right num font-bold">
                            {formatVND(r.annualPitPayable)}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div className="grid grid-cols-3 gap-6 pt-5 text-center text-[11px] payroll-avoid-break">
                  <div>
                    <div className="font-bold">Người lập biểu</div>
                    <div className="italic text-slate-500 text-[10px]">(Ký, họ tên)</div>
                    <div className="h-14" />
                  </div>
                  <div>
                    <div className="font-bold">Kế toán trưởng</div>
                    <div className="italic text-slate-500 text-[10px]">(Ký, họ tên)</div>
                    <div className="h-14" />
                  </div>
                  <div>
                    <div className="font-bold">Người đại diện theo pháp luật</div>
                    <div className="italic text-slate-500 text-[10px]">(Ký, họ tên, đóng dấu)</div>
                    <div className="h-14" />
                  </div>
                </div>
              </div>
            )}
    </>
  );

  return (
    <>
      {/* Dynamic @page orientation for crisp A4 PDF export across all browsers */}
      <style>{`@media print { @page { size: A4 ${isLandscape ? 'landscape' : 'portrait'}; margin: 8mm; } }`}</style>

      <div
        className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-3 sm:p-5 print:hidden"
        role="dialog"
        aria-modal="true"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div className="bg-white border border-slate-200 rounded-xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden shadow-xl">
          {/* Toolbar */}
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'PAYROLL', label: 'Bảng lương tháng (A4 ngang)' },
                  { id: 'TIMESHEET', label: 'Bảng chấm công (A4 ngang)' },
                  { id: 'PAYSLIP', label: 'Phiếu lương ký nhận (A4 dọc)' },
                  { id: 'FORM_05_QTT', label: 'Tổng hợp 05/QTT (A4 ngang)' },
                ] as { id: PayrollPrintMode; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMode(tab.id)}
                  className={`h-8 px-3 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    mode === tab.id
                      ? 'bg-slate-900 text-white'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}

              {mode === 'PAYSLIP' && monthRecord && (
                <select
                  value={selectedEmpId}
                  onChange={(e) => setSelectedEmpId(e.target.value)}
                  className="h-8 px-2.5 rounded-md border border-slate-300 bg-white text-xs text-slate-800"
                >
                  <option value="ALL">In tất cả ({monthRecord.rows.length} phiếu lương)</option>
                  {monthRecord.rows.map((r) => (
                    <option key={r.employeeId} value={r.employeeId}>
                      {r.employeeCode} — {r.fullName}
                    </option>
                  ))}
                </select>
              )}

              {mode === 'FORM_05_QTT' && (
                <select
                  value={qttTable}
                  onChange={(e) => setQttTable(e.target.value as '05-1BK' | '05-2BK')}
                  className="h-8 px-2.5 rounded-md border border-slate-300 bg-white text-xs text-slate-800"
                >
                  <option value="05-1BK">Bảng kê 05-1/BK (Lũy tiến — {qttSummary.bk051Rows.length} NV)</option>
                  <option value="05-2BK">Bảng kê 05-2/BK (Khấu trừ 10% — {qttSummary.bk052Rows.length} NV)</option>
                </select>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePrint}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
              >
                <Printer className="w-3.5 h-3.5" />
                In / Lưu PDF A4
              </button>
              <button
                type="button"
                onClick={onClose}
                className="h-8 w-8 inline-flex items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                title="Đóng"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* On-screen A4 Preview Area */}
          <div className="flex-1 overflow-auto bg-slate-200/70 p-4 sm:p-6">
            <div
              className={`bg-white mx-auto shadow-sm border border-slate-300 text-slate-900 ${
                isLandscape ? 'max-w-[1060px] p-6' : 'max-w-[780px] p-6'
              }`}
            >
              {printableBody}
            </div>
          </div>
        </div>
      </div>

      {/* Direct document.body Print Portal (multi-page safe, never clipped by modal overflow/fixed positioning) */}
      {typeof document !== 'undefined' &&
        createPortal(
          <div
            className={`hidden print:block payroll-doc-print-portal ${
              isLandscape ? 'payroll-print-landscape' : 'payroll-print-portrait'
            }`}
            aria-hidden="true"
          >
            {printableBody}
          </div>,
          document.body
        )}
    </>
  );
};
