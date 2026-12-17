import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, Download, Search } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { exportTableToExcel } from '../engines/excelParser';
import {
  buildAgedAndLowStockReport,
  buildGrossMarginReport,
  buildIncomeStatementReport,
  buildNxtReport,
  buildPartnerReport,
  buildVatDeclarationReport,
} from '../engines/inventoryEngine';
import { PnlDataSource, VatFilingCycle } from '../types/inventory';
import {
  add,
  D,
  div,
  formatPercent,
  formatQty,
  formatVND,
  mul,
  parseLocaleDecimal,
  toStr,
} from '../utils/decimal';
import {
  formatDisplayDate,
  getMonthDateRange,
  getQuarterDateRange,
  normalizeMatchKey,
  todayIso,
} from '../utils/normalize';

type ReportTab = 'pnl' | 'nxt' | 'stockcard' | 'margin' | 'partners' | 'aged' | 'vat';
type PeriodMode = 'MONTH' | 'QUARTER' | 'YEAR' | 'CUSTOM';

export const ReportsView: React.FC = () => {
  const { dataset, ledger, navContext, navigate, notify, updateCompany } = useApp();

  const defaultMonth = useMemo(() => {
    if (ledger.availablePeriods.length > 0) {
      return ledger.availablePeriods[ledger.availablePeriods.length - 1];
    }
    const taxDates = (dataset?.taxInvoices ?? [])
      .filter((t) => t.gdtStatus !== 'CANCELLED' && t.invoiceDate)
      .map((t) => t.invoiceDate.slice(0, 7))
      .sort();
    if (taxDates.length > 0) {
      return taxDates[taxDates.length - 1];
    }
    return todayIso().slice(0, 7);
  }, [ledger.availablePeriods, dataset?.taxInvoices]);

  const [tab, setTab] = useState<ReportTab>('nxt');
  const [periodMode, setPeriodMode] = useState<PeriodMode>('MONTH');
  const [selectedMonth, setSelectedMonth] = useState(defaultMonth);
  const [selectedYear, setSelectedYear] = useState(() => Number(defaultMonth.slice(0, 4)));
  const [selectedQuarter, setSelectedQuarter] = useState(() =>
    Math.ceil(Number(defaultMonth.slice(5, 7)) / 3)
  );
  const [customFrom, setCustomFrom] = useState(() => `${defaultMonth}-01`);
  const [customTo, setCustomTo] = useState(() => getMonthDateRange(defaultMonth).to);
  const [search, setSearch] = useState('');

  // Sub-options
  const [selectedProductId, setSelectedProductId] = useState('');
  const [marginGroupBy, setMarginGroupBy] = useState<'PRODUCT' | 'CUSTOMER' | 'INVOICE'>('PRODUCT');
  const [partnerType, setPartnerType] = useState<'PURCHASE' | 'SALE'>('SALE');
  const [agedDaysThreshold, setAgedDaysThreshold] = useState(30);
  const [agedFilterMode, setAgedFilterMode] = useState<'ALL' | 'AGED' | 'BELOW_MIN'>('ALL');

  // KQKD & Profit options
  const [pnlSource, setPnlSource] = useState<PnlDataSource>(() =>
    (dataset?.invoices.length ?? 0) > 0
      ? 'LEDGER'
      : (dataset?.taxInvoices?.length ?? 0) > 0
      ? 'GDT_PREVIEW'
      : 'LEDGER'
  );
  const [pnlSourceTouched, setPnlSourceTouched] = useState(false);
  const [citRateInput, setCitRateInput] = useState<string>('20');
  const [pnlSubTab, setPnlSubTab] = useState<'monthly' | 'expenses' | 'partners'>('monthly');

  // VAT Declaration options
  const [vatCycle, setVatCycle] = useState<VatFilingCycle>(
    () => dataset?.company.vatFilingCycle ?? 'MONTHLY'
  );
  const [vatYear, setVatYear] = useState(() => Number(defaultMonth.slice(0, 4)));
  const [vatOpeningInput, setVatOpeningInput] = useState(
    () => dataset?.company.vatOpeningDeductible ?? '0'
  );
  const [selectedVatPeriodKey, setSelectedVatPeriodKey] = useState('');

  useEffect(() => {
    if (dataset?.company) {
      setVatCycle(dataset.company.vatFilingCycle ?? 'MONTHLY');
      setVatOpeningInput(dataset.company.vatOpeningDeductible ?? '0');
    }
  }, [dataset?.company.id, dataset?.company.vatFilingCycle, dataset?.company.vatOpeningDeductible]);

  // Auto-select sensible P&L source when switching companies unless user manually picked one
  useEffect(() => {
    setPnlSourceTouched(false);
  }, [dataset?.company.id]);

  useEffect(() => {
    if (!dataset || pnlSourceTouched) return;
    if (dataset.invoices.length > 0) {
      setPnlSource('LEDGER');
    } else if ((dataset.taxInvoices?.length ?? 0) > 0) {
      setPnlSource('GDT_PREVIEW');
    }
  }, [dataset, pnlSourceTouched]);

  // Sync default month when availablePeriods loads initially
  useEffect(() => {
    if (ledger.availablePeriods.length > 0 && !ledger.availablePeriods.includes(selectedMonth)) {
      const latest = ledger.availablePeriods[ledger.availablePeriods.length - 1];
      setSelectedMonth(latest);
      setSelectedYear(Number(latest.slice(0, 4)));
      setVatYear(Number(latest.slice(0, 4)));
      setSelectedQuarter(Math.ceil(Number(latest.slice(5, 7)) / 3));
      const range = getMonthDateRange(latest);
      setCustomFrom(range.from);
      setCustomTo(range.to);
    }
  }, [ledger.availablePeriods]);

  useEffect(() => {
    if (
      navContext.tab === 'pnl' ||
      navContext.tab === 'nxt' ||
      navContext.tab === 'stockcard' ||
      navContext.tab === 'margin' ||
      navContext.tab === 'partners' ||
      navContext.tab === 'aged' ||
      navContext.tab === 'vat'
    ) {
      setTab(navContext.tab);
    }
    if (navContext.productId) {
      setSelectedProductId(navContext.productId);
      setTab('stockcard');
    }
  }, [navContext]);

  const { fromDate, toDate, periodCaption } = useMemo(() => {
    if (periodMode === 'MONTH') {
      const r = getMonthDateRange(selectedMonth);
      return {
        fromDate: r.from,
        toDate: r.to,
        periodCaption: `Tháng ${selectedMonth.slice(5, 7)}/${selectedMonth.slice(0, 4)}`,
      };
    }
    if (periodMode === 'QUARTER') {
      const r = getQuarterDateRange(selectedYear, selectedQuarter);
      return {
        fromDate: r.from,
        toDate: r.to,
        periodCaption: `Quý ${selectedQuarter}/${selectedYear}`,
      };
    }
    if (periodMode === 'YEAR') {
      return {
        fromDate: `${selectedYear}-01-01`,
        toDate: `${selectedYear}-12-31`,
        periodCaption: `Năm ${selectedYear}`,
      };
    }
    return {
      fromDate: customFrom,
      toDate: customTo,
      periodCaption: `${formatDisplayDate(customFrom)} – ${formatDisplayDate(customTo)}`,
    };
  }, [periodMode, selectedMonth, selectedYear, selectedQuarter, customFrom, customTo]);

  const q = normalizeMatchKey(search);

  // 1. NXT Data
  const nxtRows = useMemo(() => {
    if (!dataset) return [];
    const all = buildNxtReport(dataset, ledger, fromDate, toDate);
    if (!q) return all;
    return all.filter(
      (r) =>
        normalizeMatchKey(r.productCode).includes(q) ||
        normalizeMatchKey(r.productName).includes(q)
    );
  }, [dataset, ledger, fromDate, toDate, q]);

  const nxtTotals = useMemo(() => {
    let openVal = D(0);
    let inVal = D(0);
    let outVal = D(0);
    let closeVal = D(0);
    for (const r of nxtRows) {
      openVal = add(openVal, r.openValue);
      inVal = add(inVal, r.inValue);
      outVal = add(outVal, r.outValue);
      closeVal = add(closeVal, r.closeValue);
    }
    return { openVal, inVal, outVal, closeVal };
  }, [nxtRows]);

  // 2. Stock Card Data
  const activeStockCardProductId = useMemo(() => {
    if (!dataset || dataset.products.length === 0) return '';
    if (selectedProductId && dataset.products.some((p) => p.id === selectedProductId)) {
      return selectedProductId;
    }
    return dataset.products[0].id;
  }, [dataset, selectedProductId]);

  const stockCardData = useMemo(() => {
    if (!activeStockCardProductId) return { openQty: '0', openValue: '0', entries: [] };
    const fullCard = ledger.stockCards[activeStockCardProductId] ?? [];
    let openQty = '0';
    let openValue = '0';
    const entries = [];
    for (const e of fullCard) {
      if (e.date < fromDate) {
        openQty = e.runningQty;
        openValue = e.runningValue;
      } else if (e.date <= toDate) {
        entries.push(e);
      }
    }
    return { openQty, openValue, entries };
  }, [ledger, activeStockCardProductId, fromDate, toDate]);

  // 3. Gross Margin Data
  const marginRows = useMemo(() => {
    if (!dataset) return [];
    const all = buildGrossMarginReport(dataset, ledger, fromDate, toDate, marginGroupBy);
    if (!q) return all;
    return all.filter(
      (r) =>
        normalizeMatchKey(r.code).includes(q) ||
        normalizeMatchKey(r.label).includes(q) ||
        normalizeMatchKey(r.subLabel ?? '').includes(q)
    );
  }, [dataset, ledger, fromDate, toDate, marginGroupBy, q]);

  const marginTotals = useMemo(() => {
    let rev = D(0);
    let cogs = D(0);
    let profit = D(0);
    for (const r of marginRows) {
      rev = add(rev, r.revenue);
      cogs = add(cogs, r.cogs);
      profit = add(profit, r.grossProfit);
    }
    const pct = rev.isPositive() ? mul(div(profit, rev), 100) : D(0);
    return { rev, cogs, profit, pct };
  }, [marginRows]);

  // 4. Partner Report Data
  const partnerRows = useMemo(() => {
    if (!dataset) return [];
    const all = buildPartnerReport(dataset, fromDate, toDate, partnerType);
    if (!q) return all;
    return all.filter(
      (r) =>
        normalizeMatchKey(r.partnerMst).includes(q) ||
        normalizeMatchKey(r.partnerName).includes(q)
    );
  }, [dataset, fromDate, toDate, partnerType, q]);

  const partnerTotals = useMemo(() => {
    let invs = 0;
    let amt = D(0);
    let tax = D(0);
    let total = D(0);
    for (const r of partnerRows) {
      invs += r.invoiceCount;
      amt = add(amt, r.totalAmount);
      tax = add(tax, r.totalTax);
      total = add(total, r.totalWithTax);
    }
    return { invs, amt, tax, total };
  }, [partnerRows]);

  // 5. Aged & Below Min Stock Data
  const agedRows = useMemo(() => {
    if (!dataset) return [];
    const all = buildAgedAndLowStockReport(dataset, ledger, toDate);
    return all.filter((r) => {
      if (q && !normalizeMatchKey(`${r.productCode} ${r.productName}`).includes(q)) return false;
      if (agedFilterMode === 'AGED') {
        return D(r.closeQty).isPositive() && (r.daysSinceLastOut ?? 0) >= agedDaysThreshold;
      }
      if (agedFilterMode === 'BELOW_MIN') {
        return r.isBelowMin;
      }
      return true;
    });
  }, [dataset, ledger, toDate, q, agedFilterMode, agedDaysThreshold]);

  // 6. VAT Declaration Data (Monthly / Quarterly)
  const parsedVatOpening = useMemo(() => {
    const res = parseLocaleDecimal(vatOpeningInput);
    return res.valid && !D(res.value).isNegative() ? res.value : '0';
  }, [vatOpeningInput]);

  const vatRows = useMemo(() => {
    if (!dataset) return [];
    return buildVatDeclarationReport(dataset, vatCycle, vatYear, parsedVatOpening);
  }, [dataset, vatCycle, vatYear, parsedVatOpening]);

  const activeVatRow = useMemo(() => {
    if (vatRows.length === 0) return null;
    if (selectedVatPeriodKey) {
      const found = vatRows.find((r) => r.periodKey === selectedVatPeriodKey);
      if (found) return found;
    }
    // Default to latest period that has invoices, else matching selectedMonth/Quarter
    const withData = [...vatRows]
      .reverse()
      .find((r) => r.purchaseInvoiceCount > 0 || r.saleInvoiceCount > 0);
    if (withData) return withData;
    const targetKey =
      vatCycle === 'MONTHLY'
        ? selectedMonth
        : `${vatYear}-Q${Math.ceil(Number(selectedMonth.slice(5, 7)) / 3)}`;
    return vatRows.find((r) => r.periodKey === targetKey) ?? vatRows[0];
  }, [vatRows, selectedVatPeriodKey, vatCycle, selectedMonth, vatYear]);

  const vatYearTotals = useMemo(() => {
    let pInvs = 0;
    let pAmt = D(0);
    let inVat = D(0);
    let sInvs = 0;
    let sAmt = D(0);
    let outVat = D(0);
    let totalPayable = D(0);
    for (const r of vatRows) {
      pInvs += r.purchaseInvoiceCount;
      pAmt = add(pAmt, r.purchaseAmount);
      inVat = add(inVat, r.inputVat);
      sInvs += r.saleInvoiceCount;
      sAmt = add(sAmt, r.saleAmount);
      outVat = add(outVat, r.outputVat);
      totalPayable = add(totalPayable, r.vatPayable);
    }
    const endCarry = vatRows.length > 0 ? vatRows[vatRows.length - 1].vatDeductibleCarry : '0';
    return { pInvs, pAmt, inVat, sInvs, sAmt, outVat, totalPayable, endCarry };
  }, [vatRows]);

  // 7. Income Statement (Báo cáo KQKD & Lợi nhuận - Mẫu B02-DNN)
  const validTaxInvoiceCount = useMemo(
    () => (dataset?.taxInvoices ?? []).filter((t) => t.gdtStatus !== 'CANCELLED').length,
    [dataset?.taxInvoices]
  );

  const pnlReport = useMemo(() => {
    if (!dataset) return null;
    const parsedCit = parseLocaleDecimal(citRateInput);
    const safeCit =
      parsedCit.valid && !D(parsedCit.value).isNegative() && D(parsedCit.value).lte(100)
        ? parsedCit.value
        : '20';
    return buildIncomeStatementReport(dataset, ledger, fromDate, toDate, {
      citRatePercent: safeCit,
      source: pnlSource,
    });
  }, [dataset, ledger, fromDate, toDate, citRateInput, pnlSource]);

  const filteredPnlExpenses = useMemo(() => {
    if (!pnlReport) return [];
    if (!q) return pnlReport.expenseDetails;
    return pnlReport.expenseDetails.filter((r) =>
      normalizeMatchKey(`${r.serialNo} ${r.invoiceNo} ${r.partnerMst} ${r.partnerName} ${r.itemName}`).includes(q)
    );
  }, [pnlReport, q]);

  const filteredPnlExpensePartners = useMemo(() => {
    if (!pnlReport) return [];
    if (!q) return pnlReport.expenseByPartner;
    return pnlReport.expenseByPartner.filter((r) =>
      normalizeMatchKey(`${r.partnerMst} ${r.partnerName}`).includes(q)
    );
  }, [pnlReport, q]);

  if (!dataset) return null;

  const activeProduct = dataset.products.find((p) => p.id === activeStockCardProductId);

  const handleExportExcel = () => {
    const companyTitle = `${dataset.company.name} (MST: ${dataset.company.mst || '—'})`;
    const sub = `Kỳ báo cáo: ${periodCaption} (${formatDisplayDate(fromDate)} - ${formatDisplayDate(toDate)})`;

    if (tab === 'nxt') {
      exportTableToExcel({
        fileName: `BaoCao_NXT_${fromDate}_${toDate}.xlsx`,
        sheetName: 'TongHop_NXT',
        title: `BÁO CÁO TỔNG HỢP NHẬP - XUẤT - TỒN — ${companyTitle}`,
        subtitle: sub,
        headers: [
          'Mã hàng',
          'Tên hàng hóa',
          'ĐVT',
          'SL Đầu kỳ',
          'GT Đầu kỳ',
          'SL Nhập',
          'GT Nhập',
          'SL Xuất',
          'Giá vốn xuất',
          'SL Cuối kỳ',
          'Đơn giá vốn',
          'GT Cuối kỳ',
        ],
        rows: nxtRows.map((r) => [
          r.productCode,
          r.productName,
          r.baseUnit,
          Number(r.openQty),
          Number(r.openValue),
          Number(r.inQty),
          Number(r.inValue),
          Number(r.outQty),
          Number(r.outValue),
          Number(r.closeQty),
          Number(r.unitCost),
          Number(r.closeValue),
        ]),
        totalsRow: [
          '',
          'TỔNG CỘNG',
          '',
          '',
          Number(toStr(nxtTotals.openVal)),
          '',
          Number(toStr(nxtTotals.inVal)),
          '',
          Number(toStr(nxtTotals.outVal)),
          '',
          '',
          Number(toStr(nxtTotals.closeVal)),
        ],
      });
    } else if (tab === 'stockcard' && activeProduct) {
      exportTableToExcel({
        fileName: `TheKho_${activeProduct.code}_${fromDate}_${toDate}.xlsx`,
        sheetName: 'TheKho',
        title: `THẺ KHO: ${activeProduct.code} - ${activeProduct.name} (${activeProduct.baseUnit})`,
        subtitle: `${companyTitle} | ${sub}`,
        headers: [
          'Ngày',
          'Chứng từ',
          'Đối tác',
          dataset.company.referenceLabel,
          'SL Nhập',
          'GT Nhập',
          'SL Xuất',
          'GT Xuất',
          'Đơn giá',
          'SL Tồn',
          'GT Tồn',
          'Ghi chú',
        ],
        rows: [
          [
            formatDisplayDate(fromDate),
            'Tồn đầu kỳ',
            '',
            '',
            0,
            0,
            0,
            0,
            0,
            Number(stockCardData.openQty),
            Number(stockCardData.openValue),
            '',
          ],
          ...stockCardData.entries.map((e) => [
            formatDisplayDate(e.date),
            e.voucherLabel,
            e.partnerName ?? '',
            e.referenceTag ?? '',
            Number(e.inQty),
            Number(e.inValue),
            Number(e.outQty),
            Number(e.outValue),
            Number(e.unitCost),
            Number(e.runningQty),
            Number(e.runningValue),
            e.note ?? '',
          ]),
        ],
      });
    } else if (tab === 'margin') {
      const grpLabel =
        marginGroupBy === 'PRODUCT'
          ? 'Mặt hàng'
          : marginGroupBy === 'CUSTOMER'
          ? 'Khách hàng'
          : 'Hóa đơn';
      exportTableToExcel({
        fileName: `BaoCao_LaiGop_${marginGroupBy}_${fromDate}_${toDate}.xlsx`,
        sheetName: 'LaiGop',
        title: `BÁO CÁO LÃI GỘP THEO ${grpLabel.toUpperCase()} — ${companyTitle}`,
        subtitle: sub,
        headers: [
          marginGroupBy === 'INVOICE' ? 'Số hóa đơn' : marginGroupBy === 'CUSTOMER' ? 'MST' : 'Mã hàng',
          grpLabel,
          marginGroupBy === 'INVOICE' ? 'Ngày HĐ' : 'ĐVT / Ghi chú',
          'Số lượng',
          'Doanh thu thuần',
          'Giá vốn',
          'Lãi gộp',
          'Tỷ suất (%)',
        ],
        rows: marginRows.map((r) => [
          r.code,
          r.label,
          r.date ? formatDisplayDate(r.date) : r.subLabel ?? '',
          Number(r.quantity),
          Number(r.revenue),
          Number(r.cogs),
          Number(r.grossProfit),
          Number(r.marginPercent),
        ]),
        totalsRow: [
          '',
          'TỔNG CỘNG',
          '',
          '',
          Number(toStr(marginTotals.rev)),
          Number(toStr(marginTotals.cogs)),
          Number(toStr(marginTotals.profit)),
          Number(toStr(marginTotals.pct, 2)),
        ],
      });
    } else if (tab === 'partners') {
      const label = partnerType === 'PURCHASE' ? 'NHÀ CUNG CẤP' : 'KHÁCH HÀNG';
      exportTableToExcel({
        fileName: `BaoCao_${partnerType === 'PURCHASE' ? 'MuaHang_NCC' : 'BanHang_KH'}_${fromDate}_${toDate}.xlsx`,
        sheetName: partnerType === 'PURCHASE' ? 'MuaTheoNCC' : 'BanTheoKH',
        title: `BÁO CÁO ${partnerType === 'PURCHASE' ? 'MUA HÀNG' : 'BÁN HÀNG'} THEO ${label} — ${companyTitle}`,
        subtitle: sub,
        headers: [
          'MST',
          `Tên ${label.toLowerCase()}`,
          'Số hóa đơn',
          'Số dòng',
          'Tiền hàng chưa thuế',
          'Thuế GTGT',
          'Tổng thanh toán',
          'Giao dịch gần nhất',
        ],
        rows: partnerRows.map((r) => [
          r.partnerMst,
          r.partnerName,
          r.invoiceCount,
          r.lineCount,
          Number(r.totalAmount),
          Number(r.totalTax),
          Number(r.totalWithTax),
          formatDisplayDate(r.lastDate),
        ]),
        totalsRow: [
          '',
          'TỔNG CỘNG',
          partnerTotals.invs,
          '',
          Number(toStr(partnerTotals.amt)),
          Number(toStr(partnerTotals.tax)),
          Number(toStr(partnerTotals.total)),
          '',
        ],
      });
    } else if (tab === 'aged') {
      exportTableToExcel({
        fileName: `BaoCao_TonLau_DinhMuc_${toDate}.xlsx`,
        sheetName: 'TonLau_DinhMuc',
        title: `BÁO CÁO HÀNG TỒN LÂU & DƯỚI MỨC TỒN TỐI THIỂU — ${companyTitle}`,
        subtitle: `Tính đến ngày ${formatDisplayDate(toDate)} | Ngưỡng tồn lâu: >= ${agedDaysThreshold} ngày`,
        headers: [
          'Mã hàng',
          'Tên hàng hóa',
          'ĐVT',
          'SL Tồn',
          'Giá trị tồn',
          'Nhập gần nhất',
          'Xuất gần nhất',
          'Số ngày chưa xuất',
          'Tồn tối thiểu',
          'Thiếu hụt',
        ],
        rows: agedRows.map((r) => [
          r.productCode,
          r.productName,
          r.baseUnit,
          Number(r.closeQty),
          Number(r.closeValue),
          formatDisplayDate(r.lastInDate),
          formatDisplayDate(r.lastOutDate),
          r.daysSinceLastOut ?? '',
          Number(r.minStock),
          Number(r.shortageQty),
        ]),
      });
    } else if (tab === 'vat') {
      exportTableToExcel({
        fileName: `BaoCao_ThueGTGT_${vatCycle === 'MONTHLY' ? 'Thang' : 'Quy'}_${vatYear}.xlsx`,
        sheetName: 'ThueGTGT',
        title: `BẢNG TỔNG HỢP KÊ KHAI THUẾ GTGT THEO ${
          vatCycle === 'MONTHLY' ? 'THÁNG' : 'QUÝ'
        } NĂM ${vatYear} — ${companyTitle}`,
        subtitle: `Thuế GTGT khấu trừ kỳ trước chuyển sang đầu năm [22]: ${formatVND(parsedVatOpening)} đ`,
        headers: [
          'Kỳ kê khai',
          'Số HĐ mua',
          'Giá trị mua chưa thuế',
          'Thuế GTGT đầu vào [25]',
          'Số HĐ bán',
          'Doanh thu chưa thuế',
          'Thuế GTGT đầu ra [35]',
          'Khấu trừ kỳ trước [22]',
          'Thuế GTGT phải nộp [40]',
          'Còn được khấu trừ / Xét hoàn [43]',
          'Kết luận kỳ',
        ],
        rows: vatRows.map((r) => [
          r.label,
          r.purchaseInvoiceCount,
          Number(r.purchaseAmount),
          Number(r.inputVat),
          r.saleInvoiceCount,
          Number(r.saleAmount),
          Number(r.outputVat),
          Number(r.priorDeductible),
          Number(r.vatPayable),
          Number(r.vatDeductibleCarry),
          r.status === 'PAYABLE'
            ? 'Phải nộp thuế GTGT'
            : r.status === 'REFUND_OR_CARRY'
            ? 'Còn được khấu trừ / Xét hoàn'
            : 'Cân bằng (0 đ)',
        ]),
        totalsRow: [
          'CẢ NĂM',
          vatYearTotals.pInvs,
          Number(toStr(vatYearTotals.pAmt)),
          Number(toStr(vatYearTotals.inVat)),
          vatYearTotals.sInvs,
          Number(toStr(vatYearTotals.sAmt)),
          Number(toStr(vatYearTotals.outVat)),
          Number(parsedVatOpening),
          Number(toStr(vatYearTotals.totalPayable)),
          Number(vatYearTotals.endCarry),
          '',
        ],
      });
    } else if (tab === 'pnl' && pnlReport) {
      const pctOfNetRev = (val: string) => {
        if (!D(pnlReport.netRevenue).isPositive()) return 0;
        return Number(toStr(mul(div(val, pnlReport.netRevenue), 100), 2));
      };
      const sourceText =
        pnlReport.source === 'LEDGER'
          ? 'Nguồn: Chứng từ đã ghi sổ'
          : 'Nguồn: Tạm tính từ Hóa đơn thuế (GDT)';

      const statementRows: (string | number)[][] = [
        ['01', 'Doanh thu bán hàng và cung cấp dịch vụ', Number(pnlReport.grossRevenue), pctOfNetRev(pnlReport.grossRevenue)],
        ['  01a', '  Trong đó: Doanh thu bán hàng hóa', Number(pnlReport.goodsRevenue), pctOfNetRev(pnlReport.goodsRevenue)],
        ['  01b', '  Trong đó: Doanh thu cung cấp dịch vụ', Number(pnlReport.serviceRevenue), pctOfNetRev(pnlReport.serviceRevenue)],
        ['02', 'Các khoản giảm trừ doanh thu (Chiết khấu thương mại)', Number(pnlReport.revenueDeductions), pctOfNetRev(pnlReport.revenueDeductions)],
        ['10', 'Doanh thu thuần về bán hàng và cung cấp dịch vụ (10 = 01 - 02)', Number(pnlReport.netRevenue), 100],
        ['11', 'Giá vốn hàng bán', Number(pnlReport.cogs), pctOfNetRev(pnlReport.cogs)],
        ['20', 'Lợi nhuận gộp về bán hàng và cung cấp dịch vụ (20 = 10 - 11)', Number(pnlReport.grossProfit), Number(pnlReport.grossMarginPercent)],
        ['25/26', 'Chi phí hoạt động (Chi phí quản lý & bán hàng theo HĐ chi phí)', Number(pnlReport.operatingExpenses), pctOfNetRev(pnlReport.operatingExpenses)],
        ['30', 'Lợi nhuận thuần từ hoạt động kinh doanh / Trước thuế (30 = 20 - 25/26)', Number(pnlReport.profitBeforeTax), pctOfNetRev(pnlReport.profitBeforeTax)],
        ['51', `Chi phí thuế TNDN hiện hành ước tính (${pnlReport.citRatePercent}%)`, Number(pnlReport.estimatedCit), pctOfNetRev(pnlReport.estimatedCit)],
        ['60', 'Lợi nhuận sau thuế thu nhập doanh nghiệp (60 = 30 - 51)', Number(pnlReport.netProfit), Number(pnlReport.netMarginPercent)],
        ['', '', '', ''],
        ['Ghi chú', `Giá trị hàng hóa mua nhập kho trong kỳ (${pnlReport.purchaseInventoryInvoiceCount} HĐ — chưa tính vào chi phí, kết chuyển giá vốn khi bán)`, Number(pnlReport.goodsPurchasedInPeriod), ''],
        ['Ghi chú', `Thuế GTGT đầu vào của nhóm hóa đơn chi phí (${pnlReport.purchaseExpenseInvoiceCount} HĐ)`, Number(pnlReport.operatingExpenseVat), ''],
      ];

      if (pnlReport.monthlyBreakdown.length > 0) {
        statementRows.push(['', '', '', '']);
        statementRows.push(['THÁNG', 'DIỄN BIẾN LỢI NHUẬN THEO THÁNG (Doanh thu thuần | Giá vốn | Chi phí | Lãi sau thuế)', 'Lợi nhuận sau thuế (VND)', 'Chi phí hoạt động (VND)']);
        for (const m of pnlReport.monthlyBreakdown) {
          statementRows.push([
            m.label,
            `DT thuần: ${formatVND(m.netRevenue)} | Giá vốn: ${formatVND(m.cogs)} | Lãi gộp: ${formatVND(m.grossProfit)} | Thuế TNDN: ${formatVND(m.estimatedCit)}`,
            Number(m.netProfit),
            Number(m.operatingExpenses),
          ]);
        }
      }

      exportTableToExcel({
        fileName: `BaoCao_KQKD_${fromDate}_${toDate}.xlsx`,
        sheetName: 'KQKD_B02DNN',
        title: `BÁO CÁO KẾT QUẢ HOẠT ĐỘNG KINH DOANH (MẪU B02-DNN) — ${companyTitle}`,
        subtitle: `${sub} | ${sourceText} | Thuế suất TNDN: ${pnlReport.citRatePercent}%`,
        headers: ['Mã số', 'Chỉ tiêu', 'Số tiền kỳ này (VND)', 'Tỷ trọng / Doanh thu (%)'],
        rows: statementRows,
      });
    }

    notify('Đã xuất báo cáo ra file Excel (.xlsx).');
  };

  return (
    <div className="space-y-3.5">
      {/* Unified Report Tabs + Period Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3.5">
        <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
          <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg flex-wrap self-start">
            {(
              [
                ['pnl', 'KQKD & Lợi nhuận'],
                ['nxt', 'Tổng hợp NXT'],
                ['stockcard', 'Thẻ kho'],
                ['margin', 'Lãi gộp'],
                ['partners', 'Mua / Bán đối tác'],
                ['aged', 'Tồn lâu & Tồn tối thiểu'],
                ['vat', 'Thuế GTGT (Tháng/Quý)'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  tab === id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 whitespace-nowrap self-start xl:self-auto"
          >
            <Download className="w-3.5 h-3.5" />
            Xuất Excel (.xlsx)
          </button>
        </div>

        {/* Period controls (hidden on VAT tab which has dedicated Monthly/Quarterly filing toolbar) */}
        {tab !== 'vat' && (
          <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-md">
                {(
                  [
                    ['MONTH', 'Tháng'],
                    ['QUARTER', 'Quý'],
                    ['YEAR', 'Năm'],
                    ['CUSTOM', 'Tùy chọn'],
                  ] as const
                ).map(([m, lbl]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setPeriodMode(m)}
                    className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
                      periodMode === m ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              {periodMode === 'MONTH' && (
                <input
                  type="month"
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="text-xs num border border-slate-300 rounded-md px-2.5 py-1.5 bg-white"
                />
              )}

              {periodMode === 'QUARTER' && (
                <div className="flex items-center gap-2">
                  <select
                    value={selectedQuarter}
                    onChange={(e) => setSelectedQuarter(Number(e.target.value))}
                    className="text-xs border border-slate-300 rounded-md px-2.5 py-1.5 bg-white"
                  >
                    <option value={1}>Quý 1</option>
                    <option value={2}>Quý 2</option>
                    <option value={3}>Quý 3</option>
                    <option value={4}>Quý 4</option>
                  </select>
                  <input
                    type="number"
                    value={selectedYear}
                    onChange={(e) => setSelectedYear(Number(e.target.value))}
                    className="w-20 text-xs num border border-slate-300 rounded-md px-2.5 py-1.5 bg-white"
                  />
                </div>
              )}

              {periodMode === 'YEAR' && (
                <input
                  type="number"
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(Number(e.target.value))}
                  className="w-24 text-xs num border border-slate-300 rounded-md px-2.5 py-1.5 bg-white"
                />
              )}

              {periodMode === 'CUSTOM' && (
                <div className="flex items-center gap-2 text-xs">
                  <input
                    type="date"
                    value={customFrom}
                    onChange={(e) => setCustomFrom(e.target.value)}
                    className="text-xs num border border-slate-300 rounded-md px-2.5 py-1.5 bg-white"
                  />
                  <span className="text-slate-400">đến</span>
                  <input
                    type="date"
                    value={customTo}
                    onChange={(e) => setCustomTo(e.target.value)}
                    className="text-xs num border border-slate-300 rounded-md px-2.5 py-1.5 bg-white"
                  />
                </div>
              )}

              <span className="text-xs text-slate-500">
                Kỳ: <strong className="text-slate-700">{periodCaption}</strong>
              </span>
            </div>

            {tab !== 'stockcard' && (
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Lọc nhanh theo mã, tên, đối tác..."
                  className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white w-60 focus:outline-none focus:border-blue-600"
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* REPORT 0: KQKD & Lợi nhuận (Báo cáo Kết quả Hoạt động Kinh doanh - Mẫu B02-DNN) */}
      {tab === 'pnl' && pnlReport && (
        <div className="space-y-3.5">
          {/* Source & CIT Rate Control Bar */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs font-medium text-slate-600 whitespace-nowrap">Nguồn số liệu:</span>
              <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-md">
                <button
                  type="button"
                  onClick={() => {
                    setPnlSource('LEDGER');
                    setPnlSourceTouched(true);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                    pnlSource === 'LEDGER'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Chứng từ đã ghi sổ ({dataset.invoices.length} HĐ)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPnlSource('GDT_PREVIEW');
                    setPnlSourceTouched(true);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                    pnlSource === 'GDT_PREVIEW'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Tạm tính từ HĐ Thuế GDT ({validTaxInvoiceCount} HĐ)
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-slate-600 font-medium whitespace-nowrap">Thuế suất TNDN:</span>
              <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-md">
                {(['20', '17', '15', '0'] as const).map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => setCitRateInput(rate)}
                    className={`px-2 py-1 text-xs num font-medium rounded whitespace-nowrap ${
                      citRateInput === rate ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    {rate}%
                  </button>
                ))}
              </div>
              <input
                type="text"
                aria-label="Thuế suất TNDN tùy chỉnh"
                value={citRateInput}
                onChange={(e) => setCitRateInput(e.target.value)}
                className="w-14 text-xs num text-right border border-slate-300 rounded-md px-2 py-1 bg-white"
              />
              <span className="text-slate-500">%</span>
            </div>
          </div>

          {pnlReport.unlinkedSalesLineCount > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  Có <strong className="num">{pnlReport.unlinkedSalesLineCount}</strong> dòng hàng hóa bán ra trong kỳ
                  chưa liên kết phiếu nhập kho để tính Giá vốn [11]. Hãy đẩy hóa đơn mua/bán hàng hóa vào kho để giá vốn
                  và lợi nhuận chính xác tuyệt đối.
                </span>
              </div>
              <button
                type="button"
                onClick={() => navigate({ view: 'tax-invoices' })}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-amber-900 bg-white border border-amber-300 rounded hover:bg-amber-100 whitespace-nowrap"
              >
                Mở Hóa đơn thuế (GDT)
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* 4-Column Flat Executive KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs font-medium text-slate-500">Doanh thu thuần [10] · {periodCaption}</div>
              <div className="mt-2 text-2xl font-semibold text-slate-900 num">
                {formatVND(pnlReport.netRevenue)}
                <span className="text-xs font-normal text-slate-400 ml-1">đ</span>
              </div>
              <div className="mt-2 text-xs text-slate-500 flex items-center gap-1.5 flex-wrap">
                <span className="num text-slate-700 font-medium">{pnlReport.saleInvoiceCount}</span>
                <span>HĐ bán ra</span>
                <span aria-hidden="true">·</span>
                <span>Giảm trừ:</span>
                <span className="num text-slate-700">{formatVND(pnlReport.revenueDeductions)}</span>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs font-medium text-slate-500">Lợi nhuận gộp [20]</div>
              <div
                className={`mt-2 text-2xl font-semibold num ${
                  D(pnlReport.grossProfit).isNegative() ? 'text-red-600' : 'text-slate-900'
                }`}
              >
                {formatVND(pnlReport.grossProfit)}
                <span className="text-xs font-normal text-slate-400 ml-1">đ</span>
              </div>
              <div className="mt-2 text-xs text-slate-500 flex items-center gap-1.5 flex-wrap">
                <span>Giá vốn [11]:</span>
                <span className="num text-slate-800">{formatVND(pnlReport.cogs)}</span>
                <span aria-hidden="true">·</span>
                <span>Biên gộp:</span>
                <span className="num font-medium text-slate-800">{formatPercent(pnlReport.grossMarginPercent)}</span>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="text-xs font-medium text-slate-500">Chi phí hoạt động [25/26]</div>
              <div className="mt-2 text-2xl font-semibold text-amber-800 num">
                {formatVND(pnlReport.operatingExpenses)}
                <span className="text-xs font-normal text-slate-400 ml-1">đ</span>
              </div>
              <div className="mt-2 text-xs text-slate-500 flex items-center gap-1.5 flex-wrap">
                <span className="num text-slate-700 font-medium">{pnlReport.purchaseExpenseInvoiceCount}</span>
                <span>HĐ chi phí</span>
                <span aria-hidden="true">·</span>
                <span>VAT đầu vào:</span>
                <span className="num text-slate-700">{formatVND(pnlReport.operatingExpenseVat)}</span>
              </div>
            </div>

            <div
              className={`border rounded-lg p-4 ${
                D(pnlReport.netProfit).isNegative()
                  ? 'bg-red-50/60 border-red-200'
                  : D(pnlReport.netProfit).isPositive()
                  ? 'bg-emerald-50/60 border-emerald-200'
                  : 'bg-white border-slate-200'
              }`}
            >
              <div className="text-xs font-medium text-slate-600">Lợi nhuận sau thuế [60]</div>
              <div
                className={`mt-2 text-2xl font-bold num ${
                  D(pnlReport.netProfit).isNegative()
                    ? 'text-red-700'
                    : D(pnlReport.netProfit).isPositive()
                    ? 'text-emerald-700'
                    : 'text-slate-900'
                }`}
              >
                {formatVND(pnlReport.netProfit)}
                <span className="text-xs font-normal text-slate-500 ml-1">đ</span>
              </div>
              <div className="mt-2 text-xs text-slate-600 flex items-center gap-1.5 flex-wrap">
                <span>Thuế TNDN ({pnlReport.citRatePercent}%):</span>
                <span className="num font-medium text-slate-800">{formatVND(pnlReport.estimatedCit)}</span>
                <span aria-hidden="true">·</span>
                <span>Biên ròng:</span>
                <span className="num font-semibold text-slate-900">{formatPercent(pnlReport.netMarginPercent)}</span>
              </div>
            </div>
          </div>

          {/* Primary Table: Standard Vietnamese Income Statement (Mẫu B02-DNN) */}
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Báo cáo Kết quả Hoạt động Kinh doanh (Mẫu B02-DNN)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Kỳ {periodCaption} ({formatDisplayDate(fromDate)} – {formatDisplayDate(toDate)}) ·{' '}
                  {pnlReport.source === 'LEDGER'
                    ? 'Số liệu chính thức từ sổ chứng từ đã ghi sổ'
                    : 'Số liệu tạm tính trực tiếp từ Hóa đơn thuế (GDT)'}
                </p>
              </div>
              <span className="text-xs text-slate-500">Đơn vị tính: VND</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="text-center font-medium px-4 py-2.5 w-20 whitespace-nowrap">Mã số</th>
                    <th className="text-left font-medium px-4 py-2.5">Chỉ tiêu</th>
                    <th className="text-right font-medium px-4 py-2.5 w-48 whitespace-nowrap">
                      Số tiền kỳ này (VND)
                    </th>
                    <th className="text-right font-medium px-4 py-2.5 w-36 whitespace-nowrap">
                      % Doanh thu thuần
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(() => {
                    const netRevPos = D(pnlReport.netRevenue).isPositive();
                    const pct = (v: string) =>
                      netRevPos ? formatPercent(mul(div(v, pnlReport.netRevenue), 100)) : '—';
                    return (
                      <>
                        <tr className="hover:bg-slate-50/70">
                          <td className="px-4 py-2.5 text-center num font-medium text-slate-600">01</td>
                          <td className="px-4 py-2.5 font-medium text-slate-900">
                            Doanh thu bán hàng và cung cấp dịch vụ
                          </td>
                          <td className="px-4 py-2.5 text-right num font-medium text-slate-900">
                            {formatVND(pnlReport.grossRevenue)}
                          </td>
                          <td className="px-4 py-2.5 text-right num text-slate-600">{pct(pnlReport.grossRevenue)}</td>
                        </tr>
                        <tr className="bg-slate-50/30 text-slate-600">
                          <td className="px-4 py-2 text-center num text-[11px] text-slate-400">01a</td>
                          <td className="px-4 py-2 pl-8">Trong đó: Doanh thu bán hàng hóa</td>
                          <td className="px-4 py-2 text-right num">{formatVND(pnlReport.goodsRevenue)}</td>
                          <td className="px-4 py-2 text-right num text-slate-500">{pct(pnlReport.goodsRevenue)}</td>
                        </tr>
                        <tr className="bg-slate-50/30 text-slate-600">
                          <td className="px-4 py-2 text-center num text-[11px] text-slate-400">01b</td>
                          <td className="px-4 py-2 pl-8">Trong đó: Doanh thu cung cấp dịch vụ</td>
                          <td className="px-4 py-2 text-right num">{formatVND(pnlReport.serviceRevenue)}</td>
                          <td className="px-4 py-2 text-right num text-slate-500">{pct(pnlReport.serviceRevenue)}</td>
                        </tr>
                        <tr className="hover:bg-slate-50/70">
                          <td className="px-4 py-2.5 text-center num font-medium text-slate-600">02</td>
                          <td className="px-4 py-2.5 text-slate-700">
                            Các khoản giảm trừ doanh thu (Chiết khấu thương mại)
                          </td>
                          <td className="px-4 py-2.5 text-right num text-slate-700">
                            {formatVND(pnlReport.revenueDeductions)}
                          </td>
                          <td className="px-4 py-2.5 text-right num text-slate-500">
                            {pct(pnlReport.revenueDeductions)}
                          </td>
                        </tr>
                        <tr className="bg-slate-50/80 font-semibold text-slate-900">
                          <td className="px-4 py-2.5 text-center num">10</td>
                          <td className="px-4 py-2.5">
                            Doanh thu thuần về bán hàng và cung cấp dịch vụ (10 = 01 - 02)
                          </td>
                          <td className="px-4 py-2.5 text-right num">{formatVND(pnlReport.netRevenue)}</td>
                          <td className="px-4 py-2.5 text-right num">{netRevPos ? '100,00%' : '—'}</td>
                        </tr>
                        <tr className="hover:bg-slate-50/70">
                          <td className="px-4 py-2.5 text-center num font-medium text-slate-600">11</td>
                          <td className="px-4 py-2.5 text-slate-800">
                            Giá vốn hàng bán (theo phương pháp{' '}
                            {dataset.company.costingMethod === 'FIFO'
                              ? 'FIFO'
                              : dataset.company.costingMethod === 'WEIGHTED_MOVING'
                              ? 'Bình quân di động'
                              : 'Bình quân cuối tháng'}
                            )
                          </td>
                          <td className="px-4 py-2.5 text-right num text-slate-800">{formatVND(pnlReport.cogs)}</td>
                          <td className="px-4 py-2.5 text-right num text-slate-600">{pct(pnlReport.cogs)}</td>
                        </tr>
                        <tr className="bg-blue-50/40 font-semibold text-slate-900">
                          <td className="px-4 py-2.5 text-center num text-blue-800">20</td>
                          <td className="px-4 py-2.5">
                            Lợi nhuận gộp về bán hàng và cung cấp dịch vụ (20 = 10 - 11)
                          </td>
                          <td
                            className={`px-4 py-2.5 text-right num ${
                              D(pnlReport.grossProfit).isNegative() ? 'text-red-700' : 'text-blue-950'
                            }`}
                          >
                            {formatVND(pnlReport.grossProfit)}
                          </td>
                          <td className="px-4 py-2.5 text-right num text-blue-900">
                            {formatPercent(pnlReport.grossMarginPercent)}
                          </td>
                        </tr>
                        <tr className="hover:bg-slate-50/70">
                          <td className="px-4 py-2.5 text-center num font-medium text-slate-600">25/26</td>
                          <td className="px-4 py-2.5 text-slate-800">
                            Chi phí hoạt động (Hóa đơn chi phí &amp; dịch vụ mua vào ·{' '}
                            <span className="num">{pnlReport.purchaseExpenseInvoiceCount}</span> HĐ)
                          </td>
                          <td className="px-4 py-2.5 text-right num font-medium text-amber-800">
                            {formatVND(pnlReport.operatingExpenses)}
                          </td>
                          <td className="px-4 py-2.5 text-right num text-slate-600">
                            {pct(pnlReport.operatingExpenses)}
                          </td>
                        </tr>
                        <tr className="bg-slate-50/80 font-semibold text-slate-900">
                          <td className="px-4 py-2.5 text-center num">30</td>
                          <td className="px-4 py-2.5">
                            Lợi nhuận thuần từ hoạt động kinh doanh / Trước thuế (30 = 20 - 25/26)
                          </td>
                          <td
                            className={`px-4 py-2.5 text-right num ${
                              D(pnlReport.profitBeforeTax).isNegative() ? 'text-red-700' : 'text-slate-900'
                            }`}
                          >
                            {formatVND(pnlReport.profitBeforeTax)}
                          </td>
                          <td className="px-4 py-2.5 text-right num">{pct(pnlReport.profitBeforeTax)}</td>
                        </tr>
                        <tr className="hover:bg-slate-50/70">
                          <td className="px-4 py-2.5 text-center num font-medium text-slate-600">51</td>
                          <td className="px-4 py-2.5 text-slate-700">
                            Chi phí thuế thu nhập doanh nghiệp ước tính ({pnlReport.citRatePercent}% trên lãi trước thuế)
                          </td>
                          <td className="px-4 py-2.5 text-right num text-slate-700">
                            {formatVND(pnlReport.estimatedCit)}
                          </td>
                          <td className="px-4 py-2.5 text-right num text-slate-500">{pct(pnlReport.estimatedCit)}</td>
                        </tr>
                        <tr
                          className={`font-bold border-t-2 border-slate-200 ${
                            D(pnlReport.netProfit).isNegative()
                              ? 'bg-red-50/50 text-red-800'
                              : 'bg-emerald-50/50 text-emerald-900'
                          }`}
                        >
                          <td className="px-4 py-3 text-center num">60</td>
                          <td className="px-4 py-3 text-sm">
                            Lợi nhuận sau thuế thu nhập doanh nghiệp (60 = 30 - 51)
                          </td>
                          <td className="px-4 py-3 text-right num text-sm">{formatVND(pnlReport.netProfit)}</td>
                          <td className="px-4 py-3 text-right num">{formatPercent(pnlReport.netMarginPercent)}</td>
                        </tr>
                      </>
                    );
                  })()}
                </tbody>
              </table>
            </div>

            <div className="px-5 py-3 border-t border-slate-100 bg-slate-50/50 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
              <span>
                Hàng hóa mua nhập kho trong kỳ ({pnlReport.purchaseInventoryInvoiceCount} HĐ):{' '}
                <strong className="num text-slate-900">{formatVND(pnlReport.goodsPurchasedInPeriod)} đ</strong> — ghi
                tăng Tồn kho, chỉ kết chuyển sang Giá vốn [11] khi xuất bán.
              </span>
              <span className="text-slate-500">
                Thuế GTGT: {dataset.company.vatMethod === 'DIRECT' ? 'Trực tiếp (gộp VAT vào chi phí)' : 'Khấu trừ (giá chưa thuế)'}
              </span>
            </div>
          </section>

          {/* Secondary Breakdown Card: Monthly Trend | Auditable Expense Lines | Expenses by Supplier */}
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-md flex-wrap">
                <button
                  type="button"
                  onClick={() => setPnlSubTab('monthly')}
                  className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap ${
                    pnlSubTab === 'monthly' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Diễn biến theo tháng ({pnlReport.monthlyBreakdown.length})
                </button>
                <button
                  type="button"
                  onClick={() => setPnlSubTab('expenses')}
                  className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap ${
                    pnlSubTab === 'expenses' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Chi tiết chứng từ chi phí ({filteredPnlExpenses.length})
                </button>
                <button
                  type="button"
                  onClick={() => setPnlSubTab('partners')}
                  className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap ${
                    pnlSubTab === 'partners' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Chi phí theo nhà cung cấp ({filteredPnlExpensePartners.length})
                </button>
              </div>
              <span className="text-xs text-slate-500">Đối chiếu từng chứng từ hình thành kết quả kinh doanh</span>
            </div>

            {pnlSubTab === 'monthly' && (
              pnlReport.monthlyBreakdown.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  Chưa có phát sinh doanh thu hoặc chi phí trong kỳ {periodCaption}.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="text-left font-medium px-4 py-2.5 whitespace-nowrap">Tháng</th>
                        <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">HĐ Bán / CP</th>
                        <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Doanh thu thuần</th>
                        <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Giá vốn</th>
                        <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Lợi nhuận gộp</th>
                        <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Chi phí hoạt động</th>
                        <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Lãi trước thuế</th>
                        <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Thuế TNDN</th>
                        <th className="text-right font-semibold px-4 py-2.5 whitespace-nowrap">Lãi sau thuế</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {pnlReport.monthlyBreakdown.map((m) => (
                        <tr key={m.periodKey} className="hover:bg-slate-50/70">
                          <td className="px-4 py-2.5 font-semibold num text-slate-900 whitespace-nowrap">{m.label}</td>
                          <td className="px-3 py-2.5 text-right num text-slate-500 whitespace-nowrap">
                            {m.saleInvoiceCount} / {m.expenseInvoiceCount}
                          </td>
                          <td className="px-3 py-2.5 text-right num font-medium text-slate-900">
                            {formatVND(m.netRevenue)}
                          </td>
                          <td className="px-3 py-2.5 text-right num text-slate-700">{formatVND(m.cogs)}</td>
                          <td className="px-3 py-2.5 text-right num font-medium text-slate-900">
                            {formatVND(m.grossProfit)}
                          </td>
                          <td className="px-3 py-2.5 text-right num text-amber-800">
                            {formatVND(m.operatingExpenses)}
                          </td>
                          <td className="px-3 py-2.5 text-right num text-slate-800">
                            {formatVND(m.profitBeforeTax)}
                          </td>
                          <td className="px-3 py-2.5 text-right num text-slate-600">{formatVND(m.estimatedCit)}</td>
                          <td
                            className={`px-4 py-2.5 text-right num font-semibold ${
                              D(m.netProfit).isNegative() ? 'text-red-600' : 'text-emerald-700'
                            }`}
                          >
                            {formatVND(m.netProfit)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}

            {pnlSubTab === 'expenses' && (
              filteredPnlExpenses.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  Không có dòng chi phí hoạt động nào trong kỳ {periodCaption}.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="text-left font-medium px-4 py-2.5 whitespace-nowrap">Ngày HĐ</th>
                        <th className="text-left font-medium px-3 py-2.5 whitespace-nowrap">Số hóa đơn</th>
                        <th className="text-left font-medium px-3 py-2.5">Nhà cung cấp</th>
                        <th className="text-left font-medium px-3 py-2.5">Nội dung chi phí</th>
                        <th className="text-left font-medium px-3 py-2.5 whitespace-nowrap">Nhóm</th>
                        <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Chi phí tính KQKD</th>
                        <th className="text-right font-medium px-4 py-2.5 whitespace-nowrap">Thuế GTGT</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredPnlExpenses.map((e) => (
                        <tr key={e.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-2.5 num text-slate-700 whitespace-nowrap">
                            {formatDisplayDate(e.date)}
                          </td>
                          <td className="px-3 py-2.5 num font-medium text-slate-900 whitespace-nowrap">
                            {e.serialNo ? `${e.serialNo}-${e.invoiceNo}` : e.invoiceNo}
                          </td>
                          <td className="px-3 py-2.5 max-w-[220px]">
                            <div className="font-medium text-slate-900 truncate" title={e.partnerName}>
                              {e.partnerName}
                            </div>
                            <div className="text-[11px] text-slate-500 num">{e.partnerMst}</div>
                          </td>
                          <td className="px-3 py-2.5 text-slate-800 max-w-[280px]">{e.itemName}</td>
                          <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                            {e.lineType === 'SERVICE' ? 'Dịch vụ' : 'Chi phí'}
                          </td>
                          <td className="px-3 py-2.5 text-right num font-medium text-amber-800 whitespace-nowrap">
                            {formatVND(e.amount)}
                          </td>
                          <td className="px-4 py-2.5 text-right num text-slate-600 whitespace-nowrap">
                            {formatVND(e.taxAmount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}

            {pnlSubTab === 'partners' && (
              filteredPnlExpensePartners.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  Chưa có nhà cung cấp chi phí trong kỳ {periodCaption}.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="text-left font-medium px-4 py-2.5 whitespace-nowrap">MST</th>
                        <th className="text-left font-medium px-4 py-2.5">Nhà cung cấp chi phí</th>
                        <th className="text-right font-medium px-4 py-2.5 whitespace-nowrap">Số HĐ</th>
                        <th className="text-right font-medium px-4 py-2.5 whitespace-nowrap">Số dòng</th>
                        <th className="text-right font-medium px-4 py-2.5 whitespace-nowrap">Tổng chi phí</th>
                        <th className="text-right font-medium px-4 py-2.5 whitespace-nowrap">Thuế GTGT</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredPnlExpensePartners.map((p, idx) => (
                        <tr key={`${p.partnerMst}_${idx}`} className="hover:bg-slate-50/70">
                          <td className="px-4 py-2.5 num text-slate-700 whitespace-nowrap">{p.partnerMst}</td>
                          <td className="px-4 py-2.5 font-medium text-slate-900">{p.partnerName}</td>
                          <td className="px-4 py-2.5 text-right num text-slate-700">{p.invoiceCount}</td>
                          <td className="px-4 py-2.5 text-right num text-slate-600">{p.lineCount}</td>
                          <td className="px-4 py-2.5 text-right num font-semibold text-amber-800">
                            {formatVND(p.expenseAmount)}
                          </td>
                          <td className="px-4 py-2.5 text-right num text-slate-600">{formatVND(p.taxAmount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}
          </section>
        </div>
      )}

      {/* REPORT 1: NXT */}
      {tab === 'nxt' && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          {nxtRows.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              Không có phát sinh hoặc số dư tồn kho trong kỳ {periodCaption}.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="text-left font-medium px-3 py-2.5">Mã hàng</th>
                    <th className="text-left font-medium px-3 py-2.5 min-w-[200px]">Tên hàng hóa</th>
                    <th className="text-left font-medium px-3 py-2.5">ĐVT</th>
                    <th className="text-right font-medium px-3 py-2.5">SL Đầu</th>
                    <th className="text-right font-medium px-3 py-2.5">GT Đầu kỳ</th>
                    <th className="text-right font-medium px-3 py-2.5">SL Nhập</th>
                    <th className="text-right font-medium px-3 py-2.5">GT Nhập</th>
                    <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">SL Xuất</th>
                    <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Giá vốn xuất</th>
                    <th className="text-right font-semibold px-3 py-2.5 whitespace-nowrap bg-blue-50/80 text-blue-950 border-l border-blue-200/80">
                      SL Cuối
                    </th>
                    <th className="text-right font-semibold px-3 py-2.5 whitespace-nowrap bg-blue-50/80 text-blue-950">
                      Đơn giá vốn
                    </th>
                    <th className="text-right font-semibold px-3 py-2.5 whitespace-nowrap bg-blue-50/80 text-blue-950">
                      GT Cuối kỳ
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {nxtRows.map((r) => (
                    <tr
                      key={r.productId}
                      onClick={() => {
                        setSelectedProductId(r.productId);
                        setTab('stockcard');
                      }}
                      className="hover:bg-slate-50/80 cursor-pointer"
                      title="Nhấn để xem Thẻ kho chi tiết"
                    >
                      <td className="px-3 py-2.5 num font-medium text-blue-700 whitespace-nowrap">
                        {r.productCode}
                      </td>
                      <td className="px-3 py-2.5 font-medium text-slate-900">{r.productName}</td>
                      <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{r.baseUnit}</td>
                      <td className="px-3 py-2.5 text-right num text-slate-600">{formatQty(r.openQty)}</td>
                      <td className="px-3 py-2.5 text-right num text-slate-700">{formatVND(r.openValue)}</td>
                      <td className="px-3 py-2.5 text-right num text-blue-700">{formatQty(r.inQty)}</td>
                      <td className="px-3 py-2.5 text-right num text-slate-800">{formatVND(r.inValue)}</td>
                      <td className="px-3 py-2.5 text-right num text-amber-700">{formatQty(r.outQty)}</td>
                      <td className="px-3 py-2.5 text-right num text-slate-800">{formatVND(r.outValue)}</td>
                      <td
                        className={`px-3 py-2.5 text-right num font-semibold bg-blue-50/40 border-l border-blue-200/70 ${
                          D(r.closeQty).isNegative() ? 'text-red-600' : 'text-blue-950'
                        }`}
                      >
                        {formatQty(r.closeQty)}
                      </td>
                      <td className="px-3 py-2.5 text-right num font-medium text-blue-950 bg-blue-50/40 whitespace-nowrap">
                        {formatVND(r.unitCost)}
                      </td>
                      <td className="px-3 py-2.5 text-right num font-semibold text-blue-950 bg-blue-50/40">
                        {formatVND(r.closeValue)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-slate-50 border-t border-slate-200 font-semibold text-slate-900">
                  <tr>
                    <td colSpan={4} className="px-3 py-2.5 text-right">
                      Tổng cộng ({nxtRows.length} mã hàng)
                    </td>
                    <td className="px-3 py-2.5 text-right num">{formatVND(nxtTotals.openVal)}</td>
                    <td />
                    <td className="px-3 py-2.5 text-right num">{formatVND(nxtTotals.inVal)}</td>
                    <td />
                    <td className="px-3 py-2.5 text-right num">{formatVND(nxtTotals.outVal)}</td>
                    <td className="bg-blue-100/60 border-l border-blue-200/80" />
                    <td className="bg-blue-100/60" />
                    <td className="px-3 py-2.5 text-right num bg-blue-100/60 text-blue-950">
                      {formatVND(nxtTotals.closeVal)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </section>
      )}

      {/* REPORT 2: Stock Card */}
      {tab === 'stockcard' && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 flex-1">
              <label className="text-xs font-medium text-slate-700 whitespace-nowrap">Chọn mặt hàng:</label>
              <select
                value={activeStockCardProductId}
                onChange={(e) => setSelectedProductId(e.target.value)}
                className="flex-1 max-w-md text-xs border border-slate-300 rounded-md px-3 py-1.5 bg-white"
              >
                {dataset.products.length === 0 ? (
                  <option value="">-- Chưa có mặt hàng --</option>
                ) : (
                  dataset.products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.name} ({p.baseUnit})
                    </option>
                  ))
                )}
              </select>
            </div>
            {activeProduct && (
              <div className="text-xs text-slate-500">
                ĐVT chuẩn: <strong className="text-slate-900">{activeProduct.baseUnit}</strong>
              </div>
            )}
          </div>

          {!activeProduct ? (
            <div className="p-10 text-center text-xs text-slate-500">Chưa có mặt hàng để xem thẻ kho.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="text-left font-medium px-3 py-2.5">Ngày</th>
                    <th className="text-left font-medium px-3 py-2.5">Chứng từ</th>
                    <th className="text-left font-medium px-3 py-2.5">Đối tác / {dataset.company.referenceLabel}</th>
                    <th className="text-right font-medium px-3 py-2.5">SL Nhập</th>
                    <th className="text-right font-medium px-3 py-2.5">GT Nhập</th>
                    <th className="text-right font-medium px-3 py-2.5">SL Xuất</th>
                    <th className="text-right font-medium px-3 py-2.5">GT Xuất</th>
                    <th className="text-right font-medium px-3 py-2.5">Đơn giá</th>
                    <th className="text-right font-medium px-3 py-2.5">Tồn SL</th>
                    <th className="text-right font-medium px-3 py-2.5">Tồn GT</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  <tr className="bg-slate-50/70 font-medium text-slate-700">
                    <td className="px-3 py-2 num">{formatDisplayDate(fromDate)}</td>
                    <td className="px-3 py-2" colSpan={7}>
                      Số dư tồn đầu kỳ ({periodCaption})
                    </td>
                    <td className="px-3 py-2 text-right num">{formatQty(stockCardData.openQty)}</td>
                    <td className="px-3 py-2 text-right num">{formatVND(stockCardData.openValue)}</td>
                  </tr>
                  {stockCardData.entries.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-4 py-6 text-center text-slate-500">
                        Không có phát sinh nhập/xuất trong kỳ này.
                      </td>
                    </tr>
                  ) : (
                    stockCardData.entries.map((e) => (
                      <tr
                        key={e.id}
                        className={D(e.runningQty).isNegative() ? 'bg-red-50/50' : 'hover:bg-slate-50/70'}
                      >
                        <td className="px-3 py-2 num whitespace-nowrap">{formatDisplayDate(e.date)}</td>
                        <td className="px-3 py-2 num font-medium text-slate-900 whitespace-nowrap">
                          {e.voucherLabel}
                        </td>
                        <td className="px-3 py-2">
                          <div className="text-slate-800 truncate max-w-[220px]">{e.partnerName || e.note || '—'}</div>
                          {e.referenceTag && (
                            <div className="num text-[11px] text-slate-500">
                              {dataset.company.referenceLabel}: {e.referenceTag}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right num text-blue-700">
                          {e.inQty !== '0' ? formatQty(e.inQty) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right num text-slate-700">
                          {e.inQty !== '0' ? formatVND(e.inValue) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right num text-amber-700">
                          {e.outQty !== '0' ? formatQty(e.outQty) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right num text-slate-700">
                          {e.outQty !== '0' ? formatVND(e.outValue) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right num text-slate-600">{formatVND(e.unitCost)}</td>
                        <td
                          className={`px-3 py-2 text-right num font-semibold ${
                            D(e.runningQty).isNegative() ? 'text-red-600' : 'text-slate-900'
                          }`}
                        >
                          {formatQty(e.runningQty)}
                        </td>
                        <td className="px-3 py-2 text-right num font-semibold text-slate-900">
                          {formatVND(e.runningValue)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* REPORT 3: Gross Margin */}
      {tab === 'margin' && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between gap-3">
            <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-md">
              {(
                [
                  ['PRODUCT', 'Theo Mặt hàng'],
                  ['CUSTOMER', 'Theo Khách hàng'],
                  ['INVOICE', 'Theo Hóa đơn'],
                ] as const
              ).map(([g, lbl]) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setMarginGroupBy(g)}
                  className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap ${
                    marginGroupBy === g ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <div className="text-xs text-slate-500">
              Doanh thu thuần đã trừ chiết khấu bán ra · Giá vốn theo phương pháp đang chọn
            </div>
          </div>

          {marginRows.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              Chưa có hóa đơn bán ra trong kỳ {periodCaption}.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="text-left font-medium px-4 py-2.5">
                      {marginGroupBy === 'INVOICE'
                        ? 'Số hóa đơn'
                        : marginGroupBy === 'CUSTOMER'
                        ? 'MST'
                        : 'Mã'}
                    </th>
                    <th className="text-left font-medium px-4 py-2.5">
                      {marginGroupBy === 'PRODUCT'
                        ? 'Mặt hàng / Dịch vụ'
                        : marginGroupBy === 'CUSTOMER'
                        ? 'Khách hàng'
                        : 'Khách hàng'}
                    </th>
                    <th className="text-left font-medium px-4 py-2.5">
                      {marginGroupBy === 'INVOICE' ? 'Ngày HĐ' : 'ĐVT / Ghi chú'}
                    </th>
                    <th className="text-right font-medium px-4 py-2.5">Số lượng</th>
                    <th className="text-right font-medium px-4 py-2.5">Doanh thu thuần</th>
                    <th className="text-right font-medium px-4 py-2.5">Giá vốn</th>
                    <th className="text-right font-medium px-4 py-2.5">Lãi gộp</th>
                    <th className="text-right font-medium px-4 py-2.5">Tỷ suất</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {marginRows.map((r) => (
                    <tr key={r.key} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 num font-medium text-slate-900 whitespace-nowrap">
                        {r.code}
                      </td>
                      <td className="px-4 py-2.5 font-medium text-slate-900">{r.label}</td>
                      <td className="px-4 py-2.5 text-slate-500 num whitespace-nowrap">
                        {r.date ? formatDisplayDate(r.date) : r.subLabel || '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right num text-slate-700">{formatQty(r.quantity)}</td>
                      <td className="px-4 py-2.5 text-right num font-medium text-slate-900">
                        {formatVND(r.revenue)}
                      </td>
                      <td className="px-4 py-2.5 text-right num text-slate-700">{formatVND(r.cogs)}</td>
                      <td
                        className={`px-4 py-2.5 text-right num font-semibold ${
                          D(r.grossProfit).isNegative() ? 'text-red-600' : 'text-emerald-700'
                        }`}
                      >
                        {formatVND(r.grossProfit)}
                      </td>
                      <td className="px-4 py-2.5 text-right num text-slate-700">
                        {formatPercent(r.marginPercent)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-slate-50 border-t border-slate-200 font-semibold text-slate-900">
                  <tr>
                    <td colSpan={4} className="px-4 py-2.5 text-right">
                      Tổng cộng ({marginRows.length} mục)
                    </td>
                    <td className="px-4 py-2.5 text-right num">{formatVND(marginTotals.rev)}</td>
                    <td className="px-4 py-2.5 text-right num">{formatVND(marginTotals.cogs)}</td>
                    <td className="px-4 py-2.5 text-right num text-emerald-700">
                      {formatVND(marginTotals.profit)}
                    </td>
                    <td className="px-4 py-2.5 text-right num">{formatPercent(marginTotals.pct)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </section>
      )}

      {/* REPORT 4: Partners (Suppliers / Customers) */}
      {tab === 'partners' && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between gap-3">
            <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-md">
              <button
                type="button"
                onClick={() => setPartnerType('PURCHASE')}
                className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap ${
                  partnerType === 'PURCHASE' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Mua hàng theo Nhà cung cấp
              </button>
              <button
                type="button"
                onClick={() => setPartnerType('SALE')}
                className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap ${
                  partnerType === 'SALE' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Bán hàng theo Khách hàng
              </button>
            </div>
            <span className="text-xs text-slate-500 num">{partnerRows.length} đối tác</span>
          </div>

          {partnerRows.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              Không có phát sinh {partnerType === 'PURCHASE' ? 'mua vào' : 'bán ra'} trong kỳ {periodCaption}.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="text-left font-medium px-4 py-2.5">MST</th>
                    <th className="text-left font-medium px-4 py-2.5">
                      {partnerType === 'PURCHASE' ? 'Nhà cung cấp' : 'Khách hàng'}
                    </th>
                    <th className="text-right font-medium px-4 py-2.5">Số HĐ</th>
                    <th className="text-right font-medium px-4 py-2.5">Tiền hàng chưa thuế</th>
                    <th className="text-right font-medium px-4 py-2.5">Thuế GTGT</th>
                    <th className="text-right font-medium px-4 py-2.5">Tổng thanh toán</th>
                    <th className="text-right font-medium px-4 py-2.5">Ngày gần nhất</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {partnerRows.map((r, idx) => (
                    <tr key={`${r.partnerMst}_${idx}`} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 num text-slate-700 whitespace-nowrap">{r.partnerMst}</td>
                      <td className="px-4 py-2.5 font-medium text-slate-900">{r.partnerName}</td>
                      <td className="px-4 py-2.5 text-right num text-slate-700">{r.invoiceCount}</td>
                      <td className="px-4 py-2.5 text-right num font-medium text-slate-900">
                        {formatVND(r.totalAmount)}
                      </td>
                      <td className="px-4 py-2.5 text-right num text-slate-600">{formatVND(r.totalTax)}</td>
                      <td className="px-4 py-2.5 text-right num font-semibold text-slate-900">
                        {formatVND(r.totalWithTax)}
                      </td>
                      <td className="px-4 py-2.5 text-right num text-slate-600 whitespace-nowrap">
                        {formatDisplayDate(r.lastDate)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-slate-50 border-t border-slate-200 font-semibold text-slate-900">
                  <tr>
                    <td colSpan={2} className="px-4 py-2.5 text-right">
                      Tổng cộng
                    </td>
                    <td className="px-4 py-2.5 text-right num">{partnerTotals.invs}</td>
                    <td className="px-4 py-2.5 text-right num">{formatVND(partnerTotals.amt)}</td>
                    <td className="px-4 py-2.5 text-right num">{formatVND(partnerTotals.tax)}</td>
                    <td className="px-4 py-2.5 text-right num">{formatVND(partnerTotals.total)}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </section>
      )}

      {/* REPORT 5: Aged & Low Stock */}
      {tab === 'aged' && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-md">
              {(
                [
                  ['ALL', 'Tất cả hàng còn tồn / cảnh báo'],
                  ['AGED', `Tồn lâu (>= ${agedDaysThreshold} ngày)`],
                  ['BELOW_MIN', 'Dưới mức tồn tối thiểu'],
                ] as const
              ).map(([m, lbl]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setAgedFilterMode(m)}
                  className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap ${
                    agedFilterMode === m ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 text-xs text-slate-600">
              <span>Ngưỡng tồn lâu:</span>
              <select
                value={agedDaysThreshold}
                onChange={(e) => setAgedDaysThreshold(Number(e.target.value))}
                className="border border-slate-300 rounded px-2 py-1 text-xs num bg-white"
              >
                <option value={15}>15 ngày</option>
                <option value={30}>30 ngày</option>
                <option value={60}>60 ngày</option>
                <option value={90}>90 ngày</option>
                <option value={180}>180 ngày</option>
              </select>
            </div>
          </div>

          {agedRows.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              Không có mặt hàng nào thuộc tiêu chí lọc này (tính đến {formatDisplayDate(toDate)}).
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="text-left font-medium px-4 py-2.5">Mã hàng</th>
                    <th className="text-left font-medium px-4 py-2.5">Tên hàng hóa</th>
                    <th className="text-left font-medium px-4 py-2.5">ĐVT</th>
                    <th className="text-right font-medium px-4 py-2.5">SL Tồn</th>
                    <th className="text-right font-medium px-4 py-2.5">Giá trị tồn</th>
                    <th className="text-right font-medium px-4 py-2.5">Xuất gần nhất</th>
                    <th className="text-right font-medium px-4 py-2.5">Số ngày chưa xuất</th>
                    <th className="text-right font-medium px-4 py-2.5">Tồn tối thiểu</th>
                    <th className="text-left font-medium px-4 py-2.5">Cảnh báo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {agedRows.map((r) => {
                    const isAged = D(r.closeQty).isPositive() && (r.daysSinceLastOut ?? 0) >= agedDaysThreshold;
                    return (
                      <tr key={r.productId} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 num font-medium text-slate-900">{r.productCode}</td>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{r.productName}</td>
                        <td className="px-4 py-2.5 text-slate-600">{r.baseUnit}</td>
                        <td className="px-4 py-2.5 text-right num font-semibold text-slate-900">
                          {formatQty(r.closeQty)}
                        </td>
                        <td className="px-4 py-2.5 text-right num text-slate-800">{formatVND(r.closeValue)}</td>
                        <td className="px-4 py-2.5 text-right num text-slate-600 whitespace-nowrap">
                          {formatDisplayDate(r.lastOutDate)}
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right num font-medium ${
                            isAged ? 'text-amber-700' : 'text-slate-700'
                          }`}
                        >
                          {r.daysSinceLastOut !== null ? `${r.daysSinceLastOut} ngày` : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right num text-slate-600">{formatQty(r.minStock)}</td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          {r.isBelowMin && (
                            <span className="text-red-600 font-medium mr-2">
                              Thiếu {formatQty(r.shortageQty)}
                            </span>
                          )}
                          {isAged && <span className="text-amber-700 font-medium">Tồn lâu</span>}
                          {!r.isBelowMin && !isAged && <span className="text-slate-400">Bình thường</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* REPORT 6: VAT Declaration (Monthly / Quarterly Payable vs Deductible/Refund) */}
      {tab === 'vat' && (
        <div className="space-y-3.5">
          {/* VAT Control Bar */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-md">
                <button
                  type="button"
                  onClick={() => {
                    setVatCycle('MONTHLY');
                    setSelectedVatPeriodKey('');
                    void updateCompany({ ...dataset.company, vatFilingCycle: 'MONTHLY' });
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap ${
                    vatCycle === 'MONTHLY' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Kê khai theo Tháng
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setVatCycle('QUARTERLY');
                    setSelectedVatPeriodKey('');
                    void updateCompany({ ...dataset.company, vatFilingCycle: 'QUARTERLY' });
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap ${
                    vatCycle === 'QUARTERLY' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Kê khai theo Quý
                </button>
              </div>

              <div className="flex items-center gap-2 text-xs">
                <span className="text-slate-600 font-medium">Năm:</span>
                <input
                  type="number"
                  value={vatYear}
                  onChange={(e) => {
                    setVatYear(Number(e.target.value));
                    setSelectedVatPeriodKey('');
                  }}
                  className="w-20 text-xs num border border-slate-300 rounded-md px-2.5 py-1.5 bg-white"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label className="text-slate-600 font-medium whitespace-nowrap">
                Thuế GTGT còn khấu trừ kỳ trước chuyển sang [22]:
              </label>
              <input
                type="text"
                value={vatOpeningInput}
                onChange={(e) => setVatOpeningInput(e.target.value)}
                placeholder="0"
                className="w-36 text-xs num text-right border border-slate-300 rounded-md px-2.5 py-1.5 bg-white"
              />
              <button
                type="button"
                onClick={() => {
                  const res = parseLocaleDecimal(vatOpeningInput);
                  if (!res.valid || D(res.value).isNegative()) {
                    notify('Số thuế khấu trừ chuyển sang phải >= 0.', 'error');
                    return;
                  }
                  void updateCompany({ ...dataset.company, vatOpeningDeductible: res.value });
                }}
                className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
              >
                Lưu số dư [22]
              </button>
            </div>
          </div>

          {dataset.company.vatMethod === 'DIRECT' && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 text-xs text-amber-900">
              Lưu ý: Hồ sơ doanh nghiệp đang chọn phương pháp tính thuế GTGT <strong>Trực tiếp</strong>. Bảng dưới đây
              vẫn tổng hợp thuế GTGT đầu vào/đầu ra theo hóa đơn để đối chiếu; nếu doanh nghiệp kê khai theo phương
              pháp Khấu trừ, hãy điều chỉnh trong mục <strong>Doanh nghiệp & Sao lưu</strong>.
            </div>
          )}

          {/* Active Period VAT Summary Strip */}
          {activeVatRow && (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <div className="text-xs text-slate-500">
                  Thuế GTGT đầu vào [25] · {activeVatRow.label}
                </div>
                <div className="mt-1.5 text-xl font-semibold text-slate-900 num">
                  {formatVND(activeVatRow.inputVat)} đ
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  <span className="num">{activeVatRow.purchaseInvoiceCount}</span> HĐ mua · GT:{' '}
                  <span className="num">{formatVND(activeVatRow.purchaseAmount)} đ</span>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <div className="text-xs text-slate-500">
                  Thuế GTGT đầu ra [35] · {activeVatRow.label}
                </div>
                <div className="mt-1.5 text-xl font-semibold text-slate-900 num">
                  {formatVND(activeVatRow.outputVat)} đ
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  <span className="num">{activeVatRow.saleInvoiceCount}</span> HĐ bán · DT:{' '}
                  <span className="num">{formatVND(activeVatRow.saleAmount)} đ</span>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-4">
                <div className="text-xs text-slate-500">
                  Khấu trừ kỳ trước chuyển sang [22]
                </div>
                <div className="mt-1.5 text-xl font-semibold text-slate-900 num">
                  {formatVND(activeVatRow.priorDeductible)} đ
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  Tổng được khấu trừ:{' '}
                  <span className="num text-slate-700 font-medium">
                    {formatVND(add(activeVatRow.priorDeductible, activeVatRow.inputVat))} đ
                  </span>
                </div>
              </div>

              <div
                className={`border rounded-lg p-4 ${
                  activeVatRow.status === 'PAYABLE'
                    ? 'bg-red-50/60 border-red-200'
                    : activeVatRow.status === 'REFUND_OR_CARRY'
                    ? 'bg-emerald-50/60 border-emerald-200'
                    : 'bg-white border-slate-200'
                }`}
              >
                <div className="text-xs font-medium text-slate-600">
                  {activeVatRow.status === 'PAYABLE'
                    ? 'Thuế GTGT phải nộp kỳ này [40]'
                    : activeVatRow.status === 'REFUND_OR_CARRY'
                    ? 'Còn được khấu trừ / Xét hoàn [43]'
                    : 'Kết quả thuế GTGT kỳ này'}
                </div>
                <div
                  className={`mt-1.5 text-xl font-bold num ${
                    activeVatRow.status === 'PAYABLE'
                      ? 'text-red-700'
                      : activeVatRow.status === 'REFUND_OR_CARRY'
                      ? 'text-emerald-700'
                      : 'text-slate-900'
                  }`}
                >
                  {activeVatRow.status === 'PAYABLE'
                    ? `${formatVND(activeVatRow.vatPayable)} đ`
                    : `${formatVND(activeVatRow.vatDeductibleCarry)} đ`}
                </div>
                <div className="mt-1 text-xs text-slate-600">
                  {activeVatRow.status === 'PAYABLE'
                    ? 'Đầu ra > (Đầu vào + Kỳ trước) → Nộp NSNN'
                    : activeVatRow.status === 'REFUND_OR_CARRY'
                    ? 'Chuyển khấu trừ kỳ sau hoặc xét hoàn thuế'
                    : 'Không phát sinh số thuế phải nộp'}
                </div>
              </div>
            </div>
          )}

          {/* Full Year Monthly / Quarterly Table */}
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Bảng tính thuế GTGT theo {vatCycle === 'MONTHLY' ? 'Tháng' : 'Quý'} năm {vatYear}
              </h3>
              <span className="text-xs text-slate-500">
                Nhấn vào một kỳ để xem phân tích chi tiết theo thuế suất
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="text-left font-medium px-3 py-2.5 whitespace-nowrap">Kỳ kê khai</th>
                    <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Khấu trừ kỳ trước [22]</th>
                    <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Mua chưa thuế</th>
                    <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Thuế đầu vào [25]</th>
                    <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Bán chưa thuế</th>
                    <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Thuế đầu ra [35]</th>
                    <th className="text-right font-semibold px-3 py-2.5 whitespace-nowrap bg-red-50/60 text-red-900 border-l border-slate-200">
                      Phải nộp [40]
                    </th>
                    <th className="text-right font-semibold px-3 py-2.5 whitespace-nowrap bg-emerald-50/60 text-emerald-900">
                      Được khấu trừ / Hoàn [43]
                    </th>
                    <th className="text-left font-medium px-3 py-2.5 whitespace-nowrap">Trạng thái</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {vatRows.map((r) => {
                    const isSelected = activeVatRow?.periodKey === r.periodKey;
                    const hasActivity =
                      r.purchaseInvoiceCount > 0 ||
                      r.saleInvoiceCount > 0 ||
                      D(r.priorDeductible).isPositive();
                    return (
                      <tr
                        key={r.periodKey}
                        onClick={() => setSelectedVatPeriodKey(r.periodKey)}
                        className={`cursor-pointer ${
                          isSelected
                            ? 'bg-blue-50/60'
                            : hasActivity
                            ? 'hover:bg-slate-50/80'
                            : 'text-slate-400 hover:bg-slate-50/50'
                        }`}
                      >
                        <td className="px-3 py-2.5 font-semibold text-slate-900 whitespace-nowrap">
                          {r.label}
                          {(r.purchaseInvoiceCount > 0 || r.saleInvoiceCount > 0) && (
                            <span className="ml-1.5 text-[11px] font-normal text-slate-500 num">
                              ({r.purchaseInvoiceCount}M/{r.saleInvoiceCount}B)
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right num text-slate-600">
                          {formatVND(r.priorDeductible)}
                        </td>
                        <td className="px-3 py-2.5 text-right num text-slate-700">
                          {formatVND(r.purchaseAmount)}
                        </td>
                        <td className="px-3 py-2.5 text-right num font-medium text-blue-700">
                          {formatVND(r.inputVat)}
                        </td>
                        <td className="px-3 py-2.5 text-right num text-slate-700">
                          {formatVND(r.saleAmount)}
                        </td>
                        <td className="px-3 py-2.5 text-right num font-medium text-slate-900">
                          {formatVND(r.outputVat)}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right num font-semibold border-l border-slate-200 bg-red-50/30 ${
                            D(r.vatPayable).isPositive() ? 'text-red-700' : 'text-slate-400'
                          }`}
                        >
                          {formatVND(r.vatPayable)}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right num font-semibold bg-emerald-50/30 ${
                            D(r.vatDeductibleCarry).isPositive() ? 'text-emerald-700' : 'text-slate-400'
                          }`}
                        >
                          {formatVND(r.vatDeductibleCarry)}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {r.status === 'PAYABLE' ? (
                            <span className="text-red-700 font-medium">Phải nộp</span>
                          ) : r.status === 'REFUND_OR_CARRY' ? (
                            <span className="text-emerald-700 font-medium">Khấu trừ / Hoàn</span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="bg-slate-50 border-t border-slate-200 font-semibold text-slate-900">
                  <tr>
                    <td className="px-3 py-2.5">Tổng cả năm {vatYear}</td>
                    <td className="px-3 py-2.5 text-right num">{formatVND(parsedVatOpening)}</td>
                    <td className="px-3 py-2.5 text-right num">{formatVND(vatYearTotals.pAmt)}</td>
                    <td className="px-3 py-2.5 text-right num text-blue-700">
                      {formatVND(vatYearTotals.inVat)}
                    </td>
                    <td className="px-3 py-2.5 text-right num">{formatVND(vatYearTotals.sAmt)}</td>
                    <td className="px-3 py-2.5 text-right num">{formatVND(vatYearTotals.outVat)}</td>
                    <td className="px-3 py-2.5 text-right num text-red-700 border-l border-slate-200 bg-red-50/60">
                      {formatVND(vatYearTotals.totalPayable)}
                    </td>
                    <td className="px-3 py-2.5 text-right num text-emerald-700 bg-emerald-50/60">
                      {formatVND(vatYearTotals.endCarry)}
                    </td>
                    <td className="px-3 py-2.5 text-[11px] font-normal text-slate-500">
                      Cột [43] là số cuối năm
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>

          {/* Selected Period Tax Rate Breakdown */}
          {activeVatRow && (
            <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">
                  Chi tiết thuế GTGT theo thuế suất — {activeVatRow.label}
                </h3>
                <span className="text-xs text-slate-500 num">
                  {formatDisplayDate(activeVatRow.fromDate)} – {formatDisplayDate(activeVatRow.toDate)}
                </span>
              </div>
              {activeVatRow.rateBreakdown.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  Không có hóa đơn phát sinh trong {activeVatRow.label}.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="text-left font-medium px-4 py-2.5">Mức thuế suất</th>
                        <th className="text-right font-medium px-4 py-2.5">Giá trị mua chưa thuế</th>
                        <th className="text-right font-medium px-4 py-2.5">Thuế GTGT mua vào</th>
                        <th className="text-right font-medium px-4 py-2.5">Doanh thu bán chưa thuế</th>
                        <th className="text-right font-medium px-4 py-2.5">Thuế GTGT bán ra</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {activeVatRow.rateBreakdown.map((rb) => (
                        <tr key={rb.rateLabel} className="hover:bg-slate-50/70">
                          <td className="px-4 py-2.5 font-semibold num text-slate-900">{rb.rateLabel}</td>
                          <td className="px-4 py-2.5 text-right num text-slate-700">
                            {formatVND(rb.purchaseAmount)}
                          </td>
                          <td className="px-4 py-2.5 text-right num text-blue-700 font-medium">
                            {formatVND(rb.purchaseTax)}
                          </td>
                          <td className="px-4 py-2.5 text-right num text-slate-700">
                            {formatVND(rb.saleAmount)}
                          </td>
                          <td className="px-4 py-2.5 text-right num text-slate-900 font-medium">
                            {formatVND(rb.saleTax)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
};
