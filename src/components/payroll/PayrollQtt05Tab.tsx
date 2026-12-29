import React, { useMemo, useState } from 'react';
import { AlertTriangle, FileSpreadsheet, Printer } from 'lucide-react';
import {
  Form05QttSummary,
  PayrollEmployee,
  PayrollMonthRecord,
  PayrollQuarter,
  PayrollYearPlan,
} from '../../types/payroll';
import {
  buildForm05KkQuarterSummary,
  resolveEffectivePitTariff,
} from '../../engines/payrollEngine';
import { D, formatVND } from '../../utils/decimal';

interface PayrollQtt05TabProps {
  yearPlan: PayrollYearPlan;
  employees: PayrollEmployee[];
  months: PayrollMonthRecord[];
  qttSummary: Form05QttSummary;
  onExport05KkQuarterExcel: (quarter: PayrollQuarter) => void;
  onExport05KkAllQuartersExcel: () => void;
  onExportQttExcel: () => void;
  onPrintQtt: () => void;
}

export const PayrollQtt05Tab: React.FC<PayrollQtt05TabProps> = ({
  yearPlan,
  employees,
  months,
  qttSummary,
  onExport05KkQuarterExcel,
  onExport05KkAllQuartersExcel,
  onExportQttExcel,
  onPrintQtt,
}) => {
  const [reportMode, setReportMode] = useState<'QUARTER_05KK' | 'ANNUAL_05QTT'>('QUARTER_05KK');
  const [selectedQuarter, setSelectedQuarter] = useState<PayrollQuarter>(() => {
    const q = Math.floor(new Date().getMonth() / 3) + 1;
    return (q >= 1 && q <= 4 ? q : 1) as PayrollQuarter;
  });
  const [onlyPayableInQuarter, setOnlyPayableInQuarter] = useState<boolean>(false);
  const [subTable, setSubTable] = useState<'05-1BK' | '05-2BK'>('05-1BK');

  const effectiveTariff = resolveEffectivePitTariff(
    yearPlan.year,
    yearPlan.pitSettings.tariffMode
  );
  const tierText = effectiveTariff === 'TIER_5' ? '5 bậc' : '7 bậc';

  const qSummary = useMemo(
    () => buildForm05KkQuarterSummary(employees, yearPlan, months, selectedQuarter),
    [employees, yearPlan, months, selectedQuarter]
  );

  const qDisplayRows = onlyPayableInQuarter ? qSummary.withheldRows : qSummary.rows;
  const [m1, m2, m3] = qSummary.monthNumbers;
  const qttRows = subTable === '05-1BK' ? qttSummary.bk051Rows : qttSummary.bk052Rows;

  return (
    <div className="space-y-4">
      {/* Mode Switcher: Quarterly 05/KK-TNCN (HTKK) vs Annual 05/QTT-TNCN */}
      <div className="bg-white border border-slate-200 rounded-lg p-2.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setReportMode('QUARTER_05KK')}
            className={`h-8 px-3.5 rounded-md text-xs font-medium transition-colors ${
              reportMode === 'QUARTER_05KK'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-50 text-slate-700 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            Kê khai Quý — Mẫu 05/KK-TNCN (HTKK)
          </button>
          <button
            type="button"
            onClick={() => setReportMode('ANNUAL_05QTT')}
            className={`h-8 px-3.5 rounded-md text-xs font-medium transition-colors ${
              reportMode === 'ANNUAL_05QTT'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-50 text-slate-700 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            Quyết toán Năm — Mẫu 05/QTT-TNCN
          </button>
        </div>

        <div className="text-[11px] text-slate-500">
          Áp dụng: <strong className="text-slate-800">Biểu {tierText}</strong> · GTGC{' '}
          <strong className="num text-slate-800">
            {formatVND(yearPlan.pitSettings.personalDeduction)}
          </strong>{' '}
          /{' '}
          <strong className="num text-slate-800">
            {formatVND(yearPlan.pitSettings.dependentDeduction)}
          </strong>
        </div>
      </div>

      {/* ==================== MODE A: QUARTERLY 05/KK-TNCN (HTKK) ==================== */}
      {reportMode === 'QUARTER_05KK' && (
        <div className="space-y-4">
          {/* Quarter Selector & HTKK Export Toolbar */}
          <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {([1, 2, 3, 4] as PayrollQuarter[]).map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => setSelectedQuarter(q)}
                  className={`h-8 px-3 rounded-md text-xs font-medium transition-colors ${
                    selectedQuarter === q
                      ? 'bg-blue-700 text-white'
                      : 'bg-slate-50 text-slate-700 border border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  Quý {q} (T{(q - 1) * 3 + 1}–T{q * 3})
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={qSummary.rows.length === 0}
                onClick={onExport05KkAllQuartersExcel}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                Xuất 05/KK cả 4 Quý
              </button>
              <button
                type="button"
                disabled={qSummary.rows.length === 0}
                onClick={() => onExport05KkQuarterExcel(selectedQuarter)}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-40"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Xuất Excel 05/KK Quý {selectedQuarter} (HTKK)
              </button>
            </div>
          </div>

          {/* Official HTKK Form 05/KK-TNCN Indicators Summary */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-900">
                Chỉ tiêu Tờ khai 05/KK-TNCN Quý {selectedQuarter}/{yearPlan.year} (Đối chiếu nhập trực tiếp lên HTKK)
              </div>
              <div className="text-[11px] text-slate-500">
                Gồm T{m1}, T{m2}, T{m3}
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-200 text-xs">
              <div className="divide-y divide-slate-100">
                <div className="px-4 py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-600">
                    <strong className="num text-slate-900">[21]</strong> Tổng số người lao động
                  </span>
                  <strong className="num text-slate-900">{qSummary.indicators.c21_totalEmployees} người</strong>
                </div>
                <div className="px-4 py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-600 pl-3">
                    <strong className="num text-slate-800">[22]</strong> Cá nhân cư trú có HĐLĐ ≥ 3 tháng
                  </span>
                  <span className="num text-slate-800">{qSummary.indicators.c22_residentLongTermEmployees} người</span>
                </div>
                <div className="px-4 py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-600">
                    <strong className="num text-slate-900">[23] / [24]</strong> Số cá nhân đã khấu trừ thuế
                  </span>
                  <strong className="num text-amber-800">
                    {qSummary.indicators.c23_totalWithheldIndividuals} người
                  </strong>
                </div>
              </div>

              <div className="divide-y divide-slate-100">
                <div className="px-4 py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-600">
                    <strong className="num text-slate-900">[26] / [27]</strong> Tổng TNCT trả cho cá nhân
                  </span>
                  <strong className="num text-slate-900">
                    {formatVND(qSummary.indicators.c26_totalTaxableIncome)} đ
                  </strong>
                </div>
                <div className="px-4 py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-600">
                    <strong className="num text-slate-900">[29] / [30]</strong> Tổng TNCT của cá nhân phải KT thuế
                  </span>
                  <span className="num font-medium text-slate-800">
                    {formatVND(qSummary.indicators.c29_taxableIncomeOfWithheld)} đ
                  </span>
                </div>
                <div className="px-4 py-2 flex items-center justify-between gap-2 bg-amber-50/60">
                  <span className="text-amber-900 font-medium">
                    <strong className="num">[32] / [33]</strong> Tổng số thuế TNCN đã khấu trừ / phải nộp
                  </span>
                  <strong className="num text-sm text-amber-900">
                    {formatVND(qSummary.indicators.c32_totalPitWithheld)} đ
                  </strong>
                </div>
              </div>
            </div>
          </div>

          {qSummary.totals.missingInfoCount > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 flex items-center gap-2.5 text-xs text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                Có <strong className="num">{qSummary.totals.missingInfoCount}</strong> nhân sự trong Quý {selectedQuarter} thiếu{' '}
                <strong>MST cá nhân</strong> hoặc <strong>CCCD</strong>. Nên bổ sung trước khi lập bảng kê HTKK.
              </span>
            </div>
          )}

          {/* Detailed HTKK Employee Tax Payable List */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-900">
                Bảng kê chi tiết danh sách cá nhân &amp; số thuế TNCN phải nộp Quý {selectedQuarter}/{yearPlan.year}
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlyPayableInQuarter}
                  onChange={(e) => setOnlyPayableInQuarter(e.target.checked)}
                  className="rounded border-slate-300 accent-slate-900"
                />
                <span>
                  Chỉ hiện cá nhân phát sinh thuế phải nộp ({qSummary.withheldRows.length}/{qSummary.rows.length})
                </span>
              </label>
            </div>

            {qDisplayRows.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500">
                {onlyPayableInQuarter
                  ? `Không có cá nhân nào phát sinh số thuế TNCN phải nộp trong Quý ${selectedQuarter}/${yearPlan.year}.`
                  : `Chưa có dữ liệu bảng lương trong Quý ${selectedQuarter}/${yearPlan.year}.`}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="px-2.5 py-2 text-center font-semibold w-9">STT</th>
                      <th className="px-2.5 py-2 text-left font-semibold">Họ và tên</th>
                      <th className="px-2.5 py-2 text-left font-semibold">MST cá nhân</th>
                      <th className="px-2.5 py-2 text-left font-semibold">Số CCCD</th>
                      <th className="px-2.5 py-2 text-right font-semibold">Tổng TNCT quý</th>
                      <th className="px-2.5 py-2 text-right font-semibold">BHXH + GTGC</th>
                      <th className="px-2.5 py-2 text-right font-semibold">TN tính thuế</th>
                      <th className="px-2.5 py-2 text-right font-semibold">Thuế T{m1}</th>
                      <th className="px-2.5 py-2 text-right font-semibold">Thuế T{m2}</th>
                      <th className="px-2.5 py-2 text-right font-semibold">Thuế T{m3}</th>
                      <th className="px-2.5 py-2 text-right font-semibold bg-amber-50/70 text-amber-900">
                        Thuế phải nộp Q{selectedQuarter}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {qDisplayRows.map((r, idx) => (
                      <tr key={r.employeeId} className="hover:bg-slate-50/70">
                        <td className="px-2.5 py-2 text-center num text-slate-500">{idx + 1}</td>
                        <td className="px-2.5 py-2 whitespace-nowrap">
                          <div className="font-semibold text-slate-900">{r.fullName}</div>
                          <div className="text-[10px] text-slate-500">
                            {r.employeeCode} · {r.position}
                          </div>
                        </td>
                        <td className={`px-2.5 py-2 num ${r.missingTaxCode ? 'text-red-600 font-medium' : 'text-slate-700'}`}>
                          {r.taxCode || 'Thiếu MST'}
                        </td>
                        <td className={`px-2.5 py-2 num ${r.missingCccd ? 'text-red-600 font-medium' : 'text-slate-700'}`}>
                          {r.cccd || 'Thiếu CCCD'}
                        </td>
                        <td className="px-2.5 py-2 text-right num font-medium text-slate-900">
                          {formatVND(r.totalTaxableIncome)}
                        </td>
                        <td className="px-2.5 py-2 text-right num text-slate-600">
                          {formatVND(D(r.totalInsuranceDeducted).plus(D(r.totalFamilyDeduction)))}
                        </td>
                        <td className="px-2.5 py-2 text-right num text-slate-800">
                          {formatVND(r.totalAssessableIncome)}
                        </td>
                        <td className="px-2.5 py-2 text-right num text-slate-700">{formatVND(r.month1Pit)}</td>
                        <td className="px-2.5 py-2 text-right num text-slate-700">{formatVND(r.month2Pit)}</td>
                        <td className="px-2.5 py-2 text-right num text-slate-700">{formatVND(r.month3Pit)}</td>
                        <td className="px-2.5 py-2 text-right num font-bold text-amber-900 bg-amber-50/40">
                          {formatVND(r.totalPitWithheld)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-100 border-t border-slate-300 font-bold text-slate-900">
                      <td colSpan={4} className="px-2.5 py-2.5">
                        TỔNG CỘNG QUÝ {selectedQuarter}/{yearPlan.year} ({qDisplayRows.length} cá nhân)
                      </td>
                      <td className="px-2.5 py-2.5 text-right num">
                        {formatVND(
                          onlyPayableInQuarter
                            ? qSummary.indicators.c29_taxableIncomeOfWithheld
                            : qSummary.indicators.c26_totalTaxableIncome
                        )}
                      </td>
                      <td className="px-2.5 py-2.5 text-right num">
                        {formatVND(
                          D(qSummary.totals.totalInsurance).plus(D(qSummary.totals.totalFamilyDeduction))
                        )}
                      </td>
                      <td className="px-2.5 py-2.5 text-right num">{formatVND(qSummary.totals.totalAssessable)}</td>
                      <td className="px-2.5 py-2.5 text-right num">{formatVND(qSummary.totals.month1Pit)}</td>
                      <td className="px-2.5 py-2.5 text-right num">{formatVND(qSummary.totals.month2Pit)}</td>
                      <td className="px-2.5 py-2.5 text-right num">{formatVND(qSummary.totals.month3Pit)}</td>
                      <td className="px-2.5 py-2.5 text-right num text-amber-900">
                        {formatVND(qSummary.indicators.c32_totalPitWithheld)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== MODE B: ANNUAL FORM 05/QTT-TNCN ==================== */}
      {reportMode === 'ANNUAL_05QTT' && (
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

          {qttSummary.totals.missingInfoCount > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 flex items-center gap-2.5 text-xs text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                Có <strong className="num">{qttSummary.totals.missingInfoCount}</strong> nhân sự còn thiếu{' '}
                <strong>MST cá nhân</strong> hoặc <strong>CCCD/CMND</strong>. Vui lòng cập nhật ở tab{' '}
                <strong>Hồ sơ nhân sự</strong> trước khi nộp tờ khai 05/QTT-TNCN lên HTKK.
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
            {qttRows.length === 0 ? (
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
                    {qttRows.map((r, idx) => {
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
      )}
    </div>
  );
};
