import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  ClassificationRule,
  ClosedPeriod,
  CompanyDataset,
  CompanyProfile,
  CostingMethod,
  ImportBatch,
  Invoice,
  InvoiceLine,
  LedgerCalculationResult,
  OpeningBalance,
  Product,
  ProductAlias,
  StockAdjustment,
  UomConversion,
} from '../types/inventory';
import * as db from '../db/indexedDb';
import { calculateLedger, computePeriodSnapshots } from '../engines/inventoryEngine';
import { createId, normalizeMatchKey, normalizeSpaces, normalizeUnit } from '../utils/normalize';

export type AppView =
  | 'dashboard'
  | 'import'
  | 'vouchers'
  | 'catalog'
  | 'operations'
  | 'reports'
  | 'settings';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  text: string;
}

export interface NavigationTarget {
  view: AppView;
  tab?: string;
  productId?: string;
  invoiceId?: string;
  referenceTag?: string;
}

interface AppContextValue {
  loading: boolean;
  companies: CompanyProfile[];
  activeCompanyId: string;
  dataset: CompanyDataset | null;
  ledger: LedgerCalculationResult;
  activeView: AppView;
  navContext: NavigationTarget;
  toasts: ToastMessage[];
  navigate: (target: NavigationTarget) => void;
  notify: (text: string, type?: ToastMessage['type']) => void;
  dismissToast: (id: string) => void;
  refreshDataset: () => Promise<void>;
  switchCompany: (companyId: string) => Promise<void>;
  createCompany: (company: CompanyProfile) => Promise<void>;
  updateCompany: (company: CompanyProfile) => Promise<void>;
  removeCompany: (companyId: string) => Promise<void>;
  commitImport: (params: {
    batch: ImportBatch;
    invoices: Invoice[];
    lines: InvoiceLine[];
    newProducts: Product[];
    newRules: ClassificationRule[];
  }) => Promise<void>;
  cancelImportBatch: (batchId: string) => Promise<void>;
  upsertProduct: (product: Product) => Promise<void>;
  removeProduct: (productId: string) => Promise<void>;
  mergeProductInto: (sourceId: string, targetId: string) => Promise<void>;
  dismissMergeSuggestion: (productAId: string, productBId: string) => Promise<void>;
  addAlias: (productId: string, aliasName: string) => Promise<void>;
  removeAlias: (aliasId: string) => Promise<void>;
  upsertUomConversion: (conv: UomConversion) => Promise<void>;
  removeUomConversion: (id: string) => Promise<void>;
  upsertClassificationRule: (rule: ClassificationRule) => Promise<void>;
  removeClassificationRule: (id: string) => Promise<void>;
  editInvoiceLine: (line: InvoiceLine, rememberRule?: boolean) => Promise<void>;
  upsertOpeningBalance: (ob: OpeningBalance) => Promise<void>;
  importOpeningBalances: (obs: OpeningBalance[], newProducts: Product[]) => Promise<void>;
  removeOpeningBalance: (id: string) => Promise<void>;
  addStockAdjustment: (adj: StockAdjustment) => Promise<void>;
  removeStockAdjustment: (id: string) => Promise<void>;
  changeCostingMethod: (method: CostingMethod) => Promise<void>;
  lockPeriod: (periodKey: string) => Promise<void>;
  unlockPeriod: (periodKey: string) => Promise<void>;
  exportJsonBackup: (scope: 'SINGLE' | 'ALL') => Promise<void>;
  restoreJsonBackup: (file: File, replaceAll: boolean) => Promise<void>;
  generateNextProductCode: (extraExistingCodes?: Set<string>) => string;
}

const EMPTY_LEDGER: LedgerCalculationResult = {
  stockCards: {},
  currentStockByProduct: {},
  lineCogsByLineId: {},
  negativeAlerts: [],
  availablePeriods: [],
};

const ACTIVE_COMPANY_STORAGE_KEY = 'sokhoviet_active_company_id';

function safeGetStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or privacy-mode restrictions
  }
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [loading, setLoading] = useState(true);
  const [companies, setCompanies] = useState<CompanyProfile[]>([]);
  const [activeCompanyId, setActiveCompanyId] = useState<string>('');
  const [dataset, setDataset] = useState<CompanyDataset | null>(null);
  const [navContext, setNavContext] = useState<NavigationTarget>({ view: 'dashboard' });
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const notify = useCallback((text: string, type: ToastMessage['type'] = 'success') => {
    const id = createId('toast');
    setToasts((prev) => [...prev, { id, type, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const navigate = useCallback((target: NavigationTarget) => {
    setNavContext(target);
  }, []);

  const loadForCompany = useCallback(async (companyId: string) => {
    const ds = await db.loadCompanyDataset(companyId);
    setDataset(ds);
  }, []);

  const initApp = useCallback(async () => {
    setLoading(true);
    try {
      const list = await db.ensureCompaniesInitialized();
      setCompanies(list);
      const savedId = safeGetStorage(ACTIVE_COMPANY_STORAGE_KEY);
      const targetId = list.some((c) => c.id === savedId) ? savedId! : list[0].id;
      setActiveCompanyId(targetId);
      safeSetStorage(ACTIVE_COMPANY_STORAGE_KEY, targetId);
      await loadForCompany(targetId);
    } catch (err) {
      notify(`Lỗi khởi tạo cơ sở dữ liệu cục bộ: ${(err as Error).message}`, 'error');
    } finally {
      setLoading(false);
    }
  }, [loadForCompany, notify]);

  useEffect(() => {
    void initApp();
  }, [initApp]);

  const refreshDataset = useCallback(async () => {
    const list = await db.ensureCompaniesInitialized();
    setCompanies(list);
    if (activeCompanyId) {
      await loadForCompany(activeCompanyId);
    }
  }, [activeCompanyId, loadForCompany]);

  const switchCompany = useCallback(
    async (companyId: string) => {
      setActiveCompanyId(companyId);
      safeSetStorage(ACTIVE_COMPANY_STORAGE_KEY, companyId);
      await loadForCompany(companyId);
      notify('Đã chuyển hồ sơ doanh nghiệp.', 'info');
    },
    [loadForCompany, notify]
  );

  const ledger = useMemo<LedgerCalculationResult>(() => {
    if (!dataset) return EMPTY_LEDGER;
    return calculateLedger(dataset);
  }, [dataset]);

  const generateNextProductCode = useCallback(
    (extraExistingCodes?: Set<string>) => {
      const prefix = (dataset?.company.codePrefix || 'HH').toUpperCase().replace(/[^A-Z0-9]/g, '') || 'HH';
      const used = new Set<string>();
      for (const p of dataset?.products ?? []) {
        used.add(p.code.toUpperCase());
      }
      if (extraExistingCodes) {
        extraExistingCodes.forEach((c) => used.add(c.toUpperCase()));
      }
      let num = (dataset?.products.length ?? 0) + 1;
      while (used.has(`${prefix}-${String(num).padStart(4, '0')}`)) {
        num++;
      }
      const code = `${prefix}-${String(num).padStart(4, '0')}`;
      extraExistingCodes?.add(code);
      return code;
    },
    [dataset]
  );

  const createCompany = useCallback(
    async (company: CompanyProfile) => {
      await db.saveCompany(company);
      const list = await db.ensureCompaniesInitialized();
      setCompanies(list);
      setActiveCompanyId(company.id);
      safeSetStorage(ACTIVE_COMPANY_STORAGE_KEY, company.id);
      await loadForCompany(company.id);
      notify(`Đã tạo hồ sơ doanh nghiệp "${company.name}".`);
    },
    [loadForCompany, notify]
  );

  const updateCompany = useCallback(
    async (company: CompanyProfile) => {
      await db.saveCompany(company);
      await refreshDataset();
      notify('Đã cập nhật cấu hình doanh nghiệp.');
    },
    [refreshDataset, notify]
  );

  const removeCompany = useCallback(
    async (companyId: string) => {
      if (companies.length <= 1) {
        notify('Cần giữ lại ít nhất một hồ sơ doanh nghiệp.', 'error');
        return;
      }
      await db.deleteCompanyAndData(companyId);
      const list = await db.ensureCompaniesInitialized();
      setCompanies(list);
      const nextId = list[0].id;
      setActiveCompanyId(nextId);
      safeSetStorage(ACTIVE_COMPANY_STORAGE_KEY, nextId);
      await loadForCompany(nextId);
      notify('Đã xóa hồ sơ doanh nghiệp và toàn bộ dữ liệu liên quan.', 'info');
    },
    [companies.length, loadForCompany, notify]
  );

  const commitImport = useCallback(
    async (params: {
      batch: ImportBatch;
      invoices: Invoice[];
      lines: InvoiceLine[];
      newProducts: Product[];
      newRules: ClassificationRule[];
    }) => {
      await db.commitImportBatch(params);
      await refreshDataset();
      notify(
        `Đã ghi sổ ${params.invoices.length} hóa đơn (${params.lines.length} dòng) từ "${params.batch.fileName}".`
      );
    },
    [refreshDataset, notify]
  );

  const cancelImportBatch = useCallback(
    async (batchId: string) => {
      if (!dataset) return;
      const lockedSet = new Set(dataset.closedPeriods.map((c) => c.periodKey));
      const batchInvoices = dataset.invoices.filter((i) => i.batchId === batchId);
      const blocked = batchInvoices.find((i) => lockedSet.has(i.invoiceDate.slice(0, 7)));
      if (blocked) {
        notify(
          `Không thể hủy đợt nhập vì hóa đơn ${blocked.invoiceNo} thuộc kỳ ${blocked.invoiceDate.slice(
            0,
            7
          )} đã khóa sổ.`,
          'error'
        );
        return;
      }
      await db.rollbackImportBatch(batchId);
      await refreshDataset();
      notify('Đã hủy đợt nhập và tính lại tồn kho.', 'info');
    },
    [dataset, refreshDataset, notify]
  );

  const upsertProduct = useCallback(
    async (product: Product) => {
      await db.saveProduct({
        ...product,
        name: normalizeSpaces(product.name),
        normalizedName: normalizeMatchKey(product.name),
        baseUnit: normalizeUnit(product.baseUnit) || 'Cái',
      });
      await refreshDataset();
      notify(`Đã lưu mặt hàng ${product.code}.`);
    },
    [refreshDataset, notify]
  );

  const removeProduct = useCallback(
    async (productId: string) => {
      if (!dataset) return;
      const usedCount = dataset.invoiceLines.filter((l) => l.productId === productId).length;
      if (usedCount > 0) {
        notify(`Không thể xóa vì mặt hàng đang gắn với ${usedCount} dòng hóa đơn. Hãy dùng chức năng Ghép mã.`, 'error');
        return;
      }
      await db.deleteProduct(productId);
      await refreshDataset();
      notify('Đã xóa mặt hàng khỏi danh mục.', 'info');
    },
    [dataset, refreshDataset, notify]
  );

  const mergeProductInto = useCallback(
    async (sourceId: string, targetId: string) => {
      if (!dataset) return;
      await db.mergeProducts(dataset.company.id, sourceId, targetId);
      await refreshDataset();
      notify('Đã ghép mã hàng thành công và lưu tên cũ vào danh sách Alias.');
    },
    [dataset, refreshDataset, notify]
  );

  const dismissMergeSuggestion = useCallback(
    async (productAId: string, productBId: string) => {
      if (!dataset) return;
      const [a, b] = [productAId, productBId].sort();
      await db.saveDismissedMergePair({
        id: `${dataset.company.id}|${a}|${b}`,
        companyId: dataset.company.id,
        productAId: a,
        productBId: b,
        createdAt: new Date().toISOString(),
      });
      await refreshDataset();
      notify('Đã đánh dấu giữ riêng 2 mặt hàng này.', 'info');
    },
    [dataset, refreshDataset, notify]
  );

  const addAlias = useCallback(
    async (productId: string, aliasName: string) => {
      if (!dataset) return;
      const clean = normalizeSpaces(aliasName);
      if (!clean) return;
      const alias: ProductAlias = {
        id: createId('alias'),
        companyId: dataset.company.id,
        productId,
        aliasName: clean,
        normalizedAlias: normalizeMatchKey(clean),
        createdAt: new Date().toISOString(),
      };
      await db.saveProductAlias(alias);
      await refreshDataset();
      notify('Đã thêm tên gọi khác (Alias).');
    },
    [dataset, refreshDataset, notify]
  );

  const removeAlias = useCallback(
    async (aliasId: string) => {
      await db.deleteProductAlias(aliasId);
      await refreshDataset();
      notify('Đã xóa Alias.', 'info');
    },
    [refreshDataset, notify]
  );

  const upsertUomConversion = useCallback(
    async (conv: UomConversion) => {
      await db.saveUomConversion({
        ...conv,
        fromUnit: normalizeUnit(conv.fromUnit),
      });
      await refreshDataset();
      notify('Đã lưu quy đổi đơn vị tính và cập nhật lại sổ kho.');
    },
    [refreshDataset, notify]
  );

  const removeUomConversion = useCallback(
    async (id: string) => {
      await db.deleteUomConversion(id);
      await refreshDataset();
      notify('Đã xóa quy đổi ĐVT.', 'info');
    },
    [refreshDataset, notify]
  );

  const upsertClassificationRule = useCallback(
    async (rule: ClassificationRule) => {
      await db.saveClassificationRule({
        ...rule,
        normalizedKeyword: normalizeMatchKey(rule.sampleName),
        updatedAt: new Date().toISOString(),
      });
      await refreshDataset();
      notify('Đã lưu quy tắc phân loại.');
    },
    [refreshDataset, notify]
  );

  const removeClassificationRule = useCallback(
    async (id: string) => {
      await db.deleteClassificationRule(id);
      await refreshDataset();
      notify('Đã xóa quy tắc phân loại.', 'info');
    },
    [refreshDataset, notify]
  );

  const editInvoiceLine = useCallback(
    async (line: InvoiceLine, rememberRule = false) => {
      if (!dataset) return;
      const inv = dataset.invoices.find((i) => i.id === line.invoiceId);
      if (inv && dataset.closedPeriods.some((cp) => cp.periodKey === inv.invoiceDate.slice(0, 7))) {
        notify('Không thể sửa dòng hóa đơn thuộc tháng đã khóa sổ.', 'error');
        return;
      }
      await db.updateInvoiceLine(line);
      if (rememberRule && line.rawItemName) {
        await db.saveClassificationRule({
          id: `${dataset.company.id}|${normalizeMatchKey(line.rawItemName)}`,
          companyId: dataset.company.id,
          normalizedKeyword: normalizeMatchKey(line.rawItemName),
          sampleName: line.rawItemName,
          lineType: line.lineType,
          updatedAt: new Date().toISOString(),
        });
      }
      await refreshDataset();
      notify('Đã cập nhật dòng chứng từ.');
    },
    [dataset, refreshDataset, notify]
  );

  const upsertOpeningBalance = useCallback(
    async (ob: OpeningBalance) => {
      await db.saveOpeningBalance(ob);
      await refreshDataset();
      notify('Đã lưu tồn đầu kỳ.');
    },
    [refreshDataset, notify]
  );

  const importOpeningBalances = useCallback(
    async (obs: OpeningBalance[], newProducts: Product[]) => {
      await db.saveOpeningBalancesBulk(obs, newProducts);
      await refreshDataset();
      notify(`Đã nhập ${obs.length} dòng tồn đầu kỳ (tạo mới ${newProducts.length} mã hàng).`);
    },
    [refreshDataset, notify]
  );

  const removeOpeningBalance = useCallback(
    async (id: string) => {
      await db.deleteOpeningBalance(id);
      await refreshDataset();
      notify('Đã xóa dòng tồn đầu kỳ.', 'info');
    },
    [refreshDataset, notify]
  );

  const addStockAdjustment = useCallback(
    async (adj: StockAdjustment) => {
      if (!dataset) return;
      if (dataset.closedPeriods.some((cp) => cp.periodKey === adj.adjustmentDate.slice(0, 7))) {
        notify('Ngày điều chỉnh nằm trong tháng đã khóa sổ.', 'error');
        return;
      }
      await db.saveStockAdjustment(adj);
      await refreshDataset();
      notify(`Đã lập phiếu điều chỉnh kiểm kê ${adj.voucherNo}.`);
    },
    [dataset, refreshDataset, notify]
  );

  const removeStockAdjustment = useCallback(
    async (id: string) => {
      if (!dataset) return;
      const target = dataset.stockAdjustments.find((a) => a.id === id);
      if (target && dataset.closedPeriods.some((cp) => cp.periodKey === target.adjustmentDate.slice(0, 7))) {
        notify('Không thể xóa phiếu kiểm kê thuộc tháng đã khóa sổ.', 'error');
        return;
      }
      await db.deleteStockAdjustment(id);
      await refreshDataset();
      notify('Đã xóa phiếu điều chỉnh kiểm kê.', 'info');
    },
    [dataset, refreshDataset, notify]
  );

  const changeCostingMethod = useCallback(
    async (method: CostingMethod) => {
      if (!dataset) return;
      await db.saveCompany({ ...dataset.company, costingMethod: method });
      await refreshDataset();
      notify('Đã chuyển phương pháp tính giá vốn và cập nhật toàn bộ sổ kho.');
    },
    [dataset, refreshDataset, notify]
  );

  const lockPeriod = useCallback(
    async (periodKey: string) => {
      if (!dataset) return;
      const snapshots = computePeriodSnapshots(dataset, ledger, periodKey);
      const closed: ClosedPeriod = {
        id: `${dataset.company.id}|${periodKey}`,
        companyId: dataset.company.id,
        periodKey,
        closedAt: new Date().toISOString(),
        costingMethod: dataset.company.costingMethod,
        snapshots,
      };
      await db.saveClosedPeriod(closed);
      await refreshDataset();
      notify(`Đã khóa sổ kỳ ${periodKey} và chốt số dư tồn cuối kỳ.`);
    },
    [dataset, ledger, refreshDataset, notify]
  );

  const unlockPeriod = useCallback(
    async (periodKey: string) => {
      if (!dataset) return;
      const sorted = [...dataset.closedPeriods].sort((a, b) => a.periodKey.localeCompare(b.periodKey));
      const latest = sorted[sorted.length - 1];
      if (!latest || latest.periodKey !== periodKey) {
        notify('Chỉ có thể mở khóa từ tháng khóa sổ gần nhất trở về trước.', 'error');
        return;
      }
      await db.deleteClosedPeriod(latest.id);
      await refreshDataset();
      notify(`Đã mở khóa kỳ ${periodKey}.`, 'info');
    },
    [dataset, refreshDataset, notify]
  );

  const exportJsonBackup = useCallback(
    async (scope: 'SINGLE' | 'ALL') => {
      const payload = await db.exportBackup(scope === 'SINGLE' ? activeCompanyId : undefined);
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 10);
      const suffix = scope === 'SINGLE' ? (dataset?.company.mst || 'CongTy') : 'ToanBo';
      a.href = url;
      a.download = `QuanLyDoanhNghiep_SaoLuu_${suffix}_${stamp}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      notify('Đã xuất file sao lưu dữ liệu (.json).');
    },
    [activeCompanyId, dataset, notify]
  );

  const restoreJsonBackup = useCallback(
    async (file: File, replaceAll: boolean) => {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const restoredIds = await db.restoreBackup(parsed, replaceAll);
      const list = await db.ensureCompaniesInitialized();
      setCompanies(list);
      const nextId = restoredIds[0] && list.some((c) => c.id === restoredIds[0]) ? restoredIds[0] : list[0].id;
      setActiveCompanyId(nextId);
      safeSetStorage(ACTIVE_COMPANY_STORAGE_KEY, nextId);
      await loadForCompany(nextId);
      notify(`Đã phục hồi dữ liệu thành công (${restoredIds.length} hồ sơ doanh nghiệp).`);
    },
    [loadForCompany, notify]
  );

  return (
    <AppContext.Provider
      value={{
        loading,
        companies,
        activeCompanyId,
        dataset,
        ledger,
        activeView: navContext.view,
        navContext,
        toasts,
        navigate,
        notify,
        dismissToast,
        refreshDataset,
        switchCompany,
        createCompany,
        updateCompany,
        removeCompany,
        commitImport,
        cancelImportBatch,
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
        editInvoiceLine,
        upsertOpeningBalance,
        importOpeningBalances,
        removeOpeningBalance,
        addStockAdjustment,
        removeStockAdjustment,
        changeCostingMethod,
        lockPeriod,
        unlockPeriod,
        exportJsonBackup,
        restoreJsonBackup,
        generateNextProductCode,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp phải được sử dụng bên trong AppProvider');
  return ctx;
}
