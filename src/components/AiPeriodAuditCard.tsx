import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Lock,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useAuth } from '../contexts/AuthContext';
import {
  AiPeriodAuditReport,
  runPeriodAuditWithAi,
} from '../utils/aiBusinessHelpers';
import { add, D, toStr } from '../utils/decimal';
import { formatPeriodLabel } from '../utils/normalize';

interface AiPeriodAuditCardProps {
  activePeriod: string;
  metrics: {
    stockValue: string;
    activeSkuCount: number;
    periodSalesRevenue: string;
    periodGrossProfit: string;
    periodMargin: string;
    purchaseCount: number;
    saleCount: number;
    purchaseAmount: string;
    purchaseTax: string;
    saleAmount: string;
    saleTax: string;
    belowMinCount: number;
    vatRow?: {
      vatPayable?: string;
      vatCarryForward?: string;
    } | null;
  };
}

export const AiPeriodAuditCard: React.FC<AiPeriodAuditCardProps> = ({ activePeriod, metrics }) => {
  const { dataset, ledger, gdtProxyConfig, notify } = useApp();
  const { user, aiAllowed } = useAuth();
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState<AiPeriodAuditReport | null>(null);
  const [metaNote, setMetaNote] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');

  const payrollSummary = useMemo(() => {
    const employees = dataset?.payrollEmployees ?? [];
    const activeEmployeeCount = employees.filter((e) => e.active !== false).length;
    const records = [...(dataset?.payrollMonthRecords ?? [])].sort(
      (a, b) => b.year * 100 + b.month - (a.year * 100 + a.month)
    );
    const latest = records[0];
    if (!latest) {
      return { activeEmployeeCount, latestPayrollTotalGrossVnd: undefined, latestPayrollPeriod: undefined };
    }
    let totalGross = D(0);
    for (const row of latest.rows || []) {
      totalGross = add(totalGross, row.grossIncome || '0');
    }
    return {
      activeEmployeeCount,
      latestPayrollTotalGrossVnd: toStr(totalGross),
      latestPayrollPeriod: `${String(latest.month).padStart(2, '0')}/${latest.year}`,
    };
  }, [dataset?.payrollEmployees, dataset?.payrollMonthRecords]);

  if (!dataset) return null;

  const handleAnalyze = async (bypassCache = false) => {
    if (!aiAllowed) {
      const msg = !user
        ? 'Vui lòng đăng nhập tài khoản Google được cấp phép để sử dụng Trợ lý AI.'
        : 'Tài khoản của bạn chưa được Quản trị viên bật Quyền AI trong mục Quản trị Hệ thống.';
      setErrorMsg(msg);
      notify(msg, 'info');
      return;
    }
    setLoading(true);
    setErrorMsg('');
    try {
      const workerBaseUrl =
        gdtProxyConfig.mode === 'CUSTOM_PROXY' ? gdtProxyConfig.customProxyUrl : undefined;
      const res = await runPeriodAuditWithAi({
        dataset,
        periodLabel: formatPeriodLabel(activePeriod),
        metrics: {
          stockValueVnd: metrics.stockValue,
          activeSkuCount: metrics.activeSkuCount,
          totalSkuCount: dataset.products.length,
          belowMinSkuCount: metrics.belowMinCount,
          anomalyCount: ledger.negativeAlerts.length,
          periodSalesRevenueVnd: metrics.periodSalesRevenue,
          periodGrossProfitVnd: metrics.periodGrossProfit,
          periodGrossMarginPct: metrics.periodMargin,
          purchaseInvoiceCount: metrics.purchaseCount,
          saleInvoiceCount: metrics.saleCount,
          purchaseAmountVnd: metrics.purchaseAmount,
          purchaseTaxVnd: metrics.purchaseTax,
          saleAmountVnd: metrics.saleAmount,
          saleTaxVnd: metrics.saleTax,
          vatPayableVnd: metrics.vatRow?.vatPayable,
          vatCarryForwardVnd: metrics.vatRow?.vatCarryForward,
          activeEmployeeCount: payrollSummary.activeEmployeeCount,
          latestPayrollTotalGrossVnd: payrollSummary.latestPayrollTotalGrossVnd,
          latestPayrollPeriod: payrollSummary.latestPayrollPeriod,
        },
        bypassCache,
        workerBaseUrl,
      });

      if (!res.ok || !res.report) {
        setErrorMsg(res.error || 'Không thể chạy rà soát AI lúc này.');
        notify(res.error || 'Không thể chạy rà soát AI lúc này.', 'error');
        return;
      }

      setReport(res.report);
      setMetaNote(
        res.fromCache
          ? 'Từ bộ nhớ đệm (0 Neurons)'
          : res.providerUsed
          ? `Nguồn: ${res.providerUsed}`
          : ''
      );
      notify('Đã hoàn tất rà soát Thuế · Kho · Quỹ lương bằng AI.', 'success');
    } catch (err) {
      const msg = (err as Error)?.message || 'Lỗi không xác định khi gọi AI.';
      setErrorMsg(msg);
      notify(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles className="w-4 h-4 text-indigo-600 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-900">
              Trợ lý AI Rà soát Thuế · Kho · Quỹ lương ({formatPeriodLabel(activePeriod)})
            </h2>
            {metaNote && (
              <span className="text-[11px] font-mono text-slate-500">· {metaNote}</span>
            )}
          </div>
          <p className="text-xs text-slate-500">
            Chỉ gửi chỉ số tổng hợp của kỳ (không gửi mật khẩu, CCCD hay thông tin cá nhân) qua AI 3 tầng để phát hiện
            sớm bất thường tồn kho, biên lợi nhuận, thuế GTGT và quỹ lương.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!aiAllowed ? (
            <span
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 border border-slate-200 rounded-md whitespace-nowrap"
              title={
                !user
                  ? 'Đăng nhập Online bằng tài khoản đã cấp phép để dùng Trợ lý AI'
                  : 'Liên hệ Quản trị viên để bật Quyền AI cho email của bạn trong Quản trị Hệ thống'
              }
            >
              <Lock className="w-3.5 h-3.5 text-slate-500" />
              {!user ? 'Cần đăng nhập để dùng AI' : 'Chưa bật quyền AI'}
            </span>
          ) : (
            <>
              {report && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void handleAnalyze(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                  title="Phân tích mới hoàn toàn (bỏ qua bộ nhớ đệm)"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                  Phân tích lại
                </button>
              )}
              <button
                type="button"
                disabled={loading}
                onClick={() => void handleAnalyze(false)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-600 rounded-md hover:bg-indigo-700 disabled:opacity-50 whitespace-nowrap"
              >
                {loading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                {loading ? 'AI đang phân tích...' : report ? 'Cập nhật rà soát AI' : 'Phân tích kỳ này bằng AI'}
              </button>
            </>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="px-5 py-3 bg-red-50 border-b border-red-200 text-xs text-red-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {report && (
        <div className="p-5 space-y-4">
          {/* Executive summary + risk level */}
          <div
            className={`p-3.5 rounded-lg border flex items-start gap-3 ${
              report.riskLevel === 'HIGH'
                ? 'bg-red-50/70 border-red-200'
                : report.riskLevel === 'MEDIUM'
                ? 'bg-amber-50/70 border-amber-200'
                : 'bg-emerald-50/60 border-emerald-200'
            }`}
          >
            {report.riskLevel === 'LOW' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <ShieldAlert
                className={`w-4 h-4 shrink-0 mt-0.5 ${
                  report.riskLevel === 'HIGH' ? 'text-red-600' : 'text-amber-600'
                }`}
              />
            )}
            <div className="space-y-1 text-xs">
              <div className="font-semibold text-slate-900">
                Mức rủi ro kỳ hiện tại:{' '}
                <span
                  className={
                    report.riskLevel === 'HIGH'
                      ? 'text-red-700'
                      : report.riskLevel === 'MEDIUM'
                      ? 'text-amber-800'
                      : 'text-emerald-700'
                  }
                >
                  {report.riskLevel === 'HIGH'
                    ? 'Cao — Cần rà soát ngay'
                    : report.riskLevel === 'MEDIUM'
                    ? 'Trung bình — Có điểm cần lưu ý'
                    : 'Thấp — Số liệu ổn định'}
                </span>
              </div>
              <p className="text-slate-700 leading-relaxed">{report.summary}</p>
            </div>
          </div>

          {/* Highlights */}
          {report.highlights.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-slate-800">Điểm tích cực</div>
              <ul className="space-y-1 text-xs text-slate-600">
                {report.highlights.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Warnings */}
          {report.warnings.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-800">
                Các điểm cần lưu ý &amp; Đề xuất xử lý ({report.warnings.length})
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {report.warnings.map((w, idx) => (
                  <div
                    key={idx}
                    className="p-3 rounded-md border border-slate-200 bg-slate-50/60 space-y-1.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{w.title}</span>
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border shrink-0 ${
                          w.severity === 'HIGH'
                            ? 'bg-red-50 text-red-700 border-red-200'
                            : w.severity === 'MEDIUM'
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : 'bg-slate-100 text-slate-700 border-slate-200'
                        }`}
                      >
                        {w.area}
                      </span>
                    </div>
                    <p className="text-slate-600 leading-relaxed">{w.detail}</p>
                    {w.action && (
                      <div className="text-[11px] font-medium text-indigo-800 pt-1 border-t border-slate-200/80">
                        Đề xuất: {w.action}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
