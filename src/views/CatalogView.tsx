import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  Download,
  Edit3,
  FileSpreadsheet,
  GitMerge,
  Lock,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { useApp } from '../context/AppContext';
import { ClassificationRule, LineType, Product, ProductAlias, UomConversion } from '../types/inventory';
import { D, formatQty, formatVND, parseLocaleDecimal } from '../utils/decimal';
import { readExcelWorkbook } from '../utils/excelDecrypt';
import {
  computeNameSimilarity,
  createId,
  normalizeDisplayName,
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
    updateProductsBatch,
    removeProductsBatch,
    importProductsBatch,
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

  const excelImportInputRef = useRef<HTMLInputElement | null>(null);

  const [tab, setTab] = useState<'products' | 'merge' | 'uom' | 'rules'>('products');
  const [search, setSearch] = useState('');
  const [similarityThreshold, setSimilarityThreshold] = useState(58);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [isNewProduct, setIsNewProduct] = useState(false);

  // Batch selection & batch edit/delete states
  const [selectedProductIds, setSelectedProductIds] = useState<Set<string>>(new Set());
  const [showBulkEditModal, setShowBulkEditModal] = useState(false);
  const [bulkApplyUnit, setBulkApplyUnit] = useState(false);
  const [bulkBaseUnit, setBulkBaseUnit] = useState('');
  const [bulkApplyMinStock, setBulkApplyMinStock] = useState(false);
  const [bulkMinStock, setBulkMinStock] = useState('0');
  const [bulkApplyNote, setBulkApplyNote] = useState(false);
  const [bulkNote, setBulkNote] = useState('');
  const [showBulkDeleteModal, setShowBulkDeleteModal] = useState(false);
  const [importingExcel, setImportingExcel] = useState(false);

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

  const txStatsByProduct = useMemo(() => {
    const map = new Map<string, { invoiceLines: number; openingBalances: number; adjustments: number; total: number }>();
    const bump = (productId: string | null | undefined, field: 'invoiceLines' | 'openingBalances' | 'adjustments') => {
      if (!productId) return;
      const prev = map.get(productId) ?? { invoiceLines: 0, openingBalances: 0, adjustments: 0, total: 0 };
      prev[field] += 1;
      prev.total += 1;
      map.set(productId, prev);
    };
    for (const l of dataset?.invoiceLines ?? []) bump(l.productId, 'invoiceLines');
    for (const o of dataset?.openingBalances ?? []) bump(o.productId, 'openingBalances');
    for (const a of dataset?.stockAdjustments ?? []) bump(a.productId, 'adjustments');
    return map;
  }, [dataset?.invoiceLines, dataset?.openingBalances, dataset?.stockAdjustments]);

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
  const validSelectedIds = Array.from(selectedProductIds).filter((id) => productsById.has(id));
  const selectedLockedCount = validSelectedIds.filter((id) => (txStatsByProduct.get(id)?.total ?? 0) > 0).length;
  const selectedDeletableCount = validSelectedIds.length - selectedLockedCount;
  const allVisibleProductsSelected =
    filteredProducts.length > 0 && filteredProducts.every((p) => selectedProductIds.has(p.id));

  const toggleSelectAllProducts = () => {
    const next = new Set(selectedProductIds);
    if (allVisibleProductsSelected) {
      for (const p of filteredProducts) next.delete(p.id);
    } else {
      for (const p of filteredProducts) next.add(p.id);
    }
    setSelectedProductIds(next);
  };

  const toggleSelectProduct = (productId: string) => {
    const next = new Set(selectedProductIds);
    if (next.has(productId)) next.delete(productId);
    else next.add(productId);
    setSelectedProductIds(next);
  };

  const handleBulkEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (validSelectedIds.length === 0) return;
    if (!bulkApplyUnit && !bulkApplyMinStock && !bulkApplyNote) {
      notify('Vui lòng tích chọn ít nhất 1 trường cần sửa hàng loạt.', 'error');
      return;
    }
    const patch: { baseUnit?: string; minStock?: string; note?: string } = {};
    if (bulkApplyUnit) {
      if (!bulkBaseUnit.trim()) {
        notify('Vui lòng nhập ĐVT chuẩn mới.', 'error');
        return;
      }
      patch.baseUnit = bulkBaseUnit.trim();
    }
    if (bulkApplyMinStock) {
      const parsed = parseLocaleDecimal(bulkMinStock);
      if (!parsed.valid) {
        notify('Mức tồn tối thiểu không hợp lệ.', 'error');
        return;
      }
      patch.minStock = parsed.value;
    }
    if (bulkApplyNote) {
      patch.note = bulkNote;
    }

    await updateProductsBatch(validSelectedIds, patch);
    setShowBulkEditModal(false);
    setBulkApplyUnit(false);
    setBulkApplyMinStock(false);
    setBulkApplyNote(false);
    setSelectedProductIds(new Set());
  };

  const handleConfirmBulkDelete = async () => {
    if (validSelectedIds.length === 0) return;
    setShowBulkDeleteModal(false);
    await removeProductsBatch(validSelectedIds);
    setSelectedProductIds(new Set());
  };

  const handleExportProductsExcel = () => {
    if (filteredProducts.length === 0) {
      notify('Không có mặt hàng nào để xuất Excel.', 'error');
      return;
    }
    const wb = XLSX.utils.book_new();
    const aliasesByProd = new Map<string, string[]>();
    for (const a of dataset.productAliases) {
      const arr = aliasesByProd.get(a.productId) ?? [];
      arr.push(a.aliasName);
      aliasesByProd.set(a.productId, arr);
    }

    const headers = [
      'Mã hàng',
      'Tên hàng hóa chuẩn',
      'ĐVT chuẩn',
      'Tồn hiện tại',
      'Giá trị tồn',
      'Tồn tối thiểu',
      'Tên gọi khác (Alias)',
      'Ghi chú',
      'Số chứng từ phát sinh',
      'Trạng thái xóa',
    ];
    const rows = filteredProducts.map((p) => {
      const st = ledger.currentStockByProduct[p.id];
      const tx = txStatsByProduct.get(p.id)?.total ?? 0;
      return [
        p.code,
        p.name,
        p.baseUnit,
        D(st?.qty ?? '0').toNumber(),
        D(st?.value ?? '0').toNumber(),
        D(p.minStock || '0').toNumber(),
        (aliasesByProd.get(p.id) ?? []).join('; '),
        p.note ?? '',
        tx,
        tx > 0 ? 'Đã khóa (có chứng từ)' : 'Có thể xóa',
      ];
    });

    const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
    for (let r = 1; r <= rows.length; r++) {
      const codeRef = XLSX.utils.encode_cell({ r, c: 0 });
      if (ws[codeRef]) {
        ws[codeRef].t = 's';
        ws[codeRef].z = '@';
      }
    }
    ws['!cols'] = [
      { wch: 16 },
      { wch: 38 },
      { wch: 12 },
      { wch: 14 },
      { wch: 18 },
      { wch: 14 },
      { wch: 34 },
      { wch: 24 },
      { wch: 18 },
      { wch: 22 },
    ];
    XLSX.utils.book_append_sheet(wb, ws, 'DanhMuc_HangHoa');

    const mstSlug = (dataset.company.mst || 'DN').replace(/[^a-zA-Z0-9]/g, '');
    const stamp = new Date().toISOString().slice(0, 10);
    const fileName = `DanhMuc_HangHoa_${mstSlug}_${stamp}.xlsx`;
    XLSX.writeFile(wb, fileName);
    notify(`Đã xuất ${filteredProducts.length} mặt hàng ra file "${fileName}".`);
  };

  const handleDownloadCatalogTemplate = () => {
    const wb = XLSX.utils.book_new();
    const headers = [
      'Mã hàng',
      'Tên hàng hóa chuẩn',
      'ĐVT chuẩn',
      'Tồn tối thiểu',
      'Tên gọi khác (Alias)',
      'Ghi chú',
    ];
    const sample = [
      [`${dataset.company.codePrefix || 'HH'}-0001`, 'Lọc dầu động cơ chính hãng', 'Cái', 5, 'Lọc nhớt động cơ; Loc dau', 'Hàng bán chạy'],
      [`${dataset.company.codePrefix || 'HH'}-0002`, 'Dầu nhớt tổng hợp 5W-30', 'Lít', 20, 'Nhớt 5W30', ''],
    ];
    const ws = XLSX.utils.aoa_to_sheet([headers, ...sample]);
    for (let r = 1; r <= sample.length; r++) {
      const ref = XLSX.utils.encode_cell({ r, c: 0 });
      if (ws[ref]) {
        ws[ref].t = 's';
        ws[ref].z = '@';
      }
    }
    ws['!cols'] = [{ wch: 16 }, { wch: 36 }, { wch: 12 }, { wch: 14 }, { wch: 34 }, { wch: 22 }];
    XLSX.utils.book_append_sheet(wb, ws, 'DanhMuc_HangHoa');
    XLSX.writeFile(wb, 'Mau_Nhap_DanhMuc_HangHoa.xlsx');
  };

  const handleImportProductsExcel = async (file: File | null) => {
    if (!file) return;
    setImportingExcel(true);
    try {
      const wb = await readExcelWorkbook(file);
      const sheetName =
        wb.SheetNames.find((n) => {
          const k = normalizeMatchKey(n);
          return k.includes('danh muc') || k.includes('hang hoa') || k.includes('catalog');
        }) || wb.SheetNames[0];
      const ws = wb.Sheets[sheetName];
      if (!ws) throw new Error('File Excel không có trang tính hợp lệ.');

      const rawRows = XLSX.utils.sheet_to_json<unknown[]>(ws, {
        header: 1,
        raw: false,
        defval: '',
      });
      if (rawRows.length < 2) throw new Error('File Excel không có dòng dữ liệu hàng hóa nào.');

      let headerIdx = 0;
      for (let i = 0; i < Math.min(rawRows.length, 10); i++) {
        const joined = (rawRows[i] || []).map((c) => normalizeMatchKey(String(c ?? ''))).join('|');
        if (joined.includes('ten hang') || joined.includes('ma hang')) {
          headerIdx = i;
          break;
        }
      }
      const headers = (rawRows[headerIdx] || []).map((c) => normalizeMatchKey(String(c ?? '')));
      const findCol = (keys: string[]) => {
        for (const k of keys) {
          const idx = headers.findIndex((h) => h === k || h.includes(k));
          if (idx >= 0) return idx;
        }
        return -1;
      };

      const colCode = findCol(['ma hang', 'ma vat tu', 'sku', 'code']);
      const colName = findCol(['ten hang hoa', 'ten hang', 'ten vat tu', 'name']);
      const colUnit = findCol(['dvt chuan', 'don vi tinh', 'dvt', 'unit']);
      const colMin = findCol(['ton toi thieu', 'min stock', 'dinh muc']);
      const colAlias = findCol(['alias', 'ten goi khac']);
      const colNote = findCol(['ghi chu', 'note']);

      if (colName < 0) {
        throw new Error('Không tìm thấy cột "Tên hàng hóa chuẩn" / "Tên hàng". Hãy tải file mẫu Excel để đối chiếu.');
      }

      const existingByCode = new Map(dataset.products.map((p) => [normalizeMatchKey(p.code), p]));
      const existingByName = new Map(dataset.products.map((p) => [p.normalizedName, p]));
      const existingAliasKeys = new Set(
        dataset.productAliases.map((a) => `${a.productId}|${a.normalizedAlias}`)
      );
      const usedCodes = new Set(dataset.products.map((p) => p.code.toUpperCase()));
      const nowIso = new Date().toISOString();

      const productsToSave: Product[] = [];
      const aliasesToSave: ProductAlias[] = [];
      const seenInBatchByCode = new Map<string, Product>();

      for (let r = headerIdx + 1; r < rawRows.length; r++) {
        const row = rawRows[r] || [];
        const rawCode = colCode >= 0 ? normalizeSpaces(String(row[colCode] ?? '')) : '';
        const rawName = normalizeSpaces(String(row[colName] ?? ''));
        if (!rawName) continue;
        if (normalizeMatchKey(rawName).startsWith('tong cong')) continue;

        const rawUnit = colUnit >= 0 ? normalizeUnit(String(row[colUnit] ?? '')) : '';
        const rawMin = colMin >= 0 ? String(row[colMin] ?? '').trim() : '';
        const parsedMin = rawMin ? parseLocaleDecimal(rawMin) : { valid: true, value: '0' };
        const rawAliasStr = colAlias >= 0 ? String(row[colAlias] ?? '') : '';
        const rawNote = colNote >= 0 ? normalizeSpaces(String(row[colNote] ?? '')) : '';

        const normCode = normalizeMatchKey(rawCode);
        const normName = normalizeMatchKey(rawName);
        const existing =
          (normCode ? seenInBatchByCode.get(normCode) ?? existingByCode.get(normCode) : undefined) ??
          existingByName.get(normName);

        let target: Product;
        if (existing) {
          target = {
            ...existing,
            code: rawCode || existing.code,
            name: normalizeDisplayName(rawName),
            normalizedName: normName,
            baseUnit: rawUnit || existing.baseUnit || 'Cái',
            minStock: parsedMin.valid ? parsedMin.value : existing.minStock,
            note: colNote >= 0 ? rawNote : existing.note,
          };
        } else {
          let finalCode = rawCode;
          if (!finalCode || usedCodes.has(finalCode.toUpperCase())) {
            finalCode = generateNextProductCode(usedCodes);
          } else {
            usedCodes.add(finalCode.toUpperCase());
          }
          target = {
            id: createId('prod'),
            companyId: dataset.company.id,
            code: finalCode,
            name: normalizeDisplayName(rawName),
            normalizedName: normName,
            baseUnit: rawUnit || 'Cái',
            minStock: parsedMin.valid ? parsedMin.value : '0',
            note: rawNote,
            createdAt: nowIso,
          };
        }

        seenInBatchByCode.set(normalizeMatchKey(target.code), target);
        existingByName.set(target.normalizedName, target);
        productsToSave.push(target);

        if (rawAliasStr.trim()) {
          const aliasParts = rawAliasStr
            .split(/[;\n|]+/)
            .map((s) => normalizeSpaces(s))
            .filter(Boolean);
          for (const aliasText of aliasParts) {
            const normAlias = normalizeMatchKey(aliasText);
            if (!normAlias || normAlias === target.normalizedName) continue;
            const dedupKey = `${target.id}|${normAlias}`;
            if (existingAliasKeys.has(dedupKey)) continue;
            existingAliasKeys.add(dedupKey);
            aliasesToSave.push({
              id: createId('alias'),
              companyId: dataset.company.id,
              productId: target.id,
              aliasName: aliasText,
              normalizedAlias: normAlias,
              createdAt: nowIso,
            });
          }
        }
      }

      if (productsToSave.length === 0) {
        throw new Error('Không có dòng hàng hóa hợp lệ nào trong file Excel.');
      }

      await importProductsBatch(productsToSave, aliasesToSave);
    } catch (err) {
      notify(`Lỗi nhập khẩu danh mục Excel: ${(err as Error).message}`, 'error');
    } finally {
      setImportingExcel(false);
      if (excelImportInputRef.current) excelImportInputRef.current.value = '';
    }
  };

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
    <div className="space-y-3.5">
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
          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm mã, tên hàng, alias..."
                className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white w-52 focus:outline-none focus:border-blue-600"
              />
            </div>
            <input
              ref={excelImportInputRef}
              type="file"
              accept=".xlsx,.xls"
              className="hidden"
              onChange={(e) => void handleImportProductsExcel(e.target.files?.[0] ?? null)}
            />
            <button
              type="button"
              onClick={handleExportProductsExcel}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 whitespace-nowrap"
              title="Xuất danh mục hàng hóa hiện tại ra file Excel"
            >
              <Download className="w-3.5 h-3.5" />
              Xuất Excel
            </button>
            <button
              type="button"
              disabled={importingExcel}
              onClick={() => excelImportInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-blue-800 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap"
              title="Nhập khẩu danh mục hàng hóa từ file Excel (tự cập nhật theo Mã hàng hoặc tạo mới)"
            >
              <Upload className="w-3.5 h-3.5" />
              {importingExcel ? 'Đang nhập...' : 'Nhập Excel'}
            </button>
            <button
              type="button"
              onClick={handleDownloadCatalogTemplate}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
              title="Tải file Excel mẫu nhập danh mục hàng hóa"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-slate-500" />
              Mẫu
            </button>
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
          {validSelectedIds.length > 0 && (
            <div className="px-4 py-3 border-b border-blue-200 bg-blue-50/70 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-blue-950">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <CheckSquare className="w-4 h-4 text-blue-700" />
                  Đã chọn <span className="num">{validSelectedIds.length}</span> mặt hàng
                </span>
                {selectedLockedCount > 0 && (
                  <span className="text-[11px] text-amber-800">
                    ({selectedLockedCount} mã đã có chứng từ sẽ được khóa bảo vệ khi xóa)
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => setShowBulkEditModal(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-900 bg-white border border-blue-300 rounded-md hover:bg-blue-100"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  Sửa hàng loạt ({validSelectedIds.length})
                </button>
                <button
                  type="button"
                  disabled={selectedDeletableCount === 0}
                  onClick={() => setShowBulkDeleteModal(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-300 rounded-md hover:bg-red-50 disabled:opacity-45 disabled:cursor-not-allowed"
                  title={
                    selectedDeletableCount === 0
                      ? 'Tất cả mặt hàng đã chọn đều đã phát sinh chứng từ nên bị khóa xóa'
                      : `Xóa ${selectedDeletableCount} mặt hàng chưa phát sinh chứng từ`
                  }
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Xóa hàng loạt ({selectedDeletableCount})
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedProductIds(new Set())}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Bỏ chọn
                </button>
              </div>
            </div>
          )}

          {filteredProducts.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              Chưa có mặt hàng nào. Danh mục sẽ tự sinh mã khi bạn nhập bảng kê Excel, bấm &quot;Nhập Excel&quot; hoặc
              &quot;Thêm mặt hàng&quot;.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="w-10 px-3 py-2.5 text-center">
                      <input
                        type="checkbox"
                        checked={allVisibleProductsSelected}
                        onChange={toggleSelectAllProducts}
                        aria-label="Chọn tất cả mặt hàng đang hiển thị"
                        className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                      />
                    </th>
                    <th className="text-left font-medium px-3 py-2.5">Mã hàng</th>
                    <th className="text-left font-medium px-3 py-2.5">Tên hàng hóa chuẩn</th>
                    <th className="text-left font-medium px-3 py-2.5">ĐVT chuẩn</th>
                    <th className="text-right font-medium px-3 py-2.5">Tồn hiện tại</th>
                    <th className="text-right font-medium px-3 py-2.5">Giá trị tồn</th>
                    <th className="text-right font-medium px-3 py-2.5">Tồn tối thiểu</th>
                    <th className="text-left font-medium px-3 py-2.5">Alias / Quy đổi</th>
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
                    const tx = txStatsByProduct.get(p.id);
                    const isLocked = (tx?.total ?? 0) > 0;
                    const isSelected = selectedProductIds.has(p.id);
                    const lockReason = tx
                      ? `Đã khóa xóa vì có ${tx.total} phát sinh (${tx.invoiceLines} dòng HĐ, ${tx.openingBalances} tồn đầu kỳ, ${tx.adjustments} kiểm kê). Dùng chức năng Ghép mã nếu cần gộp.`
                      : '';
                    return (
                      <tr
                        key={p.id}
                        className={isSelected ? 'bg-blue-50/40' : 'hover:bg-slate-50/70'}
                      >
                        <td className="px-3 py-2.5 text-center">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelectProduct(p.id)}
                            aria-label={`Chọn mặt hàng ${p.code}`}
                            className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                          />
                        </td>
                        <td className="px-3 py-2.5 num font-semibold text-slate-900 whitespace-nowrap">
                          {p.code}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-medium text-slate-900">{p.name}</div>
                          {p.note && <div className="text-[11px] text-slate-500">{p.note}</div>}
                        </td>
                        <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">{p.baseUnit}</td>
                        <td
                          className={`px-3 py-2.5 text-right num font-medium ${
                            Number(qty) < 0 ? 'text-red-600' : 'text-slate-900'
                          }`}
                        >
                          {formatQty(qty)}
                        </td>
                        <td className="px-3 py-2.5 text-right num text-slate-800">{formatVND(val)}</td>
                        <td className="px-3 py-2.5 text-right num text-slate-600">{formatQty(p.minStock)}</td>
                        <td className="px-3 py-2.5 text-slate-500 whitespace-nowrap">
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
                          {isLocked ? (
                            <span
                              className="inline-flex items-center gap-1 text-slate-400 cursor-not-allowed select-none"
                              title={lockReason}
                            >
                              <Lock className="w-3 h-3" />
                              Khóa xóa
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void removeProduct(p.id)}
                              className="text-red-600 hover:text-red-700 font-medium"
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
        <div className="space-y-3.5">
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
        <div className="space-y-3.5">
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

      {/* Bulk Edit Products Modal */}
      {showBulkEditModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleBulkEditSubmit}
            className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4 shadow-lg"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                Sửa hàng loạt ({validSelectedIds.length} mặt hàng)
              </h3>
              <button
                type="button"
                onClick={() => setShowBulkEditModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Chỉ các trường bạn tích chọn bên dưới mới được cập nhật đồng loạt; các thông tin khác giữ nguyên.
            </p>

            <div className="space-y-3">
              <div className="space-y-1.5">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={bulkApplyUnit}
                    onChange={(e) => setBulkApplyUnit(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Cập nhật ĐVT chuẩn
                </label>
                {bulkApplyUnit && (
                  <input
                    type="text"
                    value={bulkBaseUnit}
                    onChange={(e) => setBulkBaseUnit(e.target.value)}
                    placeholder="VD: Cái, Bộ, Hộp, Kg, Lít..."
                    className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
                  />
                )}
              </div>

              <div className="space-y-1.5">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={bulkApplyMinStock}
                    onChange={(e) => setBulkApplyMinStock(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Cập nhật mức tồn tối thiểu
                </label>
                {bulkApplyMinStock && (
                  <input
                    type="text"
                    value={bulkMinStock}
                    onChange={(e) => setBulkMinStock(e.target.value)}
                    placeholder="VD: 5"
                    className="w-full text-xs num border border-slate-300 rounded-md px-3 py-2"
                  />
                )}
              </div>

              <div className="space-y-1.5">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={bulkApplyNote}
                    onChange={(e) => setBulkApplyNote(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Cập nhật ghi chú
                </label>
                {bulkApplyNote && (
                  <input
                    type="text"
                    value={bulkNote}
                    onChange={(e) => setBulkNote(e.target.value)}
                    placeholder="Nhập ghi chú (để trống nếu muốn xóa ghi chú)"
                    className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
                  />
                )}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowBulkEditModal(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800"
              >
                Áp dụng cho {validSelectedIds.length} mặt hàng
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirm Bulk Delete Modal */}
      {showBulkDeleteModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4 shadow-lg">
            <h3 className="text-base font-semibold text-slate-900">Xác nhận xóa hàng loạt mặt hàng?</h3>
            <div className="text-xs text-slate-600 space-y-1.5 leading-relaxed">
              <p>
                Hệ thống sẽ xóa vĩnh viễn <strong className="num text-red-700">{selectedDeletableCount}</strong> mặt hàng
                chưa phát sinh chứng từ khỏi danh mục.
              </p>
              {selectedLockedCount > 0 && (
                <p className="text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-2">
                  <strong>{selectedLockedCount}</strong> mặt hàng đã có phát sinh chứng từ (hóa đơn, tồn đầu kỳ hoặc
                  kiểm kê) sẽ tự động được <strong>khóa bảo vệ và giữ nguyên</strong>.
                </p>
              )}
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowBulkDeleteModal(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmBulkDelete()}
                className="px-4 py-2 text-xs font-medium text-white bg-red-600 rounded-md hover:bg-red-700"
              >
                Xác nhận xóa ({selectedDeletableCount})
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
