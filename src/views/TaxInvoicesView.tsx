import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileCode2,
  FileDown,
  FileSpreadsheet,
  FileText,
  FileWarning,
  FolderArchive,
  FolderOpen,
  KeyRound,
  Landmark,
  ListTree,
  Lock,
  LogOut,
  Package,
  ReceiptText,
  RefreshCw,
  Save,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { InvoicePresentationModal } from '../components/InvoicePresentationModal';
import {
  buildExpenseCommitPayloadFromTaxInvoices,
  buildImportPreviewFromTaxInvoices,
  buildTaxInvoiceXmlFileName,
  classifyTaxInvoiceSummary,
  downloadBlobFile,
  downloadInvoicePdfsZip,
  downloadNotice04BundleZip,
  downloadSingleInvoiceXml,
  downloadTaxInvoicesXmlZip,
  exportTaxInvoicesToBangkeExcel,
  extractInvoiceDateFromRawXml,
  getTaxInvoiceXmlSubFolder,
  parseTaxInvoiceFiles,
  reconcileTaxInvoicesWithLedger,
  TaxInvoiceClassificationSummary,
} from '../engines/taxInvoiceEngine';
import { sanitizeCompanyFolderName } from '../utils/localBackupManager';
import {
  GdtProxyConfig,
  InvoiceType,
  LineType,
  TaxInvoiceGdtStatus,
  TaxInvoiceProviderInfo,
  TaxInvoiceRecord,
  TaxReconcileStatus,
} from '../types/inventory';
import { add, D, formatQty, formatVND, toStr } from '../utils/decimal';
import {
  authenticateGdt,
  checkGdtProxyHealth,
  classifyGdtAuthError,
  CLOUDFLARE_WORKER_SCRIPT,
  fetchGdtCaptcha,
  fetchGdtInvoiceDetail,
  fetchGdtInvoicesRange,
  fetchGdtInvoiceXml,
  fetchGdtNotice04,
  fetchProviderPdfViaProxy,
  GdtAuthErrorCategory,
  GdtCaptchaResponse,
  GdtFetchProgress,
  getGdtStatusLabel,
  splitDateRangeIntoChunks,
  validateCustomProxyUrl,
} from '../utils/gdtClient';
import {
  buildNotice04FileName,
  buildTaxInvoicePdfFileName,
  extractProviderInfoFromXmlDoc,
  generateBatchIndividualInvoicesA4Pdfs,
  generateInvoicePresentationPdfBlob,
  generateMergedInvoicesA4PdfBlob,
  generateNotice04PdfBlob,
  getTaxInvoicePdfSubFolder,
  hasOrNeedsNotice04,
  InvoiceA4PdfOptions,
  mergeProviderInfo,
} from '../utils/invoiceProviderAndNotice';
import { solveGdtCaptcha } from '../utils/gdtCaptchaSolver';
import { formatDisplayDate, getMonthDateRange, getQuarterDateRange, todayIso } from '../utils/normalize';

type SourceTab = 'GDT_ONLINE' | 'XML_OFFLINE';
type FetchScope = 'PURCHASE' | 'SALE' | 'BOTH';
type FetchPeriodMode = 'MONTH' | 'QUARTER' | 'YEAR' | 'CUSTOM';
type TablePeriodMode = 'ALL' | 'MONTH' | 'QUARTER' | 'YEAR';
type TableViewTab = 'SUMMARY' | 'DETAILS';
type DetailPurposeFilter = 'ALL' | 'INVENTORY' | 'MIXED' | 'EXPENSE' | 'SALE' | 'UNRECORDED';

function extractProviderFromRawXml(rawXml: string, sellerMst?: string): TaxInvoiceProviderInfo | undefined {
  try {
    const doc = new DOMParser().parseFromString(rawXml, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length > 0) return undefined;
    return extractProviderInfoFromXmlDoc(doc, sellerMst);
  } catch {
    return undefined;
  }
}

const makeTaxLineKey = (invoiceId: string, lineIdx: number) => `${invoiceId}::${lineIdx}`;

export const TaxInvoicesView: React.FC = () => {
  const {
    dataset,
    gdtProxyConfig,
    updateGdtProxyConfig,
    saveCompanyGdtAccount,
    unlockCompanyGdtAccount,
    loadSavedCompanyGdtPassword,
    removeCompanyGdtAccount,
    upsertTaxInvoices,
    removeTaxInvoices,
    clearTaxInvoices,
    pushPreviewToImport,
    commitImport,
    navigate,
    directoryPickerSupported,
    backupFolderName,
    backupPermissionState,
    selectBackupFolder,
    reconnectBackupFolderPermission,
    saveCompanyBackupFiles,
    notify,
  } = useApp();

  // Source tabs & proxy setup modal
  const [sourceTab, setSourceTab] = useState<SourceTab>('GDT_ONLINE');
  const [showProxyModal, setShowProxyModal] = useState(false);
  const [proxyDraft, setProxyDraft] = useState<GdtProxyConfig>(gdtProxyConfig);
  const [proxyStatus, setProxyStatus] = useState<{
    checked: boolean;
    ok: boolean;
    outdatedWorker?: boolean;
    message: string;
  }>({
    checked: false,
    ok: false,
    outdatedWorker: false,
    message: '',
  });
  const [testingProxy, setTestingProxy] = useState(false);
  const [copiedWorker, setCopiedWorker] = useState(false);

  // GDT online session state (JWT token strictly in React memory)
  const [gdtToken, setGdtToken] = useState<string>('');
  const [loggedInMst, setLoggedInMst] = useState<string>('');
  const [username, setUsername] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [captcha, setCaptcha] = useState<GdtCaptchaResponse | null>(null);
  const [captchaInput, setCaptchaInput] = useState<string>('');
  const [loadingCaptcha, setLoadingCaptcha] = useState(false);
  const [autoSolveCaptcha, setAutoSolveCaptcha] = useState<boolean>(true);
  const [solvingCaptcha, setSolvingCaptcha] = useState<boolean>(false);
  const [autoSolveStatus, setAutoSolveStatus] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [sessionConnectedAt, setSessionConnectedAt] = useState<string | null>(null);
  const [sessionConnectStep, setSessionConnectStep] = useState<string | null>(null);
  const [sessionElapsedSec, setSessionElapsedSec] = useState<number>(0);
  const [lastAuthFailure, setLastAuthFailure] = useState<{
    time: string;
    category: GdtAuthErrorCategory;
    message: string;
  } | null>(null);
  const authAbortControllerRef = useRef<AbortController | null>(null);

  // Saved Tax account & encrypted backup vault state
  const [credStatus, setCredStatus] = useState<'NONE' | 'UNLOCKED_ON_DEVICE' | 'LOCKED_BACKUP'>('NONE');
  const [saveCredentials, setSaveCredentials] = useState<boolean>(true);
  const [backupPin, setBackupPin] = useState<string>('');
  const [rememberOnDevice, setRememberOnDevice] = useState<boolean>(true);
  const [editingSavedCred, setEditingSavedCred] = useState<boolean>(false);
  const [savingCred, setSavingCred] = useState<boolean>(false);
  const [unlockPin, setUnlockPin] = useState<string>('');
  const [unlockRememberDevice, setUnlockRememberDevice] = useState<boolean>(true);
  const [unlockingCred, setUnlockingCred] = useState<boolean>(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [confirmRemoveSavedCred, setConfirmRemoveSavedCred] = useState<boolean>(false);

  // Online fetch filters (Month / Quarter / Year / Custom + Standard vs POS checkboxes)
  const nowInfo = useMemo(() => {
    const today = todayIso();
    const y = Number(today.slice(0, 4)) || new Date().getFullYear();
    const m = Number(today.slice(5, 7)) || new Date().getMonth() + 1;
    const q = Math.ceil(m / 3);
    return { y, m, q, range: getMonthDateRange(today.slice(0, 7)) };
  }, []);
  const [fetchScope, setFetchScope] = useState<FetchScope>('BOTH');
  const [fetchPeriodMode, setFetchPeriodMode] = useState<FetchPeriodMode>('MONTH');
  const [fetchYear, setFetchYear] = useState<number>(nowInfo.y);
  const [fetchMonth, setFetchMonth] = useState<number>(nowInfo.m);
  const [fetchQuarter, setFetchQuarter] = useState<number>(nowInfo.q);
  const [fromDate, setFromDate] = useState<string>(nowInfo.range.from);
  const [toDate, setToDate] = useState<string>(nowInfo.range.to);
  const [includeDetails, setIncludeDetails] = useState<boolean>(true);
  const [includeXmlOnFetch, setIncludeXmlOnFetch] = useState<boolean>(false);
  const [includeNotice04OnFetch, setIncludeNotice04OnFetch] = useState<boolean>(false);
  const [includePdfOnFetch, setIncludePdfOnFetch] = useState<boolean>(false);
  const [includeA4PdfOnFetch, setIncludeA4PdfOnFetch] = useState<boolean>(false);
  const [includeStandard, setIncludeStandard] = useState<boolean>(true);
  const [includeSco, setIncludeSco] = useState<boolean>(false); // POS is slow on GDT — unchecked by default so users can fetch later
  const [fetching, setFetching] = useState<boolean>(false);
  const [progress, setProgress] = useState<GdtFetchProgress | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Offline XML/ZIP upload state
  const xmlInputRef = useRef<HTMLInputElement | null>(null);
  const [xmlTypeMode, setXmlTypeMode] = useState<InvoiceType | 'AUTO'>('AUTO');
  const [parsingXml, setParsingXml] = useState(false);
  const [xmlErrors, setXmlErrors] = useState<{ fileName: string; message: string }[]>([]);

  // Table filters & selection (with Month / Quarter / Year period filter)
  const [tableViewTab, setTableViewTab] = useState<TableViewTab>('SUMMARY');
  const [detailPurposeFilter, setDetailPurposeFilter] = useState<DetailPurposeFilter>('ALL');
  const [tablePeriodMode, setTablePeriodMode] = useState<TablePeriodMode>('ALL');
  const [tableYear, setTableYear] = useState<number>(nowInfo.y);
  const [tableMonth, setTableMonth] = useState<number>(nowInfo.m);
  const [tableQuarter, setTableQuarter] = useState<number>(nowInfo.q);
  const [typeFilter, setTypeFilter] = useState<'ALL' | InvoiceType>('ALL');
  const [reconcileFilter, setReconcileFilter] = useState<'ALL' | TaxReconcileStatus>('ALL');
  const [gdtStatusFilter, setGdtStatusFilter] = useState<'ALL' | 'VALID' | 'WARNING' | 'CANCELLED'>('ALL');
  const [showCancelledRows, setShowCancelledRows] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selectedLineKeys, setSelectedLineKeys] = useState<Set<string>>(new Set());
  const [recordingExpenses, setRecordingExpenses] = useState<boolean>(false);
  const [batchClassifyingLines, setBatchClassifyingLines] = useState<boolean>(false);

  // Presentation modal & single-item actions
  const [viewingInvoiceId, setViewingInvoiceId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<boolean>(false);
  const [busyActionLabel, setBusyActionLabel] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState<boolean>(false);

  // Batch Vietnamese A4 PDF (with Valid Digital Signature graphic) modal state
  const [showBatchA4PdfModal, setShowBatchA4PdfModal] = useState<boolean>(false);
  const [a4ExportMode, setA4ExportMode] = useState<'SEPARATE' | 'MERGED' | 'BOTH'>('SEPARATE');
  const [a4SkipCancelled, setA4SkipCancelled] = useState<boolean>(true);
  const [a4ShowSignature, setA4ShowSignature] = useState<boolean>(true);
  const [a4ShowCqtStamp, setA4ShowCqtStamp] = useState<boolean>(true);
  const [a4ShowAmountInWords, setA4ShowAmountInWords] = useState<boolean>(true);
  const [a4FetchMissingDetails, setA4FetchMissingDetails] = useState<boolean>(false);
  const [a4Exporting, setA4Exporting] = useState<boolean>(false);
  const [a4Progress, setA4Progress] = useState<{ current: number; total: number; label: string } | null>(null);
  const a4AbortRef = useRef<AbortController | null>(null);

  const savedGdtAccount = dataset?.company.gdtSavedAccount;
  const activeCompanyId = dataset?.company.id;
  const activeCompanyMst = dataset?.company.mst ?? '';

  // Reset active GDT session only when switching to a different company
  useEffect(() => {
    abortControllerRef.current?.abort();
    authAbortControllerRef.current?.abort();
    setGdtToken('');
    setLoggedInMst('');
    setSessionConnectedAt(null);
    setSessionConnectStep(null);
    setLastAuthFailure(null);
    setCaptcha(null);
    setCaptchaInput('');
    setAuthError(null);
    setUnlockPin('');
    setUnlockError(null);
    setBackupPin('');
    setEditingSavedCred(false);
    setConfirmRemoveSavedCred(false);
  }, [activeCompanyId]);

  // Live elapsed timer while connecting to GDT so user sees active progress when portal is slow
  useEffect(() => {
    if (!loggingIn) {
      setSessionElapsedSec(0);
      return;
    }
    const startedAt = Date.now();
    setSessionElapsedSec(0);
    const id = window.setInterval(() => {
      setSessionElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [loggingIn]);

  // Hydrate saved encrypted credentials whenever active company or its saved vault record changes
  useEffect(() => {
    let active = true;
    const hydrateSavedCredentials = async () => {
      if (!activeCompanyId) return;
      const localCred = await loadSavedCompanyGdtPassword();
      if (!active) return;

      if (localCred && savedGdtAccount) {
        setUsername(localCred.username || savedGdtAccount.username || activeCompanyMst);
        setPassword(localCred.password);
        setCredStatus('UNLOCKED_ON_DEVICE');
        setSaveCredentials(false);
      } else if (savedGdtAccount) {
        setUsername(savedGdtAccount.username || activeCompanyMst);
        setPassword('');
        setCredStatus('LOCKED_BACKUP');
        setSaveCredentials(false);
      } else {
        setUsername(activeCompanyMst);
        setPassword('');
        setCredStatus('NONE');
        setSaveCredentials(true);
      }
    };

    void hydrateSavedCredentials();
    return () => {
      active = false;
    };
  }, [activeCompanyId, activeCompanyMst, savedGdtAccount, loadSavedCompanyGdtPassword]);

  // Sync proxy draft when config changes
  useEffect(() => {
    setProxyDraft(gdtProxyConfig);
  }, [gdtProxyConfig]);

  // Auto-check proxy availability on mount / config change
  useEffect(() => {
    let active = true;
    const run = async () => {
      const res = await checkGdtProxyHealth(gdtProxyConfig);
      if (!active) return;
      setProxyStatus({
        checked: true,
        ok: res.ok,
        outdatedWorker: res.outdatedWorker,
        message: res.message,
      });
    };
    void run();
    return () => {
      active = false;
    };
  }, [gdtProxyConfig]);

  const taxInvoices = useMemo(() => dataset?.taxInvoices ?? [], [dataset?.taxInvoices]);

  const availableYears = useMemo(() => {
    const years = new Set<number>();
    const curY = nowInfo.y;
    for (let y = curY; y >= curY - 5; y--) years.add(y);
    for (const inv of taxInvoices) {
      const y = Number(inv.invoiceDate?.slice(0, 4));
      if (y >= 2018 && y <= 2100) years.add(y);
    }
    return Array.from(years).sort((a, b) => b - a);
  }, [nowInfo.y, taxInvoices]);

  const reconciledItems = useMemo(() => {
    if (!dataset) return [];
    return reconcileTaxInvoicesWithLedger(taxInvoices, dataset);
  }, [dataset, taxInvoices]);

  // Period-filtered reconciled items for the table & KPI cards
  const tablePeriodRange = useMemo(() => {
    if (tablePeriodMode === 'ALL') return null;
    if (tablePeriodMode === 'MONTH') {
      return getMonthDateRange(`${tableYear}-${String(tableMonth).padStart(2, '0')}`);
    }
    if (tablePeriodMode === 'QUARTER') {
      return getQuarterDateRange(tableYear, tableQuarter);
    }
    return { from: `${tableYear}-01-01`, to: `${tableYear}-12-31` };
  }, [tablePeriodMode, tableYear, tableMonth, tableQuarter]);

  const periodReconciledItems = useMemo(() => {
    if (!tablePeriodRange) return reconciledItems;
    return reconciledItems.filter((item) => {
      const dt = item.taxInvoice.invoiceDate;
      if (!dt) return false;
      return dt >= tablePeriodRange.from && dt <= tablePeriodRange.to;
    });
  }, [reconciledItems, tablePeriodRange]);

  const viewingInvoice = useMemo(
    () => taxInvoices.find((t) => t.id === viewingInvoiceId) ?? null,
    [taxInvoices, viewingInvoiceId]
  );

  // Planned calendar-month chunks preview (strictly <= 1 calendar month per GDT query)
  const plannedChunks = useMemo(() => splitDateRangeIntoChunks(fromDate, toDate), [fromDate, toDate]);

  // Summary metrics (using exact Decimal math — strictly separating Mua vào vs Bán ra)
  const summary = useMemo(() => {
    let validCount = 0;
    let purchaseCount = 0;
    let saleCount = 0;
    let cancelledCount = 0;
    let warningCount = 0;
    let purchaseAmount = D(0);
    let saleAmount = D(0);
    let purchaseTax = D(0);
    let saleTax = D(0);
    let notInWarehouseCount = 0;
    let matchedCount = 0;
    let mismatchCount = 0;
    let cancelledInWarehouseCount = 0;

    for (const item of periodReconciledItems) {
      const inv = item.taxInvoice;
      if (inv.gdtStatus === 'CANCELLED') {
        cancelledCount++;
        if (item.status === 'CANCELLED_ON_TAX_IN_WAREHOUSE') {
          cancelledInWarehouseCount++;
        }
        continue;
      }

      validCount++;
      if (
        inv.gdtStatus === 'REPLACEMENT' ||
        inv.gdtStatus === 'ADJUSTMENT' ||
        inv.gdtStatus === 'REPLACED' ||
        inv.gdtStatus === 'ADJUSTED'
      ) {
        warningCount++;
      }

      if (inv.type === 'PURCHASE') {
        purchaseCount++;
        purchaseAmount = add(purchaseAmount, inv.totalAmount);
        purchaseTax = add(purchaseTax, inv.totalTax);
      } else {
        saleCount++;
        saleAmount = add(saleAmount, inv.totalAmount);
        saleTax = add(saleTax, inv.totalTax);
      }

      if (item.status === 'MATCHED') matchedCount++;
      else if (item.status === 'NOT_IN_WAREHOUSE') notInWarehouseCount++;
      else if (item.status === 'MISMATCH_AMOUNT') mismatchCount++;
    }

    return {
      validCount,
      purchaseCount,
      saleCount,
      cancelledCount,
      warningCount,
      purchaseAmount: toStr(purchaseAmount),
      saleAmount: toStr(saleAmount),
      purchaseTax: toStr(purchaseTax),
      saleTax: toStr(saleTax),
      notInWarehouseCount,
      matchedCount,
      mismatchCount,
      cancelledInWarehouseCount,
    };
  }, [periodReconciledItems]);

  // Filtered table items
  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return periodReconciledItems.filter((item) => {
      const inv = item.taxInvoice;
      if (typeFilter !== 'ALL' && inv.type !== typeFilter) return false;

      // By default hide cancelled-excluded rows unless user toggles showCancelledRows or explicitly filters cancelled
      const isExplicitCancelledFilter =
        gdtStatusFilter === 'CANCELLED' ||
        reconcileFilter === 'CANCELLED_EXCLUDED' ||
        reconcileFilter === 'CANCELLED_ON_TAX_IN_WAREHOUSE';
      if (
        !showCancelledRows &&
        !isExplicitCancelledFilter &&
        item.status === 'CANCELLED_EXCLUDED'
      ) {
        return false;
      }

      if (reconcileFilter !== 'ALL' && item.status !== reconcileFilter) return false;

      if (gdtStatusFilter === 'VALID' && inv.gdtStatus === 'CANCELLED') return false;
      if (
        gdtStatusFilter === 'WARNING' &&
        !['REPLACEMENT', 'ADJUSTMENT', 'REPLACED', 'ADJUSTED'].includes(inv.gdtStatus)
      ) {
        return false;
      }
      if (gdtStatusFilter === 'CANCELLED' && inv.gdtStatus !== 'CANCELLED') return false;

      if (q) {
        const lineText = inv.lines.map((l) => `${l.itemCode} ${l.itemName}`).join(' ');
        const hay = `${inv.partnerMst} ${inv.partnerName} ${inv.serialNo} ${inv.invoiceNo} ${inv.gdtNote ?? ''} ${lineText}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }, [periodReconciledItems, typeFilter, reconcileFilter, gdtStatusFilter, showCancelledRows, searchQuery]);

  // Classification summaries (Hàng hóa nhập kho vs Hóa đơn chi phí vs Hỗn hợp vs Bán ra)
  const classificationMap = useMemo(() => {
    const map = new Map<string, TaxInvoiceClassificationSummary>();
    if (!dataset) return map;
    const savedRulesMap = new Map(dataset.classificationRules.map((r) => [r.normalizedKeyword, r.lineType]));
    for (const item of periodReconciledItems) {
      map.set(item.taxInvoice.id, classifyTaxInvoiceSummary(item.taxInvoice, dataset, savedRulesMap));
    }
    return map;
  }, [dataset, periodReconciledItems]);

  // Summary counts & totals for the Detailed Classification Tab
  const detailTabStats = useMemo(() => {
    let totalLines = 0;
    let inventoryInvCount = 0;
    let mixedInvCount = 0;
    let expenseInvCount = 0;
    let saleInvCount = 0;
    let unrecordedCount = 0;
    let inventoryAmt = D(0);
    let expenseAmt = D(0);
    let saleAmt = D(0);
    const unrecordedExpenseInvoices: TaxInvoiceRecord[] = [];
    const unrecordedInventoryInvoices: TaxInvoiceRecord[] = [];
    const unrecordedSaleInvoices: TaxInvoiceRecord[] = [];

    for (const item of filteredItems) {
      const inv = item.taxInvoice;
      const cls = classificationMap.get(inv.id);
      if (!cls) continue;
      totalLines += cls.resolvedLines.length;
      if (inv.gdtStatus === 'CANCELLED') continue;

      const isUnrecorded = item.status === 'NOT_IN_WAREHOUSE';
      if (isUnrecorded) unrecordedCount++;

      if (cls.purpose === 'SALE') {
        saleInvCount++;
        saleAmt = add(saleAmt, inv.totalAmount);
        if (isUnrecorded) unrecordedSaleInvoices.push(inv);
      } else if (cls.purpose === 'MIXED') {
        mixedInvCount++;
        inventoryAmt = add(inventoryAmt, cls.inventoryAmount);
        expenseAmt = add(expenseAmt, cls.expenseAmount);
        if (isUnrecorded) unrecordedInventoryInvoices.push(inv);
      } else if (cls.purpose === 'INVENTORY') {
        inventoryInvCount++;
        inventoryAmt = add(inventoryAmt, cls.inventoryAmount);
        if (isUnrecorded) unrecordedInventoryInvoices.push(inv);
      } else {
        expenseInvCount++;
        expenseAmt = add(expenseAmt, cls.expenseAmount);
        if (isUnrecorded) unrecordedExpenseInvoices.push(inv);
      }
    }

    return {
      totalLines,
      inventoryInvCount,
      mixedInvCount,
      expenseInvCount,
      saleInvCount,
      unrecordedCount,
      inventoryAmt: toStr(inventoryAmt),
      expenseAmt: toStr(expenseAmt),
      saleAmt: toStr(saleAmt),
      unrecordedExpenseInvoices,
      unrecordedInventoryInvoices,
      unrecordedSaleInvoices,
    };
  }, [filteredItems, classificationMap]);

  // Filtered list specifically for the Detailed Invoice & Classification Tab
  const detailFilteredItems = useMemo(() => {
    if (detailPurposeFilter === 'ALL') return filteredItems;
    return filteredItems.filter((item) => {
      const cls = classificationMap.get(item.taxInvoice.id);
      if (!cls) return false;
      if (detailPurposeFilter === 'INVENTORY') {
        return cls.purpose === 'INVENTORY';
      }
      if (detailPurposeFilter === 'MIXED') {
        return cls.purpose === 'MIXED';
      }
      if (detailPurposeFilter === 'EXPENSE') {
        return cls.purpose === 'EXPENSE';
      }
      if (detailPurposeFilter === 'SALE') {
        return cls.purpose === 'SALE';
      }
      if (detailPurposeFilter === 'UNRECORDED') {
        return item.status === 'NOT_IN_WAREHOUSE' && item.taxInvoice.gdtStatus !== 'CANCELLED';
      }
      return true;
    });
  }, [filteredItems, classificationMap, detailPurposeFilter]);

  // Visible selectable line keys in Detailed Tab (non-cancelled invoices)
  const visibleSelectableLineKeys = useMemo(() => {
    const keys: string[] = [];
    for (const item of detailFilteredItems) {
      const inv = item.taxInvoice;
      if (inv.gdtStatus === 'CANCELLED') continue;
      const cls = classificationMap.get(inv.id);
      if (!cls) continue;
      cls.resolvedLines.forEach((_, idx) => {
        keys.push(makeTaxLineKey(inv.id, idx));
      });
    }
    return keys;
  }, [detailFilteredItems, classificationMap]);

  const allVisibleLinesSelected = useMemo(
    () =>
      visibleSelectableLineKeys.length > 0 &&
      visibleSelectableLineKeys.every((k) => selectedLineKeys.has(k)),
    [visibleSelectableLineKeys, selectedLineKeys]
  );

  // Selected line count & affected invoice count
  const selectedLineStats = useMemo(() => {
    const invIds = new Set<string>();
    const validTaxMap = new Map(taxInvoices.map((t) => [t.id, t]));
    let count = 0;
    selectedLineKeys.forEach((key) => {
      const sep = key.lastIndexOf('::');
      if (sep <= 0) return;
      const invId = key.slice(0, sep);
      const inv = validTaxMap.get(invId);
      if (!inv || inv.gdtStatus === 'CANCELLED') return;
      invIds.add(invId);
      count++;
    });
    return { lineCount: count, invoiceCount: invIds.size, invoiceIds: invIds };
  }, [selectedLineKeys, taxInvoices]);

  if (!dataset) return null;

  // Apply Fetch Period selector (Month / Quarter / Year / Custom)
  const syncFetchDatesForPeriod = (mode: FetchPeriodMode, y: number, m: number, q: number) => {
    setFetchPeriodMode(mode);
    setFetchYear(y);
    setFetchMonth(m);
    setFetchQuarter(q);
    if (mode === 'MONTH') {
      const r = getMonthDateRange(`${y}-${String(m).padStart(2, '0')}`);
      setFromDate(r.from);
      setToDate(r.to);
    } else if (mode === 'QUARTER') {
      const r = getQuarterDateRange(y, q);
      setFromDate(r.from);
      setToDate(r.to);
    } else if (mode === 'YEAR') {
      setFromDate(`${y}-01-01`);
      setToDate(`${y}-12-31`);
    }
  };

  // Quick period helpers
  const applyPeriodPreset = (preset: 'THIS_MONTH' | 'LAST_MONTH' | 'THIS_QUARTER' | 'LAST_QUARTER' | 'THIS_YEAR') => {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth() + 1;
    if (preset === 'THIS_MONTH') {
      syncFetchDatesForPeriod('MONTH', y, m, Math.ceil(m / 3));
    } else if (preset === 'LAST_MONTH') {
      const prev = new Date(y, m - 2, 1);
      syncFetchDatesForPeriod('MONTH', prev.getFullYear(), prev.getMonth() + 1, Math.ceil((prev.getMonth() + 1) / 3));
    } else if (preset === 'THIS_QUARTER') {
      syncFetchDatesForPeriod('QUARTER', y, m, Math.ceil(m / 3));
    } else if (preset === 'LAST_QUARTER') {
      const curQ = Math.ceil(m / 3);
      const prevQ = curQ === 1 ? 4 : curQ - 1;
      const prevY = curQ === 1 ? y - 1 : y;
      syncFetchDatesForPeriod('QUARTER', prevY, m, prevQ);
    } else {
      syncFetchDatesForPeriod('YEAR', y, m, Math.ceil(m / 3));
    }
  };

  const formatNowTime = () =>
    new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  // GDT Captcha & Auto-OCR solver handlers
  const handleLoadCaptcha = async (
    shouldAutoSolve = autoSolveCaptcha,
    options?: { preserveError?: boolean; signal?: AbortSignal }
  ): Promise<{ captcha: GdtCaptchaResponse; solvedCode: string } | null> => {
    setLoadingCaptcha(true);
    if (!options?.preserveError) {
      setAuthError(null);
      setLastAuthFailure(null);
    }
    setAutoSolveStatus(null);
    try {
      const res = await fetchGdtCaptcha(gdtProxyConfig, options?.signal);
      setCaptcha(res);
      setCaptchaInput('');
      setLoadingCaptcha(false);

      if (shouldAutoSolve) {
        setSolvingCaptcha(true);
        setAutoSolveStatus('Đang tự đọc Captcha...');
        try {
          const solved = await solveGdtCaptcha({
            rawSvg: res.rawSvg,
            imageDataUrl: res.imageDataUrl,
          });
          if (solved.code) {
            setCaptchaInput(solved.code);
            setAutoSolveStatus(
              `Đã tự điền: ${solved.code}${solved.confidence > 0 ? ` (${solved.confidence}%)` : ''}`
            );
            return { captcha: res, solvedCode: solved.code };
          }
          setAutoSolveStatus('Chưa đọc rõ — vui lòng kiểm tra hoặc đổi mã khác.');
        } catch {
          setAutoSolveStatus('Không tự nhận diện được — bạn có thể nhập tay.');
        } finally {
          setSolvingCaptcha(false);
        }
      }
      return { captcha: res, solvedCode: '' };
    } catch (err) {
      const msg = (err as Error).message;
      setLoadingCaptcha(false);
      if (!options?.preserveError) {
        setAuthError(msg);
        setLastAuthFailure({
          time: formatNowTime(),
          category: classifyGdtAuthError(msg),
          message: msg,
        });
      }
      return null;
    }
  };

  const handleSaveCredentialsOnly = async () => {
    setAuthError(null);
    if (!username.trim() || !password) {
      setAuthError('Vui lòng nhập đầy đủ Mã số thuế và Mật khẩu cổng Thuế trước khi lưu.');
      return;
    }
    if (backupPin.trim().length < 4) {
      setAuthError('Vui lòng đặt Mã PIN bảo vệ bản sao lưu (tối thiểu 4 ký tự).');
      return;
    }
    setSavingCred(true);
    try {
      await saveCompanyGdtAccount({
        username: username.trim(),
        password,
        pin: backupPin.trim(),
        rememberOnDevice,
      });
      setBackupPin('');
      setEditingSavedCred(false);
      setSaveCredentials(false);
      setCredStatus(rememberOnDevice ? 'UNLOCKED_ON_DEVICE' : 'LOCKED_BACKUP');
      if (!rememberOnDevice) {
        setPassword('');
      }
      notify('Đã mã hóa và lưu tài khoản Thuế vào hồ sơ doanh nghiệp (tự động đưa vào bản sao lưu).');
    } catch (err) {
      setAuthError((err as Error).message);
    } finally {
      setSavingCred(false);
    }
  };

  const handleUnlockSavedCredentials = async () => {
    setUnlockError(null);
    if (!unlockPin.trim()) {
      setUnlockError('Vui lòng nhập Mã PIN bảo vệ để mở khóa.');
      return;
    }
    setUnlockingCred(true);
    try {
      const unlocked = await unlockCompanyGdtAccount(unlockPin.trim(), unlockRememberDevice);
      setUsername(unlocked.username);
      setPassword(unlocked.password);
      setUnlockPin('');
      setCredStatus('UNLOCKED_ON_DEVICE');
      notify(
        unlockRememberDevice
          ? 'Đã mở khóa mật khẩu Thuế và ghi nhớ tự động điền trên máy này.'
          : 'Đã mở khóa mật khẩu Thuế cho phiên làm việc hiện tại.'
      );
    } catch (err) {
      setUnlockError((err as Error).message);
    } finally {
      setUnlockingCred(false);
    }
  };

  const handleRemoveSavedCredentials = async () => {
    await removeCompanyGdtAccount();
    setConfirmRemoveSavedCred(false);
    setEditingSavedCred(false);
    setPassword('');
    setBackupPin('');
    setUnlockPin('');
    setCredStatus('NONE');
    setSaveCredentials(true);
  };

  const performGdtLogin = async (): Promise<string | null> => {
    if (!username.trim() || !password) {
      const msg = 'Vui lòng nhập đầy đủ Mã số thuế và Mật khẩu cổng Thuế trước khi kết nối.';
      setAuthError(msg);
      setLastAuthFailure({ time: formatNowTime(), category: 'CREDENTIALS', message: msg });
      notify(msg, 'error');
      return null;
    }
    if (!autoSolveCaptcha && (!captcha || !captchaInput.trim())) {
      const msg = 'Vui lòng nhấn "Lấy Captcha" và nhập mã Captcha trước khi kết nối.';
      setAuthError(msg);
      setLastAuthFailure({ time: formatNowTime(), category: 'CAPTCHA', message: msg });
      notify(msg, 'error');
      return null;
    }
    const shouldPersistCred = (credStatus === 'NONE' || editingSavedCred) && saveCredentials;
    if (shouldPersistCred && backupPin.trim().length < 4) {
      const msg =
        'Vui lòng nhập Mã PIN bảo vệ bản sao lưu (tối thiểu 4 ký tự) hoặc bỏ chọn "Lưu mật khẩu tài khoản Thuế" để chỉ đăng nhập 1 lần.';
      setAuthError(msg);
      setLastAuthFailure({ time: formatNowTime(), category: 'CREDENTIALS', message: msg });
      notify(msg, 'error');
      return null;
    }

    authAbortControllerRef.current?.abort();
    const controller = new AbortController();
    authAbortControllerRef.current = controller;

    setLoggingIn(true);
    setAuthError(null);
    setLastAuthFailure(null);
    setSessionConnectStep('Đang chuẩn bị kết nối tới hoadondientu.gdt.gov.vn...');
    const cleanUser = username.trim();

    try {
      const maxAttempts = autoSolveCaptcha ? 3 : 1;
      let activeCaptcha = captcha;
      let activeCode = captchaInput.trim();
      let token = '';
      let lastError: Error | null = null;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        if (controller.signal.aborted) {
          throw new Error('Đã hủy thao tác kết nối cổng Thuế theo yêu cầu.');
        }

        // Fetch & auto-solve a fresh captcha if missing or on retry attempt
        if (!activeCaptcha || !activeCode || attempt > 1) {
          const stepLabel =
            attempt === 1
              ? 'Đang lấy & tự nhận diện mã Captcha từ cổng Thuế...'
              : `Mã Captcha chưa khớp, đang tự thử lại lần ${attempt}/${maxAttempts}...`;
          setSessionConnectStep(stepLabel);
          setAutoSolveStatus(stepLabel);
          const fresh = await handleLoadCaptcha(true, {
            preserveError: true,
            signal: controller.signal,
          });
          if (!fresh) {
            throw new Error(
              controller.signal.aborted
                ? 'Đã hủy thao tác kết nối cổng Thuế theo yêu cầu.'
                : 'Không lấy được ảnh Captcha từ Tổng cục Thuế (web Thuế có thể đang chậm hoặc quá tải). Vui lòng thử lại sau ít phút.'
            );
          }
          activeCaptcha = fresh.captcha;
          activeCode = fresh.solvedCode.trim();
          if (!activeCode) {
            lastError = new Error(
              'Không tự nhận diện được mã Captcha. Vui lòng xem hình, nhập mã thủ công rồi nhấn Kết nối phiên.'
            );
            break;
          }
        }

        setSessionConnectStep(
          attempt === 1
            ? 'Đang gửi xác thực tới hoadondientu.gdt.gov.vn (nếu web Thuế chậm có thể mất 5–25 giây)...'
            : `Đang gửi xác thực lần ${attempt}/${maxAttempts} tới hoadondientu.gdt.gov.vn...`
        );

        try {
          const authRes = await authenticateGdt(
            gdtProxyConfig,
            {
              username: cleanUser,
              password,
              ckey: activeCaptcha.key,
              cvalue: activeCode,
            },
            controller.signal
          );
          token = authRes.token;
          lastError = null;
          break;
        } catch (err) {
          const errObj = err as Error;
          lastError = errObj;
          const errCategory = classifyGdtAuthError(errObj.message);
          // NEVER auto-retry when MST/password is wrong or GDT is down/timed out or cancelled
          if (
            controller.signal.aborted ||
            !autoSolveCaptcha ||
            errCategory !== 'CAPTCHA' ||
            attempt >= maxAttempts
          ) {
            break;
          }
        }
      }

      if (!token) {
        throw lastError || new Error('Đăng nhập thất bại. Vui lòng kiểm tra lại thông tin.');
      }

      if (shouldPersistCred) {
        await saveCompanyGdtAccount({
          username: cleanUser,
          password,
          pin: backupPin.trim(),
          rememberOnDevice,
        });
        setBackupPin('');
        setEditingSavedCred(false);
        setSaveCredentials(false);
        setCredStatus(rememberOnDevice ? 'UNLOCKED_ON_DEVICE' : 'LOCKED_BACKUP');
        if (!rememberOnDevice) {
          setPassword('');
        }
      } else if (credStatus !== 'UNLOCKED_ON_DEVICE') {
        setPassword('');
      }

      const connectedTime = formatNowTime();
      setGdtToken(token);
      setLoggedInMst(cleanUser);
      setSessionConnectedAt(connectedTime);
      setLastAuthFailure(null);
      setAuthError(null);
      setCaptcha(null);
      setCaptchaInput('');
      setAutoSolveStatus(null);
      notify(
        shouldPersistCred
          ? `Đã kết nối phiên cổng Thuế (${cleanUser}) lúc ${connectedTime} và lưu tài khoản đã mã hóa.`
          : `Đã kết nối thành công phiên hoadondientu.gdt.gov.vn (${cleanUser}) lúc ${connectedTime}.`
      );
      return token;
    } catch (err) {
      const msg = (err as Error).message;
      const category = classifyGdtAuthError(msg);
      const wasAborted = controller.signal.aborted;
      setAuthError(msg);
      setLastAuthFailure({
        time: formatNowTime(),
        category,
        message: msg,
      });
      notify(wasAborted ? 'Đã hủy kết nối phiên Thuế.' : msg, wasAborted ? 'info' : 'error');

      // Only auto-refresh captcha when portal is reachable (CAPTCHA / CREDENTIALS), preserving the error message
      if (!wasAborted && (category === 'CAPTCHA' || category === 'CREDENTIALS')) {
        void handleLoadCaptcha(autoSolveCaptcha, { preserveError: true });
      }
      return null;
    } finally {
      setLoggingIn(false);
      setSessionConnectStep(null);
      if (authAbortControllerRef.current === controller) {
        authAbortControllerRef.current = null;
      }
    }
  };

  const handleLoginGdt = async (e: React.FormEvent) => {
    e.preventDefault();
    await performGdtLogin();
  };

  const handleLogoutGdt = async () => {
    abortControllerRef.current?.abort();
    authAbortControllerRef.current?.abort();
    setGdtToken('');
    setLoggedInMst('');
    setSessionConnectedAt(null);
    setSessionConnectStep(null);
    setLastAuthFailure(null);
    setAuthError(null);
    setCaptcha(null);
    setAutoSolveStatus(null);
    const localCred = await loadSavedCompanyGdtPassword();
    if (localCred && savedGdtAccount) {
      setUsername(localCred.username || savedGdtAccount.username);
      setPassword(localCred.password);
      setCredStatus('UNLOCKED_ON_DEVICE');
    } else {
      setPassword('');
    }
    notify('Đã đăng xuất phiên kết nối Tổng cục Thuế.', 'info');
  };

  // Fetch invoices from GDT (auto-authenticates if needed & auto-splits > 31 days)
  const handleFetchFromGdt = async () => {
    if (!includeStandard && !includeSco) {
      notify('Vui lòng tích chọn ít nhất 1 nguồn hóa đơn (Thông thường hoặc Máy tính tiền).', 'error');
      return;
    }
    if (plannedChunks.length === 0) {
      notify('Khoảng ngày không hợp lệ (Từ ngày phải nhỏ hơn hoặc bằng Đến ngày).', 'error');
      return;
    }

    let activeToken = gdtToken;
    if (!activeToken) {
      const loggedInToken = await performGdtLogin();
      if (!loggedInToken) {
        return;
      }
      activeToken = loggedInToken;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setFetching(true);
    setProgress(null);

    const typesToFetch: InvoiceType[] =
      fetchScope === 'BOTH' ? ['PURCHASE', 'SALE'] : [fetchScope];

    const allFetched: TaxInvoiceRecord[] = [];
    let aborted = false;
    let totalScoSkipped = 0;

    try {
      for (let tIdx = 0; tIdx < typesToFetch.length; tIdx++) {
        const invType = typesToFetch[tIdx];
        if (controller.signal.aborted) {
          aborted = true;
          break;
        }
        // Calm cooldown between PURCHASE and SALE batches to avoid GDT HTTP 429 rate limiting
        if (tIdx > 0) {
          await new Promise<void>((resolve) => {
            const tm = window.setTimeout(resolve, 1100);
            controller.signal.addEventListener(
              'abort',
              () => {
                window.clearTimeout(tm);
                resolve();
              },
              { once: true }
            );
          });
          if (controller.signal.aborted) {
            aborted = true;
            break;
          }
        }
        const res = await fetchGdtInvoicesRange({
          config: gdtProxyConfig,
          token: activeToken,
          companyId: dataset.company.id,
          type: invType,
          fromDate,
          toDate,
          includeDetails,
          includeStandard,
          includeSco,
          signal: controller.signal,
          onProgress: (p) => setProgress(p),
          onPartialErrorSave: async (partialRecords) => {
            if (partialRecords.length > 0) {
              await upsertTaxInvoices(partialRecords, true);
            }
          },
        });
        if (res.records.length > 0) {
          // Persist each completed direction immediately so partial progress is never lost on 429
          await upsertTaxInvoices(res.records, true);
          allFetched.push(...res.records);
        }
        totalScoSkipped += res.scoSkippedChunks;
        if (res.aborted) aborted = true;
      }

      if (allFetched.length > 0) {
        let fetchedXmlCount = 0;
        let fetchedNotice04Count = 0;
        let directPdfCount = 0;
        let generatedPdfCount = 0;
        let savedXmlToFolderCount = 0;
        let savedNotice04ToFolderCount = 0;
        let savedPdfToFolderCount = 0;
        let savedExcelToFolderCount = 0;
        let savedFolderDisplay = '';

        // Optional: download raw XML files for newly fetched invoices & enrich provider info
        if (includeXmlOnFetch && !aborted && !controller.signal.aborted) {
          const xmlFetchedRecords: TaxInvoiceRecord[] = [];
          for (let xIdx = 0; xIdx < allFetched.length; xIdx++) {
            if (controller.signal.aborted) {
              aborted = true;
              break;
            }
            const inv = allFetched[xIdx];
            setProgress({
              phase: 'DETAILS',
              chunkIndex: plannedChunks.length,
              totalChunks: plannedChunks.length,
              currentRangeLabel: `${inv.serialNo}-${inv.invoiceNo}`,
              fetchedInvoices: allFetched.length,
              detailCurrent: xIdx + 1,
              detailTotal: allFetched.length,
              statusNote: `Đang tải file XML gốc (${xIdx + 1}/${allFetched.length}): ${buildTaxInvoiceXmlFileName(inv)}`,
            });
            try {
              const xml = await fetchGdtInvoiceXml(gdtProxyConfig, activeToken, inv, false, controller.signal);
              const xmlProvider = extractProviderFromRawXml(xml, inv.sellerMst);
              const xmlDate = extractInvoiceDateFromRawXml(xml);
              const withXml: TaxInvoiceRecord = {
                ...inv,
                invoiceDate: xmlDate || inv.invoiceDate,
                rawXml: xml,
                providerInfo: mergeProviderInfo(inv.providerInfo, xmlProvider),
              };
              allFetched[xIdx] = withXml;
              xmlFetchedRecords.push(withXml);
              fetchedXmlCount++;
            } catch {
              // Skip individual XML error and continue
            }
            if (!controller.signal.aborted && xIdx < allFetched.length - 1) {
              await new Promise<void>((resolve) => {
                const tm = window.setTimeout(resolve, 450);
                controller.signal.addEventListener(
                  'abort',
                  () => {
                    window.clearTimeout(tm);
                    resolve();
                  },
                  { once: true }
                );
              });
            }
          }
          if (xmlFetchedRecords.length > 0) {
            await upsertTaxInvoices(xmlFetchedRecords, true);
          }
        }

        // Optional: query GDT for Form 04/SS-HĐĐT error notices on affected invoices
        const notice04Targets: TaxInvoiceRecord[] = [];
        if (includeNotice04OnFetch && !aborted && !controller.signal.aborted) {
          const affectedIndices: number[] = [];
          allFetched.forEach((inv, idx) => {
            if (hasOrNeedsNotice04(inv)) affectedIndices.push(idx);
          });
          const noticeUpdated: TaxInvoiceRecord[] = [];
          for (let nIdx = 0; nIdx < affectedIndices.length; nIdx++) {
            if (controller.signal.aborted) {
              aborted = true;
              break;
            }
            const origIdx = affectedIndices[nIdx];
            const inv = allFetched[origIdx];
            setProgress({
              phase: 'DETAILS',
              chunkIndex: plannedChunks.length,
              totalChunks: plannedChunks.length,
              currentRangeLabel: `${inv.serialNo}-${inv.invoiceNo}`,
              fetchedInvoices: allFetched.length,
              detailCurrent: nIdx + 1,
              detailTotal: affectedIndices.length,
              statusNote: `Đang tra cứu Mẫu 04/SS-HĐĐT (${nIdx + 1}/${affectedIndices.length}): ${inv.serialNo}-${inv.invoiceNo}`,
            });
            try {
              const res04 = await fetchGdtNotice04(gdtProxyConfig, activeToken, inv, false, controller.signal);
              const enriched: TaxInvoiceRecord = {
                ...inv,
                notice04: res04.notice04,
                providerInfo: mergeProviderInfo(inv.providerInfo, res04.providerInfo),
              };
              allFetched[origIdx] = enriched;
              noticeUpdated.push(enriched);
              if (res04.notice04.hasNotice) {
                notice04Targets.push(enriched);
                fetchedNotice04Count++;
              }
            } catch {
              // Skip if GDT query failed — never fabricate a fake 04/SS notice
            }
            if (!controller.signal.aborted && nIdx < affectedIndices.length - 1) {
              await new Promise<void>((resolve) => {
                const tm = window.setTimeout(resolve, 350);
                controller.signal.addEventListener(
                  'abort',
                  () => {
                    window.clearTimeout(tm);
                    resolve();
                  },
                  { once: true }
                );
              });
            }
          }
          if (noticeUpdated.length > 0) {
            await upsertTaxInvoices(noticeUpdated, true);
          }
        }

        // Optional: download genuine supplier PDFs and/or explicitly requested A4 PDFs (with valid digital signature)
        // STRICT: NEVER auto-generate A4 PDFs unless includeA4PdfOnFetch is explicitly checked!
        const preparedPdfs: { record: TaxInvoiceRecord; pdfBlob: Blob }[] = [];
        let skippedProviderPdfCount = 0;
        if ((includePdfOnFetch || includeA4PdfOnFetch) && !aborted && !controller.signal.aborted) {
          for (let pIdx = 0; pIdx < allFetched.length; pIdx++) {
            if (controller.signal.aborted) {
              aborted = true;
              break;
            }
            const inv = allFetched[pIdx];
            setProgress({
              phase: 'DETAILS',
              chunkIndex: plannedChunks.length,
              totalChunks: plannedChunks.length,
              currentRangeLabel: `${inv.serialNo}-${inv.invoiceNo}`,
              fetchedInvoices: allFetched.length,
              detailCurrent: pIdx + 1,
              detailTotal: allFetched.length,
              statusNote: includePdfOnFetch && !includeA4PdfOnFetch
                ? `Đang tải PDF gốc từ NCC (${pIdx + 1}/${allFetched.length}): ${buildTaxInvoicePdfFileName(inv)}`
                : `Đang xuất bản PDF A4 chữ ký số (${pIdx + 1}/${allFetched.length}): ${buildTaxInvoicePdfFileName(inv)}`,
            });

            let pdfBlob: Blob | null = null;
            if (includePdfOnFetch && inv.providerInfo?.directPdfUrl) {
              pdfBlob = await fetchProviderPdfViaProxy(
                gdtProxyConfig,
                inv.providerInfo.directPdfUrl,
                controller.signal
              );
            }
            if (pdfBlob) {
              directPdfCount++;
              preparedPdfs.push({ record: inv, pdfBlob });
            } else if (includeA4PdfOnFetch) {
              pdfBlob = generateInvoicePresentationPdfBlob(inv, {
                showDigitalSignature: true,
                showCqtStamp: true,
                showAmountInWords: true,
              });
              generatedPdfCount++;
              preparedPdfs.push({ record: inv, pdfBlob });
            } else if (includePdfOnFetch) {
              skippedProviderPdfCount++;
            }

            // Yield briefly so progress bar stays fluid during large batch A4 PDF generation
            if (pIdx < allFetched.length - 1) {
              await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
            }
          }
        }

        // Auto-archive XML, genuine Mẫu 04/SS, PDF & Detailed Bangke Excel into <BackupFolder>/<MST_DN>/ if backup folder granted
        const hasGrantedBackupFolder = Boolean(backupFolderName && backupPermissionState === 'granted');
        if (hasGrantedBackupFolder) {
          const validFetched = allFetched.filter((r) => r.gdtStatus !== 'CANCELLED');
          const filesToArchive: { subFolder: string; fileName: string; data: Blob }[] = [];

          // 1. Archive genuine XMLs downloaded from GDT in this fetched batch
          for (const rec of allFetched) {
            if (rec.rawXml) {
              filesToArchive.push({
                subFolder: getTaxInvoiceXmlSubFolder(rec.type),
                fileName: buildTaxInvoiceXmlFileName(rec),
                data: new Blob([rec.rawXml], { type: 'application/xml;charset=utf-8' }),
              });
            }
          }

          // 2. Archive ONLY genuine Form 04/SS-HĐĐT found on GDT into Mau04_TBSS/ (never fabricate XML!)
          if (notice04Targets.length > 0) {
            for (const rec of notice04Targets) {
              if (rec.notice04?.rawNoticeXml) {
                filesToArchive.push({
                  subFolder: 'Mau04_TBSS',
                  fileName: buildNotice04FileName(rec, 'xml'),
                  data: new Blob([rec.notice04.rawNoticeXml], { type: 'application/xml;charset=utf-8' }),
                });
              }
              const pdfBlob = generateNotice04PdfBlob({
                invoices: [rec],
                taxpayerName: rec.sellerName || dataset.company.name,
                taxpayerMst: rec.sellerMst || dataset.company.mst,
              });
              filesToArchive.push({
                subFolder: 'Mau04_TBSS',
                fileName: buildNotice04FileName(rec, 'pdf'),
                data: pdfBlob,
              });
            }
            if (notice04Targets.length > 1) {
              const stamp = todayIso();
              const safeMst = sanitizeCompanyFolderName(dataset.company.mst, dataset.company.name);
              filesToArchive.push({
                subFolder: 'Mau04_TBSS',
                fileName: `04SS_TongHop_${safeMst}_${stamp}.pdf`,
                data: generateNotice04PdfBlob({
                  invoices: notice04Targets,
                  taxpayerName: dataset.company.name,
                  taxpayerMst: dataset.company.mst,
                }),
              });
            }
          }

          // 3. Archive supplier / explicitly requested A4 PDF files into PDF_MuaVao/ and PDF_BanRa/
          for (const { record, pdfBlob } of preparedPdfs) {
            filesToArchive.push({
              subFolder: getTaxInvoicePdfSubFolder(record.type),
              fileName: buildTaxInvoicePdfFileName(record),
              data: pdfBlob,
            });
          }

          // 4. Auto-archive detailed Bangke Excel (.xlsx) for valid fetched invoices
          const periodLabel = `${formatDisplayDate(fromDate)} – ${formatDisplayDate(toDate)}`;
          const filePrefix = `BangKe_ChiTiet_GDT_${dataset.company.mst || 'DN'}_${fromDate}_den_${toDate}`;
          const exportOpts = {
            companyName: dataset.company.name,
            companyMst: dataset.company.mst,
            periodLabel,
            skipBrowserDownload: true,
          };
          const buyValid = validFetched.filter((r) => r.type === 'PURCHASE');
          const sellValid = validFetched.filter((r) => r.type === 'SALE');
          if (buyValid.length > 0) {
            const buyXlsx = exportTaxInvoicesToBangkeExcel(buyValid, 'PURCHASE', filePrefix, exportOpts);
            filesToArchive.push({ subFolder: 'BangKe_Excel', fileName: buyXlsx.fileName, data: buyXlsx.blob });
            savedExcelToFolderCount++;
          }
          if (sellValid.length > 0) {
            const sellXlsx = exportTaxInvoicesToBangkeExcel(sellValid, 'SALE', filePrefix, exportOpts);
            filesToArchive.push({ subFolder: 'BangKe_Excel', fileName: sellXlsx.fileName, data: sellXlsx.blob });
            savedExcelToFolderCount++;
          }

          if (filesToArchive.length > 0) {
            const archRes = await saveCompanyBackupFiles({
              companyMst: dataset.company.mst,
              companyName: dataset.company.name,
              files: filesToArchive,
              requestPermissionIfNeeded: false,
            });
            if (archRes.ok) {
              savedXmlToFolderCount = allFetched.filter((r) => Boolean(r.rawXml)).length;
              savedNotice04ToFolderCount = notice04Targets.length;
              savedPdfToFolderCount = preparedPdfs.length;
              savedFolderDisplay = `${archRes.rootFolderName}/${archRes.companyFolderName}`;
            } else {
              savedExcelToFolderCount = 0;
            }
          }
        } else {
          // No backup folder granted: download requested genuine Form 04/SS & PDF bundles directly to browser
          if (notice04Targets.length > 0) {
            await downloadNotice04BundleZip({
              invoices: notice04Targets,
              taxpayerName: dataset.company.name,
              taxpayerMst: dataset.company.mst,
            });
          }
          if (preparedPdfs.length === 1) {
            downloadBlobFile(preparedPdfs[0].pdfBlob, buildTaxInvoicePdfFileName(preparedPdfs[0].record));
          } else if (preparedPdfs.length > 1) {
            await downloadInvoicePdfsZip({
              items: preparedPdfs,
              companyMst: dataset.company.mst,
            });
          }
        }

        const cancelledInBatch = allFetched.filter((r) => r.gdtStatus === 'CANCELLED').length;
        const archiveParts: string[] = [];
        if (savedFolderDisplay) {
          if (savedXmlToFolderCount > 0) archiveParts.push(`${savedXmlToFolderCount} XML`);
          if (savedPdfToFolderCount > 0) archiveParts.push(`${savedPdfToFolderCount} PDF`);
          if (savedNotice04ToFolderCount > 0) archiveParts.push(`${savedNotice04ToFolderCount} Mẫu 04/SS`);
          if (savedExcelToFolderCount > 0) archiveParts.push(`${savedExcelToFolderCount} Excel bảng kê`);
        } else {
          if (fetchedXmlCount > 0) archiveParts.push(`${fetchedXmlCount} XML`);
          if (preparedPdfs.length > 0) {
            archiveParts.push(
              directPdfCount > 0 && generatedPdfCount > 0
                ? `${preparedPdfs.length} PDF (${directPdfCount} từ NCC, ${generatedPdfCount} xuất A4)`
                : directPdfCount > 0
                ? `${directPdfCount} PDF gốc NCC`
                : `${generatedPdfCount} PDF A4 (CKS)`
            );
          }
          if (notice04Targets.length > 0) archiveParts.push(`${notice04Targets.length} Mẫu 04/SS thật từ GDT`);
          else if (includeNotice04OnFetch && fetchedNotice04Count === 0) {
            archiveParts.push('0 Mẫu 04/SS trên GDT');
          }
        }
        const skippedPdfNote =
          skippedProviderPdfCount > 0
            ? ` · ${skippedProviderPdfCount} HĐ không hỗ trợ tải PDF thẳng từ NCC (chưa tự xuất A4)`
            : '';
        const archiveNote =
          savedFolderDisplay && archiveParts.length > 0
            ? ` · Đã tự lưu ${archiveParts.join(' · ')} vào thư mục "${savedFolderDisplay}/"`
            : archiveParts.length > 0
            ? ` · Kèm ${archiveParts.join(' · ')}`
            : '';
        const scoNote =
          totalScoSkipped > 0
            ? ` (Lưu ý: ${totalScoSkipped} đợt hóa đơn Máy tính tiền bị chậm/quá giờ — bạn có thể bỏ chọn HĐ thường và tích riêng HĐ Máy tính tiền để tải lại sau).`
            : '.';
        notify(
          `${aborted ? 'Đã dừng sớm — lưu tạm ' : 'Đã tải thành công '}${allFetched.length} hóa đơn từ Tổng cục Thuế` +
            (cancelledInBatch > 0 ? ` (lọc bỏ ${cancelledInBatch} HĐ đã hủy)` : '') +
            archiveNote +
            skippedPdfNote +
            scoNote
        );
      } else {
        notify(
          totalScoSkipped > 0
            ? 'Không có hóa đơn thường và cổng Máy tính tiền phản hồi quá chậm — hãy thử tải riêng Hóa đơn máy tính tiền sau.'
            : 'Không tìm thấy hóa đơn nào trong khoảng thời gian đã chọn.',
          'info'
        );
      }
    } catch (err) {
      const msg = (err as Error).message;
      if (msg.includes('hết hạn')) {
        setGdtToken('');
        setLoggedInMst('');
        setSessionConnectedAt(null);
        setLastAuthFailure({
          time: formatNowTime(),
          category: 'SLOW_OR_DOWN',
          message: 'Phiên đăng nhập cổng Tổng cục Thuế đã hết hạn. Vui lòng nhấn "Kết nối phiên" hoặc "Tải hóa đơn từ Thuế" để đăng nhập lại.',
        });
      }
      notify(msg, 'error');
    } finally {
      setFetching(false);
      abortControllerRef.current = null;
    }
  };

  // Offline XML/ZIP upload handler
  const handleXmlFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setParsingXml(true);
    setXmlErrors([]);
    try {
      const files = Array.from(fileList);
      const { records, errors } = await parseTaxInvoiceFiles(
        files,
        dataset.company.id,
        dataset.company.mst,
        xmlTypeMode
      );
      setXmlErrors(errors);
      if (records.length > 0) {
        await upsertTaxInvoices(records, true);
        notify(`Đã đọc và lưu ${records.length} hóa đơn từ file XML/ZIP (có đầy đủ chi tiết dòng hàng & XML gốc).`);
      } else if (errors.length > 0) {
        notify(`Không đọc được hóa đơn hợp lệ nào (${errors.length} lỗi).`, 'error');
      }
    } catch (err) {
      notify(`Lỗi đọc file XML/ZIP: ${(err as Error).message}`, 'error');
    } finally {
      setParsingXml(false);
      if (xmlInputRef.current) xmlInputRef.current.value = '';
    }
  };

  // Proxy modal handlers
  const handleTestProxy = async () => {
    setTestingProxy(true);
    try {
      if (proxyDraft.mode === 'CUSTOM_PROXY') {
        validateCustomProxyUrl(proxyDraft.customProxyUrl);
      }
      const res = await checkGdtProxyHealth(proxyDraft);
      setProxyStatus({
        checked: true,
        ok: res.ok,
        outdatedWorker: res.outdatedWorker,
        message: res.message,
      });
      notify(res.message, res.ok ? 'success' : 'error');
    } catch (err) {
      const msg = (err as Error).message;
      setProxyStatus({ checked: true, ok: false, message: msg });
      notify(msg, 'error');
    } finally {
      setTestingProxy(false);
    }
  };

  const handleSaveProxyConfig = async () => {
    try {
      if (proxyDraft.mode === 'CUSTOM_PROXY') {
        validateCustomProxyUrl(proxyDraft.customProxyUrl);
      }
      await updateGdtProxyConfig(proxyDraft);
      setShowProxyModal(false);
    } catch (err) {
      notify((err as Error).message, 'error');
    }
  };

  const handleCopyWorkerScript = async () => {
    try {
      await navigator.clipboard.writeText(CLOUDFLARE_WORKER_SCRIPT);
      setCopiedWorker(true);
      notify('Đã sao chép mã nguồn Cloudflare Worker vào bộ nhớ tạm.');
      window.setTimeout(() => setCopiedWorker(false), 2500);
    } catch {
      notify('Không thể tự sao chép — vui lòng bôi đen và copy trực tiếp trong khung mã.', 'error');
    }
  };

  // Selection helpers
  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectableFilteredIds = useMemo(
    () => filteredItems.filter((it) => it.taxInvoice.gdtStatus !== 'CANCELLED').map((it) => it.taxInvoice.id),
    [filteredItems]
  );

  const allValidSelected =
    selectableFilteredIds.length > 0 && selectableFilteredIds.every((id) => selectedIds.has(id));

  const toggleSelectAllValid = () => {
    if (allValidSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(selectableFilteredIds));
    }
  };

  const getTargetRecords = (onlyValid = true): TaxInvoiceRecord[] => {
    const base =
      selectedIds.size > 0
        ? taxInvoices.filter((t) => selectedIds.has(t.id))
        : filteredItems.map((it) => it.taxInvoice);
    return onlyValid ? base.filter((t) => t.gdtStatus !== 'CANCELLED') : base;
  };

  // Batch Action 1: Export Detailed Bangke Excel (.xlsx) — auto-fetches missing detail lines if logged in
  const handleExportExcel = async (forcedType?: InvoiceType) => {
    const initialTargets = getTargetRecords(true);
    if (initialTargets.length === 0) {
      notify('Không có hóa đơn hợp lệ nào để kết xuất Excel bảng kê.', 'error');
      return;
    }

    let targets = initialTargets;
    const missingDetailTargets = initialTargets.filter((t) => !t.hasDetailLines);

    // If user is connected to GDT and some invoices don't have itemized lines yet, fetch them automatically
    if (missingDetailTargets.length > 0 && gdtToken) {
      setBusyAction(true);
      setBusyActionLabel(`Đang tải chi tiết 0/${missingDetailTargets.length} HĐ...`);
      try {
        const enrichedMap = new Map<string, TaxInvoiceRecord>();
        for (let i = 0; i < missingDetailTargets.length; i++) {
          const inv = missingDetailTargets[i];
          setBusyActionLabel(`Đang tải chi tiết ${i + 1}/${missingDetailTargets.length} HĐ...`);
          try {
            const detail = await fetchGdtInvoiceDetail(gdtProxyConfig, gdtToken, inv);
            enrichedMap.set(inv.id, {
              ...inv,
              lines: detail.lines,
              hasDetailLines: detail.lines.length > 0,
              sellerAddress: detail.sellerAddress ?? inv.sellerAddress,
              buyerAddress: detail.buyerAddress ?? inv.buyerAddress,
              gdtNote: detail.gdtNote ?? inv.gdtNote,
              providerInfo: mergeProviderInfo(inv.providerInfo, detail.providerInfo),
              notice04: detail.notice04 ?? inv.notice04,
            });
          } catch {
            // Keep existing record if single detail fetch fails
          }
        }
        if (enrichedMap.size > 0) {
          await upsertTaxInvoices(Array.from(enrichedMap.values()), true);
          targets = initialTargets.map((t) => enrichedMap.get(t.id) ?? t);
        }
      } finally {
        setBusyAction(false);
        setBusyActionLabel(null);
      }
    }

    const activePeriodLabel =
      tablePeriodMode === 'MONTH'
        ? `Tháng ${String(tableMonth).padStart(2, '0')}/${tableYear}`
        : tablePeriodMode === 'QUARTER'
        ? `Quý ${['I', 'II', 'III', 'IV'][tableQuarter - 1] ?? tableQuarter}/${tableYear}`
        : tablePeriodMode === 'YEAR'
        ? `Năm ${tableYear}`
        : 'Tất cả kỳ';

    const exportOpts = {
      companyName: dataset.company.name,
      companyMst: dataset.company.mst,
      periodLabel: activePeriodLabel,
    };
    const filePrefix = `BangKe_ChiTiet_GDT_${dataset.company.mst || 'DN'}`;

    const purchaseTargets = targets.filter((t) => t.type === 'PURCHASE');
    const saleTargets = targets.filter((t) => t.type === 'SALE');

    const saveExcelsToBackup = async (items: { fileName: string; blob: Blob }[]) => {
      if (!backupFolderName) return '';
      const archRes = await saveCompanyBackupFiles({
        companyMst: dataset.company.mst,
        companyName: dataset.company.name,
        files: items.map((it) => ({
          subFolder: 'BangKe_Excel',
          fileName: it.fileName,
          data: it.blob,
        })),
        requestPermissionIfNeeded: true,
      });
      if (archRes.ok) {
        return ` · Đã lưu vào "${archRes.rootFolderName}/${archRes.companyFolderName}/BangKe_Excel/"`;
      }
      return '';
    };

    if (forcedType === 'PURCHASE' || (purchaseTargets.length > 0 && saleTargets.length === 0)) {
      const res = exportTaxInvoicesToBangkeExcel(purchaseTargets, 'PURCHASE', filePrefix, exportOpts);
      const folderNote = await saveExcelsToBackup([{ fileName: res.fileName, blob: res.blob }]);
      const missingNote =
        res.missingDetailCount > 0
          ? ` (${res.missingDetailCount} HĐ chưa có chi tiết dòng hàng — đăng nhập Thuế rồi bấm "Tải chi tiết dòng" để bổ sung)`
          : '';
      notify(
        `Đã kết xuất bảng kê chi tiết Mua vào: ${res.invoiceCount} hóa đơn · ${res.lineCount} dòng hàng${folderNote}${missingNote}.`
      );
      return;
    }

    if (forcedType === 'SALE' || (saleTargets.length > 0 && purchaseTargets.length === 0)) {
      const res = exportTaxInvoicesToBangkeExcel(saleTargets, 'SALE', filePrefix, exportOpts);
      const folderNote = await saveExcelsToBackup([{ fileName: res.fileName, blob: res.blob }]);
      const missingNote =
        res.missingDetailCount > 0
          ? ` (${res.missingDetailCount} HĐ chưa có chi tiết dòng hàng — đăng nhập Thuế rồi bấm "Tải chi tiết dòng" để bổ sung)`
          : '';
      notify(
        `Đã kết xuất bảng kê chi tiết Bán ra: ${res.invoiceCount} hóa đơn · ${res.lineCount} dòng hàng${folderNote}${missingNote}.`
      );
      return;
    }

    // Both types present: export 2 clean detailed Bangke workbooks (Mua vào + Bán ra)
    const buyRes = exportTaxInvoicesToBangkeExcel(purchaseTargets, 'PURCHASE', filePrefix, exportOpts);
    const sellRes = exportTaxInvoicesToBangkeExcel(saleTargets, 'SALE', filePrefix, exportOpts);
    const folderNote = await saveExcelsToBackup([
      { fileName: buyRes.fileName, blob: buyRes.blob },
      { fileName: sellRes.fileName, blob: sellRes.blob },
    ]);
    const totalMissing = buyRes.missingDetailCount + sellRes.missingDetailCount;
    const missingNote =
      totalMissing > 0 ? ` (${totalMissing} HĐ chưa có chi tiết dòng hàng)` : '';
    notify(
      `Đã kết xuất 2 file Excel chi tiết chuẩn Bảng kê: Mua vào (${buyRes.invoiceCount} HĐ · ${buyRes.lineCount} dòng) và Bán ra (${sellRes.invoiceCount} HĐ · ${sellRes.lineCount} dòng)${folderNote}${missingNote}.`
    );
  };

  // Batch Action 2: Push directly to ImportView preview & classification
  const handlePushToWarehouse = (pushType?: InvoiceType) => {
    const targets = getTargetRecords(true);
    if (targets.length === 0) {
      notify('Không có hóa đơn hợp lệ nào để đẩy vào sổ kho (hóa đơn đã hủy luôn tự động bỏ qua).', 'error');
      return;
    }

    const purchaseList = targets.filter((t) => t.type === 'PURCHASE');
    const saleList = targets.filter((t) => t.type === 'SALE');

    let effectiveType: InvoiceType;
    let chosenList: TaxInvoiceRecord[];

    if (pushType) {
      effectiveType = pushType;
      chosenList = pushType === 'PURCHASE' ? purchaseList : saleList;
    } else if (purchaseList.length > 0 && saleList.length === 0) {
      effectiveType = 'PURCHASE';
      chosenList = purchaseList;
    } else if (saleList.length > 0 && purchaseList.length === 0) {
      effectiveType = 'SALE';
      chosenList = saleList;
    } else {
      notify(
        'Đang chọn lẫn cả hóa đơn Mua vào và Bán ra. Hãy lọc riêng "Mua vào" hoặc "Bán ra" rồi nhấn Đẩy vào sổ kho.',
        'info'
      );
      return;
    }

    if (chosenList.length === 0) {
      notify(`Không có hóa đơn ${effectiveType === 'PURCHASE' ? 'Mua vào' : 'Bán ra'} hợp lệ trong danh sách đang chọn.`, 'error');
      return;
    }

    const preview = buildImportPreviewFromTaxInvoices(chosenList, effectiveType, dataset);
    pushPreviewToImport(preview);
    notify(
      `Đã chuyển ${chosenList.length} hóa đơn ${effectiveType === 'PURCHASE' ? 'Mua vào' : 'Bán ra'} sang bước xem trước & phân loại dòng.`
    );
  };

  // Push specific subset of invoices (e.g. from Detailed Classification Tab) directly to Import preview
  const handlePushSpecificToWarehouse = (records: TaxInvoiceRecord[], effectiveType: InvoiceType) => {
    const valid = records.filter((r) => r.type === effectiveType && r.gdtStatus !== 'CANCELLED');
    if (valid.length === 0) {
      notify(
        `Không có hóa đơn ${effectiveType === 'PURCHASE' ? 'Mua hàng nhập kho' : 'Bán ra'} hợp lệ để đẩy vào kho.`,
        'info'
      );
      return;
    }
    const preview = buildImportPreviewFromTaxInvoices(valid, effectiveType, dataset);
    pushPreviewToImport(preview);
    notify(
      `Đã chuyển ${valid.length} hóa đơn ${
        effectiveType === 'PURCHASE' ? 'có hàng hóa nhập kho' : 'Bán ra'
      } sang bước Nhập kho & đối soát mã hàng.`
    );
  };

  // Override classification for a single line inside a GDT Tax Invoice (persisted to IndexedDB)
  const handleChangeTaxLineClass = async (
    inv: TaxInvoiceRecord,
    lineIndex: number,
    nextClass: LineType
  ) => {
    const cls = classificationMap.get(inv.id);
    const baseLines =
      inv.lines.length > 0
        ? inv.lines.map((l) => ({ ...l }))
        : (cls?.resolvedLines ?? []).map((r) => ({ ...r.line }));
    if (!baseLines[lineIndex]) return;
    baseLines[lineIndex] = { ...baseLines[lineIndex], accountingClass: nextClass };
    await upsertTaxInvoices([{ ...inv, lines: baseLines }], true);
  };

  // Reclassify all non-note lines of a Purchase invoice as INVENTORY or EXPENSE in 1 click
  const handleSetWholeInvoiceClass = async (inv: TaxInvoiceRecord, nextClass: 'INVENTORY' | 'EXPENSE') => {
    const cls = classificationMap.get(inv.id);
    const baseLines =
      inv.lines.length > 0
        ? inv.lines.map((l) => ({ ...l }))
        : (cls?.resolvedLines ?? []).map((r) => ({ ...r.line }));
    const updatedLines = baseLines.map((l) =>
      l.tchatCode === 4 ? l : { ...l, accountingClass: nextClass }
    );
    await upsertTaxInvoices([{ ...inv, lines: updatedLines }], true);
    notify(
      `Đã đánh dấu toàn bộ HĐ ${inv.serialNo}-${inv.invoiceNo} là "${
        nextClass === 'INVENTORY' ? 'Hàng hóa nhập kho' : 'Hóa đơn chi phí'
      }".`
    );
  };

  // Toggle selection for an individual invoice line in the Detailed Tab
  const toggleLineSelection = (invId: string, lineIdx: number) => {
    const key = makeTaxLineKey(invId, lineIdx);
    setSelectedLineKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  // Toggle all lines of one invoice in sync with its invoice selection checkbox
  const toggleInvoiceWithLines = (inv: TaxInvoiceRecord, lineCount: number) => {
    const lineKeys = Array.from({ length: lineCount }, (_, idx) => makeTaxLineKey(inv.id, idx));
    const allLinesChecked = lineKeys.length > 0 && lineKeys.every((k) => selectedLineKeys.has(k));

    setSelectedLineKeys((prev) => {
      const next = new Set(prev);
      if (allLinesChecked) {
        lineKeys.forEach((k) => next.delete(k));
      } else {
        lineKeys.forEach((k) => next.add(k));
      }
      return next;
    });

    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allLinesChecked) next.delete(inv.id);
      else next.add(inv.id);
      return next;
    });
  };

  // Select or deselect ALL currently visible lines in Detailed Tab
  const toggleSelectAllVisibleLines = () => {
    if (allVisibleLinesSelected) {
      setSelectedLineKeys((prev) => {
        const next = new Set(prev);
        visibleSelectableLineKeys.forEach((k) => next.delete(k));
        return next;
      });
    } else {
      setSelectedLineKeys((prev) => {
        const next = new Set(prev);
        visibleSelectableLineKeys.forEach((k) => next.add(k));
        return next;
      });
    }
  };

  // Quick-select visible lines matching a specific criteria (current classification or search keyword)
  const handleQuickSelectLines = (mode: 'MATCH_SEARCH' | 'ONLY_INVENTORY' | 'ONLY_EXPENSE_SERVICE') => {
    const q = searchQuery.trim().toLowerCase();
    const matchedKeys: string[] = [];

    for (const item of detailFilteredItems) {
      const inv = item.taxInvoice;
      if (inv.gdtStatus === 'CANCELLED') continue;
      const cls = classificationMap.get(inv.id);
      if (!cls) continue;

      cls.resolvedLines.forEach((rl, idx) => {
        if (mode === 'MATCH_SEARCH') {
          if (!q) return;
          const text = `${rl.line.itemCode} ${rl.line.itemName} ${rl.line.nature}`.toLowerCase();
          if (text.includes(q)) matchedKeys.push(makeTaxLineKey(inv.id, idx));
        } else if (mode === 'ONLY_INVENTORY') {
          if (rl.lineType === 'INVENTORY') matchedKeys.push(makeTaxLineKey(inv.id, idx));
        } else if (mode === 'ONLY_EXPENSE_SERVICE') {
          if (rl.lineType === 'EXPENSE' || rl.lineType === 'SERVICE') {
            matchedKeys.push(makeTaxLineKey(inv.id, idx));
          }
        }
      });
    }

    if (matchedKeys.length === 0) {
      notify('Không có dòng nào khớp tiêu chí chọn nhanh hiện tại.', 'info');
      return;
    }

    setSelectedLineKeys(new Set(matchedKeys));
    notify(`Đã tích chọn ${matchedKeys.length} dòng để xử lý hàng loạt.`);
  };

  // Batch-update accountingClass for ALL checked lines across multiple invoices in 1 atomic save
  const handleBatchClassifySelectedLines = async (nextClass: LineType) => {
    if (selectedLineKeys.size === 0) return;

    // Group selected line indices by invoiceId
    const indicesByInv = new Map<string, Set<number>>();
    selectedLineKeys.forEach((key) => {
      const sep = key.lastIndexOf('::');
      if (sep <= 0) return;
      const invId = key.slice(0, sep);
      const idx = Number(key.slice(sep + 2));
      if (!Number.isInteger(idx) || idx < 0) return;
      const set = indicesByInv.get(invId) ?? new Set<number>();
      set.add(idx);
      indicesByInv.set(invId, set);
    });

    const invMap = new Map(taxInvoices.map((t) => [t.id, t]));
    const updatedRecords: TaxInvoiceRecord[] = [];
    let updatedLineCount = 0;

    indicesByInv.forEach((idxSet, invId) => {
      const inv = invMap.get(invId);
      if (!inv || inv.gdtStatus === 'CANCELLED') return;
      const cls = classificationMap.get(inv.id);
      const baseLines =
        inv.lines.length > 0
          ? inv.lines.map((l) => ({ ...l }))
          : (cls?.resolvedLines ?? []).map((r) => ({ ...r.line }));

      let changed = false;
      idxSet.forEach((idx) => {
        if (baseLines[idx]) {
          baseLines[idx] = { ...baseLines[idx], accountingClass: nextClass };
          updatedLineCount++;
          changed = true;
        }
      });

      if (changed) {
        updatedRecords.push({ ...inv, lines: baseLines });
      }
    });

    if (updatedRecords.length === 0) return;

    setBatchClassifyingLines(true);
    try {
      await upsertTaxInvoices(updatedRecords, true);
      const label =
        nextClass === 'INVENTORY'
          ? 'Hàng nhập kho'
          : nextClass === 'EXPENSE'
          ? 'Chi phí hoạt động'
          : nextClass === 'SERVICE'
          ? 'Dịch vụ / CP khác'
          : 'Ghi chú / Bỏ qua';
      notify(
        `Đã chuyển hàng loạt ${updatedLineCount} dòng (thuộc ${updatedRecords.length} hóa đơn) sang "${label}".`
      );
      setSelectedLineKeys(new Set());
    } finally {
      setBatchClassifyingLines(false);
    }
  };

  // Record Purchase Expense invoices directly into accounting ledger (without creating inventory stock)
  const handleRecordExpenseInvoices = async (records: TaxInvoiceRecord[]) => {
    const valid = records.filter((r) => r.type === 'PURCHASE' && r.gdtStatus !== 'CANCELLED');
    if (valid.length === 0) {
      notify('Không có hóa đơn chi phí hợp lệ chưa ghi sổ để ghi nhận.', 'info');
      return;
    }
    setRecordingExpenses(true);
    try {
      const payload = buildExpenseCommitPayloadFromTaxInvoices(valid, dataset);
      if (payload.invoices.length === 0) {
        const reasons: string[] = [];
        if (payload.skippedDuplicateCount > 0) reasons.push(`${payload.skippedDuplicateCount} HĐ đã có trong sổ`);
        if (payload.skippedLockedCount > 0) reasons.push(`${payload.skippedLockedCount} HĐ thuộc kỳ đã khóa sổ`);
        notify(
          reasons.length > 0
            ? `Không ghi nhận thêm hóa đơn nào (${reasons.join(', ')}).`
            : 'Không có hóa đơn chi phí nào cần ghi nhận.',
          'info'
        );
        return;
      }

      await commitImport({
        batch: payload.batch,
        invoices: payload.invoices,
        lines: payload.lines,
        newProducts: [],
        newRules: [],
      });

      const notes: string[] = [];
      if (payload.skippedDuplicateCount > 0) notes.push(`bỏ qua ${payload.skippedDuplicateCount} HĐ trùng`);
      if (payload.skippedLockedCount > 0) notes.push(`bỏ qua ${payload.skippedLockedCount} HĐ kỳ khóa sổ`);
      notify(
        `Đã ghi nhận chi phí ${payload.invoices.length} hóa đơn (${formatVND(payload.batch.totalAmount)} đ, không tạo tồn kho)${
          notes.length > 0 ? ` · ${notes.join(', ')}` : ''
        }. Số liệu đã tự động cộng vào Báo cáo KQKD.`
      );
    } catch (err) {
      notify((err as Error).message || 'Không thể ghi nhận hóa đơn chi phí.', 'error');
    } finally {
      setRecordingExpenses(false);
    }
  };

  // Batch Action 3: Fetch missing detail lines from GDT for selected invoices
  const handleFetchMissingDetailsBatch = async () => {
    if (!gdtToken) {
      notify('Cần đăng nhập cổng Tổng cục Thuế để tải bổ sung chi tiết dòng hàng.', 'error');
      return;
    }
    const targets = getTargetRecords(false).filter((t) => !t.hasDetailLines);
    if (targets.length === 0) {
      notify('Tất cả hóa đơn đang chọn đều đã có chi tiết dòng hàng.', 'info');
      return;
    }

    setBusyAction(true);
    const updated: TaxInvoiceRecord[] = [];
    try {
      for (const inv of targets) {
        try {
          const detail = await fetchGdtInvoiceDetail(gdtProxyConfig, gdtToken, inv);
          updated.push({
            ...inv,
            lines: detail.lines,
            hasDetailLines: detail.lines.length > 0,
            sellerAddress: detail.sellerAddress ?? inv.sellerAddress,
            buyerAddress: detail.buyerAddress ?? inv.buyerAddress,
            gdtNote: detail.gdtNote ?? inv.gdtNote,
            providerInfo: mergeProviderInfo(inv.providerInfo, detail.providerInfo),
            notice04: detail.notice04 ?? inv.notice04,
          });
        } catch {
          // Continue remaining invoices
        }
      }
      if (updated.length > 0) {
        await upsertTaxInvoices(updated, true);
        notify(`Đã tải bổ sung chi tiết hàng hóa cho ${updated.length}/${targets.length} hóa đơn.`);
      } else {
        notify('Không tải thêm được chi tiết dòng hàng nào từ Tổng cục Thuế.', 'error');
      }
    } finally {
      setBusyAction(false);
    }
  };

  // Batch Action 4: Save XMLs directly into <BackupFolder>/<MST_DN>/XML_MuaVao|XML_BanRa (or fallback to .zip)
  const handleDownloadXmlZip = async () => {
    const targets = getTargetRecords(false);
    if (targets.length === 0) {
      notify('Chưa có hóa đơn nào để tải XML.', 'error');
      return;
    }

    setBusyAction(true);
    try {
      const prepared: TaxInvoiceRecord[] = [];
      const fetchedToSave: TaxInvoiceRecord[] = [];
      const needFetchCount = gdtToken ? targets.filter((t) => !t.rawXml).length : 0;
      let fetchIndex = 0;

      for (const inv of targets) {
        if (inv.rawXml) {
          prepared.push(inv);
        } else if (gdtToken) {
          fetchIndex++;
          setBusyActionLabel(`Đang tải XML ${fetchIndex}/${needFetchCount}...`);
          try {
            const xml = await fetchGdtInvoiceXml(gdtProxyConfig, gdtToken, inv);
            const xmlProvider = extractProviderFromRawXml(xml, inv.sellerMst);
            const xmlDate = extractInvoiceDateFromRawXml(xml);
            const enriched: TaxInvoiceRecord = {
              ...inv,
              invoiceDate: xmlDate || inv.invoiceDate,
              rawXml: xml,
              providerInfo: mergeProviderInfo(inv.providerInfo, xmlProvider),
            };
            prepared.push(enriched);
            fetchedToSave.push(enriched);
          } catch {
            // Skip failed single XML
          }
          if (fetchIndex < needFetchCount) {
            await new Promise((r) => window.setTimeout(r, 450));
          }
        }
      }

      if (fetchedToSave.length > 0) {
        await upsertTaxInvoices(fetchedToSave, true);
      }

      if (prepared.length === 0) {
        notify(
          gdtToken
            ? 'Không tải được file XML gốc nào từ Tổng cục Thuế.'
            : 'Các hóa đơn này chưa có file XML gốc. Hãy đăng nhập cổng Thuế để tải XML hoặc nạp file XML/ZIP.',
          'error'
        );
        return;
      }

      // If user has linked a backup folder, save individual renamed XML files directly into <BackupFolder>/<MST_DN>/XML_MuaVao & XML_BanRa
      if (backupFolderName) {
        setBusyActionLabel('Đang lưu file XML vào thư mục sao lưu...');
        const xmlFiles = prepared
          .filter((r) => Boolean(r.rawXml))
          .map((r) => ({
            subFolder: getTaxInvoiceXmlSubFolder(r.type),
            fileName: buildTaxInvoiceXmlFileName(r),
            data: new Blob([r.rawXml!], { type: 'application/xml;charset=utf-8' }),
          }));
        const archRes = await saveCompanyBackupFiles({
          companyMst: dataset.company.mst,
          companyName: dataset.company.name,
          files: xmlFiles,
          requestPermissionIfNeeded: true,
        });
        if (archRes.ok) {
          const buyCnt = prepared.filter((r) => r.type === 'PURCHASE').length;
          const sellCnt = prepared.filter((r) => r.type === 'SALE').length;
          const subParts: string[] = [];
          if (buyCnt > 0) subParts.push(`XML_MuaVao (${buyCnt})`);
          if (sellCnt > 0) subParts.push(`XML_BanRa (${sellCnt})`);
          notify(
            `Đã lưu ${archRes.savedCount} file XML vào thư mục "${archRes.rootFolderName}/${archRes.companyFolderName}/" (${subParts.join(', ')}).`
          );
          return;
        }
      }

      // Fallback: download organized ZIP (<MST_DN>/XML_MuaVao/...xml & XML_BanRa/...xml)
      const count = await downloadTaxInvoicesXmlZip(prepared, dataset.company.mst);
      notify(
        `Đã tải gói ${count} file XML gốc (.zip theo cấu trúc ${sanitizeCompanyFolderName(
          dataset.company.mst,
          dataset.company.name
        )}/XML_MuaVao & XML_BanRa).`
      );
    } finally {
      setBusyAction(false);
      setBusyActionLabel(null);
    }
  };

  // Single invoice fetch detail / save or download single XML
  const handleSingleFetchDetail = async (inv: TaxInvoiceRecord) => {
    if (!gdtToken) return;
    setBusyAction(true);
    try {
      const detail = await fetchGdtInvoiceDetail(gdtProxyConfig, gdtToken, inv);
      await upsertTaxInvoices(
        [
          {
            ...inv,
            lines: detail.lines,
            hasDetailLines: detail.lines.length > 0,
            sellerAddress: detail.sellerAddress ?? inv.sellerAddress,
            buyerAddress: detail.buyerAddress ?? inv.buyerAddress,
            gdtNote: detail.gdtNote ?? inv.gdtNote,
            providerInfo: mergeProviderInfo(inv.providerInfo, detail.providerInfo),
            notice04: detail.notice04 ?? inv.notice04,
          },
        ],
        true
      );
      notify(`Đã tải ${detail.lines.length} dòng hàng hóa cho HĐ ${inv.serialNo}-${inv.invoiceNo}.`);
    } catch (err) {
      notify((err as Error).message, 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveOrDownloadSingleXml = async (inv: TaxInvoiceRecord) => {
    if (!inv.rawXml) return;
    const fileName = buildTaxInvoiceXmlFileName(inv);
    const subFolder = getTaxInvoiceXmlSubFolder(inv.type);

    if (backupFolderName) {
      const archRes = await saveCompanyBackupFiles({
        companyMst: dataset.company.mst,
        companyName: dataset.company.name,
        files: [
          {
            subFolder,
            fileName,
            data: new Blob([inv.rawXml], { type: 'application/xml;charset=utf-8' }),
          },
        ],
        requestPermissionIfNeeded: true,
      });
      if (archRes.ok) {
        notify(`Đã lưu XML vào "${archRes.rootFolderName}/${archRes.companyFolderName}/${subFolder}/${fileName}".`);
        return;
      }
    }

    downloadSingleInvoiceXml(inv);
    notify(`Đã tải file XML "${fileName}".`);
  };

  const handleSingleFetchXml = async (inv: TaxInvoiceRecord) => {
    if (!gdtToken) return;
    setBusyAction(true);
    try {
      const xml = await fetchGdtInvoiceXml(gdtProxyConfig, gdtToken, inv);
      const xmlProvider = extractProviderFromRawXml(xml, inv.sellerMst);
      const xmlDate = extractInvoiceDateFromRawXml(xml);
      const updated: TaxInvoiceRecord = {
        ...inv,
        invoiceDate: xmlDate || inv.invoiceDate,
        rawXml: xml,
        providerInfo: mergeProviderInfo(inv.providerInfo, xmlProvider),
      };
      await upsertTaxInvoices([updated], true);
      await handleSaveOrDownloadSingleXml(updated);
    } catch (err) {
      notify((err as Error).message, 'error');
    } finally {
      setBusyAction(false);
    }
  };

  // Batch / Single Action: Query GDT for REAL Form 04/SS-HĐĐT notices (NEVER fabricates fake notices or XML!)
  const handleDownloadNotice04Batch = async (specificInvoices?: TaxInvoiceRecord[]) => {
    let targets: TaxInvoiceRecord[];
    if (specificInvoices && specificInvoices.length > 0) {
      targets = specificInvoices;
    } else if (selectedIds.size > 0) {
      targets = taxInvoices.filter((t) => selectedIds.has(t.id));
    } else {
      const allFiltered = filteredItems.map((it) => it.taxInvoice);
      const flagged = allFiltered.filter((inv) => hasOrNeedsNotice04(inv));
      if (flagged.length > 0) {
        targets = flagged;
      } else {
        notify(
          'Không có hóa đơn bị hủy / điều chỉnh / thay thế nào trong bộ lọc hiện tại. Hãy tích chọn hóa đơn cần kiểm tra Mẫu 04/SS-HĐĐT trên cổng Thuế.',
          'info'
        );
        return;
      }
    }

    if (targets.length === 0) {
      notify('Chưa có hóa đơn nào để tra cứu Mẫu 04/SS-HĐĐT.', 'error');
      return;
    }

    const anyAlreadyHasGenuineNotice = targets.some((t) => Boolean(t.notice04?.hasNotice));
    if (!gdtToken && !anyAlreadyHasGenuineNotice) {
      notify(
        'Vui lòng đăng nhập cổng Tổng cục Thuế để tra cứu và tải Thông báo Mẫu 04/SS-HĐĐT thật (hệ thống không tự sinh file 04/SS).',
        'info'
      );
      return;
    }

    setBusyAction(true);
    setBusyActionLabel(`Đang tra cứu Mẫu 04/SS trên GDT (0/${targets.length})...`);
    try {
      const enrichedList: TaxInvoiceRecord[] = [];
      const toPersist: TaxInvoiceRecord[] = [];

      for (let i = 0; i < targets.length; i++) {
        let inv = targets[i];
        setBusyActionLabel(`Đang tra cứu Mẫu 04/SS (${i + 1}/${targets.length})...`);
        if (gdtToken) {
          try {
            const res04 = await fetchGdtNotice04(gdtProxyConfig, gdtToken, inv);
            inv = {
              ...inv,
              notice04: res04.notice04,
              providerInfo: mergeProviderInfo(inv.providerInfo, res04.providerInfo),
            };
            toPersist.push(inv);
          } catch (err) {
            if ((err as Error).message.includes('hết hạn')) {
              throw err;
            }
          }
          if (i < targets.length - 1) {
            await new Promise((r) => window.setTimeout(r, 320));
          }
        }
        enrichedList.push(inv);
      }

      if (toPersist.length > 0) {
        await upsertTaxInvoices(toPersist, true);
      }

      // STRICT: Only export/download invoices that actually have a real Form 04/SS-HĐĐT notice on GDT
      const genuineNotices = enrichedList.filter((rec) => Boolean(rec.notice04?.hasNotice));
      if (genuineNotices.length === 0) {
        notify(
          targets.length === 1
            ? `Không tìm thấy Thông báo Mẫu 04/SS-HĐĐT trên cổng Tổng cục Thuế cho HĐ ${targets[0].serialNo}-${targets[0].invoiceNo} (hệ thống chỉ tải thông báo thật từ GDT, không tự sinh file).`
            : `Không tìm thấy Thông báo Mẫu 04/SS-HĐĐT nào trên cổng Tổng cục Thuế cho ${targets.length} hóa đơn đã kiểm tra (hệ thống chỉ tải thông báo thật từ GDT, không tự sinh file).`,
          'info'
        );
        return;
      }

      const withRealXmlCount = genuineNotices.filter((r) => Boolean(r.notice04?.rawNoticeXml)).length;

      // If backup folder is linked, write genuine XML (when returned by GDT) + PDF summary into Mau04_TBSS/
      if (backupFolderName) {
        setBusyActionLabel('Đang lưu Mẫu 04/SS thật từ GDT vào thư mục sao lưu...');
        const files: { subFolder: string; fileName: string; data: Blob }[] = [];
        for (const rec of genuineNotices) {
          if (rec.notice04?.rawNoticeXml) {
            files.push({
              subFolder: 'Mau04_TBSS',
              fileName: buildNotice04FileName(rec, 'xml'),
              data: new Blob([rec.notice04.rawNoticeXml], { type: 'application/xml;charset=utf-8' }),
            });
          }
          const pdfBlob = generateNotice04PdfBlob({
            invoices: [rec],
            taxpayerName: rec.sellerName || dataset.company.name,
            taxpayerMst: rec.sellerMst || dataset.company.mst,
          });
          files.push({
            subFolder: 'Mau04_TBSS',
            fileName: buildNotice04FileName(rec, 'pdf'),
            data: pdfBlob,
          });
        }
        if (genuineNotices.length > 1) {
          const stamp = todayIso();
          const safeMst = sanitizeCompanyFolderName(dataset.company.mst, dataset.company.name);
          files.push({
            subFolder: 'Mau04_TBSS',
            fileName: `04SS_TongHop_${safeMst}_${stamp}.pdf`,
            data: generateNotice04PdfBlob({
              invoices: genuineNotices,
              taxpayerName: dataset.company.name,
              taxpayerMst: dataset.company.mst,
            }),
          });
        }

        const archRes = await saveCompanyBackupFiles({
          companyMst: dataset.company.mst,
          companyName: dataset.company.name,
          files,
          requestPermissionIfNeeded: true,
        });
        if (archRes.ok) {
          notify(
            `Đã tải & lưu Thông báo Mẫu 04/SS-HĐĐT thật từ GDT cho ${genuineNotices.length}/${targets.length} hóa đơn (${withRealXmlCount} XML gốc GDT + ${genuineNotices.length} PDF) vào "${archRes.rootFolderName}/${archRes.companyFolderName}/Mau04_TBSS/".`
          );
          return;
        }
      }

      // Single genuine notice without backup folder: download PDF + genuine GDT XML (only if GDT returned XML)
      if (genuineNotices.length === 1) {
        const rec = genuineNotices[0];
        const pdfBlob = generateNotice04PdfBlob({
          invoices: [rec],
          taxpayerName: rec.sellerName || dataset.company.name,
          taxpayerMst: rec.sellerMst || dataset.company.mst,
        });
        downloadBlobFile(pdfBlob, buildNotice04FileName(rec, 'pdf'));
        if (rec.notice04?.rawNoticeXml) {
          downloadBlobFile(
            new Blob([rec.notice04.rawNoticeXml], { type: 'application/xml;charset=utf-8' }),
            buildNotice04FileName(rec, 'xml')
          );
        }
        notify(
          rec.notice04?.rawNoticeXml
            ? `Đã tải Mẫu 04/SS-HĐĐT gốc từ GDT (XML + PDF) cho HĐ ${rec.serialNo}-${rec.invoiceNo}.`
            : `Đã tải bản thể hiện PDF Thông báo Mẫu 04/SS-HĐĐT từ dữ liệu GDT cho HĐ ${rec.serialNo}-${rec.invoiceNo} (cổng GDT không cung cấp tệp XML riêng cho thông báo này).`
        );
        return;
      }

      // Multiple genuine notices without backup folder: download organized ZIP
      const count = await downloadNotice04BundleZip({
        invoices: genuineNotices,
        taxpayerName: dataset.company.name,
        taxpayerMst: dataset.company.mst,
      });
      notify(
        `Đã tải gói Mẫu 04/SS-HĐĐT thật từ GDT cho ${count}/${targets.length} hóa đơn (${withRealXmlCount} XML gốc GDT + ${count} PDF).`
      );
    } catch (err) {
      notify((err as Error).message || 'Không thể tra cứu Mẫu 04/SS-HĐĐT từ cổng Tổng cục Thuế.', 'error');
    } finally {
      setBusyAction(false);
      setBusyActionLabel(null);
    }
  };

  // Batch / Single Action: Strictly download genuine Supplier PDF representation from e-invoice provider
  // NEVER silently falls back to generating A4 PDFs (users have the explicit "Xuất PDF A4 (Chữ ký số)" button for that).
  const handleDownloadProviderPdfBatch = async (specificInvoices?: TaxInvoiceRecord[]) => {
    const targets =
      specificInvoices && specificInvoices.length > 0 ? specificInvoices : getTargetRecords(false);
    if (targets.length === 0) {
      notify('Chưa có hóa đơn nào để tải bản PDF gốc từ nhà cung cấp.', 'error');
      return;
    }

    setBusyAction(true);
    setBusyActionLabel(`Đang tải PDF (NCC) 0/${targets.length}...`);
    try {
      const prepared: { record: TaxInvoiceRecord; pdfBlob: Blob }[] = [];
      const enrichedToSave: TaxInvoiceRecord[] = [];
      let unavailableCount = 0;

      for (let i = 0; i < targets.length; i++) {
        let inv = targets[i];
        setBusyActionLabel(`Đang tải PDF (NCC) ${i + 1}/${targets.length}...`);

        // Enrich provider metadata from rawXml if not yet extracted
        if (!inv.providerInfo?.directPdfUrl && inv.rawXml) {
          const fromXml = extractProviderFromRawXml(inv.rawXml, inv.sellerMst);
          if (fromXml) {
            inv = { ...inv, providerInfo: mergeProviderInfo(inv.providerInfo, fromXml) };
            enrichedToSave.push(inv);
          }
        }

        // If connected to GDT and still missing directPdfUrl / provider metadata, enrich via GDT detail
        if (gdtToken && !inv.providerInfo?.directPdfUrl) {
          try {
            const detail = await fetchGdtInvoiceDetail(gdtProxyConfig, gdtToken, inv);
            inv = {
              ...inv,
              lines: detail.lines.length > 0 ? detail.lines : inv.lines,
              hasDetailLines: inv.hasDetailLines || detail.lines.length > 0,
              sellerAddress: detail.sellerAddress ?? inv.sellerAddress,
              buyerAddress: detail.buyerAddress ?? inv.buyerAddress,
              gdtNote: detail.gdtNote ?? inv.gdtNote,
              providerInfo: mergeProviderInfo(inv.providerInfo, detail.providerInfo),
              notice04: detail.notice04 ?? inv.notice04,
            };
            enrichedToSave.push(inv);
          } catch {
            // Continue with existing metadata
          }
        }

        // Strictly fetch genuine supplier PDF via SSRF-protected proxy — NO silent A4 PDF fallback!
        let pdfBlob: Blob | null = null;
        if (inv.providerInfo?.directPdfUrl) {
          pdfBlob = await fetchProviderPdfViaProxy(gdtProxyConfig, inv.providerInfo.directPdfUrl);
        }

        if (pdfBlob) {
          prepared.push({ record: inv, pdfBlob });
        } else {
          unavailableCount++;
        }
      }

      if (enrichedToSave.length > 0) {
        await upsertTaxInvoices(enrichedToSave, true);
      }

      if (prepared.length === 0) {
        const sample = targets[0];
        const providerHint = sample?.providerInfo?.providerName
          ? ` (${sample.providerInfo.providerName})`
          : '';
        notify(
          targets.length === 1
            ? `Không tải trực tiếp được PDF gốc từ nhà cung cấp${providerHint} cho HĐ ${sample.serialNo}-${sample.invoiceNo} (NCC yêu cầu nhập Captcha tại cổng tra cứu hoặc không cung cấp đường dẫn tải thẳng). Hãy bấm "Xem" để mở cổng tra cứu NCC hoặc bấm "Xuất PDF A4 (Chữ ký số)" nếu muốn tự xuất bản thể hiện.`
            : `Không tải trực tiếp được PDF gốc từ nhà cung cấp cho ${targets.length} hóa đơn đã chọn (phần lớn NCC như Viettel, VNPT, BKAV, EasyInvoice yêu cầu Captcha trên cổng riêng). Bạn có thể bấm "Xem" từng hóa đơn để mở cổng tra cứu NCC hoặc bấm "Xuất PDF A4 (Chữ ký số)" nếu muốn tự xuất bản thể hiện.`,
          'info'
        );
        return;
      }

      const partialNote =
        unavailableCount > 0
          ? ` (${unavailableCount} HĐ còn lại không hỗ trợ tải thẳng do NCC yêu cầu Captcha — không tự xuất A4)`
          : '';

      // If backup folder is linked, save into <BackupFolder>/<MST_DN>/PDF_MuaVao & PDF_BanRa
      if (backupFolderName) {
        setBusyActionLabel('Đang lưu file PDF gốc NCC vào thư mục sao lưu...');
        const pdfFiles = prepared.map(({ record, pdfBlob }) => ({
          subFolder: getTaxInvoicePdfSubFolder(record.type),
          fileName: buildTaxInvoicePdfFileName(record),
          data: pdfBlob,
        }));
        const archRes = await saveCompanyBackupFiles({
          companyMst: dataset.company.mst,
          companyName: dataset.company.name,
          files: pdfFiles,
          requestPermissionIfNeeded: true,
        });
        if (archRes.ok) {
          const buyCnt = prepared.filter((p) => p.record.type === 'PURCHASE').length;
          const sellCnt = prepared.filter((p) => p.record.type === 'SALE').length;
          const subParts: string[] = [];
          if (buyCnt > 0) subParts.push(`PDF_MuaVao (${buyCnt})`);
          if (sellCnt > 0) subParts.push(`PDF_BanRa (${sellCnt})`);
          notify(
            `Đã tải trực tiếp & lưu ${archRes.savedCount} file PDF gốc từ nhà cung cấp vào "${archRes.rootFolderName}/${archRes.companyFolderName}/" (${subParts.join(', ')})${partialNote}.`
          );
          return;
        }
      }

      // Single invoice without backup folder: direct .pdf download
      if (prepared.length === 1) {
        const fileName = buildTaxInvoicePdfFileName(prepared[0].record);
        downloadBlobFile(prepared[0].pdfBlob, fileName);
        notify(`Đã tải trực tiếp file PDF gốc từ nhà cung cấp: "${fileName}"${partialNote}.`);
        return;
      }

      // Multiple invoices without backup folder: organized ZIP
      const count = await downloadInvoicePdfsZip({
        items: prepared,
        companyMst: dataset.company.mst,
      });
      notify(`Đã tải trực tiếp gói ${count} file PDF gốc từ nhà cung cấp (.zip)${partialNote}.`);
    } catch (err) {
      notify((err as Error).message || 'Không thể tải bản PDF gốc từ nhà cung cấp hóa đơn.', 'error');
    } finally {
      setBusyAction(false);
      setBusyActionLabel(null);
    }
  };

  // Single Invoice Action: Instant Vietnamese A4 PDF with Valid Digital Signature graphic
  const handleExportSingleA4Pdf = async (inv: TaxInvoiceRecord) => {
    setBusyAction(true);
    setBusyActionLabel('Đang xuất PDF A4...');
    try {
      const pdfBlob = generateInvoicePresentationPdfBlob(inv, {
        showDigitalSignature: true,
        showCqtStamp: true,
        showAmountInWords: true,
      });
      const fileName = buildTaxInvoicePdfFileName(inv);
      const subFolder = getTaxInvoicePdfSubFolder(inv.type);

      if (backupFolderName) {
        const archRes = await saveCompanyBackupFiles({
          companyMst: dataset.company.mst,
          companyName: dataset.company.name,
          files: [{ subFolder, fileName, data: pdfBlob }],
          requestPermissionIfNeeded: true,
        });
        if (archRes.ok) {
          notify(
            `Đã xuất & lưu PDF A4 (Chữ ký số) vào "${archRes.rootFolderName}/${archRes.companyFolderName}/${subFolder}/${fileName}".`
          );
          return;
        }
      }

      downloadBlobFile(pdfBlob, fileName);
      notify(`Đã xuất bản PDF A4 chuẩn tiếng Việt có chữ ký số: "${fileName}".`);
    } catch (err) {
      notify((err as Error).message || 'Không thể xuất bản PDF A4.', 'error');
    } finally {
      setBusyAction(false);
      setBusyActionLabel(null);
    }
  };

  // Batch Action: Standard Vietnamese A4 PDF with Valid Digital Signature graphic (Separate / Merged / Both)
  const batchA4CandidateInvoices = useMemo(() => {
    const base =
      selectedIds.size > 0
        ? taxInvoices.filter((t) => selectedIds.has(t.id))
        : filteredItems.map((it) => it.taxInvoice);
    return a4SkipCancelled ? base.filter((t) => t.gdtStatus !== 'CANCELLED') : base;
  }, [selectedIds, taxInvoices, filteredItems, a4SkipCancelled]);

  const handleRunBatchA4PdfExport = async () => {
    let targets = [...batchA4CandidateInvoices];
    if (targets.length === 0) {
      notify('Không có hóa đơn phù hợp nào để xuất bản PDF A4.', 'error');
      return;
    }

    const controller = new AbortController();
    a4AbortRef.current = controller;
    setA4Exporting(true);
    setA4Progress({ current: 0, total: targets.length, label: 'Đang chuẩn bị dữ liệu hóa đơn...' });

    try {
      // Optional: fetch missing itemized detail lines from GDT before rendering A4 sheets
      if (a4FetchMissingDetails && gdtToken) {
        const missing = targets.filter((t) => !t.hasDetailLines);
        if (missing.length > 0) {
          const enrichedMap = new Map<string, TaxInvoiceRecord>();
          for (let i = 0; i < missing.length; i++) {
            if (controller.signal.aborted) break;
            const inv = missing[i];
            setA4Progress({
              current: i + 1,
              total: missing.length,
              label: `Đang tải chi tiết dòng hàng từ GDT (${i + 1}/${missing.length}): ${inv.serialNo}-${inv.invoiceNo}`,
            });
            try {
              const detail = await fetchGdtInvoiceDetail(
                gdtProxyConfig,
                gdtToken,
                inv,
                false,
                controller.signal
              );
              enrichedMap.set(inv.id, {
                ...inv,
                lines: detail.lines.length > 0 ? detail.lines : inv.lines,
                hasDetailLines: detail.lines.length > 0,
                sellerAddress: detail.sellerAddress ?? inv.sellerAddress,
                buyerAddress: detail.buyerAddress ?? inv.buyerAddress,
                gdtNote: detail.gdtNote ?? inv.gdtNote,
                providerInfo: mergeProviderInfo(inv.providerInfo, detail.providerInfo),
                notice04: detail.notice04 ?? inv.notice04,
              });
            } catch {
              // Keep existing invoice summary if single fetch fails
            }
          }
          if (enrichedMap.size > 0) {
            await upsertTaxInvoices(Array.from(enrichedMap.values()), true);
            targets = targets.map((t) => enrichedMap.get(t.id) ?? t);
          }
        }
      }

      if (controller.signal.aborted) {
        notify('Đã dừng xuất bản PDF A4 hàng loạt.', 'info');
        return;
      }

      const pdfOpts: InvoiceA4PdfOptions = {
        showDigitalSignature: a4ShowSignature,
        showCqtStamp: a4ShowCqtStamp,
        showAmountInWords: a4ShowAmountInWords,
      };
      const safeMst = sanitizeCompanyFolderName(dataset.company.mst, dataset.company.name);
      const stamp = todayIso();
      const summaryMessages: string[] = [];

      // Mode A: Separate PDF file per invoice
      if (a4ExportMode === 'SEPARATE' || a4ExportMode === 'BOTH') {
        const indRes = await generateBatchIndividualInvoicesA4Pdfs({
          invoices: targets,
          options: pdfOpts,
          signal: controller.signal,
          onProgress: (cur, tot, inv) => {
            setA4Progress({
              current: cur,
              total: tot,
              label: `Đang tạo từng file PDF A4 có chữ ký số (${cur}/${tot}): ${inv.serialNo}-${inv.invoiceNo}`,
            });
          },
        });

        if (indRes.items.length > 0) {
          let archivedIndividually = false;
          if (backupFolderName) {
            setA4Progress({
              current: indRes.items.length,
              total: targets.length,
              label: `Đang lưu ${indRes.items.length} file PDF vào thư mục sao lưu...`,
            });
            const archRes = await saveCompanyBackupFiles({
              companyMst: dataset.company.mst,
              companyName: dataset.company.name,
              files: indRes.items.map(({ record, pdfBlob }) => ({
                subFolder: getTaxInvoicePdfSubFolder(record.type),
                fileName: buildTaxInvoicePdfFileName(record),
                data: pdfBlob,
              })),
              requestPermissionIfNeeded: true,
            });
            if (archRes.ok) {
              archivedIndividually = true;
              summaryMessages.push(
                `lưu ${archRes.savedCount} file PDF riêng vào "${archRes.rootFolderName}/${archRes.companyFolderName}/PDF_MuaVao & PDF_BanRa"`
              );
            }
          }

          if (!archivedIndividually) {
            if (indRes.items.length === 1) {
              const fn = buildTaxInvoicePdfFileName(indRes.items[0].record);
              downloadBlobFile(indRes.items[0].pdfBlob, fn);
              summaryMessages.push(`tải file "${fn}"`);
            } else {
              await downloadInvoicePdfsZip({
                items: indRes.items,
                companyMst: dataset.company.mst,
              });
              summaryMessages.push(`tải gói .zip gồm ${indRes.items.length} file PDF A4 riêng lẻ`);
            }
          }
        }

        if (indRes.aborted) {
          notify(
            `Đã dừng sớm — hoàn tất ${indRes.items.length}/${targets.length} hóa đơn (${summaryMessages.join(', ')}).`,
            'info'
          );
          setShowBatchA4PdfModal(false);
          return;
        }
      }

      // Mode B: Single merged multi-page A4 PDF for 1-click batch printing
      if (a4ExportMode === 'MERGED' || a4ExportMode === 'BOTH') {
        const mergedRes = await generateMergedInvoicesA4PdfBlob({
          invoices: targets,
          options: pdfOpts,
          signal: controller.signal,
          onProgress: (cur, tot, inv) => {
            setA4Progress({
              current: cur,
              total: tot,
              label: `Đang gộp file PDF A4 in hàng loạt (${cur}/${tot}): ${inv.serialNo}-${inv.invoiceNo}`,
            });
          },
        });

        if (mergedRes.invoiceCount > 0) {
          const mergedFileName = `HoaDon_A4_Chukyso_${safeMst}_${stamp}_${mergedRes.invoiceCount}HD.pdf`;
          let savedFolderNote = '';
          if (backupFolderName) {
            const archRes = await saveCompanyBackupFiles({
              companyMst: dataset.company.mst,
              companyName: dataset.company.name,
              files: [{ subFolder: 'PDF_TongHop', fileName: mergedFileName, data: mergedRes.blob }],
              requestPermissionIfNeeded: true,
            });
            if (archRes.ok) {
              savedFolderNote = ` & lưu tại "${archRes.rootFolderName}/${archRes.companyFolderName}/PDF_TongHop/"`;
            }
          }
          downloadBlobFile(mergedRes.blob, mergedFileName);
          summaryMessages.push(
            `tải file gộp "${mergedFileName}" (${mergedRes.invoiceCount} HĐ · ${mergedRes.pageCount} trang A4)${savedFolderNote}`
          );
        }

        if (mergedRes.aborted) {
          notify(
            `Đã dừng sớm — đã xuất ${mergedRes.invoiceCount}/${targets.length} hóa đơn (${summaryMessages.join(' · ')}).`,
            'info'
          );
          setShowBatchA4PdfModal(false);
          return;
        }
      }

      notify(
        `Xuất bản PDF A4 chuẩn tiếng Việt có chữ ký số hoàn tất (${targets.length} hóa đơn): ${summaryMessages.join(' · ')}.`
      );
      setShowBatchA4PdfModal(false);
    } catch (err) {
      notify((err as Error).message || 'Lỗi khi xuất bản PDF A4 hàng loạt.', 'error');
    } finally {
      setA4Exporting(false);
      setA4Progress(null);
      a4AbortRef.current = null;
    }
  };

  const handleDeleteSelected = async () => {
    if (selectedIds.size === 0) return;
    const ids = Array.from(selectedIds);
    await removeTaxInvoices(ids);
    setSelectedIds(new Set());
  };

  const renderGdtStatusCell = (status: TaxInvoiceGdtStatus, note?: string) => {
    const label = getGdtStatusLabel(status);
    if (status === 'CANCELLED') {
      return (
        <div>
          <div className="font-semibold text-red-600">{label}</div>
          <div className="text-[11px] text-red-500">Tự động lọc bỏ</div>
        </div>
      );
    }
    if (status === 'REPLACEMENT' || status === 'ADJUSTMENT' || status === 'REPLACED' || status === 'ADJUSTED') {
      return (
        <div>
          <div className="font-semibold text-amber-700">{label}</div>
          {note && (
            <div className="text-[11px] text-slate-500 truncate max-w-[160px]" title={note}>
              {note}
            </div>
          )}
        </div>
      );
    }
    return <span className="font-medium text-emerald-700">{label}</span>;
  };

  return (
    <div className="space-y-6">
      {/* Top Acquisition Card: Online GDT vs Offline XML/ZIP */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
            <button
              type="button"
              onClick={() => setSourceTab('GDT_ONLINE')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                sourceTab === 'GDT_ONLINE'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Kết nối cổng Thuế (hoadondientu.gdt.gov.vn)
            </button>
            <button
              type="button"
              onClick={() => setSourceTab('XML_OFFLINE')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                sourceTab === 'XML_OFFLINE'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Nạp file XML / ZIP (Ngoại tuyến)
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <span className="text-xs text-slate-500 hidden lg:inline">
              Trung chuyển:{' '}
              <span className="font-medium text-slate-800">
                {gdtProxyConfig.mode === 'CUSTOM_PROXY' ? 'Worker / Proxy riêng' : 'Proxy tích hợp'}
              </span>
            </span>
            <button
              type="button"
              onClick={() => {
                setProxyDraft({ ...gdtProxyConfig, mode: 'CUSTOM_PROXY' });
                setShowProxyModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50/70 border border-blue-200 rounded-md hover:bg-blue-100/70 whitespace-nowrap"
            >
              <BookOpen className="w-3.5 h-3.5" />
              Hướng dẫn tạo Worker
            </button>
            <button
              type="button"
              onClick={() => setShowProxyModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
            >
              <Settings2 className="w-3.5 h-3.5 text-slate-500" />
              Cấu hình Proxy / Worker
            </button>
          </div>
        </div>

        {/* Tab 1: Direct GDT Portal Connection */}
        {sourceTab === 'GDT_ONLINE' ? (
          <div className="p-5 space-y-4">
            {/* Proxy guidance banner if unavailable or running outdated v1 Worker */}
            {proxyStatus.checked && !proxyStatus.ok && (
              <div className="p-3.5 rounded-lg border border-amber-200 bg-amber-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs text-amber-900 leading-relaxed flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>{proxyStatus.message}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowProxyModal(true)}
                    className="px-3 py-1.5 text-xs font-medium text-amber-950 bg-white border border-amber-300 rounded-md hover:bg-amber-100 whitespace-nowrap"
                  >
                    {proxyStatus.outdatedWorker ? 'Cập nhật mã Worker v4' : 'Cài link Worker (2 phút)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSourceTab('XML_OFFLINE')}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
                  >
                    Dùng XML/ZIP
                  </button>
                </div>
              </div>
            )}

            {!gdtToken ? (
              <form onSubmit={handleLoginGdt} className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-semibold text-slate-900">
                        Tài khoản Hóa đơn điện tử Tổng cục Thuế
                      </h2>
                      {loggingIn ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700">
                          <RefreshCw className="w-3 h-3 animate-spin" />
                          Đang kết nối phiên (<span className="num">{sessionElapsedSec}s</span>)...
                        </span>
                      ) : lastAuthFailure ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-red-600">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          Chưa kết nối · Lỗi lúc <span className="num">{lastAuthFailure.time}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                          <span className="w-2 h-2 rounded-full bg-slate-300" aria-hidden="true" />
                          Chưa kết nối phiên Thuế
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Hỗ trợ lưu mật khẩu mã hóa (<span className="num">AES-256</span>) và tự động đăng nhập khi tải
                      hóa đơn theo kỳ bên dưới.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {savedGdtAccount && (
                      <>
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          Đã lưu &amp; đồng bộ sao lưu
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSavedCred((prev) => !prev);
                            setSaveCredentials(true);
                            setAuthError(null);
                          }}
                          className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                        >
                          {editingSavedCred ? 'Đóng cập nhật' : 'Đổi mật khẩu / PIN'}
                        </button>
                      </>
                    )}
                    {loggingIn ? (
                      <button
                        type="button"
                        onClick={() => authAbortControllerRef.current?.abort()}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 whitespace-nowrap"
                      >
                        <Square className="w-3 h-3" />
                        Hủy kết nối
                      </button>
                    ) : (
                      <button
                        type="submit"
                        disabled={solvingCaptcha || (!autoSolveCaptcha && !captcha)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
                        title="Xác thực phiên cổng Thuế trước để kiểm tra tình trạng kết nối"
                      >
                        <KeyRound className="w-3.5 h-3.5 text-slate-500" />
                        Kết nối phiên
                      </button>
                    )}
                    {savedGdtAccount &&
                      (!confirmRemoveSavedCred ? (
                        <button
                          type="button"
                          onClick={() => setConfirmRemoveSavedCred(true)}
                          className="px-2 py-1 text-xs font-medium text-slate-500 hover:text-red-600"
                        >
                          Xóa đã lưu
                        </button>
                      ) : (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleRemoveSavedCredentials()}
                            className="px-2.5 py-1 text-xs font-medium text-white bg-red-600 rounded-md hover:bg-red-700"
                          >
                            Xác nhận xóa
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRemoveSavedCred(false)}
                            className="px-2 py-1 text-xs font-medium text-slate-600 hover:text-slate-900"
                          >
                            Hủy
                          </button>
                        </div>
                      ))}
                  </div>
                </div>

                {/* Saved backup credential unlock bar (when restored on a new machine or not auto-remembered on device) */}
                {credStatus === 'LOCKED_BACKUP' && savedGdtAccount && !editingSavedCred && (
                  <div className="p-3.5 rounded-lg border border-blue-200 bg-blue-50/70 space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="text-xs text-slate-800 flex items-start gap-2">
                        <Lock className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
                        <div>
                          <span className="font-semibold text-slate-900">
                            Đã tìm thấy tài khoản Thuế đã lưu (MST <span className="num">{savedGdtAccount.username}</span>)
                          </span>
                          <span className="text-slate-600">
                            {' '}
                            — Nhập Mã PIN bảo vệ bản sao lưu để mở khóa và tự động điền mật khẩu.
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <input
                        type="password"
                        value={unlockPin}
                        onChange={(e) => setUnlockPin(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleUnlockSavedCredentials();
                          }
                        }}
                        placeholder="Nhập Mã PIN bảo vệ..."
                        className="w-48 text-xs border border-slate-300 bg-white rounded-md px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                      />
                      <button
                        type="button"
                        disabled={unlockingCred}
                        onClick={() => void handleUnlockSavedCredentials()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50"
                      >
                        <Unlock className="w-3.5 h-3.5" />
                        {unlockingCred ? 'Đang mở khóa...' : 'Mở khóa mật khẩu'}
                      </button>
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={unlockRememberDevice}
                          onChange={(e) => setUnlockRememberDevice(e.target.checked)}
                          className="rounded border-slate-300"
                        />
                        Ghi nhớ trên máy này cho các lần sau
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingSavedCred(true);
                          setSaveCredentials(true);
                          setUnlockError(null);
                        }}
                        className="text-xs font-medium text-slate-500 hover:text-slate-800 ml-auto"
                      >
                        Quên PIN? Nhập mật khẩu mới
                      </button>
                    </div>
                    {unlockError && <div className="text-xs text-red-700 font-medium">{unlockError}</div>}
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
                  <div className="md:col-span-3">
                    <label className="block text-xs font-medium text-slate-700 mb-1">Mã số thuế (tài khoản)</label>
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="VD: 0312345678"
                      className="w-full h-9 text-xs num border border-slate-300 rounded-md px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                  </div>
                  <div className="md:col-span-4">
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Mật khẩu cổng Thuế
                      {credStatus === 'UNLOCKED_ON_DEVICE' && !editingSavedCred && (
                        <span className="ml-1.5 text-[11px] font-normal text-emerald-700">(đã tự động điền)</span>
                      )}
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Nhập mật khẩu..."
                        autoComplete="off"
                        className="w-full h-9 text-xs border border-slate-300 rounded-md pl-3 pr-8 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        title={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                      >
                        {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                  <div className="md:col-span-5">
                    <div className="flex items-center justify-between mb-1 gap-2">
                      <label className="text-xs font-medium text-slate-700">Mã Captcha từ Tổng cục Thuế</label>
                      <label className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={autoSolveCaptcha}
                          onChange={(e) => setAutoSolveCaptcha(e.target.checked)}
                          className="rounded border-slate-300"
                        />
                        <Sparkles className="w-3 h-3" />
                        Tự nhập Captcha
                      </label>
                    </div>
                    <div className="flex items-center gap-2">
                      {captcha ? (
                        <img
                          src={captcha.imageDataUrl}
                          alt="Mã Captcha Tổng cục Thuế"
                          className="h-9 w-28 object-contain border border-slate-300 rounded-md bg-white px-1 shrink-0"
                        />
                      ) : (
                        <button
                          type="button"
                          disabled={loadingCaptcha || solvingCaptcha}
                          onClick={() => void handleLoadCaptcha()}
                          className="h-9 px-3 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 whitespace-nowrap shrink-0"
                        >
                          {loadingCaptcha ? 'Đang tải...' : 'Lấy Captcha'}
                        </button>
                      )}
                      {captcha && (
                        <button
                          type="button"
                          disabled={loadingCaptcha || solvingCaptcha}
                          onClick={() => void handleLoadCaptcha()}
                          title="Đổi & tự giải mã Captcha khác"
                          className="h-9 px-2 text-slate-600 bg-white border border-slate-300 rounded-md hover:bg-slate-50 shrink-0"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${loadingCaptcha || solvingCaptcha ? 'animate-spin' : ''}`} />
                        </button>
                      )}
                      <input
                        type="text"
                        value={captchaInput}
                        onChange={(e) => setCaptchaInput(e.target.value)}
                        placeholder={solvingCaptcha ? 'Đang tự đọc...' : 'Tự đọc khi tải hoặc nhập tay...'}
                        className="w-full min-w-[90px] h-9 text-xs num uppercase border border-slate-300 rounded-md px-2.5 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                      />
                    </div>
                    {autoSolveStatus && (
                      <div className="text-[11px] text-blue-700 mt-1 flex items-center gap-1">
                        <Sparkles className="w-3 h-3 shrink-0" />
                        <span>{autoSolveStatus}</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Save & encrypted backup options (shown when no saved account yet or user clicks "Đổi mật khẩu / PIN") */}
                {(credStatus === 'NONE' || editingSavedCred) && (
                  <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={saveCredentials}
                          onChange={(e) => setSaveCredentials(e.target.checked)}
                          className="rounded border-slate-300"
                        />
                        Lưu mật khẩu tài khoản Thuế &amp; tự động đưa vào file sao lưu (mã hóa AES-256)
                      </label>
                      {!saveCredentials && (
                        <span className="text-[11px] text-slate-500">Chỉ đăng nhập tạm thời 1 lần</span>
                      )}
                    </div>

                    {saveCredentials && (
                      <div className="flex flex-wrap items-center gap-3 pt-1">
                        <div className="flex items-center gap-2">
                          <label className="text-xs text-slate-600 whitespace-nowrap">
                            Mã PIN bảo vệ bản sao lưu:
                          </label>
                          <input
                            type="password"
                            value={backupPin}
                            onChange={(e) => setBackupPin(e.target.value)}
                            placeholder="Đặt PIN ≥ 4 ký tự..."
                            autoComplete="new-password"
                            className="w-44 text-xs bg-white border border-slate-300 rounded-md px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                          />
                        </div>
                        <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={rememberOnDevice}
                            onChange={(e) => setRememberOnDevice(e.target.checked)}
                            className="rounded border-slate-300"
                          />
                          Tự động điền trên máy này (không cần nhập PIN mỗi lần mở)
                        </label>
                        <button
                          type="button"
                          disabled={savingCred || !username.trim() || !password || backupPin.trim().length < 4}
                          onClick={() => void handleSaveCredentialsOnly()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-white border border-blue-300 rounded-md hover:bg-blue-50 disabled:opacity-40 ml-auto"
                        >
                          <Save className="w-3.5 h-3.5" />
                          {savingCred ? 'Đang lưu...' : 'Lưu tài khoản ngay'}
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Live connection progress banner while waiting for GDT portal */}
                {loggingIn && (
                  <div className="p-3 rounded-lg border border-blue-200 bg-blue-50/70 text-xs text-blue-900 flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex items-start gap-2">
                      <RefreshCw className="w-4 h-4 text-blue-600 shrink-0 mt-0.5 animate-spin" />
                      <div>
                        <div className="font-semibold text-blue-950">
                          Đang kết nối phiên cổng Tổng cục Thuế (<span className="num">{sessionElapsedSec}s</span>)...
                        </div>
                        <div className="text-[11px] text-blue-800 mt-0.5">
                          {sessionConnectStep || 'Đang gửi yêu cầu xác thực tới hoadondientu.gdt.gov.vn...'}
                          {sessionElapsedSec >= 8 &&
                            ' — Web hóa đơn điện tử đang phản hồi chậm, hệ thống vẫn đang chờ (tối đa 28s).'}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => authAbortControllerRef.current?.abort()}
                      className="px-2.5 py-1 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-md hover:bg-red-50 whitespace-nowrap"
                    >
                      Hủy chờ
                    </button>
                  </div>
                )}

                {/* Categorized diagnostic failure alert so user knows immediately if GDT portal is slow/down vs wrong credentials */}
                {!loggingIn && (lastAuthFailure || authError) && (
                  <div
                    className={`p-3.5 rounded-lg border text-xs flex flex-col sm:flex-row sm:items-start justify-between gap-3 ${
                      lastAuthFailure?.category === 'SLOW_OR_DOWN'
                        ? 'border-amber-200 bg-amber-50 text-amber-950'
                        : 'border-red-200 bg-red-50 text-red-800'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <AlertTriangle
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          lastAuthFailure?.category === 'SLOW_OR_DOWN' ? 'text-amber-600' : 'text-red-600'
                        }`}
                      />
                      <div className="space-y-0.5">
                        <div className="font-semibold">
                          {lastAuthFailure?.category === 'SLOW_OR_DOWN'
                            ? 'Chưa thể đăng nhập · Web Hóa đơn Thuế đang chậm hoặc quá tải'
                            : lastAuthFailure?.category === 'CAPTCHA'
                            ? 'Chưa thể đăng nhập · Mã Captcha chưa khớp'
                            : lastAuthFailure?.category === 'NETWORK'
                            ? 'Chưa thể đăng nhập · Lỗi kết nối đường truyền / Proxy'
                            : 'Chưa thể đăng nhập · Vui lòng kiểm tra thông tin tài khoản'}
                          {lastAuthFailure?.time && (
                            <span className="font-normal opacity-75 ml-1.5 num">({lastAuthFailure.time})</span>
                          )}
                        </div>
                        <div className="leading-relaxed">{lastAuthFailure?.message || authError}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {lastAuthFailure?.category === 'NETWORK' ? (
                        <button
                          type="button"
                          onClick={() => setShowProxyModal(true)}
                          className="px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
                        >
                          Kiểm tra Proxy / Worker
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void performGdtLogin()}
                          className="px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
                        >
                          Thử kết nối lại
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </form>
            ) : (
              /* Authenticated Session Status Bar */
              <div className="p-3 rounded-lg border border-emerald-200 bg-emerald-50/70 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span className="font-semibold text-emerald-950">
                    Đã kết nối phiên cổng Thuế · MST <span className="num">{loggedInMst}</span>
                  </span>
                  {sessionConnectedAt && (
                    <>
                      <span className="text-emerald-300" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-emerald-800">
                        Kết nối lúc <span className="num font-medium">{sessionConnectedAt}</span>
                      </span>
                    </>
                  )}
                  <span className="text-emerald-300" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-emerald-700">
                    {savedGdtAccount ? 'Tài khoản đã lưu & đồng bộ sao lưu' : 'Phiên đăng nhập tạm'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleLogoutGdt()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                >
                  <LogOut className="w-3.5 h-3.5 text-slate-500" />
                  Đăng xuất phiên Thuế
                </button>
              </div>
            )}

            {/* Always-Visible GDT Fetch Controls (Period Picker + Standard/POS Checkboxes + Download Button) */}
            <div className="pt-4 border-t border-slate-200 space-y-4">
              {/* Period Mode & Month / Quarter / Year Picker */}
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-slate-600 font-medium">
                    <Calendar className="w-3.5 h-3.5 text-slate-400" />
                    Kỳ tải hóa đơn:
                  </span>
                  <div className="inline-flex items-center bg-slate-100 rounded-md p-0.5">
                    {(
                      [
                        { id: 'MONTH', label: 'Theo Tháng' },
                        { id: 'QUARTER', label: 'Theo Quý' },
                        { id: 'YEAR', label: 'Theo Năm' },
                        { id: 'CUSTOM', label: 'Tùy chọn ngày' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        disabled={fetching}
                        onClick={() => syncFetchDatesForPeriod(m.id, fetchYear, fetchMonth, fetchQuarter)}
                        className={`px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                          fetchPeriodMode === m.id
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>

                  {fetchPeriodMode !== 'CUSTOM' && (
                    <div className="inline-flex items-center gap-2">
                      {fetchPeriodMode === 'MONTH' && (
                        <select
                          aria-label="Chọn tháng tải hóa đơn"
                          disabled={fetching}
                          value={fetchMonth}
                          onChange={(e) =>
                            syncFetchDatesForPeriod('MONTH', fetchYear, Number(e.target.value), fetchQuarter)
                          }
                          className="text-xs border border-slate-300 rounded-md px-2.5 py-1 bg-white num"
                        >
                          {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => (
                            <option key={m} value={m}>
                              Tháng {String(m).padStart(2, '0')}
                            </option>
                          ))}
                        </select>
                      )}
                      {fetchPeriodMode === 'QUARTER' && (
                        <select
                          aria-label="Chọn quý tải hóa đơn"
                          disabled={fetching}
                          value={fetchQuarter}
                          onChange={(e) =>
                            syncFetchDatesForPeriod('QUARTER', fetchYear, fetchMonth, Number(e.target.value))
                          }
                          className="text-xs border border-slate-300 rounded-md px-2.5 py-1 bg-white"
                        >
                          <option value={1}>Quý I (T1–T3)</option>
                          <option value={2}>Quý II (T4–T6)</option>
                          <option value={3}>Quý III (T7–T9)</option>
                          <option value={4}>Quý IV (T10–T12)</option>
                        </select>
                      )}
                      <select
                        aria-label="Chọn năm tải hóa đơn"
                        disabled={fetching}
                        value={fetchYear}
                        onChange={(e) =>
                          syncFetchDatesForPeriod(fetchPeriodMode, Number(e.target.value), fetchMonth, fetchQuarter)
                        }
                        className="text-xs border border-slate-300 rounded-md px-2.5 py-1 bg-white num"
                      >
                        {availableYears.map((y) => (
                          <option key={y} value={y}>
                            Năm {y}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5 ml-auto">
                    {[
                      { id: 'THIS_MONTH', label: 'Tháng này' },
                      { id: 'LAST_MONTH', label: 'Tháng trước' },
                      { id: 'THIS_QUARTER', label: 'Quý này' },
                      { id: 'THIS_YEAR', label: 'Năm nay' },
                    ].map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        disabled={fetching}
                        onClick={() =>
                          applyPeriodPreset(
                            p.id as 'THIS_MONTH' | 'LAST_MONTH' | 'THIS_QUARTER' | 'LAST_QUARTER' | 'THIS_YEAR'
                          )
                        }
                        className="px-2 py-1 text-[11px] font-medium text-slate-600 bg-slate-100 rounded hover:bg-slate-200 transition-colors"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                  <div className="md:col-span-3">
                    <label className="block text-xs font-medium text-slate-700 mb-1">Chiều hóa đơn tải về</label>
                    <select
                      value={fetchScope}
                      disabled={fetching}
                      onChange={(e) => setFetchScope(e.target.value as FetchScope)}
                      className="w-full text-xs border border-slate-300 rounded-md px-2.5 py-2 bg-white"
                    >
                      <option value="BOTH">Cả Mua vào &amp; Bán ra</option>
                      <option value="PURCHASE">Chỉ Hóa đơn Mua vào</option>
                      <option value="SALE">Chỉ Hóa đơn Bán ra</option>
                    </select>
                  </div>
                  <div className="md:col-span-3">
                    <label className="block text-xs font-medium text-slate-700 mb-1">Từ ngày</label>
                    <input
                      type="date"
                      value={fromDate}
                      disabled={fetching}
                      onChange={(e) => {
                        setFetchPeriodMode('CUSTOM');
                        setFromDate(e.target.value);
                      }}
                      className="w-full text-xs num border border-slate-300 rounded-md px-2.5 py-2"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className="block text-xs font-medium text-slate-700 mb-1">Đến ngày</label>
                    <input
                      type="date"
                      value={toDate}
                      disabled={fetching}
                      onChange={(e) => {
                        setFetchPeriodMode('CUSTOM');
                        setToDate(e.target.value);
                      }}
                      className="w-full text-xs num border border-slate-300 rounded-md px-2.5 py-2"
                    />
                  </div>
                  <div className="md:col-span-3 flex items-center gap-2">
                    {!fetching ? (
                      <button
                        type="button"
                        disabled={loggingIn || solvingCaptcha || (!includeStandard && !includeSco)}
                        onClick={() => void handleFetchFromGdt()}
                        className="w-full h-9 inline-flex items-center justify-center gap-1.5 px-4 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        {loggingIn ? 'Đang xác thực...' : 'Tải hóa đơn từ Thuế'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => abortControllerRef.current?.abort()}
                        className="w-full h-9 inline-flex items-center justify-center gap-1.5 px-4 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 whitespace-nowrap"
                      >
                        <Square className="w-3.5 h-3.5" />
                        Dừng tải
                      </button>
                    )}
                  </div>
                </div>

                {/* Invoice Source Type Checkboxes (Standard vs slow POS Machine) + Details */}
                <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-x-5 gap-y-2 text-xs">
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                    <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-slate-800">
                      <input
                        type="checkbox"
                        checked={includeStandard}
                        disabled={fetching}
                        onChange={(e) => setIncludeStandard(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      Hóa đơn điện tử thông thường
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700">
                      <input
                        type="checkbox"
                        checked={includeSco}
                        disabled={fetching}
                        onChange={(e) => setIncludeSco(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      <span>
                        Hóa đơn khởi tạo từ máy tính tiền (POS){' '}
                        <span className="text-[11px] text-amber-700">
                          — thường chậm, có thể bỏ chọn để tải riêng sau
                        </span>
                      </span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer text-slate-600">
                      <input
                        type="checkbox"
                        checked={includeDetails}
                        disabled={fetching}
                        onChange={(e) => setIncludeDetails(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      Tải chi tiết từng dòng hàng
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer text-slate-600">
                      <input
                        type="checkbox"
                        checked={includeXmlOnFetch}
                        disabled={fetching}
                        onChange={(e) => setIncludeXmlOnFetch(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      Tải kèm file XML gốc
                    </label>
                    <label
                      className="inline-flex items-center gap-2 cursor-pointer text-slate-700"
                      title="Chỉ tra cứu & tải Thông báo Mẫu số 04/SS-HĐĐT thật có trên cổng Tổng cục Thuế (không tự sinh file giả lập)"
                    >
                      <input
                        type="checkbox"
                        checked={includeNotice04OnFetch}
                        disabled={fetching}
                        onChange={(e) => setIncludeNotice04OnFetch(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      Tải kèm Mẫu 04/SS-HĐĐT (từ GDT)
                    </label>
                    <label
                      className="inline-flex items-center gap-2 cursor-pointer text-slate-700"
                      title="Chỉ tải trực tiếp file PDF gốc từ nhà cung cấp HĐĐT khi NCC hỗ trợ tải thẳng; KHÔNG tự sinh PDF A4 nếu bạn không tích chọn ô bên cạnh"
                    >
                      <input
                        type="checkbox"
                        checked={includePdfOnFetch}
                        disabled={fetching}
                        onChange={(e) => setIncludePdfOnFetch(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      Tải kèm bản PDF gốc (NCC)
                    </label>
                    <label
                      className="inline-flex items-center gap-2 cursor-pointer text-indigo-800 font-medium"
                      title="Chỉ tự động xuất bản hàng loạt file PDF khổ A4 chuẩn tiếng Việt có hình ảnh chữ ký số hợp lệ khi bạn chủ động tích chọn ô này"
                    >
                      <input
                        type="checkbox"
                        checked={includeA4PdfOnFetch}
                        disabled={fetching}
                        onChange={(e) => setIncludeA4PdfOnFetch(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      Tự xuất PDF A4 (Chữ ký số)
                    </label>
                  </div>
                  {plannedChunks.length > 1 && (
                    <span className="text-[11px] text-blue-700 font-medium whitespace-nowrap">
                      Tự tách <span className="num">{plannedChunks.length}</span> đợt theo từng tháng (≤ 1 tháng/đợt)
                    </span>
                  )}
                </div>

                {/* Auto-archive destination strip inside local Backup Folder (<BackupFolder>/<MST_DN>/) */}
                <div className="px-3 py-2 rounded-lg border border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <FolderOpen
                      className={`w-3.5 h-3.5 shrink-0 ${
                        backupFolderName && backupPermissionState === 'granted'
                          ? 'text-emerald-600'
                          : 'text-slate-400'
                      }`}
                    />
                    {backupFolderName ? (
                      <>
                        <span className="font-medium text-slate-700">Thư mục lưu file Thuế:</span>
                        <span className="num font-semibold text-slate-900">
                          {backupFolderName}/{sanitizeCompanyFolderName(dataset.company.mst, dataset.company.name)}/
                        </span>
                        <span className="text-slate-500">
                          (XML_MuaVao · XML_BanRa · PDF_MuaVao · PDF_BanRa · Mau04_TBSS · BangKe_Excel)
                        </span>
                      </>
                    ) : (
                      <span>
                        Chưa gắn thư mục sao lưu — file XML, PDF, Mẫu 04/SS &amp; Excel bảng kê sẽ tự lưu vào{' '}
                        <span className="num font-medium text-slate-800">
                          &lt;Thư mục sao lưu&gt;/{sanitizeCompanyFolderName(dataset.company.mst, dataset.company.name)}/
                        </span>{' '}
                        sau khi chọn thư mục.
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {backupFolderName && backupPermissionState === 'prompt' && directoryPickerSupported && (
                      <button
                        type="button"
                        onClick={() => void reconnectBackupFolderPermission(false)}
                        className="px-2 py-0.5 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded hover:bg-amber-100 whitespace-nowrap"
                      >
                        Cấp quyền ghi thư mục
                      </button>
                    )}
                    {!backupFolderName && directoryPickerSupported && (
                      <button
                        type="button"
                        onClick={() => void selectBackupFolder(false)}
                        className="px-2 py-0.5 text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 whitespace-nowrap"
                      >
                        Chọn thư mục sao lưu
                      </button>
                    )}
                  </div>
                </div>

                {/* Live fetch progress bar */}
                {fetching && progress && (
                  <div className="p-3.5 rounded-lg border border-blue-200 bg-blue-50/50 space-y-2">
                    <div className="flex items-center justify-between text-xs text-blue-950 font-medium">
                      <span>
                        {progress.phase === 'LIST'
                          ? `Đang tải danh sách đợt ${progress.chunkIndex}/${progress.totalChunks} (${progress.currentRangeLabel})...`
                          : `Đang tải chi tiết hàng hóa ${progress.detailCurrent}/${progress.detailTotal} (${progress.currentRangeLabel})...`}
                      </span>
                      <span className="num">{progress.fetchedInvoices} hóa đơn</span>
                    </div>
                    {progress.statusNote && (
                      <div className="text-[11px] text-amber-800 font-medium flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        <span>{progress.statusNote}</span>
                      </div>
                    )}
                    <div className="w-full h-1.5 bg-blue-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-blue-700 transition-all duration-200"
                        style={{
                          width: `${
                            progress.phase === 'LIST'
                              ? Math.max(8, Math.round((progress.chunkIndex / Math.max(1, progress.totalChunks)) * 45))
                              : Math.min(
                                  100,
                                  45 + Math.round((progress.detailCurrent / Math.max(1, progress.detailTotal)) * 55)
                                )
                          }%`,
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
          </div>
        ) : (
          /* Tab 2: Offline XML / ZIP Batch Importer */
          <div className="p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Nạp hàng loạt file XML / ZIP tải từ hoadondientu.gdt.gov.vn
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Hỗ trợ giải nén trực tiếp gói <span className="num">.zip</span> (kể cả zip lồng zip) và file{' '}
                  <span className="num">.xml</span> chuẩn Nghị định 123 / Thông tư 78 — giữ nguyên XML gốc, đầy đủ chi
                  tiết dòng hàng hóa và số 0 đầu MST.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <label className="text-xs text-slate-600 whitespace-nowrap">Phân loại:</label>
                <select
                  value={xmlTypeMode}
                  onChange={(e) => setXmlTypeMode(e.target.value as InvoiceType | 'AUTO')}
                  className="text-xs border border-slate-300 rounded-md px-2.5 py-1.5 bg-white"
                >
                  <option value="AUTO">Tự nhận diện theo MST doanh nghiệp ({dataset.company.mst || 'chưa nhập'})</option>
                  <option value="PURCHASE">Ép thành Hóa đơn Mua vào</option>
                  <option value="SALE">Ép thành Hóa đơn Bán ra</option>
                </select>
              </div>
            </div>

            <input
              ref={xmlInputRef}
              type="file"
              accept=".xml,.zip"
              multiple
              className="hidden"
              onChange={(e) => void handleXmlFilesSelected(e.target.files)}
            />

            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                void handleXmlFilesSelected(e.dataTransfer.files);
              }}
              className="border-2 border-dashed border-slate-300 rounded-lg p-6 text-center hover:border-blue-400 hover:bg-blue-50/20 transition-colors"
            >
              <FolderArchive className="w-7 h-7 text-slate-400 mx-auto mb-2" />
              <div className="text-xs font-semibold text-slate-800">
                Kéo thả nhiều file .xml hoặc .zip vào đây
              </div>
              <div className="text-[11px] text-slate-500 mt-1 mb-3">
                Xử lý hoàn toàn trên máy tính của bạn, không cần mật khẩu hay kết nối internet
              </div>
              <button
                type="button"
                disabled={parsingXml}
                onClick={() => xmlInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
                {parsingXml ? 'Đang giải nén & đọc XML...' : 'Chọn file XML / ZIP từ máy tính'}
              </button>
            </div>

            {xmlErrors.length > 0 && (
              <div className="p-3.5 rounded-lg border border-red-200 bg-red-50 space-y-1.5 text-xs text-red-800">
                <div className="font-semibold">Một số tệp không đọc được ({xmlErrors.length}):</div>
                <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
                  {xmlErrors.slice(0, 8).map((er, idx) => (
                    <li key={idx}>
                      <span className="num font-medium">{er.fileName}:</span> {er.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 4-Column Summary Strip (Strictly separating Mua vào vs Bán ra) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Hóa đơn hợp lệ (trên Thuế / XML)</div>
          <div className="mt-2 flex items-baseline gap-2.5 flex-wrap">
            <span className="text-2xl font-semibold text-slate-900 num">{summary.validCount}</span>
            <span className="text-xs text-slate-500 num">
              Mua: <strong className="text-slate-700">{summary.purchaseCount}</strong> · Bán:{' '}
              <strong className="text-slate-700">{summary.saleCount}</strong>
            </span>
          </div>
          <div className="mt-2 text-xs text-slate-500 flex items-center gap-1.5 flex-wrap">
            <span>Thay thế / ĐC:</span>
            <span className="num font-medium text-amber-700">{summary.warningCount}</span>
            <span aria-hidden="true">·</span>
            <span>Đã hủy lọc bỏ:</span>
            <span className="num font-medium text-red-600">{summary.cancelledCount}</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500">
            <span>Mua vào · Tiền hàng chưa thuế</span>
            <span className="num text-slate-400">{summary.purchaseCount} HĐ</span>
          </div>
          <div className="mt-2 text-2xl font-semibold text-slate-900 num">
            {formatVND(summary.purchaseAmount)}
            <span className="text-xs font-normal text-slate-400 ml-1">đ</span>
          </div>
          <div className="mt-2 text-xs text-slate-500 flex items-center justify-between gap-2">
            <span>Thuế GTGT đầu vào:</span>
            <span className="num font-semibold text-blue-700">{formatVND(summary.purchaseTax)} đ</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500">
            <span>Bán ra · Tiền hàng chưa thuế</span>
            <span className="num text-slate-400">{summary.saleCount} HĐ</span>
          </div>
          <div className="mt-2 text-2xl font-semibold text-slate-900 num">
            {formatVND(summary.saleAmount)}
            <span className="text-xs font-normal text-slate-400 ml-1">đ</span>
          </div>
          <div className="mt-2 text-xs text-slate-500 flex items-center justify-between gap-2">
            <span>Thuế GTGT đầu ra:</span>
            <span className="num font-semibold text-emerald-700">{formatVND(summary.saleTax)} đ</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Đối chiếu với Sổ hiện tại</div>
          <div className="mt-2 flex items-baseline gap-3">
            <div>
              <span className="text-2xl font-semibold text-blue-700 num">{summary.notInWarehouseCount}</span>
              <span className="text-xs text-slate-500 ml-1">chưa ghi sổ</span>
            </div>
          </div>
          <div className="mt-2 text-xs text-slate-500 flex items-center gap-1.5 flex-wrap">
            <span>Khớp:</span>
            <span className="num font-medium text-emerald-700">{summary.matchedCount}</span>
            <span aria-hidden="true">·</span>
            <span>Lệch:</span>
            <span className={`num font-medium ${summary.mismatchCount > 0 ? 'text-amber-700' : 'text-slate-600'}`}>
              {summary.mismatchCount}
            </span>
            {summary.cancelledInWarehouseCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-red-600 font-semibold num">
                  {summary.cancelledInWarehouseCount} HĐ hủy còn trong sổ!
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Main Tax Invoice Table & Detailed Classification Tab */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {/* Top Segmented Tab Switcher: Summary List vs Detailed Invoice Classification */}
        <div className="px-5 py-3 border-b border-slate-200 bg-slate-50/60 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center p-0.5 bg-slate-200/70 rounded-lg">
            <button
              type="button"
              onClick={() => setTableViewTab('SUMMARY')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tableViewTab === 'SUMMARY'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Landmark className="w-3.5 h-3.5" />
              Danh sách hóa đơn ({filteredItems.length})
            </button>
            <button
              type="button"
              onClick={() => setTableViewTab('DETAILS')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tableViewTab === 'DETAILS'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ListTree className="w-3.5 h-3.5" />
              Chi tiết hóa đơn &amp; Phân loại Kho / Chi phí ({detailTabStats.totalLines} dòng)
            </button>
          </div>

          <button
            type="button"
            onClick={() => navigate({ view: 'reports', tab: 'pnl' })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-white border border-blue-200 rounded-md hover:bg-blue-50 whitespace-nowrap"
          >
            <BarChart3 className="w-3.5 h-3.5" />
            Xem Báo cáo KQKD &amp; Lợi nhuận
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Filter & Batch Action Bar */}
        <div className="px-5 py-3.5 border-b border-slate-200 space-y-3">
          {/* Time Filter Strip (Month / Quarter / Year) */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 pb-2.5 border-b border-slate-100">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                Lọc hóa đơn theo thời gian:
              </span>
              <div className="inline-flex items-center bg-slate-100 rounded-md p-0.5">
                {(
                  [
                    { id: 'ALL', label: 'Tất cả' },
                    { id: 'MONTH', label: 'Tháng' },
                    { id: 'QUARTER', label: 'Quý' },
                    { id: 'YEAR', label: 'Năm' },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setTablePeriodMode(mode.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                      tablePeriodMode === mode.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>

              {tablePeriodMode === 'MONTH' && (
                <select
                  aria-label="Lọc theo tháng"
                  value={tableMonth}
                  onChange={(e) => setTableMonth(Number(e.target.value))}
                  className="text-xs border border-slate-300 rounded-md px-2.5 py-1 bg-white num"
                >
                  {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => (
                    <option key={m} value={m}>
                      Tháng {String(m).padStart(2, '0')}
                    </option>
                  ))}
                </select>
              )}

              {tablePeriodMode === 'QUARTER' && (
                <select
                  aria-label="Lọc theo quý"
                  value={tableQuarter}
                  onChange={(e) => setTableQuarter(Number(e.target.value))}
                  className="text-xs border border-slate-300 rounded-md px-2.5 py-1 bg-white"
                >
                  <option value={1}>Quý I (T1–T3)</option>
                  <option value={2}>Quý II (T4–T6)</option>
                  <option value={3}>Quý III (T7–T9)</option>
                  <option value={4}>Quý IV (T10–T12)</option>
                </select>
              )}

              {tablePeriodMode !== 'ALL' && (
                <>
                  <select
                    aria-label="Lọc theo năm"
                    value={tableYear}
                    onChange={(e) => setTableYear(Number(e.target.value))}
                    className="text-xs border border-slate-300 rounded-md px-2.5 py-1 bg-white num"
                  >
                    {availableYears.map((y) => (
                      <option key={y} value={y}>
                        Năm {y}
                      </option>
                    ))}
                  </select>
                  {tablePeriodRange && (
                    <span className="text-[11px] text-slate-500 num">
                      ({formatDisplayDate(tablePeriodRange.from)} – {formatDisplayDate(tablePeriodRange.to)})
                    </span>
                  )}
                </>
              )}
            </div>

            {taxInvoices.length > 0 && (
              <button
                type="button"
                onClick={() => setConfirmClearAll(true)}
                className="text-xs font-medium text-slate-500 hover:text-red-600 whitespace-nowrap"
              >
                Xóa toàn bộ danh sách ({taxInvoices.length})
              </button>
            )}
          </div>

          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Tìm MST, đối tác, ký hiệu, số HĐ..."
                  className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md w-60 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              <select
                aria-label="Lọc loại hóa đơn"
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value as 'ALL' | InvoiceType)}
                className="text-xs border border-slate-300 rounded-md px-2.5 py-1.5 bg-white"
              >
                <option value="ALL">Tất cả loại HĐ</option>
                <option value="PURCHASE">Hóa đơn Mua vào</option>
                <option value="SALE">Hóa đơn Bán ra</option>
              </select>

              <select
                aria-label="Lọc trạng thái đối chiếu sổ kho"
                value={reconcileFilter}
                onChange={(e) => setReconcileFilter(e.target.value as 'ALL' | TaxReconcileStatus)}
                className="text-xs border border-slate-300 rounded-md px-2.5 py-1.5 bg-white"
              >
                <option value="ALL">Tất cả đối chiếu kho</option>
                <option value="NOT_IN_WAREHOUSE">Chưa nhập vào kho</option>
                <option value="MATCHED">Đã khớp sổ kho</option>
                <option value="MISMATCH_AMOUNT">Lệch tiền / thuế với kho</option>
                <option value="CANCELLED_ON_TAX_IN_WAREHOUSE">Cảnh báo: Đã hủy trên Thuế nhưng còn trong kho</option>
              </select>

              <select
                aria-label="Lọc trạng thái trên Tổng cục Thuế"
                value={gdtStatusFilter}
                onChange={(e) => setGdtStatusFilter(e.target.value as 'ALL' | 'VALID' | 'WARNING' | 'CANCELLED')}
                className="text-xs border border-slate-300 rounded-md px-2.5 py-1.5 bg-white"
              >
                <option value="ALL">Mọi trạng thái GDT</option>
                <option value="VALID">Chỉ hóa đơn hợp lệ</option>
                <option value="WARNING">Thay thế / Điều chỉnh</option>
                <option value="CANCELLED">Đã bị hủy</option>
              </select>

              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer ml-1">
                <input
                  type="checkbox"
                  checked={showCancelledRows}
                  onChange={(e) => setShowCancelledRows(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Hiện HĐ đã hủy ({summary.cancelledCount})
              </label>
            </div>
          </div>

          {/* Batch operations toolbar */}
          <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2.5">
            <div className="text-xs text-slate-600">
              Đang hiển thị <span className="num font-semibold text-slate-900">{filteredItems.length}</span> hóa đơn
              {selectedIds.size > 0 && (
                <>
                  {' '}
                  · Đã chọn <span className="num font-semibold text-blue-700">{selectedIds.size}</span> hóa đơn
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {gdtToken && taxInvoices.length > 0 && (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => void handleFetchMissingDetailsBatch()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-slate-500 ${busyAction ? 'animate-spin' : ''}`} />
                  Tải chi tiết dòng
                </button>
              )}

              <button
                type="button"
                disabled={busyAction || filteredItems.length === 0}
                onClick={() => void handleDownloadXmlZip()}
                title="Tên file tự động: Ngày_KýHiệu_SốHĐ_MSTNgườiBán (Mua vào) hoặc MSTNgườiMua (Bán ra)"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
              >
                <FileCode2 className="w-3.5 h-3.5 text-slate-500" />
                {busyAction && busyActionLabel?.includes('XML')
                  ? busyActionLabel
                  : backupFolderName
                  ? 'Lưu XML vào thư mục'
                  : 'Tải XML (.zip)'}
              </button>

              <button
                type="button"
                disabled={busyAction || a4Exporting || filteredItems.length === 0}
                onClick={() => setShowBatchA4PdfModal(true)}
                title="Xuất bản hàng loạt file PDF khổ A4 chuẩn tiếng Việt có hình ảnh chữ ký số hợp lệ (tách từng file hoặc gộp 1 file nhiều trang để in)"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-md hover:bg-indigo-100 disabled:opacity-40 whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5 text-indigo-700" />
                Xuất PDF A4 (Chữ ký số)
              </button>

              <button
                type="button"
                disabled={busyAction || a4Exporting || filteredItems.length === 0}
                onClick={() => void handleDownloadProviderPdfBatch()}
                title="Chỉ tải file PDF gốc trực tiếp từ cổng nhà cung cấp HĐĐT (nếu NCC hỗ trợ tải thẳng, không tự xuất PDF A4)"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-800 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 disabled:opacity-40 whitespace-nowrap"
              >
                <FileDown className="w-3.5 h-3.5 text-blue-700" />
                {busyAction && busyActionLabel?.includes('PDF')
                  ? busyActionLabel
                  : backupFolderName
                  ? 'Lưu PDF gốc (NCC)'
                  : 'Tải PDF gốc (NCC)'}
              </button>

              <button
                type="button"
                disabled={busyAction || filteredItems.length === 0}
                onClick={() => void handleDownloadNotice04Batch()}
                title="Tra cứu & tải Thông báo Mẫu 04/SS-HĐĐT thật trên cổng Tổng cục Thuế (không tự sinh file nếu GDT không có)"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-300 rounded-md hover:bg-amber-100 disabled:opacity-40 whitespace-nowrap"
              >
                <FileWarning className="w-3.5 h-3.5 text-amber-700" />
                {busyAction && busyActionLabel?.includes('04/SS')
                  ? busyActionLabel
                  : (() => {
                      const flagged = filteredItems.filter((it) => hasOrNeedsNotice04(it.taxInvoice)).length;
                      return flagged > 0 && selectedIds.size === 0
                        ? `Tải Mẫu 04/SS (${flagged})`
                        : 'Tải Mẫu 04/SS';
                    })()}
              </button>

              <button
                type="button"
                disabled={busyAction || filteredItems.length === 0}
                onClick={() => void handleExportExcel()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-md hover:bg-emerald-100 disabled:opacity-40 whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                {busyAction &&
                busyActionLabel &&
                !busyActionLabel.includes('XML') &&
                !busyActionLabel.includes('PDF') &&
                !busyActionLabel.includes('04/SS')
                  ? busyActionLabel
                  : 'Xuất Excel chi tiết (Bảng kê)'}
              </button>

              {tableViewTab === 'SUMMARY' && (
                <button
                  type="button"
                  disabled={busyAction || filteredItems.length === 0}
                  onClick={() => handlePushToWarehouse(typeFilter !== 'ALL' ? typeFilter : undefined)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
                >
                  Đẩy vào Nhập kho
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}

              {selectedIds.size > 0 && (
                <button
                  type="button"
                  onClick={() => void handleDeleteSelected()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 rounded-md whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Xóa ({selectedIds.size})
                </button>
              )}
            </div>
          </div>
        </div>

        {/* TAB A: Summary Invoice List */}
        {tableViewTab === 'SUMMARY' ? (
          filteredItems.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <Landmark className="w-8 h-8 text-slate-300 mx-auto" />
              <div className="text-sm font-medium text-slate-700">
                {taxInvoices.length === 0
                  ? 'Chưa có hóa đơn điện tử nào được tải về'
                  : 'Không có hóa đơn nào khớp với bộ lọc hiện tại'}
              </div>
              <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                {taxInvoices.length === 0
                  ? 'Hãy đăng nhập tài khoản Tổng cục Thuế ở khung trên để tải trực tiếp theo kỳ, hoặc chuyển sang tab "Nạp file XML / ZIP" để nhập nhanh các tệp hóa đơn gốc.'
                  : 'Hãy xóa từ khóa tìm kiếm hoặc bật "Hiện HĐ đã hủy" để xem thêm.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-3.5 py-2.5 text-center w-10">
                      <input
                        type="checkbox"
                        aria-label="Chọn tất cả hóa đơn hợp lệ"
                        checked={allValidSelected}
                        onChange={toggleSelectAllValid}
                        className="rounded border-slate-300"
                      />
                    </th>
                    <th className="text-left font-medium px-3 py-2.5 whitespace-nowrap">Ngày HĐ</th>
                    <th className="text-left font-medium px-3 py-2.5 whitespace-nowrap">Ký hiệu / Số</th>
                    <th className="text-left font-medium px-3 py-2.5 whitespace-nowrap">Loại / Phân loại</th>
                    <th className="text-left font-medium px-3 py-2.5">Đối tác &amp; MST</th>
                    <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Tiền hàng</th>
                    <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Thuế GTGT</th>
                    <th className="text-left font-medium px-3 py-2.5 whitespace-nowrap">Trạng thái GDT</th>
                    <th className="text-left font-medium px-3 py-2.5 whitespace-nowrap">Đối chiếu sổ</th>
                    <th className="text-right font-medium px-3.5 py-2.5 whitespace-nowrap">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredItems.map((item) => {
                    const inv = item.taxInvoice;
                    const isCancelled = inv.gdtStatus === 'CANCELLED';
                    const checked = selectedIds.has(inv.id);
                    const cls = classificationMap.get(inv.id);
                    return (
                      <tr
                        key={inv.id}
                        className={`${
                          isCancelled
                            ? 'bg-red-50/30 text-slate-500'
                            : checked
                            ? 'bg-blue-50/40'
                            : 'hover:bg-slate-50/70'
                        }`}
                      >
                        <td className="px-3.5 py-2.5 text-center">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSelect(inv.id)}
                            className="rounded border-slate-300"
                          />
                        </td>
                        <td className="px-3 py-2.5 num whitespace-nowrap text-slate-700">
                          {inv.invoiceDate ? formatDisplayDate(inv.invoiceDate) : '—'}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <div className="num font-semibold text-slate-900">
                            {inv.serialNo}-{inv.invoiceNo}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Mẫu {inv.templateCode || '1'} ·{' '}
                            <span className="num">{inv.lines.length}</span> dòng
                            {inv.providerInfo?.providerName && (
                              <span className="text-slate-400"> · {inv.providerInfo.providerName}</span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <div className="font-medium text-slate-800">
                            {inv.type === 'PURCHASE' ? 'Mua vào' : 'Bán ra'}
                          </div>
                          {!isCancelled && cls && inv.type === 'PURCHASE' && (
                            <div
                              className={`text-[11px] font-medium ${
                                cls.purpose === 'INVENTORY'
                                  ? 'text-blue-700'
                                  : cls.purpose === 'MIXED'
                                  ? 'text-indigo-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {cls.purpose === 'INVENTORY'
                                ? 'Nhập kho hàng hóa'
                                : cls.purpose === 'MIXED'
                                ? 'Hỗn hợp Kho + Chi phí'
                                : 'Hóa đơn chi phí'}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 min-w-[210px] max-w-[300px]">
                          <div className="font-medium text-slate-900 truncate" title={inv.partnerName}>
                            {inv.partnerName || '(Không có tên)'}
                          </div>
                          <div className="text-[11px] text-slate-500 num">{inv.partnerMst || 'Không có MST'}</div>
                        </td>
                        <td className="px-3 py-2.5 text-right num font-medium text-slate-900 whitespace-nowrap">
                          {formatVND(inv.totalAmount)}
                        </td>
                        <td className="px-3 py-2.5 text-right num text-slate-700 whitespace-nowrap">
                          {formatVND(inv.totalTax)}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {renderGdtStatusCell(inv.gdtStatus, inv.gdtNote)}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {item.status === 'MATCHED' && (
                            <span className="font-medium text-emerald-700">Đã ghi sổ</span>
                          )}
                          {item.status === 'NOT_IN_WAREHOUSE' && (
                            <span className="font-medium text-blue-700">Chưa ghi sổ</span>
                          )}
                          {item.status === 'MISMATCH_AMOUNT' && (
                            <div>
                              <div className="font-semibold text-amber-700">Lệch tiền / thuế</div>
                              <div className="text-[11px] num text-slate-500">
                                Δ Tiền: {formatVND(item.amountDiff ?? '0')} · Δ Thuế: {formatVND(item.taxDiff ?? '0')}
                              </div>
                            </div>
                          )}
                          {item.status === 'CANCELLED_ON_TAX_IN_WAREHOUSE' && (
                            <div className="font-semibold text-red-600">Đã hủy GDT — Còn trong sổ!</div>
                          )}
                          {item.status === 'CANCELLED_EXCLUDED' && (
                            <span className="text-slate-400">Không ghi sổ</span>
                          )}
                        </td>
                        <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setViewingInvoiceId(inv.id)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded"
                              title="Xem bản thể hiện hóa đơn"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Xem
                            </button>
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => void handleDownloadProviderPdfBatch([inv])}
                              className="p-1 text-blue-600 hover:text-blue-800 hover:bg-blue-50 rounded disabled:opacity-40"
                              title={`Tải bản PDF thể hiện (NCC): ${buildTaxInvoicePdfFileName(inv)}`}
                            >
                              <FileDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => void handleDownloadNotice04Batch([inv])}
                              className={`p-1 rounded disabled:opacity-40 ${
                                hasOrNeedsNotice04(inv)
                                  ? 'text-amber-600 hover:text-amber-800 hover:bg-amber-50'
                                  : 'text-slate-400 hover:text-amber-700 hover:bg-slate-100'
                              }`}
                              title="Tải Mẫu số 04/SS-HĐĐT Thông báo sai sót (XML + PDF)"
                            >
                              <FileWarning className="w-3.5 h-3.5" />
                            </button>
                            {inv.rawXml ? (
                              <button
                                type="button"
                                onClick={() => void handleSaveOrDownloadSingleXml(inv)}
                                className="p-1 text-slate-500 hover:text-slate-900 rounded"
                                title={`Lưu / tải XML: ${buildTaxInvoiceXmlFileName(inv)}`}
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                            ) : (
                              gdtToken && (
                                <button
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() => void handleSingleFetchXml(inv)}
                                  className="p-1 text-slate-500 hover:text-blue-700 rounded"
                                  title={`Tải & lưu XML từ GDT: ${buildTaxInvoiceXmlFileName(inv)}`}
                                >
                                  <FileCode2 className="w-3.5 h-3.5" />
                                </button>
                              )
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : (
          /* TAB B: Detailed Invoice Lines & Goods (Warehouse) vs Operating Expense Routing */
          <div>
            {/* Purpose Sub-Filter & Direct Routing Action Strip */}
            <div className="px-5 py-3 border-b border-slate-200 bg-slate-50/40 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-md flex-wrap">
                  {(
                    [
                      ['ALL', `Tất cả (${filteredItems.length})`],
                      ['INVENTORY', `Chỉ nhập kho (${detailTabStats.inventoryInvCount})`],
                      ['MIXED', `Hỗn hợp Kho + CP (${detailTabStats.mixedInvCount})`],
                      ['EXPENSE', `Chỉ chi phí (${detailTabStats.expenseInvCount})`],
                      ['SALE', `Bán ra (${detailTabStats.saleInvCount})`],
                      ['UNRECORDED', `Chưa ghi sổ (${detailTabStats.unrecordedCount})`],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setDetailPurposeFilter(id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                        detailPurposeFilter === id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {(() => {
                    const activeInvIds =
                      selectedLineStats.invoiceIds.size > 0
                        ? selectedLineStats.invoiceIds
                        : selectedIds;
                    const hasSelection = activeInvIds.size > 0;
                    const visibleIds = new Set(detailFilteredItems.map((it) => it.taxInvoice.id));

                    const expTargets = hasSelection
                      ? detailTabStats.unrecordedExpenseInvoices.filter((r) => activeInvIds.has(r.id))
                      : detailTabStats.unrecordedExpenseInvoices.filter((r) => visibleIds.has(r.id));

                    const invTargets = hasSelection
                      ? detailTabStats.unrecordedInventoryInvoices.filter((r) => activeInvIds.has(r.id))
                      : detailTabStats.unrecordedInventoryInvoices.filter((r) => visibleIds.has(r.id));

                    const saleTargets = hasSelection
                      ? detailTabStats.unrecordedSaleInvoices.filter((r) => activeInvIds.has(r.id))
                      : detailTabStats.unrecordedSaleInvoices.filter((r) => visibleIds.has(r.id));

                    return (
                      <>
                        <button
                          type="button"
                          disabled={recordingExpenses || busyAction || expTargets.length === 0}
                          onClick={() => void handleRecordExpenseInvoices(expTargets)}
                          title={
                            hasSelection && expTargets.length === 0
                              ? 'Các hóa đơn đang tích chọn không có hóa đơn chi phí chưa ghi sổ'
                              : 'Ghi nhận trực tiếp các hóa đơn chi phí vào sổ chi phí & Báo cáo KQKD (không nhập kho)'
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-300 rounded-md hover:bg-amber-100 disabled:opacity-40 whitespace-nowrap"
                        >
                          <ReceiptText className="w-3.5 h-3.5 text-amber-700" />
                          {recordingExpenses
                            ? 'Đang ghi nhận chi phí...'
                            : `Ghi nhận HĐ chi phí (${expTargets.length}${hasSelection ? ' đã chọn' : ''})`}
                        </button>

                        <button
                          type="button"
                          disabled={busyAction || invTargets.length === 0}
                          onClick={() => handlePushSpecificToWarehouse(invTargets, 'PURCHASE')}
                          title={
                            hasSelection && invTargets.length === 0
                              ? 'Các hóa đơn đang tích chọn không có dòng Hàng nhập kho chưa ghi sổ'
                              : 'Đẩy sang màn hình Nhập bảng kê để nhập kho hàng hóa (hóa đơn hỗn hợp giữ nguyên phân loại từng dòng Kho / Chi phí)'
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-40 whitespace-nowrap"
                        >
                          <Package className="w-3.5 h-3.5" />
                          Đẩy HĐ nhập kho / hỗn hợp ({invTargets.length}
                          {hasSelection ? ' đã chọn' : ''})
                        </button>

                        {detailTabStats.unrecordedSaleInvoices.length > 0 && (
                          <button
                            type="button"
                            disabled={busyAction || saleTargets.length === 0}
                            onClick={() => handlePushSpecificToWarehouse(saleTargets, 'SALE')}
                            title={
                              hasSelection && saleTargets.length === 0
                                ? 'Các hóa đơn đang tích chọn không có hóa đơn bán ra chưa ghi sổ'
                                : 'Đẩy các hóa đơn bán ra sang màn hình Xuất kho & ghi nhận doanh thu'
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-md hover:bg-emerald-100 disabled:opacity-40 whitespace-nowrap"
                          >
                            Đẩy HĐ bán ra ({saleTargets.length}
                            {hasSelection ? ' đã chọn' : ''})
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </>
                    );
                  })()}
                </div>
              </div>

              {/* Quiet unboxed financial breakdown + Quick line selection helpers */}
              <div className="text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span>
                    Hàng hóa nhập kho:{' '}
                    <strong className="num text-blue-700">{formatVND(detailTabStats.inventoryAmt)} đ</strong>
                  </span>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span>
                    Chi phí hoạt động:{' '}
                    <strong className="num text-amber-700">{formatVND(detailTabStats.expenseAmt)} đ</strong>
                  </span>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span>
                    Doanh thu bán ra:{' '}
                    <strong className="num text-emerald-700">{formatVND(detailTabStats.saleAmt)} đ</strong>
                  </span>
                </div>

                {/* Quick multi-line selection shortcuts */}
                {detailFilteredItems.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="text-slate-500">Chọn nhanh dòng:</span>
                    {searchQuery.trim() && (
                      <button
                        type="button"
                        onClick={() => handleQuickSelectLines('MATCH_SEARCH')}
                        className="px-2 py-0.5 font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 whitespace-nowrap"
                      >
                        Dòng khớp "{searchQuery.trim()}"
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleQuickSelectLines('ONLY_INVENTORY')}
                      className="px-2 py-0.5 font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-100 whitespace-nowrap"
                    >
                      Dòng đang là Nhập kho
                    </button>
                    <button
                      type="button"
                      onClick={() => handleQuickSelectLines('ONLY_EXPENSE_SERVICE')}
                      className="px-2 py-0.5 font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-100 whitespace-nowrap"
                    >
                      Dòng đang là Chi phí / DV
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Bulk Line Classification Action Bar (visible whenever user checks 1+ lines) */}
            {selectedLineStats.lineCount > 0 && (
              <div className="px-5 py-2.5 border-b border-blue-200 bg-blue-50/70 flex flex-wrap items-center justify-between gap-2.5 text-xs">
                <div className="flex items-center gap-2 text-blue-950">
                  <span className="font-semibold">
                    Đã tích chọn <span className="num">{selectedLineStats.lineCount}</span> dòng
                  </span>
                  <span className="text-blue-700 num">
                    (thuộc {selectedLineStats.invoiceCount} hóa đơn)
                  </span>
                  <span aria-hidden="true" className="text-blue-300">
                    ·
                  </span>
                  <span className="text-blue-800">Chuyển hàng loạt sang:</span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={batchClassifyingLines}
                    onClick={() => void handleBatchClassifySelectedLines('INVENTORY')}
                    className="px-2.5 py-1 text-xs font-medium text-blue-800 bg-white border border-blue-300 rounded-md hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap"
                  >
                    Hàng nhập kho
                  </button>
                  <button
                    type="button"
                    disabled={batchClassifyingLines}
                    onClick={() => void handleBatchClassifySelectedLines('EXPENSE')}
                    className="px-2.5 py-1 text-xs font-medium text-amber-900 bg-white border border-amber-300 rounded-md hover:bg-amber-50 disabled:opacity-50 whitespace-nowrap"
                  >
                    Chi phí hoạt động
                  </button>
                  <button
                    type="button"
                    disabled={batchClassifyingLines}
                    onClick={() => void handleBatchClassifySelectedLines('SERVICE')}
                    className="px-2.5 py-1 text-xs font-medium text-indigo-800 bg-white border border-indigo-300 rounded-md hover:bg-indigo-50 disabled:opacity-50 whitespace-nowrap"
                  >
                    Dịch vụ / CP khác
                  </button>
                  <button
                    type="button"
                    disabled={batchClassifyingLines}
                    onClick={() => void handleBatchClassifySelectedLines('NOTE')}
                    className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
                  >
                    Ghi chú / Bỏ qua
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedLineKeys(new Set())}
                    className="px-2 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                  >
                    Bỏ chọn
                  </button>
                </div>
              </div>
            )}

            {detailFilteredItems.length === 0 ? (
              <div className="p-12 text-center space-y-2">
                <ListTree className="w-8 h-8 text-slate-300 mx-auto" />
                <div className="text-sm font-medium text-slate-700">
                  Không có hóa đơn chi tiết nào khớp bộ lọc phân loại hiện tại
                </div>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Hãy chọn "Tất cả" hoặc thay đổi kỳ lọc để xem đầy đủ từng dòng hàng hóa và chi phí.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-3.5 py-2.5 text-center w-16 whitespace-nowrap">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer" title="Chọn / bỏ chọn tất cả dòng đang hiển thị">
                          <input
                            type="checkbox"
                            aria-label="Chọn tất cả các dòng hóa đơn đang hiển thị"
                            checked={allVisibleLinesSelected}
                            onChange={toggleSelectAllVisibleLines}
                            className="rounded border-slate-300"
                          />
                          <span>STT</span>
                        </label>
                      </th>
                      <th className="text-left font-medium px-3 py-2.5 min-w-[260px]">
                        Tên hàng hóa / Nội dung chi phí
                      </th>
                      <th className="text-left font-medium px-3 py-2.5 whitespace-nowrap">ĐVT</th>
                      <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Số lượng</th>
                      <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Đơn giá</th>
                      <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Thành tiền</th>
                      <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Thuế GTGT</th>
                      <th className="text-left font-medium px-3.5 py-2.5 whitespace-nowrap min-w-[178px]">
                        Phân loại hạch toán
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {detailFilteredItems.map((item) => {
                      const inv = item.taxInvoice;
                      const cls = classificationMap.get(inv.id);
                      if (!cls) return null;
                      const isCancelled = inv.gdtStatus === 'CANCELLED';
                      const invLineCount = cls.resolvedLines.length;
                      const checkedLineCount = cls.resolvedLines.reduce(
                        (acc, _, idx) => acc + (selectedLineKeys.has(makeTaxLineKey(inv.id, idx)) ? 1 : 0),
                        0
                      );
                      const allInvLinesChecked = invLineCount > 0 && checkedLineCount === invLineCount;
                      const someInvLinesChecked = checkedLineCount > 0 && checkedLineCount < invLineCount;

                      return (
                        <React.Fragment key={inv.id}>
                          {/* Invoice Group Header Row */}
                          <tr
                            className={`border-t-2 border-slate-200 ${
                              isCancelled ? 'bg-red-50/40' : 'bg-slate-50/90'
                            }`}
                          >
                            <td className="px-3.5 py-2.5 text-center align-middle">
                              <input
                                type="checkbox"
                                disabled={isCancelled}
                                checked={allInvLinesChecked}
                                ref={(el) => {
                                  if (el) el.indeterminate = someInvLinesChecked;
                                }}
                                onChange={() => toggleInvoiceWithLines(inv, invLineCount)}
                                title="Chọn / bỏ chọn toàn bộ các dòng của hóa đơn này"
                                className="rounded border-slate-300"
                              />
                            </td>
                            <td colSpan={7} className="px-3 py-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
                                  <span className="num font-semibold text-slate-900">
                                    {inv.serialNo}-{inv.invoiceNo}
                                  </span>
                                  <span className="num text-slate-600">
                                    {inv.invoiceDate ? formatDisplayDate(inv.invoiceDate) : '—'}
                                  </span>
                                  <span aria-hidden="true" className="text-slate-300">
                                    ·
                                  </span>
                                  <span className="font-medium text-slate-800 truncate max-w-[340px]" title={inv.partnerName}>
                                    {inv.partnerName || '(Không có tên)'}
                                  </span>
                                  {inv.partnerMst && (
                                    <span className="num text-[11px] text-slate-500">MST: {inv.partnerMst}</span>
                                  )}
                                  <span aria-hidden="true" className="text-slate-300">
                                    ·
                                  </span>
                                  {isCancelled ? (
                                    <span className="font-semibold text-red-600">Đã hủy (không hạch toán)</span>
                                  ) : (
                                    <span
                                      className={`font-semibold ${
                                        cls.purpose === 'INVENTORY'
                                          ? 'text-blue-700'
                                          : cls.purpose === 'EXPENSE'
                                          ? 'text-amber-700'
                                          : cls.purpose === 'MIXED'
                                          ? 'text-indigo-700'
                                          : 'text-emerald-700'
                                      }`}
                                    >
                                      {cls.purpose === 'INVENTORY'
                                        ? 'Hàng hóa nhập kho chờ xuất bán'
                                        : cls.purpose === 'EXPENSE'
                                        ? 'Hóa đơn chi phí'
                                        : cls.purpose === 'MIXED'
                                        ? `Hỗn hợp (${cls.inventoryLineCount} kho · ${cls.expenseLineCount + cls.serviceLineCount} chi phí)`
                                        : 'Hóa đơn bán ra'}
                                    </span>
                                  )}
                                  <span aria-hidden="true" className="text-slate-300">
                                    ·
                                  </span>
                                  <span className="num font-semibold text-slate-900">
                                    {formatVND(inv.totalAmount)} đ
                                  </span>
                                  <span className="num text-[11px] text-slate-500">
                                    (VAT {formatVND(inv.totalTax)})
                                  </span>
                                  <span aria-hidden="true" className="text-slate-300">
                                    ·
                                  </span>
                                  {item.status === 'MATCHED' ? (
                                    <span className="font-medium text-emerald-700">Đã ghi sổ</span>
                                  ) : item.status === 'NOT_IN_WAREHOUSE' ? (
                                    <span className="font-medium text-blue-700">Chưa ghi sổ</span>
                                  ) : item.status === 'MISMATCH_AMOUNT' ? (
                                    <span className="font-medium text-amber-700">Lệch số liệu sổ</span>
                                  ) : (
                                    <span className="text-slate-400">Đã lọc bỏ</span>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                  {!inv.hasDetailLines && gdtToken && (
                                    <button
                                      type="button"
                                      disabled={busyAction}
                                      onClick={() => void handleSingleFetchDetail(inv)}
                                      className="px-2 py-1 text-[11px] font-medium text-blue-700 bg-white border border-blue-200 rounded hover:bg-blue-50 whitespace-nowrap"
                                    >
                                      Tải chi tiết dòng từ GDT
                                    </button>
                                  )}

                                  {!isCancelled && inv.type === 'PURCHASE' && (
                                    <>
                                      {cls.purpose !== 'INVENTORY' && (
                                        <button
                                          type="button"
                                          onClick={() => void handleSetWholeInvoiceClass(inv, 'INVENTORY')}
                                          className="px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-100 whitespace-nowrap"
                                        >
                                          Đổi cả HĐ → Nhập kho
                                        </button>
                                      )}
                                      {cls.purpose !== 'EXPENSE' && (
                                        <button
                                          type="button"
                                          onClick={() => void handleSetWholeInvoiceClass(inv, 'EXPENSE')}
                                          className="px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-100 whitespace-nowrap"
                                        >
                                          Đổi cả HĐ → Chi phí
                                        </button>
                                      )}
                                    </>
                                  )}

                                  {!isCancelled && item.status !== 'MATCHED' && inv.type === 'PURCHASE' && (
                                    cls.purpose === 'EXPENSE' ? (
                                      <button
                                        type="button"
                                        disabled={recordingExpenses || busyAction}
                                        onClick={() => void handleRecordExpenseInvoices([inv])}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-amber-900 bg-amber-100 border border-amber-300 rounded hover:bg-amber-200 whitespace-nowrap"
                                      >
                                        <ReceiptText className="w-3 h-3" />
                                        Ghi nhận chi phí
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        disabled={busyAction}
                                        onClick={() => handlePushSpecificToWarehouse([inv], 'PURCHASE')}
                                        title={
                                          cls.purpose === 'MIXED'
                                            ? 'Dòng Hàng nhập kho sẽ vào tồn kho, dòng Chi phí trên cùng hóa đơn sẽ tự động ghi nhận vào chi phí KQKD'
                                            : 'Đẩy hóa đơn sang bước nhập kho'
                                        }
                                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-white bg-blue-700 rounded hover:bg-blue-800 whitespace-nowrap"
                                      >
                                        {cls.purpose === 'MIXED' ? 'Nhập kho + Chi phí' : 'Đẩy nhập kho'}
                                        <ArrowRight className="w-3 h-3" />
                                      </button>
                                    )
                                  )}

                                  {!isCancelled && item.status !== 'MATCHED' && inv.type === 'SALE' && (
                                    <button
                                      type="button"
                                      disabled={busyAction}
                                      onClick={() => handlePushSpecificToWarehouse([inv], 'SALE')}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-emerald-800 bg-emerald-100 border border-emerald-300 rounded hover:bg-emerald-200 whitespace-nowrap"
                                    >
                                      Đẩy xuất bán
                                      <ArrowRight className="w-3 h-3" />
                                    </button>
                                  )}

                                  <button
                                    type="button"
                                    disabled={busyAction}
                                    onClick={() => void handleDownloadProviderPdfBatch([inv])}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-white rounded whitespace-nowrap disabled:opacity-40"
                                    title="Tải bản PDF thể hiện (NCC)"
                                  >
                                    <FileDown className="w-3.5 h-3.5" />
                                    PDF
                                  </button>

                                  {hasOrNeedsNotice04(inv) && (
                                    <button
                                      type="button"
                                      disabled={busyAction}
                                      onClick={() => void handleDownloadNotice04Batch([inv])}
                                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-amber-800 hover:bg-white rounded whitespace-nowrap disabled:opacity-40"
                                      title="Tải Mẫu 04/SS-HĐĐT Thông báo sai sót (XML + PDF)"
                                    >
                                      <FileWarning className="w-3.5 h-3.5" />
                                      04/SS
                                    </button>
                                  )}

                                  <button
                                    type="button"
                                    onClick={() => setViewingInvoiceId(inv.id)}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-blue-700 hover:bg-white rounded whitespace-nowrap"
                                    title="Xem bản thể hiện hóa đơn"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                    Xem
                                  </button>
                                </div>
                              </div>
                            </td>
                          </tr>

                          {/* Itemized Lines inside this Invoice (with individual line checkbox) */}
                          {cls.resolvedLines.map((rl, idx) => {
                            const lineChecked = selectedLineKeys.has(makeTaxLineKey(inv.id, idx));
                            return (
                              <tr
                                key={`${inv.id}_ln_${idx}`}
                                className={
                                  isCancelled
                                    ? 'bg-red-50/15 text-slate-400'
                                    : lineChecked
                                    ? 'bg-blue-50/45'
                                    : 'bg-white hover:bg-slate-50/60'
                                }
                              >
                                <td className="px-3.5 py-2 text-center whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1.5">
                                    <input
                                      type="checkbox"
                                      disabled={isCancelled}
                                      checked={lineChecked}
                                      aria-label={`Chọn dòng ${idx + 1} của hóa đơn ${inv.invoiceNo}`}
                                      onChange={() => toggleLineSelection(inv.id, idx)}
                                      className="rounded border-slate-300"
                                    />
                                    <span className="num text-slate-400 w-4 text-right">
                                      {rl.line.lineNo || idx + 1}
                                    </span>
                                  </div>
                                </td>
                                <td className="px-3 py-2">
                                  <div className="font-medium text-slate-900 leading-snug">{rl.line.itemName}</div>
                                  <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2">
                                    {rl.line.itemCode && <span className="num">Mã: {rl.line.itemCode}</span>}
                                    {rl.line.nature && rl.line.nature !== 'Hàng hóa, dịch vụ' && (
                                      <span>· {rl.line.nature}</span>
                                    )}
                                    {!inv.hasDetailLines && (
                                      <span className="text-amber-700">
                                        (Tóm tắt hóa đơn — chưa tải chi tiết dòng hàng)
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="px-3 py-2 text-slate-600 whitespace-nowrap">
                                  {rl.line.unit || '—'}
                                </td>
                                <td className="px-3 py-2 text-right num text-slate-700 whitespace-nowrap">
                                  {formatQty(rl.line.quantity)}
                                </td>
                                <td className="px-3 py-2 text-right num text-slate-700 whitespace-nowrap">
                                  {formatVND(rl.line.unitPrice)}
                                </td>
                                <td className="px-3 py-2 text-right num font-medium text-slate-900 whitespace-nowrap">
                                  {formatVND(rl.line.amount)}
                                </td>
                                <td className="px-3 py-2 text-right num text-slate-600 whitespace-nowrap">
                                  {formatVND(rl.line.taxAmount)}
                                </td>
                                <td className="px-3.5 py-2 whitespace-nowrap">
                                  <select
                                    aria-label={`Phân loại dòng ${idx + 1} hóa đơn ${inv.invoiceNo}`}
                                    disabled={isCancelled}
                                    value={rl.lineType}
                                    onChange={(e) =>
                                      void handleChangeTaxLineClass(inv, idx, e.target.value as LineType)
                                    }
                                    className={`w-full text-xs border rounded-md px-2 py-1 bg-white font-medium disabled:opacity-50 ${
                                      rl.lineType === 'INVENTORY'
                                        ? 'border-blue-300 text-blue-800'
                                        : rl.lineType === 'EXPENSE'
                                        ? 'border-amber-300 text-amber-800'
                                        : rl.lineType === 'SERVICE'
                                        ? 'border-indigo-300 text-indigo-800'
                                        : 'border-slate-200 text-slate-500'
                                    }`}
                                  >
                                    {inv.type === 'PURCHASE' ? (
                                      <>
                                        <option value="INVENTORY">Hàng nhập kho</option>
                                        <option value="EXPENSE">Chi phí hoạt động</option>
                                        <option value="SERVICE">Dịch vụ / CP khác</option>
                                        <option value="NOTE">Ghi chú / Bỏ qua</option>
                                      </>
                                    ) : (
                                      <>
                                        <option value="INVENTORY">Hàng xuất bán</option>
                                        <option value="SERVICE">Doanh thu dịch vụ</option>
                                        <option value="EXPENSE">Chiết khấu / Khác</option>
                                        <option value="NOTE">Ghi chú / Bỏ qua</option>
                                      </>
                                    )}
                                  </select>
                                </td>
                              </tr>
                            );
                          })}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Electronic Invoice Presentation Modal */}
      <InvoicePresentationModal
        invoice={viewingInvoice}
        onClose={() => setViewingInvoiceId(null)}
        onDownloadXml={(inv) => void handleSaveOrDownloadSingleXml(inv)}
        onDownloadPdf={(inv) => void handleDownloadProviderPdfBatch([inv])}
        onExportA4Pdf={(inv) => void handleExportSingleA4Pdf(inv)}
        onDownloadNotice04={(inv) => void handleDownloadNotice04Batch([inv])}
        onFetchDetailFromGdt={handleSingleFetchDetail}
        onFetchXmlFromGdt={handleSingleFetchXml}
        canUseGdtOnline={Boolean(gdtToken)}
        busy={busyAction}
      />

      {/* Proxy / Cloudflare Worker Config Modal */}
      {showProxyModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full max-h-[90vh] flex flex-col shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Cấu hình cổng trung chuyển Tổng cục Thuế (Proxy / Cloudflare Worker)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Dùng Proxy tích hợp khi chạy máy chủ cục bộ, hoặc tạo Cloudflare Worker cá nhân miễn phí khi chạy
                  trên GitHub Pages / trình duyệt.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowProxyModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setProxyDraft({ ...proxyDraft, mode: 'BUILTIN_PROXY' })}
                  className={`p-3.5 rounded-lg border text-left transition-colors ${
                    proxyDraft.mode === 'BUILTIN_PROXY'
                      ? 'border-blue-600 bg-blue-50/40'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="font-semibold text-slate-900">Proxy tích hợp (/api/gdt)</div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Chạy sẵn khi mở ứng dụng trên AI Studio hoặc máy chủ Node cục bộ.
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => setProxyDraft({ ...proxyDraft, mode: 'CUSTOM_PROXY' })}
                  className={`p-3.5 rounded-lg border text-left transition-colors ${
                    proxyDraft.mode === 'CUSTOM_PROXY'
                      ? 'border-blue-600 bg-blue-50/40'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="font-semibold text-slate-900">Cloudflare Worker / Proxy riêng</div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Bắt buộc khi chạy bản web tĩnh trên GitHub Pages (miễn phí 100.000 lượt/ngày, tạo mất ~2 phút).
                  </p>
                </button>
              </div>

              {proxyDraft.mode === 'CUSTOM_PROXY' && (
                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      URL Cloudflare Worker hoặc Proxy cục bộ
                    </label>
                    <input
                      type="url"
                      value={proxyDraft.customProxyUrl}
                      onChange={(e) => setProxyDraft({ ...proxyDraft, customProxyUrl: e.target.value })}
                      placeholder="https://gdt-proxy.ten-cua-ban.workers.dev"
                      className="w-full text-xs num border border-slate-300 rounded-md px-3 py-2"
                    />
                    <p className="text-[11px] text-slate-500 mt-1">
                      Chỉ dán địa chỉ gốc dạng <span className="num text-slate-700">https://ten-worker.ten-ban.workers.dev</span> (không cần thêm <span className="num">/api/gdt</span>).
                    </p>
                  </div>

                  {/* Step-by-step Cloudflare Worker Creation Guide */}
                  <div className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50/50">
                    <div className="px-4 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-semibold text-slate-900">
                        <BookOpen className="w-4 h-4 text-blue-600 shrink-0" />
                        Hướng dẫn chi tiết tạo Cloudflare Worker miễn phí (4 bước · mất ~2 phút)
                      </div>
                      <a
                        href="https://dash.cloudflare.com/sign-up"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:underline whitespace-nowrap"
                      >
                        Mở Cloudflare Dashboard
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>

                    <ol className="p-4 space-y-3 text-slate-700 leading-relaxed">
                      <li className="flex gap-2.5">
                        <span className="num font-bold text-blue-700 shrink-0 w-5">1.</span>
                        <div>
                          <div className="font-semibold text-slate-900">
                            Đăng ký / Đăng nhập tài khoản Cloudflare miễn phí
                          </div>
                          <p className="text-[11px] text-slate-600 mt-0.5">
                            Vào <span className="num font-medium text-slate-800">dash.cloudflare.com</span> và tạo tài
                            khoản bằng email (gói Free hoàn toàn miễn phí 100.000 lượt gọi/ngày, không cần thẻ ngân
                            hàng). Mở hộp thư để xác nhận email nếu Cloudflare yêu cầu.
                          </p>
                        </div>
                      </li>

                      <li className="flex gap-2.5">
                        <span className="num font-bold text-blue-700 shrink-0 w-5">2.</span>
                        <div>
                          <div className="font-semibold text-slate-900">Tạo Worker mới</div>
                          <p className="text-[11px] text-slate-600 mt-0.5">
                            Ở thanh menu bên trái của Cloudflare, chọn{' '}
                            <strong className="text-slate-800">Compute (Workers)</strong> →{' '}
                            <strong className="text-slate-800">Workers &amp; Pages</strong> → bấm nút{' '}
                            <strong className="text-slate-800">Create</strong> → chọn{' '}
                            <strong className="text-slate-800">Create Worker</strong> (hoặc{' '}
                            <strong className="text-slate-800">Start with Hello World!</strong>). Đặt tên dễ nhớ (ví
                            dụ: <span className="num font-medium text-slate-800">gdt-proxy-dn</span>) rồi bấm{' '}
                            <strong className="text-slate-800">Deploy</strong>.
                          </p>
                        </div>
                      </li>

                      <li className="flex gap-2.5">
                        <span className="num font-bold text-blue-700 shrink-0 w-5">3.</span>
                        <div>
                          <div className="font-semibold text-slate-900">
                            Dán mã nguồn Worker v5 vào Cloudflare và nhấn Deploy
                          </div>
                          <p className="text-[11px] text-slate-600 mt-0.5">
                            Ngay sau khi tạo xong, bấm nút <strong className="text-slate-800">Edit code</strong> ở góc
                            trên bên phải. Trong khung mã <span className="num font-medium text-slate-800">worker.js</span>,
                            nhấn <span className="num font-medium text-slate-800">Ctrl + A</span> rồi xóa sạch đoạn code
                            mẫu mặc định. Bấm nút <strong className="text-blue-700">Sao chép mã</strong> ngay khung đen
                            bên dưới → dán vào Cloudflare (<span className="num font-medium text-slate-800">Ctrl + V</span>) →
                            bấm nút <strong className="text-slate-800">Deploy</strong> (góc trên bên phải) để lưu.
                          </p>
                        </div>
                      </li>

                      <li className="flex gap-2.5">
                        <span className="num font-bold text-blue-700 shrink-0 w-5">4.</span>
                        <div>
                          <div className="font-semibold text-slate-900">
                            Lấy đường link Worker &amp; dán vào phần mềm
                          </div>
                          <p className="text-[11px] text-slate-600 mt-0.5">
                            Bấm mũi tên quay lại trang chi tiết Worker, sao chép đường link dạng{' '}
                            <span className="num font-medium text-slate-800">
                              https://gdt-proxy-dn.&lt;subdomain&gt;.workers.dev
                            </span>
                            . Mẹo kiểm tra nhanh: mở link đó trên tab trình duyệt mới, nếu hiện dòng{' '}
                            <span className="num text-emerald-700 font-medium">
                              {"{\"ok\":true,\"workerVersion\":5,...}"}
                            </span>{' '}
                            là Worker đã chạy chuẩn (hỗ trợ đầy đủ GDT, Mẫu 04/SS &amp; tải PDF NCC). Dán link vào ô{' '}
                            <strong>URL Cloudflare Worker</strong> ở trên → bấm <strong>Kiểm tra kết nối</strong> →{' '}
                            <strong>Lưu cấu hình</strong>.
                          </p>
                        </div>
                      </li>
                    </ol>

                    <div className="px-4 py-2.5 bg-white border-t border-slate-200 text-[11px] text-slate-600 space-y-1">
                      <div>
                        <strong className="text-slate-800">Cập nhật Worker cũ:</strong> Nếu phần mềm báo phiên bản cũ
                        hoặc cần bổ sung tính năng tải Mẫu 04/SS và PDF nhà cung cấp, hãy mở Worker trên Cloudflare →{' '}
                        <strong>Edit code</strong> → xóa toàn bộ mã cũ → dán lại mã v5 bên dưới → bấm{' '}
                        <strong>Deploy</strong>.
                      </div>
                      <div>
                        <strong className="text-slate-800">Bảo mật:</strong> Worker thuộc tài khoản Cloudflare riêng của
                        bạn, chỉ chuyển tiếp dữ liệu giữa trình duyệt và{' '}
                        <span className="num">hoadondientu.gdt.gov.vn</span> cùng danh sách nhà cung cấp HĐĐT hợp lệ,
                        hoàn toàn không lưu mật khẩu hay hóa đơn.
                      </div>
                    </div>
                  </div>

                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800">
                        Mã nguồn Cloudflare Worker v5 (GDT + Mẫu 04/SS-HĐĐT + tải PDF nhà cung cấp)
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyWorkerScript()}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-blue-700 bg-white border border-blue-200 rounded hover:bg-blue-50 shrink-0"
                      >
                        {copiedWorker ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        {copiedWorker ? 'Đã chép' : 'Sao chép mã'}
                      </button>
                    </div>
                    <pre className="p-3 bg-slate-900 text-slate-100 text-[11px] font-mono overflow-x-auto max-h-52 leading-relaxed">
                      {CLOUDFLARE_WORKER_SCRIPT}
                    </pre>
                  </div>
                </div>
              )}

              {proxyStatus.checked && (
                <div
                  className={`p-3 rounded-md border text-xs ${
                    proxyStatus.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}
                >
                  {proxyStatus.message}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={testingProxy}
                onClick={() => void handleTestProxy()}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                {testingProxy ? 'Đang kiểm tra...' : 'Kiểm tra kết nối'}
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowProxyModal(false)}
                  className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                >
                  Đóng
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveProxyConfig()}
                  className="px-4 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800"
                >
                  Lưu cấu hình
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Batch Vietnamese A4 PDF (Valid Digital Signature) Export Modal */}
      {showBatchA4PdfModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-xl w-full shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Xuất bản PDF A4 chuẩn tiếng Việt có chữ ký số hàng loạt
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Xuất trực tiếp tại máy tính với đầy đủ dấu tiếng Việt, khung chữ ký số hợp lệ và số tiền viết bằng chữ.
                </p>
              </div>
              <button
                type="button"
                disabled={a4Exporting}
                onClick={() => setShowBatchA4PdfModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-40"
                aria-label="Đóng"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              {/* Target scope summary */}
              <div className="p-3 rounded-lg border border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                <div className="text-slate-700">
                  Phạm vi xuất:{' '}
                  <strong className="num text-slate-900">{batchA4CandidateInvoices.length}</strong> hóa đơn{' '}
                  <span className="text-slate-500">
                    ({selectedIds.size > 0 ? 'theo các dòng đã tích chọn' : 'toàn bộ danh sách đang lọc'})
                  </span>
                </div>
                <div className="text-[11px] text-slate-600 num">
                  Mua vào: {batchA4CandidateInvoices.filter((r) => r.type === 'PURCHASE').length} · Bán ra:{' '}
                  {batchA4CandidateInvoices.filter((r) => r.type === 'SALE').length}
                </div>
              </div>

              {/* Output Mode Selection */}
              <div className="space-y-2">
                <div className="font-semibold text-slate-800">Hình thức xuất tệp PDF A4</div>
                <div className="grid grid-cols-1 gap-2">
                  {(
                    [
                      {
                        id: 'SEPARATE',
                        title: 'Tách từng file PDF riêng cho mỗi hóa đơn',
                        desc: backupFolderName
                          ? `Tự lưu thẳng vào ${backupFolderName}/${sanitizeCompanyFolderName(
                              dataset.company.mst,
                              dataset.company.name
                            )}/PDF_MuaVao & PDF_BanRa theo cú pháp Ngày_KýHiệu_SốHĐ_MST.pdf`
                          : 'Đóng gói sẵn thành 1 tệp .zip phân loại rõ 2 thư mục PDF_MuaVao & PDF_BanRa theo cú pháp Ngày_KýHiệu_SốHĐ_MST.pdf',
                      },
                      {
                        id: 'MERGED',
                        title: 'Gộp thành 1 file PDF nhiều trang (Tiện in hàng loạt)',
                        desc: 'Mỗi hóa đơn bắt đầu sạch sẽ ở một trang A4 mới — mở lên nhấn In (Ctrl+P) một lần cho toàn bộ danh sách.',
                      },
                      {
                        id: 'BOTH',
                        title: 'Xuất cả 2 (Từng file riêng để lưu trữ + 1 file gộp để in)',
                        desc: 'Vừa lưu đầy đủ từng hóa đơn theo mã số thuế đối tác, vừa có sẵn bản gộp in nhanh.',
                      },
                    ] as const
                  ).map((mode) => (
                    <label
                      key={mode.id}
                      className={`p-3 rounded-lg border cursor-pointer flex items-start gap-2.5 transition-colors ${
                        a4ExportMode === mode.id
                          ? 'border-indigo-500 bg-indigo-50/40'
                          : 'border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <input
                        type="radio"
                        name="a4ExportMode"
                        disabled={a4Exporting}
                        checked={a4ExportMode === mode.id}
                        onChange={() => setA4ExportMode(mode.id)}
                        className="mt-0.5"
                      />
                      <div className="space-y-0.5">
                        <div className="font-semibold text-slate-900">{mode.title}</div>
                        <div className="text-[11px] text-slate-500 leading-relaxed">{mode.desc}</div>
                      </div>
                    </label>
                  ))}
                </div>
              </div>

              {/* Content & Verification Options */}
              <div className="space-y-2 pt-1">
                <div className="font-semibold text-slate-800">Tùy chọn hiển thị trên bản PDF A4</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-slate-700">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={a4Exporting}
                      checked={a4ShowSignature}
                      onChange={(e) => setA4ShowSignature(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    Hình ảnh chữ ký số hợp lệ (Signature Valid)
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={a4Exporting}
                      checked={a4ShowCqtStamp}
                      onChange={(e) => setA4ShowCqtStamp(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    Dấu xác nhận Cơ quan thuế cấp mã
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={a4Exporting}
                      checked={a4ShowAmountInWords}
                      onChange={(e) => setA4ShowAmountInWords(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    Số tiền viết bằng chữ tiếng Việt
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={a4Exporting}
                      checked={a4SkipCancelled}
                      onChange={(e) => setA4SkipCancelled(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    Bỏ qua hóa đơn đã bị hủy
                  </label>
                </div>

                {gdtToken && batchA4CandidateInvoices.some((r) => !r.hasDetailLines) && (
                  <label className="inline-flex items-center gap-2 cursor-pointer text-blue-800 pt-1">
                    <input
                      type="checkbox"
                      disabled={a4Exporting}
                      checked={a4FetchMissingDetails}
                      onChange={(e) => setA4FetchMissingDetails(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    Tự tải bổ sung chi tiết dòng hàng từ GDT trước khi xuất (
                    <span className="num font-semibold">
                      {batchA4CandidateInvoices.filter((r) => !r.hasDetailLines).length}
                    </span>{' '}
                    HĐ chưa có chi tiết)
                  </label>
                )}
              </div>

              {/* Live export progress bar */}
              {a4Exporting && a4Progress && (
                <div className="p-3 rounded-lg border border-indigo-200 bg-indigo-50/50 space-y-2">
                  <div className="flex items-center justify-between text-indigo-950 font-medium gap-2">
                    <span className="truncate">{a4Progress.label}</span>
                    <span className="num shrink-0">
                      {a4Progress.current}/{a4Progress.total}
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-indigo-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-indigo-600 transition-all duration-150"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.max(4, Math.round((a4Progress.current / Math.max(1, a4Progress.total)) * 100))
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              {a4Exporting ? (
                <button
                  type="button"
                  onClick={() => a4AbortRef.current?.abort()}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100"
                >
                  <Square className="w-3.5 h-3.5" />
                  Dừng xuất
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setShowBatchA4PdfModal(false)}
                    className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                  >
                    Đóng
                  </button>
                  <button
                    type="button"
                    disabled={batchA4CandidateInvoices.length === 0}
                    onClick={() => void handleRunBatchA4PdfExport()}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium text-white bg-indigo-700 rounded-md hover:bg-indigo-800 disabled:opacity-40"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    Xuất PDF A4 ({batchA4CandidateInvoices.length} HĐ)
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Confirm Clear All Modal */}
      {confirmClearAll && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">Xóa toàn bộ danh sách hóa đơn thuế đã tải?</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Thao tác này chỉ xóa bảng tạm hóa đơn tải từ Tổng cục Thuế / XML. Các hóa đơn đã ghi vào sổ kho sẽ
              không bị ảnh hưởng.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmClearAll(false)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={async () => {
                  setConfirmClearAll(false);
                  setSelectedIds(new Set());
                  await clearTaxInvoices();
                }}
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-red-600 rounded-md hover:bg-red-700"
              >
                Xóa danh sách
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
