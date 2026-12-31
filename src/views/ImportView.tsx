import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  CheckSquare,
  Download,
  FileSpreadsheet,
  Loader2,
  Lock,
  RotateCcw,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useAuth } from '../contexts/AuthContext';
import {
  downloadSampleBangkeExcel,
  parseBangkeExcel,
  recomputePreviewSummary,
} from '../engines/excelParser';
import {
  ClassificationRule,
  ImportBatch,
  ImportPreviewResult,
  Invoice,
  InvoiceLine,
  InvoiceType,
  LineType,
  ParsedInvoicePreview,
  ParsedLinePreview,
  Product,
} from '../types/inventory';
import {
  classifyInvoiceLinesWithAi,
  extractInvoiceFromImageWithAi,
} from '../utils/aiBusinessHelpers';
import { add, D, formatQty, formatVND, toStr } from '../utils/decimal';
import {
  createId,
  formatDisplayDate,
  getPeriodKey,
  makeInvoiceUniqueKey,
  normalizeDisplayName,
  normalizeMatchKey,
  normalizeMst,
  normalizeUnit,
} from '../utils/normalize';

const LINE_TYPE_LABELS: Record<LineType, string> = {
  INVENTORY: 'Hàng tồn kho',
  EXPENSE: 'Chi phí, dùng ngay',
  SERVICE: 'Dịch vụ',
  NOTE: 'Ghi chú',
};

export const ImportView: React.FC = () => {
  const {
    dataset,
    commitImport,
    cancelImportBatch,
    notify,
    generateNextProductCode,
    pendingImportPreview,
    consumePendingImportPreview,
    gdtProxyConfig,
  } = useApp();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const [importType, setImportType] = useState<InvoiceType>('PURCHASE');
  const [parsing, setParsing] = useState(false);
  const [aiScanningImage, setAiScanningImage] = useState(false);
  const [aiClassifying, setAiClassifying] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [preview, setPreview] = useState<ImportPreviewResult | null>(null);
  const [rowFilter, setRowFilter] = useState<'ALL' | 'INVENTORY' | 'NON_INVENTORY' | 'ISSUES'>('ALL');
  const [rememberEdited, setRememberEdited] = useState(true);
  const [selectedRowNumbers, setSelectedRowNumbers] = useState<Set<number>>(new Set());
  const [confirmCancelBatch, setConfirmCancelBatch] = useState<ImportBatch | null>(null);

  useEffect(() => {
    if (pendingImportPreview) {
      setImportType(pendingImportPreview.type);
      setPreview(pendingImportPreview);
      setRowFilter('ALL');
      setSelectedRowNumbers(new Set());
      consumePendingImportPreview();
    }
  }, [pendingImportPreview, consumePendingImportPreview]);

  const productOptions = useMemo(() => dataset?.products ?? [], [dataset?.products]);

  if (!dataset) return null;

  const handleFileSelected = async (file: File | null) => {
    if (!file) return;
    setParsing(true);
    try {
      const result = await parseBangkeExcel(file, importType, dataset);
      setPreview(result);
      setRowFilter('ALL');
      setSelectedRowNumbers(new Set());
      if (result.fatalError) {
        notify(result.fatalError, 'error');
      } else {
        notify(
          `Đã đọc sheet "${result.sheetName}": ${result.summary.totalInvoices} hóa đơn (${result.summary.totalLines} dòng).`,
          'info'
        );
      }
    } catch (err) {
      notify(`Không thể đọc file Excel: ${(err as Error).message}`, 'error');
    } finally {
      setParsing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const { user, aiAllowed } = useAuth();
  const activeWorkerBaseUrl =
    gdtProxyConfig.mode === 'CUSTOM_PROXY' ? gdtProxyConfig.customProxyUrl : undefined;

  const aiBlockedMessage = !user
    ? 'Vui lòng đăng nhập tài khoản Google được cấp phép để sử dụng tính năng AI.'
    : 'Tài khoản của bạn chưa được Quản trị viên bật Quyền AI trong mục Quản trị Hệ thống.';

  const handleInvoiceImageSelected = async (file: File | null) => {
    if (!file) return;
    if (!aiAllowed) {
      notify(aiBlockedMessage, 'info');
      if (imageInputRef.current) imageInputRef.current.value = '';
      return;
    }
    setAiScanningImage(true);
    try {
      const res = await extractInvoiceFromImageWithAi({
        file,
        invoiceType: importType,
        workerBaseUrl: activeWorkerBaseUrl,
      });
      if (!res.ok || !res.invoice) {
        notify(res.error || 'Không thể đọc ảnh hóa đơn bằng AI Vision.', 'error');
        return;
      }

      const ext = res.invoice;
      const mst = normalizeMst(ext.partnerMst);
      const invNo = ext.invoiceNo || `AI-${Date.now().toString().slice(-6)}`;
      const serialNo = ext.serialNo || 'AI';
      const uniqueKey = makeInvoiceUniqueKey(dataset.company.id, importType, mst, serialNo, invNo);
      const existingKeys = new Set(dataset.invoices.map((i) => i.uniqueKey));
      const lockedPeriods = new Set(dataset.closedPeriods.map((p) => p.periodKey));
      const periodKey = getPeriodKey(ext.invoiceDate);
      const isDuplicate = existingKeys.has(uniqueKey);
      const isLockedPeriod = lockedPeriods.has(periodKey);

      const productByNormName = new Map(dataset.products.map((p) => [p.normalizedName, p.id]));
      const productByAlias = new Map(dataset.productAliases.map((a) => [a.normalizedAlias, a.productId]));

      let totalAmount = D(0);
      let totalTax = D(0);

      const lines: ParsedLinePreview[] = ext.lines.map((item, idx) => {
        const cleanName = normalizeDisplayName(item.name);
        const normName = normalizeMatchKey(cleanName);
        const normUnit = normalizeUnit(item.unit);
        const qtyStr = toStr(D(item.quantity));
        const priceStr = toStr(D(item.unitPrice));
        const amountStr = toStr(D(item.amount));
        const taxRateStr = toStr(D(item.taxRate));
        const taxAmountStr = toStr(D(item.taxAmount));
        totalAmount = add(totalAmount, amountStr);
        totalTax = add(totalTax, taxAmountStr);

        let matchedProductId: string | null = null;
        let matchedBy: ParsedLinePreview['matchedBy'] = 'NEW';
        if (productByNormName.has(normName)) {
          matchedProductId = productByNormName.get(normName)!;
          matchedBy = 'NAME';
        } else if (productByAlias.has(normName)) {
          matchedProductId = productByAlias.get(normName)!;
          matchedBy = 'ALIAS';
        }

        return {
          rowNumber: idx + 1,
          invoiceKey: uniqueKey,
          templateCode: ext.templateCode || '1',
          serialNo,
          invoiceNo: invNo,
          invoiceDate: ext.invoiceDate,
          partnerName: ext.partnerName,
          partnerMst: mst,
          rawItemCode: '',
          rawItemName: cleanName,
          rawUnit: item.unit || 'Cái',
          normalizedUnit: normUnit,
          quantity: qtyStr,
          unitPrice: priceStr,
          amount: amountStr,
          taxRate: taxRateStr,
          taxAmount: taxAmountStr,
          nature: 'Hàng hóa, dịch vụ',
          natureEffect: 'NORMAL',
          suggestedLineType: 'INVENTORY',
          lineType: 'INVENTORY',
          suggestionSource: 'DEFAULT',
          rememberRule: false,
          referenceTag: '',
          extractedRefOnRow: '',
          matchedProductId,
          matchedBy,
          errors: [],
          warnings: ['Trích xuất từ ảnh bằng AI Vision — vui lòng rà soát lại số liệu trước khi ghi sổ.'],
          isDuplicateInvoice: isDuplicate,
          isLockedPeriod,
          lineIndexInInvoice: idx,
        };
      });

      const invPreview: ParsedInvoicePreview = {
        uniqueKey,
        templateCode: ext.templateCode || '1',
        serialNo,
        invoiceNo: invNo,
        invoiceDate: ext.invoiceDate,
        partnerName: ext.partnerName,
        partnerMst: mst,
        totalAmount: toStr(totalAmount),
        totalTax: toStr(totalTax),
        lineCount: lines.length,
        isDuplicate,
        duplicateReason: isDuplicate ? 'Hóa đơn đã tồn tại trong sổ.' : undefined,
        isLockedPeriod,
        hasErrors: false,
        errors: [],
      };

      const built = recomputePreviewSummary({
        fileName: `[AI Vision] ${file.name}`,
        sheetName: 'AI Vision OCR',
        type: importType,
        headerRowNumber: 1,
        mappedColumns: {},
        missingOptionalColumns: [],
        missingRequiredColumns: [],
        skippedTotalRows: 0,
        invoices: [invPreview],
        lines,
        summary: {
          totalInvoices: 1,
          validInvoices: 0,
          duplicateInvoices: 0,
          lockedPeriodInvoices: 0,
          errorInvoices: 0,
          totalLines: lines.length,
          errorLines: 0,
          validAmount: '0',
          validTax: '0',
          allAmount: '0',
          allTax: '0',
        },
      });

      setPreview(built);
      setRowFilter('ALL');
      setSelectedRowNumbers(new Set());
      notify(
        `AI Vision đã trích xuất hóa đơn ${serialNo}-${invNo} (${lines.length} dòng${
          res.providerUsed ? ` • ${res.providerUsed}` : ''
        }). Hãy kiểm tra lại trước khi ghi sổ!`,
        'success'
      );
    } catch (err) {
      notify(`Lỗi đọc ảnh hóa đơn AI: ${(err as Error).message}`, 'error');
    } finally {
      setAiScanningImage(false);
      if (imageInputRef.current) imageInputRef.current.value = '';
    }
  };

  const handleAiClassifyLines = async () => {
    if (!preview || preview.fatalError || preview.lines.length === 0) return;
    if (!aiAllowed) {
      notify(aiBlockedMessage, 'info');
      return;
    }
    setAiClassifying(true);
    try {
      const candidateLines =
        selectedRowNumbers.size > 0
          ? preview.lines.filter((l) => selectedRowNumbers.has(l.rowNumber))
          : preview.lines.filter((l) => l.suggestionSource !== 'SAVED_RULE');
      const targets = (candidateLines.length > 0 ? candidateLines : preview.lines).slice(0, 40);

      const res = await classifyInvoiceLinesWithAi({
        industryType: dataset.company.industryType,
        invoiceType: preview.type,
        items: targets.map((l) => ({
          index: l.rowNumber,
          name: l.rawItemName,
          unit: l.normalizedUnit || l.rawUnit,
          amount: l.amount,
          currentType: l.lineType,
        })),
        existingProducts: dataset.products.map((p) => ({
          code: p.code,
          name: p.name,
          unit: p.baseUnit,
        })),
        workerBaseUrl: activeWorkerBaseUrl,
      });

      if (!res.ok) {
        notify(res.error || 'Không thể chạy AI phân loại dòng hóa đơn.', 'error');
        return;
      }
      if (res.suggestions.length === 0) {
        notify('AI không tìm thấy thay đổi phân loại nào cho các dòng hiện tại.', 'info');
        return;
      }

      const byRow = new Map(res.suggestions.map((s) => [s.index, s]));
      const productByCode = new Map(dataset.products.map((p) => [normalizeMatchKey(p.code), p.id]));
      const productByNormName = new Map(dataset.products.map((p) => [p.normalizedName, p.id]));
      const productByAlias = new Map(dataset.productAliases.map((a) => [a.normalizedAlias, a.productId]));

      let updatedCount = 0;
      let matchedCatalogCount = 0;

      const nextLines = preview.lines.map((line) => {
        const sug = byRow.get(line.rowNumber);
        if (!sug) return line;
        updatedCount += 1;

        let matchedProductId = line.matchedProductId;
        let matchedBy = line.matchedBy;

        if (sug.lineType === 'INVENTORY') {
          const aiCodeKey = sug.matchedProductCode ? normalizeMatchKey(sug.matchedProductCode) : '';
          const normNameKey = normalizeMatchKey(sug.normalizedName || line.rawItemName);
          if (aiCodeKey && productByCode.has(aiCodeKey)) {
            matchedProductId = productByCode.get(aiCodeKey)!;
            matchedBy = 'CODE';
            matchedCatalogCount += 1;
          } else if (productByNormName.has(normNameKey)) {
            matchedProductId = productByNormName.get(normNameKey)!;
            matchedBy = 'NAME';
          } else if (productByAlias.has(normNameKey)) {
            matchedProductId = productByAlias.get(normNameKey)!;
            matchedBy = 'ALIAS';
          } else {
            matchedProductId = null;
            matchedBy = 'NEW';
          }
        } else {
          matchedProductId = null;
          matchedBy = 'NONE';
        }

        return {
          ...line,
          lineType: sug.lineType,
          matchedProductId,
          matchedBy,
          rememberRule: rememberEdited,
        };
      });

      setPreview(recomputePreviewSummary({ ...preview, lines: nextLines }));
      notify(
        `AI đã gợi ý phân loại ${updatedCount} dòng${
          matchedCatalogCount > 0 ? ` (ghép ${matchedCatalogCount} mã hàng sẵn có)` : ''
        }${res.fromCache ? ' • Từ bộ nhớ đệm' : res.providerUsed ? ` • ${res.providerUsed}` : ''}.`,
        'success'
      );
    } catch (err) {
      notify(`Lỗi AI phân loại: ${(err as Error).message}`, 'error');
    } finally {
      setAiClassifying(false);
    }
  };

  const applyLineTypeToRows = (targetRows: Set<number>, nextType: LineType) => {
    if (!preview || targetRows.size === 0) return;
    const productByCode = new Map(dataset.products.map((p) => [normalizeMatchKey(p.code), p.id]));
    const productByNormName = new Map(dataset.products.map((p) => [p.normalizedName, p.id]));
    const productByAlias = new Map(dataset.productAliases.map((a) => [a.normalizedAlias, a.productId]));

    let changedCount = 0;
    const nextLines = preview.lines.map((line) => {
      if (!targetRows.has(line.rowNumber)) return line;
      changedCount += 1;
      let matchedProductId = line.matchedProductId;
      let matchedBy = line.matchedBy;

      if (nextType === 'INVENTORY') {
        const codeKey = normalizeMatchKey(line.rawItemCode);
        const nameKey = normalizeMatchKey(line.rawItemName);
        if (codeKey && productByCode.has(codeKey)) {
          matchedProductId = productByCode.get(codeKey)!;
          matchedBy = 'CODE';
        } else if (productByNormName.has(nameKey)) {
          matchedProductId = productByNormName.get(nameKey)!;
          matchedBy = 'NAME';
        } else if (productByAlias.has(nameKey)) {
          matchedProductId = productByAlias.get(nameKey)!;
          matchedBy = 'ALIAS';
        } else {
          matchedProductId = null;
          matchedBy = 'NEW';
        }
      } else {
        matchedProductId = null;
        matchedBy = 'NONE';
      }

      return {
        ...line,
        lineType: nextType,
        rememberRule: rememberEdited,
        matchedProductId,
        matchedBy,
      };
    });

    setPreview(recomputePreviewSummary({ ...preview, lines: nextLines }));
    if (changedCount > 1) {
      notify(`Đã cập nhật phân loại ${changedCount} dòng sang "${LINE_TYPE_LABELS[nextType]}".`);
    }
  };

  const handleLineTypeChange = (rowNumber: number, nextType: LineType) => {
    applyLineTypeToRows(new Set([rowNumber]), nextType);
  };

  const handleBatchRememberChange = (remember: boolean) => {
    if (!preview || selectedRowNumbers.size === 0) return;
    setPreview({
      ...preview,
      lines: preview.lines.map((l) =>
        selectedRowNumbers.has(l.rowNumber) ? { ...l, rememberRule: remember } : l
      ),
    });
    notify(
      remember
        ? `Đã bật "Ghi nhớ quy tắc" cho ${selectedRowNumbers.size} dòng đã chọn.`
        : `Đã tắt "Ghi nhớ quy tắc" cho ${selectedRowNumbers.size} dòng đã chọn.`,
      'info'
    );
  };

  const handleProductMatchChange = (rowNumber: number, productId: string) => {
    if (!preview) return;
    const nextLines = preview.lines.map((line) => {
      if (line.rowNumber !== rowNumber) return line;
      return {
        ...line,
        matchedProductId: productId || null,
        matchedBy: productId ? ('NAME' as const) : ('NEW' as const),
      };
    });
    setPreview({ ...preview, lines: nextLines });
  };

  const handleReferenceTagChange = (rowNumber: number, nextRef: string, propagateToInvoice: boolean) => {
    if (!preview) return;
    const targetLine = preview.lines.find((l) => l.rowNumber === rowNumber);
    if (!targetLine) return;

    const nextLines = preview.lines.map((line) => {
      if (line.rowNumber === rowNumber) {
        return { ...line, referenceTag: nextRef };
      }
      if (
        propagateToInvoice &&
        line.invoiceKey === targetLine.invoiceKey &&
        line.lineIndexInInvoice > targetLine.lineIndexInInvoice
      ) {
        return { ...line, referenceTag: nextRef };
      }
      return line;
    });
    setPreview({ ...preview, lines: nextLines });
  };

  const handleToggleRememberRow = (rowNumber: number) => {
    if (!preview) return;
    setPreview({
      ...preview,
      lines: preview.lines.map((l) =>
        l.rowNumber === rowNumber ? { ...l, rememberRule: !l.rememberRule } : l
      ),
    });
  };

  const handleCommit = async () => {
    if (!preview || preview.fatalError) return;
    const validInvoiceMap = new Map(
      preview.invoices
        .filter((inv) => !inv.isDuplicate && !inv.isLockedPeriod && !inv.hasErrors)
        .map((inv) => [inv.uniqueKey, inv])
    );

    if (validInvoiceMap.size === 0) {
      notify('Không có hóa đơn hợp lệ nào để ghi vào sổ.', 'error');
      return;
    }

    setCommitting(true);
    try {
      const batchId = createId('batch');
      const nowIso = new Date().toISOString();

      const invoiceIdByKey = new Map<string, string>();
      const invoicesToSave: Invoice[] = [];
      let batchTotalAmount = D(0);
      let batchTotalTax = D(0);

      validInvoiceMap.forEach((invPrev, key) => {
        const invId = createId('inv');
        invoiceIdByKey.set(key, invId);
        invoicesToSave.push({
          id: invId,
          companyId: dataset.company.id,
          batchId,
          type: preview.type,
          uniqueKey: invPrev.uniqueKey,
          templateCode: invPrev.templateCode,
          serialNo: invPrev.serialNo,
          invoiceNo: invPrev.invoiceNo,
          invoiceDate: invPrev.invoiceDate,
          partnerName: invPrev.partnerName,
          partnerMst: invPrev.partnerMst,
          totalAmount: invPrev.totalAmount,
          totalTax: invPrev.totalTax,
          lineCount: invPrev.lineCount,
        });
        batchTotalAmount = add(batchTotalAmount, invPrev.totalAmount);
        batchTotalTax = add(batchTotalTax, invPrev.totalTax);
      });

      // Track newly created products inside this commit batch so identical names in the same file share one new Product
      const newProducts: Product[] = [];
      const newProductByNormName = new Map<string, Product>();
      const newProductByCode = new Map<string, Product>();
      const usedCodes = new Set<string>(dataset.products.map((p) => p.code.toUpperCase()));

      const rulesByKeyword = new Map<string, ClassificationRule>();
      const linesToSave: InvoiceLine[] = [];

      for (const l of preview.lines) {
        const invoiceId = invoiceIdByKey.get(l.invoiceKey);
        if (!invoiceId) continue;

        let resolvedProductId: string | null = null;

        if (l.lineType === 'INVENTORY' && l.natureEffect !== 'DISCOUNT') {
          if (l.matchedProductId) {
            resolvedProductId = l.matchedProductId;
          } else {
            const normName = normalizeMatchKey(l.rawItemName);
            const rawCodeKey = normalizeMatchKey(l.rawItemCode);
            if (rawCodeKey && newProductByCode.has(rawCodeKey)) {
              resolvedProductId = newProductByCode.get(rawCodeKey)!.id;
            } else if (newProductByNormName.has(normName)) {
              resolvedProductId = newProductByNormName.get(normName)!.id;
            } else {
              // Auto-generate code when file has no item code or duplicate code
              let finalCode = l.rawItemCode.trim();
              if (!finalCode || usedCodes.has(finalCode.toUpperCase())) {
                finalCode = generateNextProductCode(usedCodes);
              } else {
                usedCodes.add(finalCode.toUpperCase());
              }
              const prod: Product = {
                id: createId('prod'),
                companyId: dataset.company.id,
                code: finalCode,
                name: normalizeDisplayName(l.rawItemName),
                normalizedName: normName,
                baseUnit: normalizeUnit(l.rawUnit) || 'Cái',
                minStock: '0',
                createdAt: nowIso,
              };
              newProducts.push(prod);
              newProductByNormName.set(normName, prod);
              newProductByCode.set(normalizeMatchKey(prod.code), prod);
              resolvedProductId = prod.id;
            }
          }
        }

        if (l.rememberRule && l.rawItemName) {
          const kw = normalizeMatchKey(l.rawItemName);
          rulesByKeyword.set(kw, {
            id: `${dataset.company.id}|${kw}`,
            companyId: dataset.company.id,
            normalizedKeyword: kw,
            sampleName: l.rawItemName,
            lineType: l.lineType,
            updatedAt: nowIso,
          });
        }

        linesToSave.push({
          id: createId('line'),
          companyId: dataset.company.id,
          invoiceId,
          batchId,
          lineIndex: l.lineIndexInInvoice,
          rawItemCode: l.rawItemCode,
          rawItemName: l.rawItemName,
          rawUnit: l.rawUnit,
          normalizedUnit: l.normalizedUnit || 'Cái',
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          amount: l.amount,
          taxRate: l.taxRate,
          taxAmount: l.taxAmount,
          nature: l.nature,
          lineType: l.lineType,
          natureEffect: l.natureEffect,
          referenceTag: l.referenceTag.trim(),
          productId: resolvedProductId,
        });
      }

      const batch: ImportBatch = {
        id: batchId,
        companyId: dataset.company.id,
        type: preview.type,
        fileName: preview.fileName,
        importedAt: nowIso,
        invoiceCount: invoicesToSave.length,
        lineCount: linesToSave.length,
        totalAmount: toStr(batchTotalAmount),
        totalTax: toStr(batchTotalTax),
        status: 'ACTIVE',
      };

      await commitImport({
        batch,
        invoices: invoicesToSave,
        lines: linesToSave,
        newProducts,
        newRules: Array.from(rulesByKeyword.values()),
      });

      setPreview(null);
    } catch (err) {
      notify(`Lỗi khi ghi sổ: ${(err as Error).message}`, 'error');
    } finally {
      setCommitting(false);
    }
  };

  const filteredPreviewLines = useMemo(() => {
    if (!preview) return [];
    return preview.lines.filter((l) => {
      if (rowFilter === 'INVENTORY') return l.lineType === 'INVENTORY';
      if (rowFilter === 'NON_INVENTORY') return l.lineType !== 'INVENTORY';
      if (rowFilter === 'ISSUES')
        return l.errors.length > 0 || l.isDuplicateInvoice || l.isLockedPeriod;
      return true;
    });
  }, [preview, rowFilter]);

  const allVisibleSelected =
    filteredPreviewLines.length > 0 &&
    filteredPreviewLines.every((l) => selectedRowNumbers.has(l.rowNumber));

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      const next = new Set(selectedRowNumbers);
      for (const l of filteredPreviewLines) next.delete(l.rowNumber);
      setSelectedRowNumbers(next);
    } else {
      const next = new Set(selectedRowNumbers);
      for (const l of filteredPreviewLines) next.add(l.rowNumber);
      setSelectedRowNumbers(next);
    }
  };

  const toggleSelectRow = (rowNumber: number) => {
    const next = new Set(selectedRowNumbers);
    if (next.has(rowNumber)) next.delete(rowNumber);
    else next.add(rowNumber);
    setSelectedRowNumbers(next);
  };

  return (
    <div className="space-y-3.5">
      {/* Step 1: Upload Panel */}
      <section className="bg-white border border-slate-200 rounded-lg p-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              1. Chọn loại bảng kê và tải file Excel (.xls / .xlsx)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Hệ thống chỉ đọc duy nhất sheet <span className="num font-medium text-slate-700">Bangke</span>, khớp
              cột theo tên tiêu đề, giữ nguyên số 0 đầu MST và bỏ dòng Tổng cộng.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              onClick={() => downloadSampleBangkeExcel(dataset.company.industryType, 'PURCHASE')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-slate-500" />
              Mẫu Mua vào (.xlsx)
            </button>
            <button
              type="button"
              onClick={() => downloadSampleBangkeExcel(dataset.company.industryType, 'SALE')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-slate-500" />
              Mẫu Bán ra (.xlsx)
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-col md:flex-row items-stretch md:items-center gap-4">
          {/* Type segmented control */}
          <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg shrink-0">
            <button
              type="button"
              onClick={() => {
                setImportType('PURCHASE');
                setPreview(null);
              }}
              className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                importType === 'PURCHASE'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Bảng kê Mua vào (Phiếu nhập)
            </button>
            <button
              type="button"
              onClick={() => {
                setImportType('SALE');
                setPreview(null);
              }}
              className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                importType === 'SALE'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Bảng kê Bán ra (Phiếu xuất)
            </button>
          </div>

          {/* File input trigger */}
          <div className="flex-1 flex flex-wrap items-center gap-2.5">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xls,.xlsx"
              className="hidden"
              onChange={(e) => void handleFileSelected(e.target.files?.[0] ?? null)}
            />
            <input
              ref={imageInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => void handleInvoiceImageSelected(e.target.files?.[0] ?? null)}
            />
            <button
              type="button"
              disabled={parsing || aiScanningImage}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              {parsing ? 'Đang đọc sheet Bangke...' : 'Chọn file Excel (.xls, .xlsx)'}
            </button>
            <button
              type="button"
              disabled={parsing || aiScanningImage || !aiAllowed}
              onClick={() => imageInputRef.current?.click()}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium rounded-md disabled:opacity-50 transition-colors whitespace-nowrap border ${
                aiAllowed
                  ? 'text-indigo-800 bg-indigo-50 border-indigo-200 hover:bg-indigo-100'
                  : 'text-slate-500 bg-slate-100 border-slate-200 cursor-not-allowed'
              }`}
              title={
                aiAllowed
                  ? 'Chụp hoặc tải ảnh hóa đơn (.jpg, .png, .webp) để AI Vision tự bóc tách vào bảng xem trước'
                  : aiBlockedMessage
              }
            >
              {aiScanningImage ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : aiAllowed ? (
                <Camera className="w-3.5 h-3.5" />
              ) : (
                <Lock className="w-3.5 h-3.5" />
              )}
              {aiScanningImage
                ? 'AI đang đọc ảnh hóa đơn...'
                : aiAllowed
                ? 'Đọc ảnh hóa đơn (AI Vision)'
                : 'Đọc ảnh hóa đơn (Chưa bật AI)'}
            </button>
            {preview && (
              <span className="text-xs text-slate-600 truncate">
                Đang xem trước: <strong className="text-slate-900">{preview.fileName}</strong>
              </span>
            )}
          </div>
        </div>
      </section>

      {/* Step 2: Preview, Reconciliation & Line Classification */}
      {preview && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                2. Xem trước, đối chiếu số liệu & duyệt phân loại
              </h2>
              <div className="mt-1 text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-1">
                <span>
                  Loại: <strong className="text-slate-800">{preview.type === 'PURCHASE' ? 'Mua vào' : 'Bán ra'}</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Sheet: <strong className="num text-slate-800">{preview.sheetName || '—'}</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Dòng tiêu đề: <span className="num text-slate-800">#{preview.headerRowNumber}</span>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Bỏ qua <span className="num text-slate-800">{preview.skippedTotalRows}</span> dòng Tổng cộng
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setPreview(null)}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900 self-start md:self-auto whitespace-nowrap"
            >
              <X className="w-4 h-4" />
              Đóng xem trước
            </button>
          </div>

          {preview.fatalError ? (
            <div className="p-5 bg-red-50/70 text-red-800 text-sm flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">Không thể nhập file này</div>
                <p className="mt-1 text-xs text-red-700">{preview.fatalError}</p>
              </div>
            </div>
          ) : (
            <>
              {/* Reconciliation Summary Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 border-b border-slate-200 bg-slate-50/70">
                <div className="p-4">
                  <div className="text-xs text-slate-500">Hóa đơn hợp lệ / Tổng file</div>
                  <div className="mt-1 text-lg font-semibold text-slate-900 num">
                    {preview.summary.validInvoices} / {preview.summary.totalInvoices}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    <span className="num">{preview.summary.totalLines}</span> dòng chi tiết
                  </div>
                </div>

                <div className="p-4">
                  <div className="text-xs text-slate-500">Tổng Tiền hàng (Toàn file)</div>
                  <div className="mt-1 text-lg font-semibold text-slate-900 num">
                    {formatVND(preview.summary.allAmount)} đ
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    Hợp lệ: <span className="num text-slate-700">{formatVND(preview.summary.validAmount)} đ</span>
                  </div>
                </div>

                <div className="p-4">
                  <div className="text-xs text-slate-500">Tổng Thuế GTGT (Toàn file)</div>
                  <div className="mt-1 text-lg font-semibold text-slate-900 num">
                    {formatVND(preview.summary.allTax)} đ
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    Hợp lệ: <span className="num text-slate-700">{formatVND(preview.summary.validTax)} đ</span>
                  </div>
                </div>

                <div className="p-4">
                  <div className="text-xs text-slate-500">Tổng thanh toán (Tiền + Thuế)</div>
                  <div className="mt-1 text-lg font-semibold text-slate-900 num">
                    {formatVND(add(preview.summary.allAmount, preview.summary.allTax))} đ
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    Hợp lệ:{' '}
                    <span className="num text-slate-700">
                      {formatVND(add(preview.summary.validAmount, preview.summary.validTax))} đ
                    </span>
                  </div>
                </div>

                <div className="p-4">
                  <div className="text-xs text-slate-500">Kiểm soát lỗi & Trùng</div>
                  <div className="mt-1 text-xs space-y-0.5">
                    <div className={preview.summary.duplicateInvoices > 0 ? 'text-amber-700 font-medium' : 'text-slate-600'}>
                      Trùng hóa đơn: <span className="num">{preview.summary.duplicateInvoices}</span>
                    </div>
                    <div className={preview.summary.lockedPeriodInvoices > 0 ? 'text-red-700 font-medium' : 'text-slate-600'}>
                      Kỳ đã khóa sổ: <span className="num">{preview.summary.lockedPeriodInvoices}</span>
                    </div>
                    <div className={preview.summary.errorLines > 0 ? 'text-red-700 font-medium' : 'text-slate-600'}>
                      Dòng lỗi dữ liệu: <span className="num">{preview.summary.errorLines}</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Filter & Commit Toolbar */}
              <div className="px-5 py-3 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 bg-white">
                <div className="flex items-center gap-3 flex-wrap">
                  <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-md">
                    {(
                      [
                        ['ALL', `Tất cả (${preview.lines.length})`],
                        [
                          'INVENTORY',
                          `Hàng tồn kho (${preview.lines.filter((l) => l.lineType === 'INVENTORY').length})`,
                        ],
                        [
                          'NON_INVENTORY',
                          `Dịch vụ / CP / Ghi chú (${
                            preview.lines.filter((l) => l.lineType !== 'INVENTORY').length
                          })`,
                        ],
                        [
                          'ISSUES',
                          `Lỗi / Trùng (${
                            preview.lines.filter(
                              (l) => l.errors.length > 0 || l.isDuplicateInvoice || l.isLockedPeriod
                            ).length
                          })`,
                        ],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setRowFilter(key)}
                        className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                          rowFilter === key
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={rememberEdited}
                      onChange={(e) => setRememberEdited(e.target.checked)}
                      className="rounded border-slate-300 text-slate-900 focus:ring-blue-600"
                    />
                    Tự đánh dấu ghi nhớ quy tắc khi chỉnh phân loại
                  </label>
                </div>

                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  <button
                    type="button"
                    disabled={aiClassifying || committing || preview.lines.length === 0 || !aiAllowed}
                    onClick={() => void handleAiClassifyLines()}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md disabled:opacity-50 transition-colors whitespace-nowrap border ${
                      aiAllowed
                        ? 'text-indigo-800 bg-indigo-50 border-indigo-200 hover:bg-indigo-100'
                        : 'text-slate-500 bg-slate-100 border-slate-200 cursor-not-allowed'
                    }`}
                    title={
                      aiAllowed
                        ? 'Dùng AI 3 tầng phân loại Hàng tồn kho / Chi phí / Dịch vụ và ghép mã hàng tương tự'
                        : aiBlockedMessage
                    }
                  >
                    {aiClassifying ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : aiAllowed ? (
                      <Sparkles className="w-3.5 h-3.5" />
                    ) : (
                      <Lock className="w-3.5 h-3.5" />
                    )}
                    {aiClassifying
                      ? 'AI đang phân loại...'
                      : !aiAllowed
                      ? 'AI phân loại (Chưa bật AI)'
                      : selectedRowNumbers.size > 0
                      ? `AI phân loại (${selectedRowNumbers.size} dòng chọn)`
                      : 'AI phân loại & ghép mã'}
                  </button>
                  <button
                    type="button"
                    disabled={committing || preview.summary.validInvoices === 0}
                    onClick={() => void handleCommit()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {committing
                      ? 'Đang ghi sổ kho...'
                      : `Ghi sổ ${preview.summary.validInvoices} hóa đơn hợp lệ`}
                  </button>
                </div>
              </div>

              {/* Batch Classification Bar when rows are checked */}
              {selectedRowNumbers.size > 0 && (
                <div className="px-5 py-3 border-b border-blue-200 bg-blue-50/70 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-blue-900">
                      <CheckSquare className="w-4 h-4 text-blue-700" />
                      Đã tích chọn <span className="num">{selectedRowNumbers.size}</span> dòng:
                    </span>
                    <button
                      type="button"
                      onClick={() => applyLineTypeToRows(selectedRowNumbers, 'INVENTORY')}
                      className="px-2.5 py-1.5 rounded-md bg-white border border-blue-300 text-blue-900 font-medium hover:bg-blue-100 whitespace-nowrap"
                    >
                      Đổi sang Hàng tồn kho
                    </button>
                    <button
                      type="button"
                      onClick={() => applyLineTypeToRows(selectedRowNumbers, 'EXPENSE')}
                      className="px-2.5 py-1.5 rounded-md bg-white border border-amber-300 text-amber-900 font-medium hover:bg-amber-50 whitespace-nowrap"
                    >
                      Đổi sang Chi phí, dùng ngay
                    </button>
                    <button
                      type="button"
                      onClick={() => applyLineTypeToRows(selectedRowNumbers, 'SERVICE')}
                      className="px-2.5 py-1.5 rounded-md bg-white border border-slate-300 text-slate-800 font-medium hover:bg-slate-100 whitespace-nowrap"
                    >
                      Đổi sang Dịch vụ
                    </button>
                    <button
                      type="button"
                      onClick={() => applyLineTypeToRows(selectedRowNumbers, 'NOTE')}
                      className="px-2.5 py-1.5 rounded-md bg-white border border-slate-300 text-slate-700 font-medium hover:bg-slate-100 whitespace-nowrap"
                    >
                      Đổi sang Ghi chú
                    </button>
                    <button
                      type="button"
                      onClick={() => handleBatchRememberChange(true)}
                      className="px-2 py-1.5 text-[11px] font-medium text-blue-800 hover:underline whitespace-nowrap"
                    >
                      Ghi nhớ tất cả
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedRowNumbers(new Set())}
                      className="px-2 py-1.5 text-[11px] font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                    >
                      Bỏ chọn
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={committing || preview.summary.validInvoices === 0}
                    onClick={() => void handleCommit()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50 self-start xl:self-auto whitespace-nowrap"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Ghi sổ ngay ({preview.summary.validInvoices} HĐ hợp lệ)
                  </button>
                </div>
              )}

              {/* Preview Data Grid */}
              <div className="overflow-x-auto max-h-[540px] overflow-y-auto">
                <table className="w-full text-xs border-collapse">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0 z-10">
                    <tr>
                      <th className="text-left font-medium px-3 py-2.5 whitespace-nowrap">Dòng</th>
                      <th className="text-left font-medium px-3 py-2.5 whitespace-nowrap">Hóa đơn / Đối tác</th>
                      <th className="text-left font-medium px-3 py-2.5 min-w-[210px]">Tên hàng / Diễn giải</th>
                      <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">SL / ĐVT</th>
                      <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Tiền hàng / Thuế</th>
                      <th className="text-left font-medium px-3 py-2.5 whitespace-nowrap">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={allVisibleSelected}
                            onChange={toggleSelectAllVisible}
                            className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                            title="Tích chọn tất cả các dòng đang hiển thị để đổi phân loại hàng loạt"
                          />
                          <span>Phân loại dòng</span>
                        </label>
                      </th>
                      <th className="text-left font-medium px-3 py-2.5 whitespace-nowrap">
                        {dataset.company.referenceLabel}
                      </th>
                      <th className="text-left font-medium px-3 py-2.5 whitespace-nowrap">Ánh xạ danh mục</th>
                      <th className="text-left font-medium px-3 py-2.5 whitespace-nowrap">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredPreviewLines.map((line) => {
                      const rowHasError = line.errors.length > 0 || line.isLockedPeriod;
                      const isRowSelected = selectedRowNumbers.has(line.rowNumber);
                      const rowBg = rowHasError
                        ? 'bg-red-50/50'
                        : line.isDuplicateInvoice
                        ? 'bg-amber-50/50'
                        : isRowSelected
                        ? 'bg-blue-50/40'
                        : 'hover:bg-slate-50/70';

                      return (
                        <tr key={line.rowNumber} className={rowBg}>
                          <td className="px-3 py-2 num text-slate-500 align-top">{line.rowNumber}</td>
                          <td className="px-3 py-2 align-top">
                            <div className="num font-medium text-slate-900 whitespace-nowrap">
                              {line.serialNo ? `${line.serialNo}-` : ''}
                              {line.invoiceNo || '(Thiếu số)'}
                            </div>
                            <div className="text-slate-500 num whitespace-nowrap">
                              {formatDisplayDate(line.invoiceDate)} · {line.partnerMst || 'Không MST'}
                            </div>
                            <div className="text-slate-600 truncate max-w-[180px]" title={line.partnerName}>
                              {line.partnerName}
                            </div>
                          </td>
                          <td className="px-3 py-2 align-top">
                            <div className="font-medium text-slate-900">{line.rawItemName}</div>
                            <div className="text-slate-500 flex items-center gap-1.5 flex-wrap mt-0.5">
                              {line.rawItemCode && <span className="num">Mã: {line.rawItemCode}</span>}
                              {line.nature && (
                                <>
                                  {line.rawItemCode && <span aria-hidden="true">·</span>}
                                  <span>{line.nature}</span>
                                </>
                              )}
                              {line.natureEffect === 'PROMO' && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-medium text-blue-700">Khuyến mãi (0đ)</span>
                                </>
                              )}
                              {line.natureEffect === 'DISCOUNT' && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-medium text-amber-700">Chiết khấu</span>
                                </>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2 text-right align-top whitespace-nowrap">
                            <div className="num font-medium text-slate-900">{formatQty(line.quantity)}</div>
                            <div className="text-slate-500">{line.normalizedUnit || '—'}</div>
                          </td>
                          <td className="px-3 py-2 text-right align-top whitespace-nowrap">
                            <div className="num font-medium text-slate-900">{formatVND(line.amount)}</div>
                            <div className="num text-slate-500">Thuế: {formatVND(line.taxAmount)}</div>
                          </td>
                          <td className="px-3 py-2 align-top">
                            <div className="flex items-center gap-1.5">
                              <input
                                type="checkbox"
                                checked={isRowSelected}
                                onChange={() => toggleSelectRow(line.rowNumber)}
                                aria-label={`Chọn dòng ${line.rowNumber}`}
                                className="rounded border-slate-300 text-blue-700 focus:ring-blue-600 shrink-0"
                              />
                              <select
                                value={line.lineType}
                                onChange={(e) =>
                                  handleLineTypeChange(line.rowNumber, e.target.value as LineType)
                                }
                                className="text-xs border border-slate-300 rounded px-2 py-1 bg-white text-slate-900 focus:outline-none focus:border-blue-600"
                              >
                                {(Object.keys(LINE_TYPE_LABELS) as LineType[]).map((lt) => (
                                  <option key={lt} value={lt}>
                                    {LINE_TYPE_LABELS[lt]}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <label className="mt-1 ml-5 flex items-center gap-1 text-[11px] text-slate-500 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={line.rememberRule}
                                onChange={() => handleToggleRememberRow(line.rowNumber)}
                                className="rounded border-slate-300"
                              />
                              Ghi nhớ
                            </label>
                          </td>
                          <td className="px-3 py-2 align-top">
                            <input
                              type="text"
                              value={line.referenceTag}
                              placeholder="—"
                              onChange={(e) =>
                                handleReferenceTagChange(
                                  line.rowNumber,
                                  e.target.value,
                                  line.lineType === 'NOTE'
                                )
                              }
                              className="w-28 text-xs num border border-slate-200 rounded px-2 py-1 bg-white focus:outline-none focus:border-blue-600"
                            />
                          </td>
                          <td className="px-3 py-2 align-top">
                            {line.lineType === 'INVENTORY' && line.natureEffect !== 'DISCOUNT' ? (
                              <div>
                                <select
                                  value={line.matchedProductId ?? ''}
                                  onChange={(e) =>
                                    handleProductMatchChange(line.rowNumber, e.target.value)
                                  }
                                  className="w-40 text-xs border border-slate-200 rounded px-2 py-1 bg-white text-slate-800 truncate"
                                >
                                  <option value="">+ Tạo mã mới tự sinh</option>
                                  {productOptions.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.code} — {p.name}
                                    </option>
                                  ))}
                                </select>
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  {line.matchedBy === 'CODE'
                                    ? 'Khớp mã hàng'
                                    : line.matchedBy === 'NAME'
                                    ? 'Khớp tên chuẩn'
                                    : line.matchedBy === 'ALIAS'
                                    ? 'Khớp Alias đã lưu'
                                    : 'Tự sinh mã khi ghi'}
                                </div>
                              </div>
                            ) : (
                              <span className="text-slate-400">Không tính tồn</span>
                            )}
                          </td>
                          <td className="px-3 py-2 align-top min-w-[160px]">
                            {line.errors.length > 0 ? (
                              <div className="text-red-700 font-medium space-y-0.5">
                                {line.errors.map((e, idx) => (
                                  <div key={idx}>{e}</div>
                                ))}
                              </div>
                            ) : line.isDuplicateInvoice ? (
                              <div className="text-amber-700 font-medium">
                                Trùng hóa đơn (sẽ bỏ qua)
                              </div>
                            ) : (
                              <div className="text-emerald-700 font-medium">Hợp lệ</div>
                            )}
                            {line.warnings.length > 0 && !line.isDuplicateInvoice && (
                              <div className="text-[11px] text-amber-700 mt-0.5">
                                {line.warnings.join('; ')}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}

      {/* Step 3: Import History & Rollback */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Lịch sử đợt nhập & Hủy đợt nhập</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Cho phép hủy toàn bộ một đợt nhập (xóa hóa đơn và phiếu kho sinh ra từ file đó) nếu chưa khóa sổ.
            </p>
          </div>
          <span className="text-xs text-slate-500 num">{dataset.importBatches.length} đợt</span>
        </div>

        {dataset.importBatches.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
            <FileSpreadsheet className="w-6 h-6 text-slate-300" />
            <span>Chưa có đợt nhập bảng kê nào. Hãy tải file Excel mẫu hoặc bảng kê thực tế ở phía trên.</span>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="text-left font-medium px-4 py-2.5">Thời điểm nhập</th>
                  <th className="text-left font-medium px-4 py-2.5">Tên file</th>
                  <th className="text-left font-medium px-4 py-2.5">Loại</th>
                  <th className="text-right font-medium px-4 py-2.5">Số HĐ</th>
                  <th className="text-right font-medium px-4 py-2.5">Số dòng</th>
                  <th className="text-right font-medium px-4 py-2.5">Tiền hàng</th>
                  <th className="text-right font-medium px-4 py-2.5">Thuế GTGT</th>
                  <th className="text-left font-medium px-4 py-2.5">Trạng thái</th>
                  <th className="text-right font-medium px-4 py-2.5">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dataset.importBatches.map((b) => (
                  <tr key={b.id} className={b.status === 'CANCELLED' ? 'text-slate-400 bg-slate-50/50' : 'hover:bg-slate-50/70'}>
                    <td className="px-4 py-2.5 num whitespace-nowrap">
                      {new Date(b.importedAt).toLocaleString('vi-VN')}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-800 max-w-[260px] truncate">
                      {b.fileName}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      {b.type === 'PURCHASE' ? 'Mua vào' : 'Bán ra'}
                    </td>
                    <td className="px-4 py-2.5 text-right num">{b.invoiceCount}</td>
                    <td className="px-4 py-2.5 text-right num">{b.lineCount}</td>
                    <td className="px-4 py-2.5 text-right num font-medium">{formatVND(b.totalAmount)}</td>
                    <td className="px-4 py-2.5 text-right num">{formatVND(b.totalTax)}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      {b.status === 'ACTIVE' ? (
                        <span className="text-emerald-700 font-medium">Đã ghi sổ</span>
                      ) : (
                        <span className="text-slate-500">Đã hủy</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      {b.status === 'ACTIVE' ? (
                        <button
                          type="button"
                          onClick={() => setConfirmCancelBatch(b)}
                          className="inline-flex items-center gap-1 text-red-600 hover:text-red-700 font-medium"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Hủy đợt nhập
                        </button>
                      ) : (
                        <span>—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Confirm Rollback Modal */}
      {confirmCancelBatch && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">Xác nhận hủy đợt nhập?</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Thao tác này sẽ xóa toàn bộ <strong className="num">{confirmCancelBatch.invoiceCount}</strong> hóa đơn
              và phiếu kho phát sinh từ file <strong>{confirmCancelBatch.fileName}</strong>, sau đó tính lại tồn kho
              và giá vốn. Danh mục hàng hóa và quy tắc phân loại đã lưu vẫn được giữ nguyên.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmCancelBatch(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Đóng
              </button>
              <button
                type="button"
                onClick={async () => {
                  const target = confirmCancelBatch;
                  setConfirmCancelBatch(null);
                  await cancelImportBatch(target.id);
                }}
                className="px-3.5 py-2 text-xs font-medium text-white bg-red-600 rounded-md hover:bg-red-700"
              >
                Xác nhận hủy đợt nhập
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
