import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Download, Lock, Plus, Unlock, Upload } from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  downloadOpeningBalanceTemplate,
  OpeningBalanceRowPreview,
  parseOpeningBalanceExcel,
} from '../engines/excelParser';
import { getSystemStockAsOf } from '../engines/inventoryEngine';
import { CostingMethod, OpeningBalance, Product, StockAdjustment } from '../types/inventory';
import { add, D, div, formatQty, formatVND, parseLocaleDecimal, sub, toStr } from '../utils/decimal';
import {
  createId,
  formatDisplayDate,
  formatPeriodLabel,
  normalizeDisplayName,
  normalizeMatchKey,
  normalizeUnit,
  todayIso,
} from '../utils/normalize';

const COSTING_OPTIONS: { id: CostingMethod; title: string; desc: string }[] = [
  {
    id: 'WEIGHTED_END',
    title: 'Bình quân gia quyền cuối kỳ (Mặc định)',
    desc: 'Tính một đơn giá bình quân chung cho từng tháng = (Tồn đầu tháng + Tổng nhập tháng) / (SL đầu + SL nhập).',
  },
  {
    id: 'WEIGHTED_MOVING',
    title: 'Bình quân sau mỗi lần nhập',
    desc: 'Cập nhật lại đơn giá bình quân tức thời ngay sau từng phiếu nhập kho theo trình tự ngày.',
  },
  {
    id: 'FIFO',
    title: 'Nhập trước – Xuất trước (FIFO)',
    desc: 'Quản lý theo từng lô nhập; khi xuất kho tự động trừ giá vốn theo lô nhập cũ nhất trước.',
  },
];

export const WarehouseOpsView: React.FC = () => {
  const {
    dataset,
    ledger,
    navContext,
    navigate,
    upsertOpeningBalance,
    importOpeningBalances,
    removeOpeningBalance,
    addStockAdjustment,
    removeStockAdjustment,
    changeCostingMethod,
    lockPeriod,
    unlockPeriod,
    generateNextProductCode,
    notify,
  } = useApp();

  const [tab, setTab] = useState<'opening' | 'negative' | 'stocktake' | 'closing'>('opening');
  const obFileRef = useRef<HTMLInputElement | null>(null);

  // Manual opening balance form
  const [obProductId, setObProductId] = useState('');
  const [obDate, setObDate] = useState(() => `${todayIso().slice(0, 7)}-01`);
  const [obQty, setObQty] = useState('');
  const [obValue, setObValue] = useState('');
  const [obNote, setObNote] = useState('');
  const [obExcelPreview, setObExcelPreview] = useState<OpeningBalanceRowPreview[] | null>(null);

  // Stocktake form
  const [adjDate, setAdjDate] = useState(todayIso());
  const [adjProductId, setAdjProductId] = useState('');
  const [adjActualQty, setAdjActualQty] = useState('');
  const [adjUnitCostOverride, setAdjUnitCostOverride] = useState('');
  const [adjReason, setAdjReason] = useState('Điều chỉnh chênh lệch sau kiểm kê định kỳ');

  // Custom period to lock
  const [manualPeriod, setManualPeriod] = useState(todayIso().slice(0, 7));

  useEffect(() => {
    if (
      navContext.tab === 'opening' ||
      navContext.tab === 'negative' ||
      navContext.tab === 'stocktake' ||
      navContext.tab === 'closing'
    ) {
      setTab(navContext.tab);
    }
  }, [navContext]);

  const productsById = useMemo(
    () => new Map((dataset?.products ?? []).map((p) => [p.id, p])),
    [dataset?.products]
  );

  const systemStockForAdj = useMemo(() => {
    if (!adjProductId) return { qty: '0', value: '0', unitCost: '0' };
    return getSystemStockAsOf(ledger, adjProductId, adjDate);
  }, [ledger, adjProductId, adjDate]);

  const adjDiffPreview = useMemo(() => {
    if (!adjActualQty.trim()) return null;
    const parsed = parseLocaleDecimal(adjActualQty);
    if (!parsed.valid) return null;
    return toStr(sub(parsed.value, systemStockForAdj.qty));
  }, [adjActualQty, systemStockForAdj.qty]);

  const allPeriods = useMemo(() => {
    const set = new Set<string>(ledger.availablePeriods);
    for (const cp of dataset?.closedPeriods ?? []) set.add(cp.periodKey);
    if (manualPeriod) set.add(manualPeriod);
    return Array.from(set).sort();
  }, [ledger.availablePeriods, dataset?.closedPeriods, manualPeriod]);

  if (!dataset) return null;

  const closedMap = new Map(dataset.closedPeriods.map((c) => [c.periodKey, c]));
  const latestClosedPeriodKey =
    dataset.closedPeriods.length > 0
      ? [...dataset.closedPeriods].sort((a, b) => a.periodKey.localeCompare(b.periodKey))[
          dataset.closedPeriods.length - 1
        ].periodKey
      : null;

  const handleSaveManualOb = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!obProductId) {
      notify('Vui lòng chọn mặt hàng.', 'error');
      return;
    }
    const qRes = parseLocaleDecimal(obQty);
    const vRes = parseLocaleDecimal(obValue);
    if (!qRes.valid || !vRes.valid || D(qRes.value).isNegative() || D(vRes.value).isNegative()) {
      notify('Số lượng và giá trị tồn đầu kỳ phải >= 0.', 'error');
      return;
    }
    const existing = dataset.openingBalances.find((o) => o.productId === obProductId);
    const ob: OpeningBalance = {
      id: existing?.id ?? createId('ob'),
      companyId: dataset.company.id,
      productId: obProductId,
      effectiveDate: obDate,
      quantity: qRes.value,
      totalValue: vRes.value,
      note: obNote.trim() || 'Nhập tồn đầu kỳ thủ công',
    };
    await upsertOpeningBalance(ob);
    setObQty('');
    setObValue('');
    setObNote('');
  };

  const handleObExcelSelected = async (file: File | null) => {
    if (!file) return;
    try {
      const res = await parseOpeningBalanceExcel(file, obDate);
      if (res.fatalError) {
        notify(res.fatalError, 'error');
      } else {
        setObExcelPreview(res.rows);
      }
    } catch (err) {
      notify(`Lỗi đọc file tồn đầu kỳ: ${(err as Error).message}`, 'error');
    } finally {
      if (obFileRef.current) obFileRef.current.value = '';
    }
  };

  const handleCommitObExcel = async () => {
    if (!obExcelPreview) return;
    const validRows = obExcelPreview.filter((r) => r.errors.length === 0);
    if (validRows.length === 0) {
      notify('Không có dòng tồn đầu kỳ hợp lệ.', 'error');
      return;
    }

    const byCode = new Map(dataset.products.map((p) => [normalizeMatchKey(p.code), p]));
    const byName = new Map(dataset.products.map((p) => [p.normalizedName, p]));
    const byAlias = new Map(dataset.productAliases.map((a) => [a.normalizedAlias, a.productId]));
    const usedCodes = new Set(dataset.products.map((p) => p.code.toUpperCase()));
    const newProducts: Product[] = [];
    const obsToSave: OpeningBalance[] = [];

    for (const r of validRows) {
      let productId: string | null = null;
      const codeKey = normalizeMatchKey(r.code);
      const nameKey = normalizeMatchKey(r.name);

      if (codeKey && byCode.has(codeKey)) {
        productId = byCode.get(codeKey)!.id;
      } else if (byName.has(nameKey)) {
        productId = byName.get(nameKey)!.id;
      } else if (byAlias.has(nameKey)) {
        productId = byAlias.get(nameKey)!;
      } else {
        let code = r.code.trim();
        if (!code || usedCodes.has(code.toUpperCase())) {
          code = generateNextProductCode(usedCodes);
        } else {
          usedCodes.add(code.toUpperCase());
        }
        const prod: Product = {
          id: createId('prod'),
          companyId: dataset.company.id,
          code,
          name: normalizeDisplayName(r.name),
          normalizedName: nameKey,
          baseUnit: normalizeUnit(r.unit) || 'Cái',
          minStock: '0',
          createdAt: new Date().toISOString(),
        };
        newProducts.push(prod);
        byCode.set(normalizeMatchKey(prod.code), prod);
        byName.set(prod.normalizedName, prod);
        productId = prod.id;
      }

      const existingOb = dataset.openingBalances.find((o) => o.productId === productId);
      obsToSave.push({
        id: existingOb?.id ?? createId('ob'),
        companyId: dataset.company.id,
        productId,
        effectiveDate: r.effectiveDate,
        quantity: r.quantity,
        totalValue: r.totalValue,
        note: r.note || 'Nhập tồn đầu kỳ từ Excel',
      });
    }

    await importOpeningBalances(obsToSave, newProducts);
    setObExcelPreview(null);
  };

  const handleCreateAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjProductId) {
      notify('Vui lòng chọn mặt hàng kiểm kê.', 'error');
      return;
    }
    const actualRes = parseLocaleDecimal(adjActualQty);
    if (!actualRes.valid || D(actualRes.value).isNegative()) {
      notify('Tồn thực tế phải là số >= 0.', 'error');
      return;
    }
    const diff = sub(actualRes.value, systemStockForAdj.qty);
    if (diff.isZero()) {
      notify('Tồn thực tế khớp với tồn sổ sách — không phát sinh chênh lệch.', 'info');
      return;
    }
    const costOverrideRes = parseLocaleDecimal(adjUnitCostOverride);
    const voucherNo = `KK-${adjDate.replace(/-/g, '').slice(2)}-${String(
      dataset.stockAdjustments.length + 1
    ).padStart(3, '0')}`;

    const adj: StockAdjustment = {
      id: createId('adj'),
      companyId: dataset.company.id,
      voucherNo,
      adjustmentDate: adjDate,
      productId: adjProductId,
      systemQty: systemStockForAdj.qty,
      actualQty: actualRes.value,
      diffQty: toStr(diff),
      unitCostOverride: costOverrideRes.valid ? costOverrideRes.value : '0',
      reason: adjReason.trim() || 'Điều chỉnh kiểm kê',
      createdAt: new Date().toISOString(),
    };
    await addStockAdjustment(adj);
    setAdjActualQty('');
    setAdjUnitCostOverride('');
  };

  let totalObValue = D(0);
  for (const ob of dataset.openingBalances) {
    totalObValue = add(totalObValue, ob.totalValue);
  }

  return (
    <div className="space-y-3.5">
      {/* Tabs */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5">
        <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg flex-wrap">
          <button
            type="button"
            onClick={() => setTab('opening')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'opening' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Tồn đầu kỳ ({dataset.openingBalances.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('negative')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'negative' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Cảnh báo tồn âm ({ledger.negativeAlerts.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('stocktake')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'stocktake' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Kiểm kê & Điều chỉnh ({dataset.stockAdjustments.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('closing')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'closing' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Giá vốn & Khóa sổ tháng
          </button>
        </div>
      </div>

      {/* TAB 1: Opening Balances */}
      {tab === 'opening' && (
        <div className="space-y-3.5">
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-slate-200">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Nhập tồn đầu kỳ (Thủ công hoặc Excel)</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Số lượng và giá trị đầu kỳ tính theo đơn vị cơ bản của mặt hàng (giá trị chưa thuế nếu dùng phương
                  pháp khấu trừ).
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <input
                  ref={obFileRef}
                  type="file"
                  accept=".xls,.xlsx"
                  className="hidden"
                  onChange={(e) => void handleObExcelSelected(e.target.files?.[0] ?? null)}
                />
                <button
                  type="button"
                  onClick={downloadOpeningBalanceTemplate}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500" />
                  Tải mẫu Excel
                </button>
                <button
                  type="button"
                  onClick={() => obFileRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Nhập từ Excel
                </button>
              </div>
            </div>

            <form onSubmit={handleSaveManualOb} className="grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Mặt hàng</label>
                <select
                  value={obProductId}
                  onChange={(e) => setObProductId(e.target.value)}
                  className="w-full text-xs border border-slate-300 rounded-md px-2.5 py-2 bg-white"
                >
                  <option value="">-- Chọn mặt hàng --</option>
                  {dataset.products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.name} ({p.baseUnit})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Ngày đầu kỳ</label>
                <input
                  type="date"
                  value={obDate}
                  onChange={(e) => setObDate(e.target.value)}
                  className="w-full text-xs num border border-slate-300 rounded-md px-2.5 py-2"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Số lượng tồn đầu</label>
                <input
                  type="text"
                  value={obQty}
                  onChange={(e) => setObQty(e.target.value)}
                  placeholder="VD: 10"
                  className="w-full text-xs num border border-slate-300 rounded-md px-2.5 py-2"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Giá trị tồn đầu (VND)</label>
                <input
                  type="text"
                  value={obValue}
                  onChange={(e) => setObValue(e.target.value)}
                  placeholder="VD: 15000000"
                  className="w-full text-xs num border border-slate-300 rounded-md px-2.5 py-2"
                />
              </div>
              <div>
                <button
                  type="submit"
                  className="w-full inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Lưu tồn đầu
                </button>
              </div>
            </form>

            {obExcelPreview && (
              <div className="border border-slate-200 rounded-md overflow-hidden mt-3">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-900">
                    Xem trước nhập tồn đầu kỳ ({obExcelPreview.length} dòng)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setObExcelPreview(null)}
                      className="text-slate-600 hover:text-slate-900"
                    >
                      Hủy
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCommitObExcel()}
                      className="px-3 py-1 bg-blue-700 text-white rounded font-medium hover:bg-blue-800"
                    >
                      Ghi tồn đầu kỳ
                    </button>
                  </div>
                </div>
                <table className="w-full text-xs">
                  <thead className="bg-white border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="text-left px-3 py-2">Mã</th>
                      <th className="text-left px-3 py-2">Tên hàng</th>
                      <th className="text-left px-3 py-2">ĐVT</th>
                      <th className="text-left px-3 py-2">Ngày</th>
                      <th className="text-right px-3 py-2">SL</th>
                      <th className="text-right px-3 py-2">Giá trị</th>
                      <th className="text-left px-3 py-2">Kiểm tra</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {obExcelPreview.map((r) => (
                      <tr key={r.rowNumber}>
                        <td className="px-3 py-1.5 num">{r.code || '(Tự sinh)'}</td>
                        <td className="px-3 py-1.5">{r.name}</td>
                        <td className="px-3 py-1.5">{r.unit}</td>
                        <td className="px-3 py-1.5 num">{formatDisplayDate(r.effectiveDate)}</td>
                        <td className="px-3 py-1.5 text-right num">{formatQty(r.quantity)}</td>
                        <td className="px-3 py-1.5 text-right num">{formatVND(r.totalValue)}</td>
                        <td className="px-3 py-1.5">
                          {r.errors.length > 0 ? (
                            <span className="text-red-600">{r.errors.join(', ')}</span>
                          ) : (
                            <span className="text-emerald-700">Hợp lệ</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {dataset.openingBalances.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">Chưa có số dư tồn đầu kỳ nào.</div>
            ) : (
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="text-left font-medium px-4 py-2.5">Ngày hiệu lực</th>
                    <th className="text-left font-medium px-4 py-2.5">Mã hàng</th>
                    <th className="text-left font-medium px-4 py-2.5">Tên mặt hàng</th>
                    <th className="text-left font-medium px-4 py-2.5">ĐVT</th>
                    <th className="text-right font-medium px-4 py-2.5">SL đầu kỳ</th>
                    <th className="text-right font-medium px-4 py-2.5">Đơn giá BQ</th>
                    <th className="text-right font-medium px-4 py-2.5">Giá trị đầu kỳ</th>
                    <th className="text-right font-medium px-4 py-2.5">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {dataset.openingBalances.map((ob) => {
                    const p = productsById.get(ob.productId);
                    const unitCost = D(ob.quantity).isPositive() ? div(ob.totalValue, ob.quantity) : D(0);
                    return (
                      <tr key={ob.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 num">{formatDisplayDate(ob.effectiveDate)}</td>
                        <td className="px-4 py-2.5 num font-medium text-slate-900">{p?.code ?? '—'}</td>
                        <td className="px-4 py-2.5 text-slate-900">{p?.name ?? '—'}</td>
                        <td className="px-4 py-2.5 text-slate-600">{p?.baseUnit ?? '—'}</td>
                        <td className="px-4 py-2.5 text-right num font-medium">{formatQty(ob.quantity)}</td>
                        <td className="px-4 py-2.5 text-right num text-slate-600">{formatVND(unitCost)}</td>
                        <td className="px-4 py-2.5 text-right num font-semibold text-slate-900">
                          {formatVND(ob.totalValue)}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => void removeOpeningBalance(ob.id)}
                            className="text-red-600 hover:text-red-700 font-medium"
                          >
                            Xóa
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="bg-slate-50 border-t border-slate-200 font-semibold text-slate-900">
                  <tr>
                    <td colSpan={6} className="px-4 py-2.5 text-right">
                      Tổng giá trị tồn đầu kỳ
                    </td>
                    <td className="px-4 py-2.5 text-right num">{formatVND(totalObValue)}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: Negative Stock Alerts */}
      {tab === 'negative' && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
            <AlertTriangle
              className={`w-4 h-4 ${ledger.negativeAlerts.length > 0 ? 'text-red-600' : 'text-emerald-600'}`}
            />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Truy vết tồn âm chi tiết ({ledger.negativeAlerts.length} điểm phát sinh)
              </h2>
              <p className="text-xs text-slate-500">
                Chỉ rõ mặt hàng, ngày, số seri và số hóa đơn gây ra tồn âm để bổ sung tồn đầu kỳ, kiểm tra ghép mã
                hoặc quy đổi ĐVT.
              </p>
            </div>
          </div>

          {ledger.negativeAlerts.length === 0 ? (
            <div className="p-10 text-center text-xs text-emerald-700 font-medium">
              Sổ kho hợp lệ — không có bất kỳ mặt hàng nào bị tồn âm.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="text-left font-medium px-4 py-2.5">Ngày phát sinh</th>
                    <th className="text-left font-medium px-4 py-2.5">Mã & Tên mặt hàng</th>
                    <th className="text-left font-medium px-4 py-2.5">Số seri / Số HĐ gây âm</th>
                    <th className="text-left font-medium px-4 py-2.5">Đối tác</th>
                    <th className="text-right font-medium px-4 py-2.5">Tồn trước xuất</th>
                    <th className="text-right font-medium px-4 py-2.5">SL xuất</th>
                    <th className="text-right font-medium px-4 py-2.5">Tồn sau (Âm)</th>
                    <th className="text-right font-medium px-4 py-2.5">Truy vết</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ledger.negativeAlerts.map((a) => (
                    <tr key={a.id} className="hover:bg-red-50/40">
                      <td className="px-4 py-2.5 num whitespace-nowrap">{formatDisplayDate(a.date)}</td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-slate-900">{a.productName}</div>
                        <div className="num text-slate-500">
                          {a.productCode} · {a.baseUnit}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 num font-medium text-slate-900 whitespace-nowrap">
                        {a.voucherLabel}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700 max-w-[220px] truncate">{a.partnerName}</td>
                      <td className="px-4 py-2.5 text-right num text-slate-600">{formatQty(a.qtyBefore)}</td>
                      <td className="px-4 py-2.5 text-right num text-slate-900">{formatQty(a.outQty)}</td>
                      <td className="px-4 py-2.5 text-right num font-semibold text-red-600">
                        {formatQty(a.qtyAfter)}
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            navigate({ view: 'reports', tab: 'stockcard', productId: a.productId })
                          }
                          className="text-blue-700 hover:underline font-medium"
                        >
                          Thẻ kho
                        </button>
                        {a.invoiceId && (
                          <button
                            type="button"
                            onClick={() =>
                              navigate({ view: 'vouchers', tab: 'invoices', invoiceId: a.invoiceId })
                            }
                            className="text-slate-600 hover:text-slate-900 font-medium"
                          >
                            Hóa đơn
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 3: Stocktake & Adjustment */}
      {tab === 'stocktake' && (
        <div className="space-y-3.5">
          <form
            onSubmit={handleCreateAdjustment}
            className="bg-white border border-slate-200 rounded-lg p-4 space-y-3"
          >
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Lập phiếu điều chỉnh sau kiểm kê</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Hệ thống tự tính tồn sổ sách tại ngày kiểm kê và sinh bút toán điều chỉnh tăng (thừa) hoặc giảm
                (thiếu) theo chênh lệch.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Ngày kiểm kê</label>
                <input
                  type="date"
                  value={adjDate}
                  onChange={(e) => setAdjDate(e.target.value)}
                  className="w-full text-xs num border border-slate-300 rounded-md px-2.5 py-2"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Mặt hàng</label>
                <select
                  value={adjProductId}
                  onChange={(e) => setAdjProductId(e.target.value)}
                  className="w-full text-xs border border-slate-300 rounded-md px-2.5 py-2 bg-white"
                >
                  <option value="">-- Chọn mặt hàng --</option>
                  {dataset.products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.name} ({p.baseUnit})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Tồn sổ sách</label>
                <div className="px-2.5 py-2 text-xs num font-semibold bg-slate-100 border border-slate-200 rounded-md text-slate-800">
                  {formatQty(systemStockForAdj.qty)}
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Tồn thực tế</label>
                <input
                  type="text"
                  value={adjActualQty}
                  onChange={(e) => setAdjActualQty(e.target.value)}
                  placeholder="Nhập số đếm"
                  className="w-full text-xs num border border-slate-300 rounded-md px-2.5 py-2"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Chênh lệch</label>
                <div
                  className={`px-2.5 py-2 text-xs num font-semibold bg-slate-50 border border-slate-200 rounded-md ${
                    adjDiffPreview && D(adjDiffPreview).isNegative()
                      ? 'text-red-600'
                      : adjDiffPreview && D(adjDiffPreview).isPositive()
                      ? 'text-emerald-700'
                      : 'text-slate-600'
                  }`}
                >
                  {adjDiffPreview !== null
                    ? `${D(adjDiffPreview).isPositive() ? '+' : ''}${formatQty(adjDiffPreview)}`
                    : '—'}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
              <div className="md:col-span-3">
                <label className="block text-xs font-medium text-slate-700 mb-1">Lý do điều chỉnh</label>
                <input
                  type="text"
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  className="w-full text-xs border border-slate-300 rounded-md px-2.5 py-2"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Đơn giá nhập thừa (nếu mặt hàng chưa có giá vốn)
                </label>
                <input
                  type="text"
                  value={adjUnitCostOverride}
                  onChange={(e) => setAdjUnitCostOverride(e.target.value)}
                  placeholder={`Mặc định dùng giá vốn ${formatVND(systemStockForAdj.unitCost)} đ`}
                  className="w-full text-xs num border border-slate-300 rounded-md px-2.5 py-2"
                />
              </div>
              <div>
                <button
                  type="submit"
                  className="w-full px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 whitespace-nowrap"
                >
                  Lập phiếu điều chỉnh
                </button>
              </div>
            </div>
          </form>

          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {dataset.stockAdjustments.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">Chưa có phiếu điều chỉnh kiểm kê nào.</div>
            ) : (
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="text-left font-medium px-4 py-2.5">Ngày</th>
                    <th className="text-left font-medium px-4 py-2.5">Số phiếu</th>
                    <th className="text-left font-medium px-4 py-2.5">Mặt hàng</th>
                    <th className="text-right font-medium px-4 py-2.5">Sổ sách</th>
                    <th className="text-right font-medium px-4 py-2.5">Thực tế</th>
                    <th className="text-right font-medium px-4 py-2.5">Chênh lệch</th>
                    <th className="text-left font-medium px-4 py-2.5">Lý do</th>
                    <th className="text-right font-medium px-4 py-2.5">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {dataset.stockAdjustments.map((adj) => {
                    const p = productsById.get(adj.productId);
                    const neg = D(adj.diffQty).isNegative();
                    return (
                      <tr key={adj.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 num">{formatDisplayDate(adj.adjustmentDate)}</td>
                        <td className="px-4 py-2.5 num font-medium text-slate-900">{adj.voucherNo}</td>
                        <td className="px-4 py-2.5">
                          <span className="num text-slate-500 mr-1.5">{p?.code}</span>
                          <span className="font-medium text-slate-900">{p?.name ?? '—'}</span>
                        </td>
                        <td className="px-4 py-2.5 text-right num text-slate-600">
                          {formatQty(adj.systemQty)}
                        </td>
                        <td className="px-4 py-2.5 text-right num text-slate-900">
                          {formatQty(adj.actualQty)}
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right num font-semibold ${
                            neg ? 'text-red-600' : 'text-emerald-700'
                          }`}
                        >
                          {neg ? '' : '+'}
                          {formatQty(adj.diffQty)}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">{adj.reason}</td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => void removeStockAdjustment(adj.id)}
                            className="text-red-600 hover:text-red-700 font-medium"
                          >
                            Xóa
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>
        </div>
      )}

      {/* TAB 4: Costing Method & Monthly Period Closing */}
      {tab === 'closing' && (
        <div className="space-y-3.5">
          <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Phương pháp tính giá vốn xuất kho</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Khi thay đổi phương pháp, hệ thống tự động tính lại toàn bộ các tháng chưa khóa sổ bằng số học thập
                phân chính xác (Decimal). Các tháng đã khóa sổ giữ nguyên số dư chốt.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              {COSTING_OPTIONS.map((opt) => {
                const active = dataset.company.costingMethod === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => void changeCostingMethod(opt.id)}
                    className={`text-left p-4 rounded-lg border transition-colors ${
                      active
                        ? 'border-blue-600 bg-blue-50/40'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900">{opt.title}</span>
                      {active && <span className="text-[11px] font-semibold text-blue-700">Đang chọn</span>}
                    </div>
                    <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">{opt.desc}</p>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Khóa sổ theo kỳ tháng</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Chốt số dư tồn cuối tháng, khóa nhập/hủy/chỉnh sửa chứng từ thuộc tháng đã khóa.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <input
                  type="month"
                  value={manualPeriod}
                  onChange={(e) => setManualPeriod(e.target.value)}
                  className="text-xs num border border-slate-300 rounded-md px-2.5 py-1.5"
                />
              </div>
            </div>

            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="text-left font-medium px-4 py-2.5">Kỳ kế toán</th>
                  <th className="text-right font-medium px-4 py-2.5">Số hóa đơn trong kỳ</th>
                  <th className="text-left font-medium px-4 py-2.5">Trạng thái</th>
                  <th className="text-left font-medium px-4 py-2.5">Phương pháp chốt / Thời điểm</th>
                  <th className="text-right font-medium px-4 py-2.5">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {allPeriods.map((pk) => {
                  const closed = closedMap.get(pk);
                  const invCount = dataset.invoices.filter((i) => i.invoiceDate.startsWith(pk)).length;
                  const canUnlock = closed && pk === latestClosedPeriodKey;

                  return (
                    <tr key={pk} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-semibold text-slate-900 whitespace-nowrap">
                        {formatPeriodLabel(pk)} <span className="num text-slate-400 font-normal">({pk})</span>
                      </td>
                      <td className="px-4 py-2.5 text-right num text-slate-700">{invCount}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        {closed ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <Lock className="w-3.5 h-3.5" />
                            Đã khóa sổ
                          </span>
                        ) : (
                          <span className="text-slate-500">Đang mở</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">
                        {closed ? (
                          <span>
                            {closed.costingMethod === 'FIFO'
                              ? 'FIFO'
                              : closed.costingMethod === 'WEIGHTED_MOVING'
                              ? 'BQ tức thời'
                              : 'BQ cuối tháng'}{' '}
                            · {new Date(closed.closedAt).toLocaleString('vi-VN')}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        {closed ? (
                          canUnlock ? (
                            <button
                              type="button"
                              onClick={() => void unlockPeriod(pk)}
                              className="inline-flex items-center gap-1 text-amber-700 hover:text-amber-800 font-medium"
                            >
                              <Unlock className="w-3.5 h-3.5" />
                              Mở khóa kỳ
                            </button>
                          ) : (
                            <span className="text-slate-400">Mở kỳ mới nhất trước</span>
                          )
                        ) : (
                          <button
                            type="button"
                            onClick={() => void lockPeriod(pk)}
                            className="inline-flex items-center gap-1 px-3 py-1 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800"
                          >
                            <Lock className="w-3 h-3" />
                            Khóa sổ tháng
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        </div>
      )}
    </div>
  );
};
