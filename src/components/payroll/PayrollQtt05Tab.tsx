import React, { useState } from 'react';
import { AlertTriangle, FileSpreadsheet, Printer } from 'lucide-react';
import { Form05QttSummary, PayrollYearPlan } from '../../types/payroll';
import { resolveEffectivePitTariff } from '../../engines/payrollEngine';
import { D, formatVND } from '../../utils/decimal';

interface PayrollQtt05TabProps {
  yearPlan: PayrollYearPlan;
  qttSummary: Form05QttSummary;
  onExportQttExcel: () => void;
  onPrintQtt: () => void;
}

export const PayrollQtt05Tab: React.FC<PayrollQtt05TabProps> = ({
  yearPlan,
  qttSummary,
  onExportQttExcel,
  onPrintQtt,
}) => {
  const [subTable, setSubTable] = useState<'05-1BK' | '05-2BK'>('05-1BK');
  const rows = subTable === '05-1BK' ? qttSummary.bk051Rows : qttSummary.bk052Rows;
  const effectiveTariff = resolveEffectivePitTariff(
    yearPlan.year,
    yearPlan.pitSettings.tariffMode
  );
  const tierText = effectiveTariff === 'TIER_5' ? '5 bậc' : '7 bậc';

  return (
    <div className="space-y-4">
      {/* Top KPI summary bar */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Tổng thu nhập chịu thuế năm {yearPlan.year}</div>
          <div className="text-lg font-bold num text-slate-900 mt-1">
            {formatVND(qttSummary.totals.totalTaxableIncome)} đ
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {qttSummary.totals.bk051Count} NV (05-1BK) · {qttSummary.totals.bk052Count} NV (05-2BK)
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-medium text-slate-500">BHXH bắt buộc được trừ</div>
          <div className="text-lg font-bold num text-slate-900 mt-1">
            {formatVND(qttSummary.totals.totalInsuranceDeducted)} đ
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Tổng giảm trừ: {formatVND(qttSummary.totals.totalDeductions)} đ</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Tổng thuế TNCN đã khấu trừ (12T)</div>
          <div className="text-lg font-bold num text-amber-800 mt-1">
            {formatVND(qttSummary.totals.totalPitWithheld)} đ
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Tổng hợp từ bảng lương 12 tháng</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Thuế TNCN phải nộp cả năm (dự tính)</div>
          <div className="text-lg font-bold num text-slate-900 mt-1">
            {formatVND(qttSummary.totals.totalAnnualPitPayable)} đ
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            Biểu {tierText} · GTGC: {formatVND(yearPlan.pitSettings.personalDeduction)} / {formatVND(yearPlan.pitSettings.dependentDeduction)}
          </div>
        </div>
      </div>

      {/* Warning banner if missing MST or CCCD */}
      {qttSummary.totals.missingInfoCount > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 flex items-center gap-2.5 text-xs text-amber-900">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>
            Có <strong className="num">{qttSummary.totals.missingInfoCount}</strong> nhân sự còn thiếu{' '}
            <strong>MST cá nhân</strong> hoặc <strong>CCCD/CMND</strong>. Vui lòng cập nhật bổ sung ở tab{' '}
            <strong>Hồ sơ nhân sự</strong> trước khi nộp tờ khai 05/QTT-TNCN lên HTKK / Thuế điện tử.
          </span>
        </div>
      )}

      {/* Sub-table selector & Export actions */}
      <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSubTable('05-1BK')}
            className={`h-8 px-3 rounded-md text-xs font-medium transition-colors ${
              subTable === '05-1BK'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-50 text-slate-700 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            Bảng kê 05-1/BK-QTT-TNCN (Lũy tiến {tierText} — {qttSummary.bk051Rows.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTable('05-2BK')}
            className={`h-8 px-3 rounded-md text-xs font-medium transition-colors ${
              subTable === '05-2BK'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-50 text-slate-700 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            Bảng kê 05-2/BK-QTT-TNCN (10% / HĐ &lt; 3 tháng — {qttSummary.bk052Rows.length})
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={qttSummary.totals.employeeCount === 0}
            onClick={onPrintQtt}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <Printer className="w-3.5 h-3.5 text-slate-500" />
            In A4 Tổng hợp 05/QTT
          </button>
          <button
            type="button"
            disabled={qttSummary.totals.employeeCount === 0}
            onClick={onExportQttExcel}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-40"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Xuất Excel Mẫu 05/QTT-TNCN
          </button>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {rows.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            Không có nhân sự thuộc bảng kê <strong>{subTable}</strong> trong năm {yearPlan.year}.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="px-3 py-2.5 text-center font-semibold w-10">STT</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Họ và tên</th>
                  <th className="px-3 py-2.5 text-left font-semibold">MST cá nhân</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Số CCCD</th>
                  <th className="px-3 py-2.5 text-center font-semibold">Số tháng</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Tổng Gross</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Tổng TNCT</th>
                  {subTable === '05-1BK' ? (
                    <>
                      <th className="px-3 py-2.5 text-right font-semibold">BHXH được trừ</th>
                      <th className="px-3 py-2.5 text-right font-semibold">GT Bản thân</th>
                      <th className="px-3 py-2.5 text-right font-semibold">GT NPT</th>
                      <th className="px-3 py-2.5 text-right font-semibold">TN tính thuế</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Thuế đã KT</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Thuế phải nộp</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Chênh lệch</th>
                    </>
                  ) : (
                    <>
                      <th className="px-3 py-2.5 text-center font-semibold">Cam kết 08</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Thuế TNCN đã khấu trừ (10%)</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r, idx) => {
                  const diff = D(r.pitDifference);
                  return (
                    <tr key={r.employeeId} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2 text-center num text-slate-500">{idx + 1}</td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <div className="font-semibold text-slate-900">{r.fullName}</div>
                        <div className="text-[10px] text-slate-500">
                          {r.employeeCode} · {r.position}
                        </div>
                      </td>
                      <td className={`px-3 py-2 num ${r.missingTaxCode ? 'text-red-600 font-medium' : 'text-slate-700'}`}>
                        {r.taxCode || 'Thiếu MST'}
                      </td>
                      <td className={`px-3 py-2 num ${r.missingCccd ? 'text-red-600 font-medium' : 'text-slate-700'}`}>
                        {r.cccd || 'Thiếu CCCD'}
                      </td>
                      <td className="px-3 py-2 text-center num">{r.monthsWorked}</td>
                      <td className="px-3 py-2 text-right num text-slate-700">{formatVND(r.totalGrossIncome)}</td>
                      <td className="px-3 py-2 text-right num font-medium text-slate-900">
                        {formatVND(r.totalTaxableIncome)}
                      </td>
                      {subTable === '05-1BK' ? (
                        <>
                          <td className="px-3 py-2 text-right num text-slate-600">
                            {formatVND(r.totalInsuranceDeducted)}
                          </td>
                          <td className="px-3 py-2 text-right num text-slate-600">
                            {formatVND(r.annualPersonalDeduction)}
                          </td>
                          <td className="px-3 py-2 text-right num text-slate-600">
                            {formatVND(r.annualDependentDeduction)}
                          </td>
                          <td className="px-3 py-2 text-right num font-medium text-slate-900">
                            {formatVND(r.annualAssessableIncome)}
                          </td>
                          <td className="px-3 py-2 text-right num text-amber-800 font-medium">
                            {formatVND(r.totalPitWithheld)}
                          </td>
                          <td className="px-3 py-2 text-right num font-semibold text-slate-900">
                            {formatVND(r.annualPitPayable)}
                          </td>
                          <td
                            className={`px-3 py-2 text-right num font-semibold ${
                              diff.gt(0)
                                ? 'text-red-700'
                                : diff.isNegative()
                                ? 'text-emerald-700'
                                : 'text-slate-500'
                            }`}
                          >
                            {diff.gt(0)
                              ? `+${formatVND(diff)}`
                              : diff.isNegative()
                              ? formatVND(diff)
                              : '0'}
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="px-3 py-2 text-center">
                            {r.commitment08 ? (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-medium">
                                Có CK 08
                              </span>
                            ) : (
                              <span className="text-slate-400">Không</span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right num font-semibold text-amber-800">
                            {formatVND(r.totalPitWithheld)}
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
