import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Download, Search } from 'lucide-react';
import * as XLSX from 'xlsx';
import { useApp } from '../context/AppContext';
import { buildReferenceHistory } from '../engines/inventoryEngine';
import { InvoiceLine, LineType } from '../types/inventory';
import { add, D, formatQty, formatVND } from '../utils/decimal';
import { formatDisplayDate, normalizeMatchKey } from '../utils/normalize';

const LINE_TYPE_LABELS: Record<LineType, string> = {
  INVENTORY: 'Hàng tồn kho',
  EXPENSE: 'Chi phí, dùng ngay',
  SERVICE: 'Dịch vụ',
  NOTE: 'Ghi chú',
};

export const VouchersView: React.FC = () => {
  const { dataset, ledger, navContext, editInvoiceLine, navigate, notify } = useApp();
  const [tab, setTab] = useState<'invoices' | 'stock' | 'reference'>('invoices');
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'PURCHASE' | 'SALE'>('ALL');
  const [search, setSearch] = useState('');
  const [expandedInvoiceId, setExpandedInvoiceId] = useState<string | null>(null);
  const [selectedRefTag, setSelectedRefTag] = useState<string>('');

  useEffect(() => {
    if (navContext.tab === 'invoices' || navContext.tab === 'stock' || navContext.tab === 'reference') {
      setTab(navContext.tab);
    }
    if (navContext.invoiceId) {
      setTab('invoices');
      setExpandedInvoiceId(navContext.invoiceId);
    }
    if (navContext.referenceTag) {
      setTab('reference');
      setSelectedRefTag(navContext.referenceTag);
    }
  }, [navContext]);

  const linesByInvoice = useMemo(() => {
    const map = new Map<string, InvoiceLine[]>();
    for (const l of dataset?.invoiceLines ?? []) {
      const arr = map.get(l.invoiceId) ?? [];
      arr.push(l);
      map.set(l.invoiceId, arr);
    }
    map.forEach((arr) => arr.sort((a, b) => a.lineIndex - b.lineIndex));
    return map;
  }, [dataset?.invoiceLines]);

  const productsById = useMemo(
    () => new Map((dataset?.products ?? []).map((p) => [p.id, p])),
    [dataset?.products]
  );

  const lockedPeriods = useMemo(
    () => new Set((dataset?.closedPeriods ?? []).map((c) => c.periodKey)),
    [dataset?.closedPeriods]
  );

  const filteredInvoices = useMemo(() => {
    if (!dataset) return [];
    const q = normalizeMatchKey(search);
    return dataset.invoices
      .filter((inv) => {
        if (typeFilter !== 'ALL' && inv.type !== typeFilter) return false;
        if (!q) return true;
        const lines = linesByInvoice.get(inv.id) ?? [];
        return (
          normalizeMatchKey(inv.invoiceNo).includes(q) ||
          normalizeMatchKey(inv.serialNo).includes(q) ||
          normalizeMatchKey(inv.partnerMst).includes(q) ||
          normalizeMatchKey(inv.partnerName).includes(q) ||
          lines.some(
            (l) =>
              normalizeMatchKey(l.rawItemName).includes(q) ||
              normalizeMatchKey(l.referenceTag).includes(q)
          )
        );
      })
      .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate) || b.invoiceNo.localeCompare(a.invoiceNo));
  }, [dataset, typeFilter, search, linesByInvoice]);

  const invoiceTotals = useMemo(() => {
    let amt = D(0);
    let tax = D(0);
    for (const inv of filteredInvoices) {
      amt = add(amt, inv.totalAmount);
      tax = add(tax, inv.totalTax);
    }
    return { amt, tax };
  }, [filteredInvoices]);

  const stockVouchers = useMemo(() => {
    if (!dataset) return [];
    const q = normalizeMatchKey(search);
    const list: {
      id: string;
      date: string;
      kind: 'IN' | 'OUT';
      voucherLabel: string;
      productId: string;
      productCode: string;
      productName: string;
      baseUnit: string;
      rawQty: string;
      rawUnit: string;
      conversionFactor: string;
      qty: string;
      unitCost: string;
      value: string;
      partnerName: string;
      referenceTag: string;
      isPromo?: boolean;
      allocatedDiscount?: string;
    }[] = [];

    for (const prod of dataset.products) {
      const card = ledger.stockCards[prod.id] ?? [];
      for (const e of card) {
        if (e.kind !== 'IN' && e.kind !== 'OUT') continue;
        if (typeFilter === 'PURCHASE' && e.kind !== 'IN') continue;
        if (typeFilter === 'SALE' && e.kind !== 'OUT') continue;
        if (q) {
          const hay = normalizeMatchKey(
            `${e.voucherLabel} ${prod.code} ${prod.name} ${e.partnerName ?? ''} ${e.referenceTag ?? ''}`
          );
          if (!hay.includes(q)) continue;
        }
        list.push({
          id: e.id,
          date: e.date,
          kind: e.kind,
          voucherLabel: e.voucherLabel,
          productId: prod.id,
          productCode: prod.code,
          productName: prod.name,
          baseUnit: prod.baseUnit,
          rawQty: e.rawQty ?? (e.kind === 'IN' ? e.inQty : e.outQty),
          rawUnit: e.rawUnit ?? prod.baseUnit,
          conversionFactor: e.conversionFactor ?? '1',
          qty: e.kind === 'IN' ? e.inQty : e.outQty,
          unitCost: e.unitCost,
          value: e.kind === 'IN' ? e.inValue : e.outValue,
          partnerName: e.partnerName ?? '',
          referenceTag: e.referenceTag ?? '',
          isPromo: e.isPromo,
          allocatedDiscount: e.allocatedDiscount,
        });
      }
    }

    return list.sort((a, b) => b.date.localeCompare(a.date) || b.voucherLabel.localeCompare(a.voucherLabel));
  }, [dataset, ledger, typeFilter, search]);

  const referenceGroups = useMemo(() => {
    if (!dataset) return [];
    const all = buildReferenceHistory(dataset);
    const q = normalizeMatchKey(search);
    if (!q) return all;
    return all.filter(
      (g) =>
        normalizeMatchKey(g.referenceTag).includes(q) ||
        g.items.some(
          (i) =>
            normalizeMatchKey(i.itemName).includes(q) ||
            normalizeMatchKey(i.partnerName).includes(q)
        )
    );
  }, [dataset, search]);

  const activeRefGroup = useMemo(() => {
    if (referenceGroups.length === 0) return null;
    return referenceGroups.find((g) => g.referenceTag === selectedRefTag) ?? referenceGroups[0];
  }, [referenceGroups, selectedRefTag]);

  if (!dataset) return null;

  const handleExportVouchersExcel = () => {
    if (filteredInvoices.length === 0 && stockVouchers.length === 0) {
      notify('Không có chứng từ ghi sổ nào phù hợp với bộ lọc để kết xuất Excel.', 'error');
      return;
    }

    const wb = XLSX.utils.book_new();
    const forceTextCols = (ws: XLSX.WorkSheet, rowCount: number, colIndices: number[]) => {
      for (let r = 1; r <= rowCount; r++) {
        for (const c of colIndices) {
          const ref = XLSX.utils.encode_cell({ r, c });
          if (ws[ref] && ws[ref].v !== undefined && ws[ref].v !== '') {
            ws[ref].t = 's';
            ws[ref].z = '@';
          }
        }
      }
    };

    // Sheet 1: TongHop_ChungTu (Filtered Invoices)
    const invHeaders = [
      'STT',
      'Ngày HĐ',
      'Loại',
      'Mẫu số',
      'Ký hiệu',
      'Số HĐ',
      'MST đối tác',
      'Tên đối tác',
      'Số dòng',
      'Tiền hàng chưa thuế',
      'Thuế GTGT',
      'Tổng thanh toán',
      'Trạng thái kỳ',
    ];
    let sumInvAmt = D(0);
    let sumInvTax = D(0);
    const invRows: (string | number)[][] = filteredInvoices.map((inv, idx) => {
      sumInvAmt = add(sumInvAmt, inv.totalAmount);
      sumInvTax = add(sumInvTax, inv.totalTax);
      const totalLine = add(inv.totalAmount, inv.totalTax);
      const isLocked = lockedPeriods.has(inv.invoiceDate.slice(0, 7));
      return [
        idx + 1,
        formatDisplayDate(inv.invoiceDate),
        inv.type === 'PURCHASE' ? 'Mua vào' : 'Bán ra',
        inv.templateCode || '',
        inv.serialNo || '',
        inv.invoiceNo || '',
        inv.partnerMst || '',
        inv.partnerName || '',
        inv.lineCount,
        D(inv.totalAmount).toNumber(),
        D(inv.totalTax).toNumber(),
        totalLine.toNumber(),
        isLocked ? 'Đã khóa sổ' : 'Đang mở',
      ];
    });
    invRows.push([
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      `TỔNG CỘNG (${filteredInvoices.length} hóa đơn)`,
      filteredInvoices.reduce((acc, i) => acc + i.lineCount, 0),
      sumInvAmt.toNumber(),
      sumInvTax.toNumber(),
      add(sumInvAmt, sumInvTax).toNumber(),
      '',
    ]);
    const wsInv = XLSX.utils.aoa_to_sheet([invHeaders, ...invRows]);
    forceTextCols(wsInv, filteredInvoices.length, [3, 4, 5, 6]);
    wsInv['!cols'] = [
      { wch: 6 },
      { wch: 12 },
      { wch: 10 },
      { wch: 10 },
      { wch: 12 },
      { wch: 12 },
      { wch: 16 },
      { wch: 36 },
      { wch: 9 },
      { wch: 18 },
      { wch: 16 },
      { wch: 18 },
      { wch: 13 },
    ];
    XLSX.utils.book_append_sheet(wb, wsInv, 'TongHop_ChungTu');

    // Sheet 2: ChiTiet_DongGhiSo (All lines across filtered invoices)
    const lineHeaders = [
      'STT',
      'Ngày HĐ',
      'Loại',
      'Ký hiệu / Số HĐ',
      'MST đối tác',
      'Tên đối tác',
      'Dòng #',
      'Mã hàng gốc',
      'Tên hàng / Diễn giải',
      'Tính chất',
      'Phân loại ghi sổ',
      'Mã kho ánh xạ',
      'Tên kho chuẩn',
      'ĐVT',
      'Số lượng',
      'Đơn giá',
      'Tiền hàng chưa thuế',
      'Thuế suất',
      'Thuế GTGT',
      'Tổng cộng dòng',
      dataset.company.referenceLabel,
    ];
    let sumLineAmt = D(0);
    let sumLineTax = D(0);
    let lineStt = 0;
    const lineRows: (string | number)[][] = [];
    for (const inv of filteredInvoices) {
      const invLines = linesByInvoice.get(inv.id) ?? [];
      const invLabel = `${inv.serialNo ? `${inv.serialNo}-` : ''}${inv.invoiceNo}`;
      for (const l of invLines) {
        lineStt += 1;
        sumLineAmt = add(sumLineAmt, l.amount);
        sumLineTax = add(sumLineTax, l.taxAmount);
        const prod = l.productId ? productsById.get(l.productId) : null;
        lineRows.push([
          lineStt,
          formatDisplayDate(inv.invoiceDate),
          inv.type === 'PURCHASE' ? 'Mua vào' : 'Bán ra',
          invLabel,
          inv.partnerMst || '',
          inv.partnerName || '',
          l.lineIndex + 1,
          l.rawItemCode || '',
          l.rawItemName || '',
          l.nature || '',
          LINE_TYPE_LABELS[l.lineType],
          prod?.code || '',
          prod?.name || '',
          l.normalizedUnit || l.rawUnit || '',
          D(l.quantity).toNumber(),
          D(l.unitPrice).toNumber(),
          D(l.amount).toNumber(),
          l.taxRate || '',
          D(l.taxAmount).toNumber(),
          add(l.amount, l.taxAmount).toNumber(),
          l.referenceTag || '',
        ]);
      }
    }
    const detailRowCount = lineRows.length;
    lineRows.push([
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      `TỔNG CỘNG (${detailRowCount} dòng chứng từ)`,
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      sumLineAmt.toNumber(),
      '',
      sumLineTax.toNumber(),
      add(sumLineAmt, sumLineTax).toNumber(),
      '',
    ]);
    const wsLines = XLSX.utils.aoa_to_sheet([lineHeaders, ...lineRows]);
    forceTextCols(wsLines, detailRowCount, [3, 4, 7, 11, 20]);
    wsLines['!cols'] = [
      { wch: 6 },
      { wch: 12 },
      { wch: 10 },
      { wch: 18 },
      { wch: 15 },
      { wch: 30 },
      { wch: 8 },
      { wch: 14 },
      { wch: 36 },
      { wch: 14 },
      { wch: 18 },
      { wch: 14 },
      { wch: 30 },
      { wch: 10 },
      { wch: 11 },
      { wch: 14 },
      { wch: 16 },
      { wch: 10 },
      { wch: 14 },
      { wch: 16 },
      { wch: 18 },
    ];
    XLSX.utils.book_append_sheet(wb, wsLines, 'ChiTiet_DongGhiSo');

    // Sheet 3: PhieuNhapXuat_Kho (Stock receipts/issues)
    if (stockVouchers.length > 0) {
      const stockHeaders = [
        'STT',
        'Ngày',
        'Loại phiếu',
        'Số phiếu kho',
        'Mã hàng',
        'Tên mặt hàng',
        'Đối tác',
        dataset.company.referenceLabel,
        'SL chứng từ',
        'ĐVT chứng từ',
        'Hệ số QĐ',
        'SL chuẩn kho',
        'ĐVT kho',
        'Đơn giá vốn',
        'Giá trị kho',
        'Ghi chú KM / CK',
      ];
      let sumStockInVal = D(0);
      let sumStockOutVal = D(0);
      const stockRows: (string | number)[][] = stockVouchers.map((v, idx) => {
        if (v.kind === 'IN') sumStockInVal = add(sumStockInVal, v.value);
        else sumStockOutVal = add(sumStockOutVal, v.value);
        const notes: string[] = [];
        if (v.isPromo) notes.push('Khuyến mãi (0đ)');
        if (v.allocatedDiscount) notes.push(`Trừ CK ${formatVND(v.allocatedDiscount)}đ`);
        return [
          idx + 1,
          formatDisplayDate(v.date),
          v.kind === 'IN' ? 'Phiếu nhập kho' : 'Phiếu xuất kho',
          v.voucherLabel,
          v.productCode,
          v.productName,
          v.partnerName,
          v.referenceTag,
          D(v.rawQty).toNumber(),
          v.rawUnit,
          D(v.conversionFactor).toNumber(),
          D(v.qty).toNumber(),
          v.baseUnit,
          D(v.unitCost).toNumber(),
          D(v.value).toNumber(),
          notes.join('; '),
        ];
      });
      stockRows.push([
        '',
        '',
        '',
        '',
        '',
        `TỔNG GIÁ TRỊ NHẬP: ${formatVND(sumStockInVal)}đ | TỔNG GIÁ TRỊ XUẤT: ${formatVND(sumStockOutVal)}đ`,
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        add(sumStockInVal, sumStockOutVal).toNumber(),
        '',
      ]);
      const wsStock = XLSX.utils.aoa_to_sheet([stockHeaders, ...stockRows]);
      forceTextCols(wsStock, stockVouchers.length, [3, 4, 7]);
      wsStock['!cols'] = [
        { wch: 6 },
        { wch: 12 },
        { wch: 14 },
        { wch: 20 },
        { wch: 14 },
        { wch: 32 },
        { wch: 26 },
        { wch: 16 },
        { wch: 12 },
        { wch: 12 },
        { wch: 10 },
        { wch: 12 },
        { wch: 10 },
        { wch: 15 },
        { wch: 16 },
        { wch: 24 },
      ];
      XLSX.utils.book_append_sheet(wb, wsStock, 'PhieuNhapXuat_Kho');
    }

    const mstSlug = (dataset.company.mst || 'DN').replace(/[^a-zA-Z0-9]/g, '');
    const stamp = new Date().toISOString().slice(0, 10);
    const fileName = `KiemTraGhiSo_${mstSlug}_${stamp}.xlsx`;
    XLSX.writeFile(wb, fileName);
    notify(
      `Đã kết xuất "${fileName}" (${filteredInvoices.length} hóa đơn, ${detailRowCount} dòng chi tiết${
        stockVouchers.length > 0 ? `, ${stockVouchers.length} dòng phiếu kho` : ''
      }).`
    );
  };

  return (
    <div className="space-y-3.5">
      {/* Tabs & Search Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setTab('invoices')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'invoices' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Hóa đơn ({dataset.invoices.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('stock')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'stock' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Phiếu Nhập / Xuất kho
          </button>
          <button
            type="button"
            onClick={() => setTab('reference')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'reference' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Theo {dataset.company.referenceLabel} ({referenceGroups.length})
          </button>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {tab !== 'reference' && (
            <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-md">
              {(
                [
                  ['ALL', 'Tất cả'],
                  ['PURCHASE', tab === 'invoices' ? 'Mua vào' : 'Phiếu nhập'],
                  ['SALE', tab === 'invoices' ? 'Bán ra' : 'Phiếu xuất'],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setTypeFilter(k)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    typeFilter === k ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          )}

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Tìm số HĐ, MST, tên hàng, ${dataset.company.referenceLabel.toLowerCase()}...`}
              className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white w-64 focus:outline-none focus:border-blue-600"
            />
          </div>

          <button
            type="button"
            onClick={handleExportVouchersExcel}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 whitespace-nowrap"
            title="Xuất file Excel gồm Tổng hợp chứng từ, Chi tiết dòng ghi sổ và Phiếu nhập xuất kho để đối chiếu"
          >
            <Download className="w-3.5 h-3.5" />
            Xuất Excel kiểm tra ghi sổ
          </button>
        </div>
      </div>

      {/* TAB 1: Invoices */}
      {tab === 'invoices' && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          {filteredInvoices.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              Không có hóa đơn phù hợp. Hãy nhập bảng kê Excel để tạo hóa đơn và phiếu kho.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="w-8 px-3 py-2.5" />
                    <th className="text-left font-medium px-3 py-2.5">Ngày</th>
                    <th className="text-left font-medium px-3 py-2.5">Loại</th>
                    <th className="text-left font-medium px-3 py-2.5">Ký hiệu / Số HĐ</th>
                    <th className="text-left font-medium px-3 py-2.5">MST đối tác</th>
                    <th className="text-left font-medium px-3 py-2.5">Đối tác</th>
                    <th className="text-right font-medium px-3 py-2.5">Số dòng</th>
                    <th className="text-right font-medium px-3 py-2.5">Tiền hàng</th>
                    <th className="text-right font-medium px-3 py-2.5">Thuế GTGT</th>
                    <th className="text-right font-medium px-3 py-2.5">Tổng cộng</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredInvoices.map((inv) => {
                    const isOpen = expandedInvoiceId === inv.id;
                    const lines = linesByInvoice.get(inv.id) ?? [];
                    const isLocked = lockedPeriods.has(inv.invoiceDate.slice(0, 7));

                    return (
                      <React.Fragment key={inv.id}>
                        <tr
                          onClick={() => setExpandedInvoiceId(isOpen ? null : inv.id)}
                          className="hover:bg-slate-50/80 cursor-pointer"
                        >
                          <td className="px-3 py-2.5 text-slate-400">
                            {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                          </td>
                          <td className="px-3 py-2.5 num whitespace-nowrap">
                            {formatDisplayDate(inv.invoiceDate)}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span
                              className={`font-medium ${
                                inv.type === 'PURCHASE' ? 'text-blue-700' : 'text-emerald-700'
                              }`}
                            >
                              {inv.type === 'PURCHASE' ? 'Mua vào' : 'Bán ra'}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 num font-medium text-slate-900 whitespace-nowrap">
                            {inv.templateCode ? `${inv.templateCode}/` : ''}
                            {inv.serialNo ? `${inv.serialNo}-` : ''}
                            {inv.invoiceNo}
                          </td>
                          <td className="px-3 py-2.5 num text-slate-700 whitespace-nowrap">
                            {inv.partnerMst || '—'}
                          </td>
                          <td className="px-3 py-2.5 text-slate-800 max-w-[260px] truncate" title={inv.partnerName}>
                            {inv.partnerName}
                          </td>
                          <td className="px-3 py-2.5 text-right num text-slate-600">{inv.lineCount}</td>
                          <td className="px-3 py-2.5 text-right num font-medium text-slate-900">
                            {formatVND(inv.totalAmount)}
                          </td>
                          <td className="px-3 py-2.5 text-right num text-slate-600">
                            {formatVND(inv.totalTax)}
                          </td>
                          <td className="px-3 py-2.5 text-right num font-semibold text-slate-900">
                            {formatVND(add(inv.totalAmount, inv.totalTax))}
                          </td>
                        </tr>
                        {isOpen && (
                          <tr className="bg-slate-50/80">
                            <td colSpan={10} className="px-6 py-3">
                              <div className="text-[11px] text-slate-500 mb-2 flex items-center justify-between">
                                <span>
                                  Chi tiết {lines.length} dòng hóa đơn (giữ nguyên thứ tự gốc, không gộp dòng trùng)
                                </span>
                                {isLocked && (
                                  <span className="text-amber-700 font-medium">
                                    Kỳ đã khóa sổ — chỉ xem
                                  </span>
                                )}
                              </div>
                              <div className="overflow-x-auto bg-white border border-slate-200 rounded">
                                <table className="w-full text-xs">
                                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                                    <tr>
                                      <th className="text-left font-medium px-3 py-2">#</th>
                                      <th className="text-left font-medium px-3 py-2">Tên hàng / Diễn giải</th>
                                      <th className="text-left font-medium px-3 py-2">ĐVT</th>
                                      <th className="text-right font-medium px-3 py-2">SL</th>
                                      <th className="text-right font-medium px-3 py-2">Đơn giá</th>
                                      <th className="text-right font-medium px-3 py-2">Tiền hàng</th>
                                      <th className="text-right font-medium px-3 py-2">Thuế</th>
                                      <th className="text-left font-medium px-3 py-2">Phân loại</th>
                                      <th className="text-left font-medium px-3 py-2">
                                        {dataset.company.referenceLabel}
                                      </th>
                                      <th className="text-left font-medium px-3 py-2">Mã kho</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {lines.map((l) => {
                                      const prod = l.productId ? productsById.get(l.productId) : null;
                                      return (
                                        <tr key={l.id}>
                                          <td className="px-3 py-2 num text-slate-400">{l.lineIndex + 1}</td>
                                          <td className="px-3 py-2">
                                            <div className="font-medium text-slate-900">{l.rawItemName}</div>
                                            {l.nature && (
                                              <div className="text-[11px] text-slate-500">{l.nature}</div>
                                            )}
                                          </td>
                                          <td className="px-3 py-2 text-slate-600">{l.normalizedUnit || '—'}</td>
                                          <td className="px-3 py-2 text-right num">{formatQty(l.quantity)}</td>
                                          <td className="px-3 py-2 text-right num">{formatVND(l.unitPrice)}</td>
                                          <td className="px-3 py-2 text-right num font-medium">
                                            {formatVND(l.amount)}
                                          </td>
                                          <td className="px-3 py-2 text-right num text-slate-600">
                                            {formatVND(l.taxAmount)}
                                          </td>
                                          <td className="px-3 py-2">
                                            <select
                                              disabled={isLocked}
                                              value={l.lineType}
                                              onChange={(e) =>
                                                void editInvoiceLine(
                                                  { ...l, lineType: e.target.value as LineType },
                                                  true
                                                )
                                              }
                                              className="text-xs border border-slate-200 rounded px-1.5 py-0.5 bg-white disabled:bg-slate-100"
                                            >
                                              {(Object.keys(LINE_TYPE_LABELS) as LineType[]).map((lt) => (
                                                <option key={lt} value={lt}>
                                                  {LINE_TYPE_LABELS[lt]}
                                                </option>
                                              ))}
                                            </select>
                                          </td>
                                          <td className="px-3 py-2 num text-slate-700">
                                            {l.referenceTag || '—'}
                                          </td>
                                          <td className="px-3 py-2">
                                            {prod ? (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  navigate({
                                                    view: 'reports',
                                                    tab: 'stockcard',
                                                    productId: prod.id,
                                                  })
                                                }
                                                className="num text-blue-700 hover:underline font-medium"
                                              >
                                                {prod.code}
                                              </button>
                                            ) : (
                                              <span className="text-slate-400">—</span>
                                            )}
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
                <tfoot className="bg-slate-50 border-t border-slate-200 font-semibold text-slate-900">
                  <tr>
                    <td colSpan={7} className="px-4 py-2.5 text-right">
                      Tổng cộng ({filteredInvoices.length} hóa đơn)
                    </td>
                    <td className="px-3 py-2.5 text-right num">{formatVND(invoiceTotals.amt)}</td>
                    <td className="px-3 py-2.5 text-right num">{formatVND(invoiceTotals.tax)}</td>
                    <td className="px-3 py-2.5 text-right num">
                      {formatVND(add(invoiceTotals.amt, invoiceTotals.tax))}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 2: Auto-generated Stock Receipts / Issues */}
      {tab === 'stock' && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          {stockVouchers.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              Chưa có phiếu nhập/xuất kho nào (chỉ các dòng loại Hàng tồn kho mới sinh phiếu kho).
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="text-left font-medium px-3 py-2.5">Ngày</th>
                    <th className="text-left font-medium px-3 py-2.5">Phiếu kho</th>
                    <th className="text-left font-medium px-3 py-2.5">Mặt hàng</th>
                    <th className="text-left font-medium px-3 py-2.5">Đối tác / {dataset.company.referenceLabel}</th>
                    <th className="text-right font-medium px-3 py-2.5">SL chứng từ</th>
                    <th className="text-right font-medium px-3 py-2.5">SL chuẩn kho</th>
                    <th className="text-right font-medium px-3 py-2.5">Đơn giá vốn</th>
                    <th className="text-right font-medium px-3 py-2.5">Giá trị kho</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {stockVouchers.slice(0, 300).map((v) => (
                    <tr key={v.id} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2 num whitespace-nowrap">{formatDisplayDate(v.date)}</td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span
                          className={`num font-medium ${
                            v.kind === 'IN' ? 'text-blue-700' : 'text-amber-700'
                          }`}
                        >
                          {v.voucherLabel}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-medium text-slate-900">{v.productName}</div>
                        <div className="text-slate-500 num">
                          {v.productCode}
                          {v.isPromo && ' · Khuyến mãi (0đ)'}
                          {v.allocatedDiscount && ` · Đã trừ CK ${formatVND(v.allocatedDiscount)}đ`}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <div className="text-slate-800 truncate max-w-[200px]">{v.partnerName}</div>
                        {v.referenceTag && (
                          <div className="num text-slate-500">
                            {dataset.company.referenceLabel}: {v.referenceTag}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right num whitespace-nowrap text-slate-600">
                        {formatQty(v.rawQty)} {v.rawUnit}
                      </td>
                      <td className="px-3 py-2 text-right num font-medium text-slate-900 whitespace-nowrap">
                        {formatQty(v.qty)} {v.baseUnit}
                        {v.conversionFactor !== '1' && (
                          <span className="block text-[11px] text-blue-700">×{v.conversionFactor}</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right num text-slate-700">{formatVND(v.unitCost)}</td>
                      <td className="px-3 py-2 text-right num font-semibold text-slate-900">
                        {formatVND(v.value)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 3: Reference Tag History (Biển số xe / Công trình / Lệnh SX) */}
      {tab === 'reference' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 text-xs font-semibold text-slate-900">
              Danh sách {dataset.company.referenceLabel} ({referenceGroups.length})
            </div>
            {referenceGroups.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Chưa có dòng nào gắn {dataset.company.referenceLabel}. Khi nhập bảng kê có dòng ghi chú (VD:
                &quot;Biển số xe 51G-123.45&quot; hoặc &quot;Công trình: ...&quot;), hệ thống sẽ tự gắn cho các dòng
                đứng sau trong cùng hóa đơn.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 max-h-[560px] overflow-y-auto">
                {referenceGroups.map((g) => {
                  const active = activeRefGroup?.referenceTag === g.referenceTag;
                  return (
                    <li key={g.referenceTag}>
                      <button
                        type="button"
                        onClick={() => setSelectedRefTag(g.referenceTag)}
                        className={`w-full text-left px-4 py-3 text-xs transition-colors ${
                          active ? 'bg-slate-900 text-white' : 'hover:bg-slate-50 text-slate-800'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold num truncate">{g.referenceTag}</span>
                          <span className={`num ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                            {g.invoiceCount} HĐ
                          </span>
                        </div>
                        <div
                          className={`mt-1 flex items-center justify-between ${
                            active ? 'text-slate-300' : 'text-slate-500'
                          }`}
                        >
                          <span className="num">Gần nhất: {formatDisplayDate(g.lastDate)}</span>
                          <span className="num font-medium">{formatVND(g.totalAmount)} đ</span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
            {!activeRefGroup ? (
              <div className="p-10 text-center text-xs text-slate-500">
                Chọn một {dataset.company.referenceLabel.toLowerCase()} ở cột bên trái để xem chi tiết lịch sử.
              </div>
            ) : (
              <>
                <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-xs text-slate-500">{dataset.company.referenceLabel}</div>
                    <h3 className="text-base font-semibold text-slate-900 num">
                      {activeRefGroup.referenceTag}
                    </h3>
                  </div>
                  <div className="text-right text-xs">
                    <div className="text-slate-500">
                      Tổng giá trị ({activeRefGroup.invoiceCount} hóa đơn · {activeRefGroup.items.length} hạng mục)
                    </div>
                    <div className="text-sm font-semibold text-slate-900 num">
                      {formatVND(activeRefGroup.totalAmount)} đ
                    </div>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="text-left font-medium px-4 py-2.5">Ngày</th>
                        <th className="text-left font-medium px-4 py-2.5">Số HĐ</th>
                        <th className="text-left font-medium px-4 py-2.5">Hạng mục / Phụ tùng / Công</th>
                        <th className="text-left font-medium px-4 py-2.5">Loại</th>
                        <th className="text-right font-medium px-4 py-2.5">SL</th>
                        <th className="text-right font-medium px-4 py-2.5">Thành tiền</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {activeRefGroup.items.map((it, idx) => (
                        <tr key={idx} className="hover:bg-slate-50/70">
                          <td className="px-4 py-2 num whitespace-nowrap">{formatDisplayDate(it.date)}</td>
                          <td className="px-4 py-2 num whitespace-nowrap">
                            {it.serialNo ? `${it.serialNo}-` : ''}
                            {it.invoiceNo}
                          </td>
                          <td className="px-4 py-2">
                            <div className="font-medium text-slate-900">{it.itemName}</div>
                            <div className="text-slate-500">{it.partnerName}</div>
                          </td>
                          <td className="px-4 py-2 whitespace-nowrap text-slate-600">
                            {LINE_TYPE_LABELS[it.lineType]}
                          </td>
                          <td className="px-4 py-2 text-right num whitespace-nowrap">
                            {formatQty(it.quantity)} {it.unit}
                          </td>
                          <td className="px-4 py-2 text-right num font-medium text-slate-900">
                            {formatVND(it.amount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
