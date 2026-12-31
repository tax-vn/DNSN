import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  FileSpreadsheet,
  Lock,
  Package,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useStorage } from '../contexts/StorageContext';
import {
  buildAgedAndLowStockReport,
  buildGrossMarginReport,
  buildNxtReport,
  buildVatDeclarationReport,
} from '../engines/inventoryEngine';
import { add, D, formatPercent, formatQty, formatVND, toStr } from '../utils/decimal';
import { AiPeriodAuditCard } from '../components/AiPeriodAuditCard';
import { formatDisplayDate, formatPeriodLabel, getMonthDateRange, todayIso } from '../utils/normalize';

export const DashboardView: React.FC = () => {
  const { dataset, ledger, navigate } = useApp();
  const { seedSampleDemoData } = useStorage();
  const [seedingDemo, setSeedingDemo] = useState(false);

  const activePeriod = useMemo(() => {
    if (ledger.availablePeriods.length > 0) {
      return ledger.availablePeriods[ledger.availablePeriods.length - 1];
    }
    return todayIso().slice(0, 7);
  }, [ledger.availablePeriods]);

  const { from, to } = useMemo(() => getMonthDateRange(activePeriod), [activePeriod]);

  const metrics = useMemo(() => {
    if (!dataset) {
      return {
        stockValue: '0',
        activeSkuCount: 0,
        periodSalesRevenue: '0',
        periodGrossProfit: '0',
        periodMargin: '0',
        purchaseCount: 0,
        saleCount: 0,
        purchaseAmount: '0',
        purchaseTax: '0',
        saleAmount: '0',
        saleTax: '0',
        belowMinCount: 0,
      };
    }

    const nxt = buildNxtReport(dataset, ledger, from, to);
    let stockVal = D(0);
    let activeSku = 0;
    for (const r of nxt) {
      stockVal = add(stockVal, r.closeValue);
      if (D(r.closeQty).gt(0)) activeSku++;
    }

    const marginRows = buildGrossMarginReport(dataset, ledger, from, to, 'INVOICE');
    let rev = D(0);
    let profit = D(0);
    for (const r of marginRows) {
      rev = add(rev, r.revenue);
      profit = add(profit, r.grossProfit);
    }
    const marginPct = rev.isPositive() ? profit.dividedBy(rev).times(100) : D(0);

    let purchaseCount = 0;
    let saleCount = 0;
    let purchaseAmount = D(0);
    let purchaseTax = D(0);
    let saleAmount = D(0);
    let saleTax = D(0);

    for (const inv of dataset.invoices) {
      if (inv.type === 'PURCHASE') {
        purchaseCount++;
        purchaseAmount = add(purchaseAmount, inv.totalAmount);
        purchaseTax = add(purchaseTax, inv.totalTax);
      } else {
        saleCount++;
        saleAmount = add(saleAmount, inv.totalAmount);
        saleTax = add(saleTax, inv.totalTax);
      }
    }

    const aged = buildAgedAndLowStockReport(dataset, ledger, to);
    const belowMinCount = aged.filter((a) => a.isBelowMin).length;

    const vatCycle = dataset.company.vatFilingCycle ?? 'MONTHLY';
    const vatYear = Number(activePeriod.slice(0, 4));
    const vatRows = buildVatDeclarationReport(dataset, vatCycle, vatYear);
    const activeQuarterKey = `${vatYear}-Q${Math.ceil(Number(activePeriod.slice(5, 7)) / 3)}`;
    const vatRow =
      vatRows.find((r) => r.periodKey === (vatCycle === 'MONTHLY' ? activePeriod : activeQuarterKey)) ??
      vatRows[vatRows.length - 1] ??
      null;

    return {
      stockValue: toStr(stockVal),
      activeSkuCount: activeSku,
      periodSalesRevenue: toStr(rev),
      periodGrossProfit: toStr(profit),
      periodMargin: toStr(marginPct, 1),
      purchaseCount,
      saleCount,
      purchaseAmount: toStr(purchaseAmount),
      purchaseTax: toStr(purchaseTax),
      saleAmount: toStr(saleAmount),
      saleTax: toStr(saleTax),
      belowMinCount,
      vatRow,
    };
  }, [dataset, ledger, from, to, activePeriod]);

  if (!dataset) return null;

  const isEmpty = dataset.invoices.length === 0 && dataset.openingBalances.length === 0;
  const activeBatches = dataset.importBatches.filter((b) => b.status === 'ACTIVE').slice(0, 6);

  return (
    <div className="space-y-3.5">
      {/* Empty onboarding banner when no data yet */}
      {isEmpty && (
        <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="space-y-1 max-w-2xl">
            <h2 className="text-base font-semibold text-slate-900">
              Bắt đầu sổ kho cho {dataset.company.name}
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Chưa có chứng từ nào trong sổ kho. Bạn có thể nhập số dư tồn đầu kỳ trước hoặc tải trực tiếp
              file bảng kê Excel Mua vào / Bán ra (định dạng <span className="num">.xls</span>,{' '}
              <span className="num">.xlsx</span> — sheet <span className="num">Bangke</span>) để hệ thống tự
              phân loại và tính giá vốn.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={seedingDemo}
              onClick={async () => {
                setSeedingDemo(true);
                try {
                  await seedSampleDemoData();
                } finally {
                  setSeedingDemo(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 transition-colors whitespace-nowrap disabled:opacity-60"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {seedingDemo ? 'Đang tạo dữ liệu mẫu...' : 'Tạo dữ liệu mẫu dùng thử'}
            </button>
            <button
              type="button"
              onClick={() => navigate({ view: 'operations', tab: 'opening' })}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              Nhập tồn đầu kỳ
            </button>
            <button
              type="button"
              onClick={() => navigate({ view: 'import' })}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Nhập bảng kê Excel
            </button>
          </div>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-xs font-medium text-slate-500">
            Giá trị tồn kho · {formatPeriodLabel(activePeriod)}
          </div>
          <div className="mt-1.5 text-xl font-semibold text-slate-900 num">
            {formatVND(metrics.stockValue)}
            <span className="text-xs font-normal text-slate-400 ml-1">đ</span>
          </div>
          <div className="mt-1.5 text-xs text-slate-500 flex items-center gap-1.5">
            <span className="num font-medium text-slate-700">{metrics.activeSkuCount}</span>
            <span>mã còn tồn</span>
            <span aria-hidden="true">·</span>
            <span className="num">{dataset.products.length}</span>
            <span>tổng danh mục</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-xs font-medium text-slate-500">
            Doanh thu & Lãi gộp · {formatPeriodLabel(activePeriod)}
          </div>
          <div className="mt-1.5 text-xl font-semibold text-slate-900 num">
            {formatVND(metrics.periodSalesRevenue)}
            <span className="text-xs font-normal text-slate-400 ml-1">đ</span>
          </div>
          <div className="mt-1.5 text-xs text-slate-500 flex items-center gap-1.5">
            <span>Lãi gộp</span>
            <span className="num font-medium text-emerald-700">{formatVND(metrics.periodGrossProfit)} đ</span>
            <span aria-hidden="true">·</span>
            <span className="num text-slate-700">{formatPercent(metrics.periodMargin)}</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-xs font-medium text-slate-500">Tổng đối chiếu toàn sổ</div>
          <div className="mt-1.5 space-y-1 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-600">
                Mua vào (<span className="num font-medium text-slate-900">{metrics.purchaseCount}</span> HĐ)
              </span>
              <span className="num font-semibold text-slate-900">{formatVND(metrics.purchaseAmount)} đ</span>
            </div>
            <div className="flex items-center justify-between text-slate-500">
              <span>Thuế GTGT mua vào</span>
              <span className="num">{formatVND(metrics.purchaseTax)} đ</span>
            </div>
            <div className="pt-1 border-t border-slate-100 flex items-center justify-between">
              <span className="text-slate-600">
                Bán ra (<span className="num font-medium text-slate-900">{metrics.saleCount}</span> HĐ)
              </span>
              <span className="num font-semibold text-slate-900">{formatVND(metrics.saleAmount)} đ</span>
            </div>
            <div className="flex items-center justify-between text-slate-500">
              <span>Thuế GTGT bán ra</span>
              <span className="num">{formatVND(metrics.saleTax)} đ</span>
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">
              Thuế GTGT · {metrics.vatRow?.label ?? formatPeriodLabel(activePeriod)}
            </span>
            <button
              type="button"
              onClick={() => navigate({ view: 'reports', tab: 'vat' })}
              className="text-[11px] font-medium text-blue-700 hover:underline whitespace-nowrap"
            >
              Chi tiết
            </button>
          </div>
          {metrics.vatRow ? (
            <>
              <div
                className={`mt-1.5 text-xl font-semibold num ${
                  metrics.vatRow.status === 'PAYABLE'
                    ? 'text-red-600'
                    : metrics.vatRow.status === 'REFUND_OR_CARRY'
                    ? 'text-emerald-700'
                    : 'text-slate-900'
                }`}
              >
                {metrics.vatRow.status === 'PAYABLE'
                  ? formatVND(metrics.vatRow.vatPayable)
                  : formatVND(metrics.vatRow.vatDeductibleCarry)}
                <span className="text-xs font-normal text-slate-400 ml-1">đ</span>
              </div>
              <div className="mt-1.5 text-xs text-slate-500 flex items-center gap-1.5 flex-wrap">
                <span
                  className={`font-medium ${
                    metrics.vatRow.status === 'PAYABLE'
                      ? 'text-red-700'
                      : metrics.vatRow.status === 'REFUND_OR_CARRY'
                      ? 'text-emerald-700'
                      : 'text-slate-600'
                  }`}
                >
                  {metrics.vatRow.status === 'PAYABLE'
                    ? 'Phải nộp NSNN'
                    : metrics.vatRow.status === 'REFUND_OR_CARRY'
                    ? 'Được khấu trừ / Hoàn'
                    : 'Cân bằng'}
                </span>
                <span aria-hidden="true">·</span>
                <span>Tồn âm:</span>
                <span
                  className={`num font-medium ${
                    ledger.negativeAlerts.length > 0 ? 'text-red-600' : 'text-emerald-700'
                  }`}
                >
                  {ledger.negativeAlerts.length}
                </span>
              </div>
            </>
          ) : (
            <div className="mt-2 text-xs text-slate-500">Chưa có dữ liệu thuế GTGT</div>
          )}
        </div>
      </div>

      {/* Main 2-column operational panels */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-3.5">
        {/* Negative Stock Alerts (2 cols) */}
        <section className="xl:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-200 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <AlertTriangle
                className={`w-4 h-4 ${ledger.negativeAlerts.length > 0 ? 'text-red-600' : 'text-slate-400'}`}
              />
              <h2 className="text-sm font-semibold text-slate-900">Cảnh báo tồn âm theo hóa đơn</h2>
            </div>
            <button
              type="button"
              onClick={() => navigate({ view: 'operations', tab: 'negative' })}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
            >
              Xem tất cả
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {ledger.negativeAlerts.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              Không phát hiện mặt hàng nào bị tồn âm trên toàn bộ sổ kho.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="text-left font-medium px-4 py-2.5">Ngày</th>
                    <th className="text-left font-medium px-4 py-2.5">Mặt hàng</th>
                    <th className="text-left font-medium px-4 py-2.5">Hóa đơn gây âm</th>
                    <th className="text-right font-medium px-4 py-2.5">Tồn trước</th>
                    <th className="text-right font-medium px-4 py-2.5">Xuất</th>
                    <th className="text-right font-medium px-4 py-2.5">Tồn sau</th>
                    <th className="text-right font-medium px-4 py-2.5">Thẻ kho</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ledger.negativeAlerts.slice(0, 8).map((alert) => (
                    <tr key={alert.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 num text-slate-700 whitespace-nowrap">
                        {formatDisplayDate(alert.date)}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-slate-900">{alert.productName}</div>
                        <div className="text-slate-500 num">{alert.productCode} · {alert.baseUnit}</div>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="num font-medium text-slate-800">{alert.voucherLabel}</div>
                        <div className="text-slate-500 truncate max-w-[200px]">{alert.partnerName}</div>
                      </td>
                      <td className="px-4 py-2.5 text-right num text-slate-600">
                        {formatQty(alert.qtyBefore)}
                      </td>
                      <td className="px-4 py-2.5 text-right num text-slate-800">
                        {formatQty(alert.outQty)}
                      </td>
                      <td className="px-4 py-2.5 text-right num font-semibold text-red-600">
                        {formatQty(alert.qtyAfter)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            navigate({ view: 'reports', tab: 'stockcard', productId: alert.productId })
                          }
                          className="text-blue-700 hover:underline font-medium whitespace-nowrap"
                        >
                          Kiểm tra
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Recent Import Batches + Quick Shortcuts (1 col) */}
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
            <h2 className="text-sm font-semibold text-slate-900">Đợt nhập Excel gần đây</h2>
            <button
              type="button"
              onClick={() => navigate({ view: 'import' })}
              className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
            >
              Nhập mới
            </button>
          </div>

          {activeBatches.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 flex-1 flex flex-col justify-center">
              Chưa có đợt nhập bảng kê nào.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 flex-1">
              {activeBatches.map((b) => (
                <li key={b.id} className="px-4 py-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-900 truncate" title={b.fileName}>
                      {b.fileName}
                    </span>
                    <span className="font-medium text-slate-600 shrink-0">
                      {b.type === 'PURCHASE' ? 'Mua vào' : 'Bán ra'}
                    </span>
                  </div>
                  <div className="mt-1 text-slate-500 flex items-center justify-between gap-2">
                    <span>
                      <span className="num text-slate-700">{b.invoiceCount}</span> HĐ ·{' '}
                      <span className="num">{b.lineCount}</span> dòng
                    </span>
                    <span className="num font-medium text-slate-800">{formatVND(b.totalAmount)} đ</span>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {/* Quick links footer */}
          <div className="p-3 bg-slate-50 border-t border-slate-200 grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => navigate({ view: 'catalog', tab: 'merge' })}
              className="flex flex-col items-center justify-center gap-1 py-2 px-2 bg-white border border-slate-200 rounded text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Package className="w-3.5 h-3.5 text-slate-500" />
              <span>Ghép mã</span>
            </button>
            <button
              type="button"
              onClick={() => navigate({ view: 'operations', tab: 'closing' })}
              className="flex flex-col items-center justify-center gap-1 py-2 px-2 bg-white border border-slate-200 rounded text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Lock className="w-3.5 h-3.5 text-slate-500" />
              <span>Khóa sổ</span>
            </button>
            <button
              type="button"
              onClick={() => navigate({ view: 'reports', tab: 'nxt' })}
              className="flex flex-col items-center justify-center gap-1 py-2 px-2 bg-white border border-slate-200 rounded text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <TrendingUp className="w-3.5 h-3.5 text-slate-500" />
              <span>Báo cáo NXT</span>
            </button>
          </div>
        </section>
      </div>

      {/* On-Demand 3-Tier AI Executive Audit (Tax, Inventory & Payroll) */}
      <AiPeriodAuditCard activePeriod={activePeriod} metrics={metrics} />
    </div>
  );
};
