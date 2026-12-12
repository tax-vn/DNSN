import React, { useEffect, useMemo, useState } from 'react';
import { GitMerge, Plus, Search, Trash2, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { ClassificationRule, LineType, Product, UomConversion } from '../types/inventory';
import { formatQty, formatVND, parseLocaleDecimal } from '../utils/decimal';
import {
  computeNameSimilarity,
  createId,
  normalizeMatchKey,
  normalizeSpaces,
  normalizeUnit,
} from '../utils/normalize';

const LINE_TYPE_LABELS: Record<LineType, string> = {
  INVENTORY: 'Hàng tồn kho',
  EXPENSE: 'Chi phí, dùng ngay',
  SERVICE: 'Dịch vụ',
  NOTE: 'Ghi chú',
};

export const CatalogView: React.FC = () => {
  const {
    dataset,
    ledger,
    navContext,
    navigate,
    upsertProduct,
    removeProduct,
    mergeProductInto,
    dismissMergeSuggestion,
    addAlias,
    removeAlias,
    upsertUomConversion,
    removeUomConversion,
    upsertClassificationRule,
    removeClassificationRule,
    generateNextProductCode,
    notify,
  } = useApp();

  const [tab, setTab] = useState<'products' | 'merge' | 'uom' | 'rules'>('products');
  const [search, setSearch] = useState('');
  const [similarityThreshold, setSimilarityThreshold] = useState(58);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [isNewProduct, setIsNewProduct] = useState(false);

  // Sub-forms inside drawer
  const [newAliasText, setNewAliasText] = useState('');
  const [newFromUnit, setNewFromUnit] = useState('');
  const [newFactor, setNewFactor] = useState('');

  // Quick UoM form
  const [quickUomProductId, setQuickUomProductId] = useState('');
  const [quickUomFrom, setQuickUomFrom] = useState('');
  const [quickUomFactor, setQuickUomFactor] = useState('');

  // Quick Rule form
  const [newRuleName, setNewRuleName] = useState('');
  const [newRuleType, setNewRuleType] = useState<LineType>('SERVICE');

  useEffect(() => {
    if (navContext.tab === 'products' || navContext.tab === 'merge' || navContext.tab === 'uom' || navContext.tab === 'rules') {
      setTab(navContext.tab);
    }
  }, [navContext]);

  const aliasCountByProduct = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of dataset?.productAliases ?? []) {
      map.set(a.productId, (map.get(a.productId) ?? 0) + 1);
    }
    return map;
  }, [dataset?.productAliases]);

  const uomCountByProduct = useMemo(() => {
    const map = new Map<string, number>();
    for (const u of dataset?.uomConversions ?? []) {
      map.set(u.productId, (map.get(u.productId) ?? 0) + 1);
    }
    return map;
  }, [dataset?.uomConversions]);

  const lineCountByProduct = useMemo(() => {
    const map = new Map<string, number>();
    for (const l of dataset?.invoiceLines ?? []) {
      if (l.productId) map.set(l.productId, (map.get(l.productId) ?? 0) + 1);
    }
    return map;
  }, [dataset?.invoiceLines]);

  const filteredProducts = useMemo(() => {
    if (!dataset) return [];
    const q = normalizeMatchKey(search);
    if (!q) return dataset.products;
    return dataset.products.filter((p) => {
      if (normalizeMatchKey(p.code).includes(q) || p.normalizedName.includes(q)) return true;
      const aliases = dataset.productAliases.filter((a) => a.productId === p.id);
      return aliases.some((a) => a.normalizedAlias.includes(q));
    });
  }, [dataset, search]);

  // Fuzzy merge suggestions (NEVER auto-merged; user reviews and picks master)
  const mergeSuggestions = useMemo(() => {
    if (!dataset) return [];
    const prods = dataset.products;
    const dismissedSet = new Set(dataset.dismissedMergePairs.map((d) => d.id));
    const pairs: { a: Product; b: Product; score: number }[] = [];

    for (let i = 0; i < prods.length; i++) {
      for (let j = i + 1; j < prods.length; j++) {
        const a = prods[i];
        const b = prods[j];
        const [minId, maxId] = [a.id, b.id].sort();
        if (dismissedSet.has(`${dataset.company.id}|${minId}|${maxId}`)) continue;
        const score = computeNameSimilarity(a.name, b.name);
        if (score >= similarityThreshold) {
          pairs.push({ a, b, score });
        }
      }
    }

    return pairs.sort((x, y) => y.score - x.score).slice(0, 60);
  }, [dataset, similarityThreshold]);

  if (!dataset) return null;

  const productsById = new Map(dataset.products.map((p) => [p.id, p]));

  const openCreateProduct = () => {
    setIsNewProduct(true);
    setEditingProduct({
      id: createId('prod'),
      companyId: dataset.company.id,
      code: generateNextProductCode(),
      name: '',
      normalizedName: '',
      baseUnit: 'Cái',
      minStock: '0',
      note: '',
      createdAt: new Date().toISOString(),
    });
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct) return;
    if (!normalizeSpaces(editingProduct.name)) {
      notify('Vui lòng nhập tên hàng hóa.', 'error');
      return;
    }
    const minRes = parseLocaleDecimal(editingProduct.minStock);
    if (!minRes.valid) {
      notify('Mức tồn tối thiểu không hợp lệ.', 'error');
      return;
    }
    await upsertProduct({
      ...editingProduct,
      code: normalizeSpaces(editingProduct.code) || generateNextProductCode(),
      minStock: minRes.value,
    });
    setEditingProduct(null);
    setIsNewProduct(false);
  };

  const handleAddQuickUom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickUomProductId || !quickUomFrom.trim()) {
      notify('Vui lòng chọn mặt hàng và nhập đơn vị quy đổi.', 'error');
      return;
    }
    const facRes = parseLocaleDecimal(quickUomFactor);
    if (!facRes.valid || Number(facRes.value) <= 0) {
      notify('Hệ số quy đổi phải lớn hơn 0.', 'error');
      return;
    }
    const conv: UomConversion = {
      id: createId('uom'),
      companyId: dataset.company.id,
      productId: quickUomProductId,
      fromUnit: normalizeUnit(quickUomFrom),
      toBaseFactor: facRes.value,
      createdAt: new Date().toISOString(),
    };
    await upsertUomConversion(conv);
    setQuickUomFrom('');
    setQuickUomFactor('');
  };

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = normalizeSpaces(newRuleName);
    if (!clean) return;
    const kw = normalizeMatchKey(clean);
    const rule: ClassificationRule = {
      id: `${dataset.company.id}|${kw}`,
      companyId: dataset.company.id,
      normalizedKeyword: kw,
      sampleName: clean,
      lineType: newRuleType,
      updatedAt: new Date().toISOString(),
    };
    await upsertClassificationRule(rule);
    setNewRuleName('');
  };

  return (
    <div className="space-y-5">
      {/* Sub-navigation bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg self-start flex-wrap">
          <button
            type="button"
            onClick={() => setTab('products')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'products' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Danh mục hàng hóa ({dataset.products.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('merge')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'merge' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Gợi ý ghép tên ({mergeSuggestions.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('uom')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'uom' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Quy đổi ĐVT ({dataset.uomConversions.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('rules')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'rules' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Quy tắc phân loại ({dataset.classificationRules.length})
          </button>
        </div>

        {tab === 'products' && (
          <div className="flex items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm mã, tên hàng, alias..."
                className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white w-60 focus:outline-none focus:border-blue-600"
              />
            </div>
            <button
              type="button"
              onClick={openCreateProduct}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Thêm mặt hàng
            </button>
          </div>
        )}
      </div>

      {/* TAB 1: Product Catalog */}
      {tab === 'products' && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          {filteredProducts.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              Chưa có mặt hàng nào. Danh mục sẽ tự sinh mã khi bạn nhập bảng kê Excel hoặc bấm &quot;Thêm mặt hàng&quot;.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="text-left font-medium px-4 py-2.5">Mã hàng</th>
                    <th className="text-left font-medium px-4 py-2.5">Tên hàng hóa chuẩn</th>
                    <th className="text-left font-medium px-4 py-2.5">ĐVT chuẩn</th>
                    <th className="text-right font-medium px-4 py-2.5">Tồn hiện tại</th>
                    <th className="text-right font-medium px-4 py-2.5">Giá trị tồn</th>
                    <th className="text-right font-medium px-4 py-2.5">Tồn tối thiểu</th>
                    <th className="text-left font-medium px-4 py-2.5">Alias / Quy đổi</th>
                    <th className="text-right font-medium px-4 py-2.5">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredProducts.map((p) => {
                    const st = ledger.currentStockByProduct[p.id];
                    const qty = st?.qty ?? '0';
                    const val = st?.value ?? '0';
                    const aliasCount = aliasCountByProduct.get(p.id) ?? 0;
                    const uomCount = uomCountByProduct.get(p.id) ?? 0;
                    return (
                      <tr key={p.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 num font-semibold text-slate-900 whitespace-nowrap">
                          {p.code}
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="font-medium text-slate-900">{p.name}</div>
                          {p.note && <div className="text-[11px] text-slate-500">{p.note}</div>}
                        </td>
                        <td className="px-4 py-2.5 text-slate-700 whitespace-nowrap">{p.baseUnit}</td>
                        <td
                          className={`px-4 py-2.5 text-right num font-medium ${
                            Number(qty) < 0 ? 'text-red-600' : 'text-slate-900'
                          }`}
                        >
                          {formatQty(qty)}
                        </td>
                        <td className="px-4 py-2.5 text-right num text-slate-800">{formatVND(val)}</td>
                        <td className="px-4 py-2.5 text-right num text-slate-600">{formatQty(p.minStock)}</td>
                        <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">
                          <span className="num">{aliasCount}</span> alias · <span className="num">{uomCount}</span> quy đổi
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-3">
                          <button
                            type="button"
                            onClick={() => {
                              setIsNewProduct(false);
                              setEditingProduct({ ...p });
                            }}
                            className="text-blue-700 hover:underline font-medium"
                          >
                            Sửa / Alias / ĐVT
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              navigate({ view: 'reports', tab: 'stockcard', productId: p.id })
                            }
                            className="text-slate-600 hover:text-slate-900 font-medium"
                          >
                            Thẻ kho
                          </button>
                          {(lineCountByProduct.get(p.id) ?? 0) === 0 && (
                            <button
                              type="button"
                              onClick={() => void removeProduct(p.id)}
                              className="text-red-600 hover:text-red-700"
                              title="Xóa mặt hàng chưa phát sinh chứng từ"
                            >
                              Xóa
                            </button>
                          )}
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

      {/* TAB 2: Fuzzy Merge Suggestions */}
      {tab === 'merge' && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Gợi ý ghép tên hàng gần giống (Không tự động ghép)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Khi ghép, toàn bộ hóa đơn, tồn đầu kỳ và kiểm kê của mã phụ sẽ chuyển về mã chuẩn và lưu tên cũ vào
                bảng Alias để các lần nhập Excel sau tự nhận diện.
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs text-slate-600 shrink-0">
              <span>Độ giống tối thiểu:</span>
              <select
                value={similarityThreshold}
                onChange={(e) => setSimilarityThreshold(Number(e.target.value))}
                className="border border-slate-300 rounded px-2 py-1 text-xs num bg-white"
              >
                <option value={50}>50%</option>
                <option value={58}>58%</option>
                <option value={65}>65%</option>
                <option value={75}>75%</option>
              </select>
            </div>
          </div>

          {mergeSuggestions.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              Không phát hiện cặp mặt hàng nào có tên gần giống ở ngưỡng {similarityThreshold}%.
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {mergeSuggestions.map(({ a, b, score }) => {
                const countA = lineCountByProduct.get(a.id) ?? 0;
                const countB = lineCountByProduct.get(b.id) ?? 0;
                const stA = ledger.currentStockByProduct[a.id]?.qty ?? '0';
                const stB = ledger.currentStockByProduct[b.id]?.qty ?? '0';

                return (
                  <div
                    key={`${a.id}_${b.id}`}
                    className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/50"
                  >
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 flex-1">
                      <div className="border border-slate-200 rounded-md p-3 bg-white">
                        <div className="flex items-center justify-between text-xs text-slate-500">
                          <span className="num font-semibold text-slate-900">{a.code}</span>
                          <span>
                            ĐVT: {a.baseUnit} · Tồn: <span className="num">{formatQty(stA)}</span> ·{' '}
                            <span className="num">{countA}</span> dòng HĐ
                          </span>
                        </div>
                        <div className="mt-1 text-sm font-medium text-slate-900">{a.name}</div>
                      </div>

                      <div className="border border-slate-200 rounded-md p-3 bg-white">
                        <div className="flex items-center justify-between text-xs text-slate-500">
                          <span className="num font-semibold text-slate-900">{b.code}</span>
                          <span>
                            ĐVT: {b.baseUnit} · Tồn: <span className="num">{formatQty(stB)}</span> ·{' '}
                            <span className="num">{countB}</span> dòng HĐ
                          </span>
                        </div>
                        <div className="mt-1 text-sm font-medium text-slate-900">{b.name}</div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
                      <span className="text-xs text-slate-500 mr-1">
                        Giống <strong className="num text-slate-900">{score}%</strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => void mergeProductInto(b.id, a.id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 whitespace-nowrap"
                      >
                        <GitMerge className="w-3.5 h-3.5" />
                        Giữ {a.code}
                      </button>
                      <button
                        type="button"
                        onClick={() => void mergeProductInto(a.id, b.id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
                      >
                        <GitMerge className="w-3.5 h-3.5" />
                        Giữ {b.code}
                      </button>
                      <button
                        type="button"
                        onClick={() => void dismissMergeSuggestion(a.id, b.id)}
                        className="px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 whitespace-nowrap"
                      >
                        Giữ riêng
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB 3: UoM Conversions */}
      {tab === 'uom' && (
        <div className="space-y-5">
          <form
            onSubmit={handleAddQuickUom}
            className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 md:grid-cols-4 gap-3 items-end"
          >
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Mặt hàng</label>
              <select
                value={quickUomProductId}
                onChange={(e) => setQuickUomProductId(e.target.value)}
                className="w-full text-xs border border-slate-300 rounded-md px-2.5 py-2 bg-white"
              >
                <option value="">-- Chọn mặt hàng --</option>
                {dataset.products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.name} (ĐVT chuẩn: {p.baseUnit})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                1 Đơn vị trên hóa đơn (VD: Hộp, Thùng)
              </label>
              <input
                type="text"
                value={quickUomFrom}
                onChange={(e) => setQuickUomFrom(e.target.value)}
                placeholder="VD: Hộp"
                className="w-full text-xs border border-slate-300 rounded-md px-2.5 py-2"
              />
            </div>
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Bằng bao nhiêu ĐVT chuẩn
                </label>
                <input
                  type="text"
                  value={quickUomFactor}
                  onChange={(e) => setQuickUomFactor(e.target.value)}
                  placeholder="VD: 10"
                  className="w-full text-xs num border border-slate-300 rounded-md px-2.5 py-2"
                />
              </div>
              <button
                type="submit"
                className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 whitespace-nowrap"
              >
                Lưu quy đổi
              </button>
            </div>
          </form>

          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {dataset.uomConversions.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Chưa có quy tắc quy đổi đơn vị tính nào (VD: mua theo Hộp, bán lẻ theo Cái → khai báo 1 Hộp = 10 Cái).
              </div>
            ) : (
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="text-left font-medium px-4 py-2.5">Mã hàng</th>
                    <th className="text-left font-medium px-4 py-2.5">Tên mặt hàng</th>
                    <th className="text-left font-medium px-4 py-2.5">Tỷ lệ quy đổi</th>
                    <th className="text-right font-medium px-4 py-2.5">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {dataset.uomConversions.map((c) => {
                    const p = productsById.get(c.productId);
                    return (
                      <tr key={c.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 num font-medium text-slate-900">{p?.code ?? '—'}</td>
                        <td className="px-4 py-2.5 text-slate-800">{p?.name ?? '—'}</td>
                        <td className="px-4 py-2.5 font-medium text-slate-900">
                          1 {c.fromUnit} = <span className="num text-blue-700">{formatQty(c.toBaseFactor)}</span>{' '}
                          {p?.baseUnit ?? ''}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => void removeUomConversion(c.id)}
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

      {/* TAB 4: Remembered Classification Rules */}
      {tab === 'rules' && (
        <div className="space-y-5">
          <form
            onSubmit={handleAddRule}
            className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row gap-3 items-end"
          >
            <div className="flex-1 w-full">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Tên hàng / Diễn giải trên hóa đơn
              </label>
              <input
                type="text"
                value={newRuleName}
                onChange={(e) => setNewRuleName(e.target.value)}
                placeholder="VD: Công thợ sửa chữa điện, Phí vận chuyển, Băng keo điện..."
                className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
              />
            </div>
            <div className="w-full sm:w-52">
              <label className="block text-xs font-medium text-slate-700 mb-1">Phân loại tự động</label>
              <select
                value={newRuleType}
                onChange={(e) => setNewRuleType(e.target.value as LineType)}
                className="w-full text-xs border border-slate-300 rounded-md px-2.5 py-2 bg-white"
              >
                {(Object.keys(LINE_TYPE_LABELS) as LineType[]).map((lt) => (
                  <option key={lt} value={lt}>
                    {LINE_TYPE_LABELS[lt]}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 whitespace-nowrap"
            >
              Thêm quy tắc
            </button>
          </form>

          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {dataset.classificationRules.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Chưa có quy tắc tùy chỉnh nào. Các dòng bạn chọn &quot;Ghi nhớ&quot; khi nhập bảng kê sẽ tự động xuất
                hiện tại đây.
              </div>
            ) : (
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="text-left font-medium px-4 py-2.5">Tên mẫu trên bảng kê</th>
                    <th className="text-left font-medium px-4 py-2.5">Từ khóa chuẩn hóa</th>
                    <th className="text-left font-medium px-4 py-2.5">Nhóm phân loại</th>
                    <th className="text-right font-medium px-4 py-2.5">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {dataset.classificationRules.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-medium text-slate-900">{r.sampleName}</td>
                      <td className="px-4 py-2.5 num text-slate-500">{r.normalizedKeyword}</td>
                      <td className="px-4 py-2.5">
                        <select
                          value={r.lineType}
                          onChange={(e) =>
                            void upsertClassificationRule({
                              ...r,
                              lineType: e.target.value as LineType,
                            })
                          }
                          className="text-xs border border-slate-200 rounded px-2 py-1 bg-white"
                        >
                          {(Object.keys(LINE_TYPE_LABELS) as LineType[]).map((lt) => (
                            <option key={lt} value={lt}>
                              {LINE_TYPE_LABELS[lt]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => void removeClassificationRule(r.id)}
                          className="text-red-600 hover:text-red-700 font-medium"
                        >
                          Xóa
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>
      )}

      {/* Product Detail / Edit / Alias / UoM Drawer Modal */}
      {editingProduct && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex justify-end">
          <div className="bg-white w-full max-w-lg h-full border-l border-slate-200 flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {isNewProduct ? 'Thêm mặt hàng mới' : `Chỉnh sửa ${editingProduct.code}`}
              </h3>
              <button
                type="button"
                onClick={() => setEditingProduct(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-6">
              <form id="product-form" onSubmit={handleSaveProduct} className="space-y-3.5">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Mã hàng</label>
                    <input
                      type="text"
                      value={editingProduct.code}
                      onChange={(e) => setEditingProduct({ ...editingProduct, code: e.target.value })}
                      className="w-full text-xs num border border-slate-300 rounded-md px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">ĐVT cơ bản</label>
                    <input
                      type="text"
                      value={editingProduct.baseUnit}
                      onChange={(e) => setEditingProduct({ ...editingProduct, baseUnit: e.target.value })}
                      className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Tên hàng chuẩn</label>
                  <input
                    type="text"
                    required
                    value={editingProduct.name}
                    onChange={(e) => setEditingProduct({ ...editingProduct, name: e.target.value })}
                    className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Mức tồn tối thiểu</label>
                    <input
                      type="text"
                      value={editingProduct.minStock}
                      onChange={(e) => setEditingProduct({ ...editingProduct, minStock: e.target.value })}
                      className="w-full text-xs num border border-slate-300 rounded-md px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Ghi chú</label>
                    <input
                      type="text"
                      value={editingProduct.note ?? ''}
                      onChange={(e) => setEditingProduct({ ...editingProduct, note: e.target.value })}
                      className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
                    />
                  </div>
                </div>
              </form>

              {!isNewProduct && (
                <>
                  {/* Aliases section */}
                  <div className="pt-4 border-t border-slate-200 space-y-2.5">
                    <h4 className="text-xs font-semibold text-slate-900">
                      Tên gọi khác đã ghép (Alias)
                    </h4>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={newAliasText}
                        onChange={(e) => setNewAliasText(e.target.value)}
                        placeholder="Thêm tên gọi khác trên hóa đơn NCC..."
                        className="flex-1 text-xs border border-slate-300 rounded-md px-2.5 py-1.5"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          if (!newAliasText.trim()) return;
                          await addAlias(editingProduct.id, newAliasText);
                          setNewAliasText('');
                        }}
                        className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
                      >
                        Thêm Alias
                      </button>
                    </div>
                    <ul className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                      {dataset.productAliases.filter((a) => a.productId === editingProduct.id).length === 0 ? (
                        <li className="px-3 py-2.5 text-xs text-slate-400">Chưa có tên gọi khác.</li>
                      ) : (
                        dataset.productAliases
                          .filter((a) => a.productId === editingProduct.id)
                          .map((a) => (
                            <li
                              key={a.id}
                              className="px-3 py-2 text-xs flex items-center justify-between gap-2"
                            >
                              <span className="text-slate-800">{a.aliasName}</span>
                              <button
                                type="button"
                                onClick={() => void removeAlias(a.id)}
                                className="text-slate-400 hover:text-red-600"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </li>
                          ))
                      )}
                    </ul>
                  </div>

                  {/* UoM conversions section */}
                  <div className="pt-4 border-t border-slate-200 space-y-2.5">
                    <h4 className="text-xs font-semibold text-slate-900">
                      Quy đổi đơn vị tính về {editingProduct.baseUnit}
                    </h4>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={newFromUnit}
                        onChange={(e) => setNewFromUnit(e.target.value)}
                        placeholder="ĐVT (VD: Hộp)"
                        className="w-28 text-xs border border-slate-300 rounded-md px-2.5 py-1.5"
                      />
                      <input
                        type="text"
                        value={newFactor}
                        onChange={(e) => setNewFactor(e.target.value)}
                        placeholder={`= ? ${editingProduct.baseUnit}`}
                        className="flex-1 text-xs num border border-slate-300 rounded-md px-2.5 py-1.5"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          const fac = parseLocaleDecimal(newFactor);
                          if (!newFromUnit.trim() || !fac.valid || Number(fac.value) <= 0) {
                            notify('Nhập ĐVT và hệ số > 0.', 'error');
                            return;
                          }
                          await upsertUomConversion({
                            id: createId('uom'),
                            companyId: dataset.company.id,
                            productId: editingProduct.id,
                            fromUnit: normalizeUnit(newFromUnit),
                            toBaseFactor: fac.value,
                            createdAt: new Date().toISOString(),
                          });
                          setNewFromUnit('');
                          setNewFactor('');
                        }}
                        className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
                      >
                        Thêm
                      </button>
                    </div>
                    <ul className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                      {dataset.uomConversions.filter((u) => u.productId === editingProduct.id).length === 0 ? (
                        <li className="px-3 py-2.5 text-xs text-slate-400">Chưa có quy đổi ĐVT.</li>
                      ) : (
                        dataset.uomConversions
                          .filter((u) => u.productId === editingProduct.id)
                          .map((u) => (
                            <li
                              key={u.id}
                              className="px-3 py-2 text-xs flex items-center justify-between gap-2"
                            >
                              <span>
                                1 {u.fromUnit} ={' '}
                                <strong className="num text-blue-700">{formatQty(u.toBaseFactor)}</strong>{' '}
                                {editingProduct.baseUnit}
                              </span>
                              <button
                                type="button"
                                onClick={() => void removeUomConversion(u.id)}
                                className="text-slate-400 hover:text-red-600"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </li>
                          ))
                      )}
                    </ul>
                  </div>
                </>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingProduct(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                form="product-form"
                className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800"
              >
                Lưu mặt hàng
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
