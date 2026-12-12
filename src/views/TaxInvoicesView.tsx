import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  FileSpreadsheet,
  FolderArchive,
  KeyRound,
  Landmark,
  Lock,
  LogOut,
  RefreshCw,
  Save,
  Search,
  Settings2,
  ShieldCheck,
  Square,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { InvoicePresentationModal } from '../components/InvoicePresentationModal';
import {
  buildImportPreviewFromTaxInvoices,
  downloadSingleInvoiceXml,
  downloadTaxInvoicesXmlZip,
  exportTaxInvoicesToBangkeExcel,
  parseTaxInvoiceFiles,
  reconcileTaxInvoicesWithLedger,
} from '../engines/taxInvoiceEngine';
import {
  GdtProxyConfig,
  InvoiceType,
  TaxInvoiceGdtStatus,
  TaxInvoiceRecord,
  TaxReconcileStatus,
} from '../types/inventory';
import { add, D, formatVND, toStr } from '../utils/decimal';
import {
  authenticateGdt,
  checkGdtProxyHealth,
  CLOUDFLARE_WORKER_SCRIPT,
  fetchGdtCaptcha,
  fetchGdtInvoiceDetail,
  fetchGdtInvoicesRange,
  fetchGdtInvoiceXml,
  GdtCaptchaResponse,
  GdtFetchProgress,
  getGdtStatusLabel,
  splitDateRangeIntoChunks,
  validateCustomProxyUrl,
} from '../utils/gdtClient';
import { formatDisplayDate, getMonthDateRange, getQuarterDateRange, todayIso } from '../utils/normalize';

type SourceTab = 'GDT_ONLINE' | 'XML_OFFLINE';
type FetchScope = 'PURCHASE' | 'SALE' | 'BOTH';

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
    notify,
  } = useApp();

  // Source tabs & proxy setup modal
  const [sourceTab, setSourceTab] = useState<SourceTab>('GDT_ONLINE');
  const [showProxyModal, setShowProxyModal] = useState(false);
  const [proxyDraft, setProxyDraft] = useState<GdtProxyConfig>(gdtProxyConfig);
  const [proxyStatus, setProxyStatus] = useState<{ checked: boolean; ok: boolean; message: string }>({
    checked: false,
    ok: false,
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
  const [loggingIn, setLoggingIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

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

  // Online fetch filters
  const defaultRange = useMemo(() => {
    const today = todayIso();
    return getMonthDateRange(today.slice(0, 7));
  }, []);
  const [fetchScope, setFetchScope] = useState<FetchScope>('BOTH');
  const [fromDate, setFromDate] = useState<string>(defaultRange.from);
  const [toDate, setToDate] = useState<string>(defaultRange.to);
  const [includeDetails, setIncludeDetails] = useState<boolean>(true);
  const [includeSco, setIncludeSco] = useState<boolean>(true);
  const [fetching, setFetching] = useState<boolean>(false);
  const [progress, setProgress] = useState<GdtFetchProgress | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Offline XML/ZIP upload state
  const xmlInputRef = useRef<HTMLInputElement | null>(null);
  const [xmlTypeMode, setXmlTypeMode] = useState<InvoiceType | 'AUTO'>('AUTO');
  const [parsingXml, setParsingXml] = useState(false);
  const [xmlErrors, setXmlErrors] = useState<{ fileName: string; message: string }[]>([]);

  // Table filters & selection
  const [typeFilter, setTypeFilter] = useState<'ALL' | InvoiceType>('ALL');
  const [reconcileFilter, setReconcileFilter] = useState<'ALL' | TaxReconcileStatus>('ALL');
  const [gdtStatusFilter, setGdtStatusFilter] = useState<'ALL' | 'VALID' | 'WARNING' | 'CANCELLED'>('ALL');
  const [showCancelledRows, setShowCancelledRows] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Presentation modal & single-item actions
  const [viewingInvoiceId, setViewingInvoiceId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<boolean>(false);
  const [confirmClearAll, setConfirmClearAll] = useState<boolean>(false);

  const savedGdtAccount = dataset?.company.gdtSavedAccount;
  const activeCompanyId = dataset?.company.id;
  const activeCompanyMst = dataset?.company.mst ?? '';

  // Reset active GDT session only when switching to a different company
  useEffect(() => {
    abortControllerRef.current?.abort();
    setGdtToken('');
    setLoggedInMst('');
    setCaptcha(null);
    setCaptchaInput('');
    setAuthError(null);
    setUnlockPin('');
    setUnlockError(null);
    setBackupPin('');
    setEditingSavedCred(false);
    setConfirmRemoveSavedCred(false);
  }, [activeCompanyId]);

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
      setProxyStatus({ checked: true, ok: res.ok, message: res.message });
    };
    void run();
    return () => {
      active = false;
    };
  }, [gdtProxyConfig]);

  const taxInvoices = useMemo(() => dataset?.taxInvoices ?? [], [dataset?.taxInvoices]);

  const reconciledItems = useMemo(() => {
    if (!dataset) return [];
    return reconcileTaxInvoicesWithLedger(taxInvoices, dataset);
  }, [dataset, taxInvoices]);

  const viewingInvoice = useMemo(
    () => taxInvoices.find((t) => t.id === viewingInvoiceId) ?? null,
    [taxInvoices, viewingInvoiceId]
  );

  // Planned 31-day chunks preview
  const plannedChunks = useMemo(() => splitDateRangeIntoChunks(fromDate, toDate, 31), [fromDate, toDate]);

  // Summary metrics (using exact Decimal math)
  const summary = useMemo(() => {
    let validCount = 0;
    let cancelledCount = 0;
    let warningCount = 0;
    let purchaseAmount = D(0);
    let saleAmount = D(0);
    let totalTax = D(0);
    let notInWarehouseCount = 0;
    let matchedCount = 0;
    let mismatchCount = 0;
    let cancelledInWarehouseCount = 0;

    for (const item of reconciledItems) {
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

      if (inv.type === 'PURCHASE') purchaseAmount = add(purchaseAmount, inv.totalAmount);
      else saleAmount = add(saleAmount, inv.totalAmount);
      totalTax = add(totalTax, inv.totalTax);

      if (item.status === 'MATCHED') matchedCount++;
      else if (item.status === 'NOT_IN_WAREHOUSE') notInWarehouseCount++;
      else if (item.status === 'MISMATCH_AMOUNT') mismatchCount++;
    }

    return {
      validCount,
      cancelledCount,
      warningCount,
      purchaseAmount: toStr(purchaseAmount),
      saleAmount: toStr(saleAmount),
      totalAmount: toStr(add(purchaseAmount, saleAmount)),
      totalTax: toStr(totalTax),
      notInWarehouseCount,
      matchedCount,
      mismatchCount,
      cancelledInWarehouseCount,
    };
  }, [reconciledItems]);

  // Filtered table items
  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return reconciledItems.filter((item) => {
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
        const hay = `${inv.partnerMst} ${inv.partnerName} ${inv.serialNo} ${inv.invoiceNo} ${inv.gdtNote ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }, [reconciledItems, typeFilter, reconcileFilter, gdtStatusFilter, showCancelledRows, searchQuery]);

  if (!dataset) return null;

  // Quick period helpers
  const applyPeriodPreset = (preset: 'THIS_MONTH' | 'LAST_MONTH' | 'THIS_QUARTER' | 'LAST_QUARTER' | 'THIS_YEAR') => {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth() + 1;
    if (preset === 'THIS_MONTH') {
      const r = getMonthDateRange(`${y}-${String(m).padStart(2, '0')}`);
      setFromDate(r.from);
      setToDate(r.to);
    } else if (preset === 'LAST_MONTH') {
      const prev = new Date(y, m - 2, 1);
      const r = getMonthDateRange(`${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`);
      setFromDate(r.from);
      setToDate(r.to);
    } else if (preset === 'THIS_QUARTER') {
      const q = Math.ceil(m / 3);
      const r = getQuarterDateRange(y, q);
      setFromDate(r.from);
      setToDate(r.to);
    } else if (preset === 'LAST_QUARTER') {
      const curQ = Math.ceil(m / 3);
      const prevQ = curQ === 1 ? 4 : curQ - 1;
      const prevY = curQ === 1 ? y - 1 : y;
      const r = getQuarterDateRange(prevY, prevQ);
      setFromDate(r.from);
      setToDate(r.to);
    } else {
      setFromDate(`${y}-01-01`);
      setToDate(`${y}-12-31`);
    }
  };

  // GDT Captcha & Login handlers
  const handleLoadCaptcha = async () => {
    setLoadingCaptcha(true);
    setAuthError(null);
    try {
      const res = await fetchGdtCaptcha(gdtProxyConfig);
      setCaptcha(res);
      setCaptchaInput('');
    } catch (err) {
      setAuthError((err as Error).message);
    } finally {
      setLoadingCaptcha(false);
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

  const handleLoginGdt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!captcha) {
      setAuthError('Vui lòng nhấn "Lấy Captcha" trước khi đăng nhập.');
      return;
    }
    if (!username.trim() || !password || !captchaInput.trim()) {
      setAuthError('Vui lòng nhập đầy đủ Mã số thuế, Mật khẩu và Mã Captcha.');
      return;
    }
    const shouldPersistCred = (credStatus === 'NONE' || editingSavedCred) && saveCredentials;
    if (shouldPersistCred && backupPin.trim().length < 4) {
      setAuthError(
        'Vui lòng nhập Mã PIN bảo vệ bản sao lưu (tối thiểu 4 ký tự) hoặc bỏ chọn "Lưu mật khẩu tài khoản Thuế" để chỉ đăng nhập 1 lần.'
      );
      return;
    }

    setLoggingIn(true);
    setAuthError(null);
    try {
      const cleanUser = username.trim();
      const { token } = await authenticateGdt(gdtProxyConfig, {
        username: cleanUser,
        password,
        ckey: captcha.key,
        cvalue: captchaInput.trim(),
      });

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

      setGdtToken(token);
      setLoggedInMst(cleanUser);
      setCaptcha(null);
      setCaptchaInput('');
      notify(
        shouldPersistCred
          ? `Đã đăng nhập cổng Thuế (${cleanUser}) và lưu tài khoản đã mã hóa để sử dụng lâu dài.`
          : `Đã đăng nhập thành công cổng hoadondientu.gdt.gov.vn (${cleanUser}).`
      );
    } catch (err) {
      setAuthError((err as Error).message);
      // Automatically refresh captcha after failed login
      void handleLoadCaptcha();
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogoutGdt = async () => {
    abortControllerRef.current?.abort();
    setGdtToken('');
    setLoggedInMst('');
    setCaptcha(null);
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

  // Fetch invoices from GDT (auto-splits > 31 days)
  const handleFetchFromGdt = async () => {
    if (!gdtToken) {
      notify('Vui lòng đăng nhập tài khoản Tổng cục Thuế trước.', 'error');
      return;
    }
    if (plannedChunks.length === 0) {
      notify('Khoảng ngày không hợp lệ (Từ ngày phải nhỏ hơn hoặc bằng Đến ngày).', 'error');
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setFetching(true);
    setProgress(null);

    const typesToFetch: InvoiceType[] =
      fetchScope === 'BOTH' ? ['PURCHASE', 'SALE'] : [fetchScope];

    const allFetched: TaxInvoiceRecord[] = [];
    let aborted = false;

    try {
      for (const invType of typesToFetch) {
        if (controller.signal.aborted) {
          aborted = true;
          break;
        }
        const res = await fetchGdtInvoicesRange({
          config: gdtProxyConfig,
          token: gdtToken,
          companyId: dataset.company.id,
          type: invType,
          fromDate,
          toDate,
          includeDetails,
          includeSco,
          signal: controller.signal,
          onProgress: (p) => setProgress(p),
        });
        allFetched.push(...res.records);
        if (res.aborted) aborted = true;
      }

      if (allFetched.length > 0) {
        await upsertTaxInvoices(allFetched, true);
        const cancelledInBatch = allFetched.filter((r) => r.gdtStatus === 'CANCELLED').length;
        notify(
          `${aborted ? 'Đã dừng sớm — lưu tạm ' : 'Đã tải thành công '}${allFetched.length} hóa đơn từ Tổng cục Thuế` +
            (cancelledInBatch > 0 ? ` (phát hiện ${cancelledInBatch} hóa đơn đã hủy được đánh dấu lọc bỏ).` : '.')
        );
      } else {
        notify('Không tìm thấy hóa đơn nào trong khoảng thời gian đã chọn.', 'info');
      }
    } catch (err) {
      const msg = (err as Error).message;
      if (msg.includes('hết hạn')) {
        setGdtToken('');
        setLoggedInMst('');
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
      setProxyStatus({ checked: true, ok: res.ok, message: res.message });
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

  // Batch Action 1: Export Bangke Excel (.xlsx)
  const handleExportExcel = (forcedType?: InvoiceType) => {
    const targets = getTargetRecords(true);
    if (targets.length === 0) {
      notify('Không có hóa đơn hợp lệ nào để xuất Excel.', 'error');
      return;
    }

    const purchaseTargets = targets.filter((t) => t.type === 'PURCHASE');
    const saleTargets = targets.filter((t) => t.type === 'SALE');

    if (forcedType === 'PURCHASE' || (purchaseTargets.length > 0 && saleTargets.length === 0)) {
      exportTaxInvoicesToBangkeExcel(purchaseTargets, 'PURCHASE', `BangKe_GDT_${dataset.company.mst || 'DN'}`);
      notify(`Đã xuất bảng kê Mua vào (${purchaseTargets.length} hóa đơn — sheet TongHop & Bangke).`);
      return;
    }
    if (forcedType === 'SALE' || (saleTargets.length > 0 && purchaseTargets.length === 0)) {
      exportTaxInvoicesToBangkeExcel(saleTargets, 'SALE', `BangKe_GDT_${dataset.company.mst || 'DN'}`);
      notify(`Đã xuất bảng kê Bán ra (${saleTargets.length} hóa đơn — sheet TongHop & Bangke).`);
      return;
    }

    // Both types present: export 2 clean files (Mua vào + Bán ra)
    exportTaxInvoicesToBangkeExcel(purchaseTargets, 'PURCHASE', `BangKe_GDT_${dataset.company.mst || 'DN'}`);
    exportTaxInvoicesToBangkeExcel(saleTargets, 'SALE', `BangKe_GDT_${dataset.company.mst || 'DN'}`);
    notify(`Đã xuất 2 file Excel chuẩn Bangke: Mua vào (${purchaseTargets.length} HĐ) và Bán ra (${saleTargets.length} HĐ).`);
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

  // Batch Action 4: Download XMLs as ZIP (fetching missing ones from GDT if logged in)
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

      for (const inv of targets) {
        if (inv.rawXml) {
          prepared.push(inv);
        } else if (gdtToken) {
          try {
            const xml = await fetchGdtInvoiceXml(gdtProxyConfig, gdtToken, inv);
            const enriched: TaxInvoiceRecord = { ...inv, rawXml: xml };
            prepared.push(enriched);
            fetchedToSave.push(enriched);
          } catch {
            // Skip failed single XML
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

      const count = await downloadTaxInvoicesXmlZip(prepared);
      notify(`Đã tải gói ${count} file XML gốc (.zip).`);
    } finally {
      setBusyAction(false);
    }
  };

  // Single invoice fetch detail / fetch XML inside presentation modal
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

  const handleSingleFetchXml = async (inv: TaxInvoiceRecord) => {
    if (!gdtToken) return;
    setBusyAction(true);
    try {
      const xml = await fetchGdtInvoiceXml(gdtProxyConfig, gdtToken, inv);
      const updated: TaxInvoiceRecord = { ...inv, rawXml: xml };
      await upsertTaxInvoices([updated], true);
      downloadSingleInvoiceXml(updated);
      notify(`Đã tải và lưu XML gốc cho HĐ ${inv.serialNo}-${inv.invoiceNo}.`);
    } catch (err) {
      notify((err as Error).message, 'error');
    } finally {
      setBusyAction(false);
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

          <div className="flex items-center gap-2.5 shrink-0">
            <span className="text-xs text-slate-500 hidden md:inline">
              Trung chuyển:{' '}
              <span className="font-medium text-slate-800">
                {gdtProxyConfig.mode === 'CUSTOM_PROXY' ? 'Worker / Proxy riêng' : 'Proxy tích hợp'}
              </span>
            </span>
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
            {/* Proxy guidance banner if unavailable (e.g., static GitHub Pages without Worker configured yet) */}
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
                    Cài link Worker (2 phút)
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
                    <h2 className="text-sm font-semibold text-slate-900">
                      Đăng nhập tài khoản Hóa đơn điện tử Tổng cục Thuế
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Hỗ trợ lưu mật khẩu mã hóa (<span className="num">AES-256</span>) trên máy và tự động đính kèm vào
                      file sao lưu để truy cập lâu dài hoặc chuyển máy mới.
                    </p>
                  </div>
                  {savedGdtAccount && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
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
                      {!confirmRemoveSavedCred ? (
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
                      )}
                    </div>
                  )}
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

                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                  <div className="md:col-span-3">
                    <label className="block text-xs font-medium text-slate-700 mb-1">Mã số thuế (tài khoản)</label>
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="VD: 0312345678"
                      className="w-full text-xs num border border-slate-300 rounded-md px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                  </div>
                  <div className="md:col-span-3">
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
                        className="w-full text-xs border border-slate-300 rounded-md pl-3 pr-8 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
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
                  <div className="md:col-span-4">
                    <label className="block text-xs font-medium text-slate-700 mb-1">Mã Captcha từ Tổng cục Thuế</label>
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
                          disabled={loadingCaptcha}
                          onClick={() => void handleLoadCaptcha()}
                          className="h-9 px-3 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 whitespace-nowrap shrink-0"
                        >
                          {loadingCaptcha ? 'Đang tải...' : 'Lấy Captcha'}
                        </button>
                      )}
                      {captcha && (
                        <button
                          type="button"
                          disabled={loadingCaptcha}
                          onClick={() => void handleLoadCaptcha()}
                          title="Đổi mã Captcha khác"
                          className="h-9 px-2 text-slate-600 bg-white border border-slate-300 rounded-md hover:bg-slate-50 shrink-0"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${loadingCaptcha ? 'animate-spin' : ''}`} />
                        </button>
                      )}
                      <input
                        type="text"
                        value={captchaInput}
                        onChange={(e) => setCaptchaInput(e.target.value)}
                        placeholder="Nhập mã..."
                        className="w-full min-w-[90px] text-xs num uppercase border border-slate-300 rounded-md px-2.5 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                      />
                    </div>
                  </div>
                  <div className="md:col-span-2">
                    <button
                      type="submit"
                      disabled={loggingIn || !captcha}
                      className="w-full h-9 inline-flex items-center justify-center gap-1.5 px-4 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      {loggingIn ? 'Đang xác thực...' : 'Đăng nhập'}
                    </button>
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

                {authError && (
                  <div className="p-3 rounded-md border border-red-200 bg-red-50 text-xs text-red-700 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{authError}</span>
                  </div>
                )}
              </form>
            ) : (
              /* Authenticated GDT Fetch Controls */
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
                  <div className="flex items-center gap-2 text-xs">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="font-semibold text-slate-900">
                      Đã kết nối cổng Thuế · MST <span className="num">{loggedInMst}</span>
                    </span>
                    <span className="text-slate-400" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-slate-500">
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

                {/* Quick date period presets */}
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-slate-500 font-medium">Chọn nhanh kỳ:</span>
                  {[
                    { id: 'THIS_MONTH', label: 'Tháng này' },
                    { id: 'LAST_MONTH', label: 'Tháng trước' },
                    { id: 'THIS_QUARTER', label: 'Quý này' },
                    { id: 'LAST_QUARTER', label: 'Quý trước' },
                    { id: 'THIS_YEAR', label: 'Cả năm nay' },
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
                      className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 rounded hover:bg-slate-200 transition-colors"
                    >
                      {p.label}
                    </button>
                  ))}
                  {plannedChunks.length > 1 && (
                    <span className="text-blue-700 font-medium ml-auto">
                      Tự động tách thành <span className="num">{plannedChunks.length}</span> đợt (≤ 31 ngày/đợt)
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                  <div className="md:col-span-3">
                    <label className="block text-xs font-medium text-slate-700 mb-1">Loại hóa đơn tải về</label>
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
                      onChange={(e) => setFromDate(e.target.value)}
                      className="w-full text-xs num border border-slate-300 rounded-md px-2.5 py-2"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className="block text-xs font-medium text-slate-700 mb-1">Đến ngày</label>
                    <input
                      type="date"
                      value={toDate}
                      disabled={fetching}
                      onChange={(e) => setToDate(e.target.value)}
                      className="w-full text-xs num border border-slate-300 rounded-md px-2.5 py-2"
                    />
                  </div>
                  <div className="md:col-span-3 flex items-center gap-2">
                    {!fetching ? (
                      <button
                        type="button"
                        onClick={() => void handleFetchFromGdt()}
                        className="w-full h-9 inline-flex items-center justify-center gap-1.5 px-4 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Tải hóa đơn từ Thuế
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

                <div className="flex flex-wrap items-center gap-5 text-xs text-slate-600">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeDetails}
                      disabled={fetching}
                      onChange={(e) => setIncludeDetails(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    Tự động tải chi tiết từng dòng hàng hóa (cần thiết để xuất Bangke &amp; đẩy kho)
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeSco}
                      disabled={fetching}
                      onChange={(e) => setIncludeSco(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    Bao gồm hóa đơn khởi tạo từ máy tính tiền (POS)
                  </label>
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
            )}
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

      {/* 4-Column Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Hóa đơn hợp lệ (trên Thuế / XML)</div>
          <div className="mt-2 text-2xl font-semibold text-slate-900 num">{summary.validCount}</div>
          <div className="mt-2 text-xs text-slate-500 flex items-center gap-1.5 flex-wrap">
            <span>Thay thế / ĐC:</span>
            <span className="num font-medium text-amber-700">{summary.warningCount}</span>
            <span aria-hidden="true">·</span>
            <span>Đã hủy lọc bỏ:</span>
            <span className="num font-medium text-red-600">{summary.cancelledCount}</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Tiền hàng chưa thuế (Hợp lệ)</div>
          <div className="mt-2 text-2xl font-semibold text-slate-900 num">
            {formatVND(summary.totalAmount)}
            <span className="text-xs font-normal text-slate-400 ml-1">đ</span>
          </div>
          <div className="mt-2 text-xs text-slate-500 flex items-center gap-1.5 flex-wrap">
            <span>Mua:</span>
            <span className="num text-slate-800">{formatVND(summary.purchaseAmount)}</span>
            <span aria-hidden="true">·</span>
            <span>Bán:</span>
            <span className="num text-slate-800">{formatVND(summary.saleAmount)}</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Tổng thuế GTGT (Hợp lệ)</div>
          <div className="mt-2 text-2xl font-semibold text-slate-900 num">
            {formatVND(summary.totalTax)}
            <span className="text-xs font-normal text-slate-400 ml-1">đ</span>
          </div>
          <div className="mt-2 text-xs text-slate-500">
            Tính bằng thập phân chính xác · Không gồm hóa đơn đã hủy
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Đối chiếu với Sổ Kho hiện tại</div>
          <div className="mt-2 flex items-baseline gap-3">
            <div>
              <span className="text-2xl font-semibold text-blue-700 num">{summary.notInWarehouseCount}</span>
              <span className="text-xs text-slate-500 ml-1">chưa nhập kho</span>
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
                  {summary.cancelledInWarehouseCount} HĐ hủy còn trong kho!
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Main Tax Invoice Table & Batch Actions */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {/* Filter & Batch Action Bar */}
        <div className="px-5 py-3.5 border-b border-slate-200 space-y-3">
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

            {taxInvoices.length > 0 && (
              <button
                type="button"
                onClick={() => setConfirmClearAll(true)}
                className="text-xs font-medium text-slate-500 hover:text-red-600 whitespace-nowrap self-start lg:self-auto"
              >
                Xóa toàn bộ danh sách ({taxInvoices.length})
              </button>
            )}
          </div>

          {/* Batch operations toolbar */}
          {taxInvoices.length > 0 && (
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
                {gdtToken && (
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
                  disabled={busyAction}
                  onClick={() => void handleDownloadXmlZip()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                >
                  <FileCode2 className="w-3.5 h-3.5 text-slate-500" />
                  Tải XML (.zip)
                </button>

                <button
                  type="button"
                  onClick={() => handleExportExcel()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                  Xuất Excel Bangke
                </button>

                <button
                  type="button"
                  onClick={() => handlePushToWarehouse()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 whitespace-nowrap"
                >
                  Đẩy vào Nhập kho
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>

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
          )}
        </div>

        {/* Table Body / Empty State */}
        {filteredItems.length === 0 ? (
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
                  <th className="text-left font-medium px-3 py-2.5 whitespace-nowrap">Loại</th>
                  <th className="text-left font-medium px-3 py-2.5">Đối tác &amp; MST</th>
                  <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Tiền hàng</th>
                  <th className="text-right font-medium px-3 py-2.5 whitespace-nowrap">Thuế GTGT</th>
                  <th className="text-left font-medium px-3 py-2.5 whitespace-nowrap">Trạng thái GDT</th>
                  <th className="text-left font-medium px-3 py-2.5 whitespace-nowrap">Đối chiếu kho</th>
                  <th className="text-right font-medium px-3.5 py-2.5 whitespace-nowrap">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredItems.map((item) => {
                  const inv = item.taxInvoice;
                  const isCancelled = inv.gdtStatus === 'CANCELLED';
                  const checked = selectedIds.has(inv.id);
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
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap font-medium text-slate-700">
                        {inv.type === 'PURCHASE' ? 'Mua vào' : 'Bán ra'}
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
                          <span className="font-medium text-emerald-700">Khớp sổ kho</span>
                        )}
                        {item.status === 'NOT_IN_WAREHOUSE' && (
                          <span className="font-medium text-blue-700">Chưa nhập kho</span>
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
                          <div className="font-semibold text-red-600">Đã hủy GDT — Còn trong kho!</div>
                        )}
                        {item.status === 'CANCELLED_EXCLUDED' && (
                          <span className="text-slate-400">Không nhập kho</span>
                        )}
                      </td>
                      <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setViewingInvoiceId(inv.id)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded"
                            title="Xem bản thể hiện hóa đơn"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Xem
                          </button>
                          {inv.rawXml ? (
                            <button
                              type="button"
                              onClick={() => downloadSingleInvoiceXml(inv)}
                              className="p-1 text-slate-500 hover:text-slate-900 rounded"
                              title="Tải file XML gốc"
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
                                title="Tải XML gốc từ GDT"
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
        )}
      </section>

      {/* Electronic Invoice Presentation Modal */}
      <InvoicePresentationModal
        invoice={viewingInvoice}
        onClose={() => setViewingInvoiceId(null)}
        onDownloadXml={downloadSingleInvoiceXml}
        onFetchDetailFromGdt={handleSingleFetchDetail}
        onFetchXmlFromGdt={handleSingleFetchXml}
        canUseGdtOnline={Boolean(gdtToken)}
        busy={busyAction}
      />

      {/* Proxy / Cloudflare Worker Config Modal */}
      {showProxyModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[90vh] flex flex-col shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Cấu hình cổng trung chuyển Tổng cục Thuế (Proxy / Cloudflare Worker)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Dùng Proxy tích hợp khi chạy máy chủ cục bộ, hoặc dán link Cloudflare Worker cá nhân miễn phí khi
                  dùng trên GitHub Pages.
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
                    Bắt buộc khi chạy bản web tĩnh trên GitHub Pages (miễn phí 100.000 lượt/ngày).
                  </p>
                </button>
              </div>

              {proxyDraft.mode === 'CUSTOM_PROXY' && (
                <div className="space-y-3">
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
                  </div>

                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                      <span className="font-semibold text-slate-800">
                        Mã nguồn Cloudflare Worker mẫu (chỉ trỏ tới hoadondientu.gdt.gov.vn)
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyWorkerScript()}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-blue-700 bg-white border border-blue-200 rounded hover:bg-blue-50"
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
