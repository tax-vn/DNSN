import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Cloud,
  CloudDownload,
  CloudUpload,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FolderCheck,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Loader2,
  LogIn,
  LogOut,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  Unlink,
  Upload,
  X,
} from 'lucide-react';
import { Shield } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { PRIMARY_ADMIN_EMAIL, useAuth } from '../contexts/AuthContext';
import { useStorage } from '../contexts/StorageContext';
import { downloadOpeningBalanceTemplate, downloadSampleBangkeExcel } from '../engines/excelParser';
import {
  BackupTriggerType,
  CompanyProfile,
  CostingMethod,
  IndustryType,
  UiAppearanceSettings,
  VatFilingCycle,
  VatMethod,
} from '../types/inventory';
import {
  CompanyExcelImportRow,
  downloadCompanyImportTemplate,
  ExcelPasswordRequiredError,
  parseCompaniesFromExcel,
} from '../utils/excelDecrypt';
import { createDefaultCompany, INDUSTRY_LIST, INDUSTRY_PRESETS } from '../utils/industryPresets';
import { formatFileSize } from '../utils/localBackupManager';
import { createId, normalizeMst } from '../utils/normalize';
import {
  sanitizeImageFileToDataUrl,
  UI_BG_PRESETS,
  UI_FONT_OPTIONS,
} from '../utils/uiAppearance';
import { AiAdminPanel } from '../components/settings/AiAdminPanel';
import { isAiAdminEmail } from '../utils/aiClient';

const TRIGGER_LABELS: Record<BackupTriggerType, string> = {
  EXIT_SESSION: 'Thoát phiên',
  AUTO_SESSION: 'Tự động phiên',
  MANUAL_FOLDER: 'Lưu thư mục',
  MANUAL_DOWNLOAD: 'Tải file JSON',
  RESTORE: 'Phục hồi máy cũ',
};

function formatHistoryTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const SettingsView: React.FC = () => {
  const {
    companies,
    dataset,
    navigate,
    switchCompany,
    createCompany,
    updateCompany,
    removeCompany,
    importCompaniesBatch,
    uiAppearance,
    updateUiAppearance,
    resetUiAppearance,
    exportJsonBackup,
    restoreJsonBackup,
    notify,
    directoryPickerSupported,
    backupFolderName,
    backupPermissionState,
    autoBackupEnabled,
    backupHistory,
    backupInProgress,
    selectBackupFolder,
    reconnectBackupFolderPermission,
    clearBackupFolder,
    setAutoBackupEnabled,
    runSessionBackup,
    clearBackupHistoryLog,
    openFirstRunModal,
    gdtProxyConfig,
  } = useApp();
  const { authReady, user, userRole, isPrimaryAdmin, authBusy, logout } = useAuth();
  const {
    appMode,
    syncStatus,
    lastSyncedAt,
    syncError,
    quotaUpgradeUrl,
    localBreakdown,
    cloudUsage,
    syncWorkspaceToActiveRepos,
    pullEntitiesFromCloud,
    openAuthModal,
    openLocalStorageModal,
    openAdminModal,
  } = useStorage();

  const restoreInputRef = useRef<HTMLInputElement | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const iconInputRef = useRef<HTMLInputElement | null>(null);
  const companyExcelInputRef = useRef<HTMLInputElement | null>(null);

  const [form, setForm] = useState<CompanyProfile | null>(null);
  const [patternsText, setPatternsText] = useState('');
  const [showAdvancedPatterns, setShowAdvancedPatterns] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [newMst, setNewMst] = useState('');
  const [newAddress, setNewAddress] = useState('');
  const [newIndustry, setNewIndustry] = useState<IndustryType>('TRADE');
  const [newVatMethod, setNewVatMethod] = useState<VatMethod>('DEDUCTION');
  const [replaceAllOnRestore, setReplaceAllOnRestore] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Batch Excel company import modal states
  const [showBatchImportModal, setShowBatchImportModal] = useState(false);
  const [batchExcelFile, setBatchExcelFile] = useState<File | null>(null);
  const [batchExcelPassword, setBatchExcelPassword] = useState('');
  const [showExcelPass, setShowExcelPass] = useState(false);
  const [batchExcelNeedsPass, setBatchExcelNeedsPass] = useState(false);
  const [batchExcelError, setBatchExcelError] = useState('');
  const [batchParsing, setBatchParsing] = useState(false);
  const [batchRows, setBatchRows] = useState<CompanyExcelImportRow[]>([]);
  const [batchTaxPin, setBatchTaxPin] = useState('');
  const [batchRememberOnDevice, setBatchRememberOnDevice] = useState(true);
  const [batchImporting, setBatchImporting] = useState(false);

  // Local editable brand name state
  const [brandNameDraft, setBrandNameDraft] = useState(uiAppearance.brandName || 'Quản Lý Doanh Nghiệp');
  const isAiAdmin = useMemo(
    () => userRole === 'admin' || isAiAdminEmail(user?.email),
    [userRole, user?.email]
  );
  const [settingsTab, setSettingsTab] = useState<'GENERAL' | 'AI_ADMIN'>('GENERAL');

  useEffect(() => {
    if (!isAiAdmin && settingsTab !== 'GENERAL') {
      setSettingsTab('GENERAL');
    }
  }, [isAiAdmin, settingsTab]);

  useEffect(() => {
    setBrandNameDraft(uiAppearance.brandName || 'Quản Lý Doanh Nghiệp');
  }, [uiAppearance.brandName]);

  useEffect(() => {
    if (dataset?.company) {
      setForm({ ...dataset.company });
      const activePatterns =
        dataset.company.referencePatterns && dataset.company.referencePatterns.length > 0
          ? dataset.company.referencePatterns
          : INDUSTRY_PRESETS[dataset.company.industryType].defaultReferencePatterns;
      setPatternsText(activePatterns.join('\n'));
    }
  }, [dataset?.company]);

  const existingMstSet = useMemo(() => {
    const s = new Set<string>();
    for (const c of companies) {
      const m = normalizeMst(c.mst);
      if (m) s.add(m);
    }
    return s;
  }, [companies]);

  const batchHasAnyTaxPassword = useMemo(
    () => batchRows.some((r) => Boolean(r.gdtPassword)),
    [batchRows]
  );

  if (!dataset || !form) return null;

  const activePatternCount = patternsText
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean).length;

  const handleIndustryPresetApply = (nextType: IndustryType) => {
    const preset = INDUSTRY_PRESETS[nextType];
    setForm({
      ...form,
      industryType: nextType,
      codePrefix: preset.defaultCodePrefix,
      referenceLabel: preset.defaultReferenceLabel,
      referencePatterns: [...preset.defaultReferencePatterns],
    });
    setPatternsText(preset.defaultReferencePatterns.join('\n'));
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const preset = INDUSTRY_PRESETS[form.industryType];
    const parsedPatterns = patternsText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const patterns = parsedPatterns.length > 0 ? parsedPatterns : [...preset.defaultReferencePatterns];
    await updateCompany({
      ...form,
      name: form.name.trim() || 'Doanh nghiệp chưa đặt tên',
      address: (form.address || '').trim(),
      codePrefix: form.codePrefix.trim().toUpperCase() || preset.defaultCodePrefix,
      referenceLabel: form.referenceLabel.trim() || preset.defaultReferenceLabel,
      referencePatterns: patterns,
    });
  };

  const handleCreateCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) {
      notify('Vui lòng nhập tên doanh nghiệp.', 'error');
      return;
    }
    const created = createDefaultCompany({
      id: createId('comp'),
      name: newName.trim(),
      mst: newMst.trim(),
      address: newAddress.trim(),
      industryType: newIndustry,
      vatMethod: newVatMethod,
      costingMethod: 'WEIGHTED_END',
    });
    await createCompany(created);
    setNewName('');
    setNewMst('');
    setNewAddress('');
    setShowCreateModal(false);
  };

  const resetBatchImportModal = () => {
    setBatchExcelFile(null);
    setBatchExcelPassword('');
    setShowExcelPass(false);
    setBatchExcelNeedsPass(false);
    setBatchExcelError('');
    setBatchParsing(false);
    setBatchRows([]);
    setBatchTaxPin('');
    setBatchRememberOnDevice(true);
    setBatchImporting(false);
    if (companyExcelInputRef.current) companyExcelInputRef.current.value = '';
  };

  const parseSelectedCompanyExcel = async (file: File, password?: string) => {
    setBatchParsing(true);
    setBatchExcelError('');
    try {
      const parsed = await parseCompaniesFromExcel(file, password);
      setBatchRows(parsed);
      setBatchExcelNeedsPass(false);
    } catch (err) {
      setBatchRows([]);
      if (err instanceof ExcelPasswordRequiredError) {
        setBatchExcelNeedsPass(true);
        setBatchExcelError(err.message);
      } else {
        setBatchExcelError((err as Error)?.message || 'Không thể đọc file Excel doanh nghiệp.');
      }
    } finally {
      setBatchParsing(false);
    }
  };

  const handlePickCompanyExcel = async (file: File | null) => {
    if (!file) return;
    setBatchExcelFile(file);
    setBatchRows([]);
    setBatchExcelError('');
    await parseSelectedCompanyExcel(file, batchExcelPassword);
  };

  const handleConfirmBatchImportCompanies = async () => {
    if (batchRows.length === 0) return;
    if (batchHasAnyTaxPassword && batchTaxPin.trim().length < 4) {
      setBatchExcelError('File có chứa mật khẩu cổng Thuế — vui lòng nhập mã PIN bảo vệ từ 4 ký tự trở lên.');
      return;
    }
    setBatchImporting(true);
    setBatchExcelError('');
    try {
      await importCompaniesBatch(batchRows, {
        pinForTaxPasswords: batchTaxPin.trim(),
        rememberPasswordsOnDevice: batchRememberOnDevice,
      });
      setShowBatchImportModal(false);
      resetBatchImportModal();
    } catch (err) {
      setBatchExcelError((err as Error)?.message || 'Lỗi khi nạp danh sách doanh nghiệp.');
    } finally {
      setBatchImporting(false);
    }
  };

  const handleLogoUpload = async (file: File | null) => {
    if (!file) return;
    try {
      const dataUrl = await sanitizeImageFileToDataUrl(file, 320, 96);
      await updateUiAppearance({ logoDataUrl: dataUrl });
      notify('Đã cập nhật hình ảnh Logo thương hiệu riêng.');
    } catch (err) {
      notify((err as Error).message, 'error');
    } finally {
      if (logoInputRef.current) logoInputRef.current.value = '';
    }
  };

  const handleIconUpload = async (file: File | null) => {
    if (!file) return;
    try {
      const dataUrl = await sanitizeImageFileToDataUrl(file, 96, 96);
      await updateUiAppearance({ iconDataUrl: dataUrl });
      notify('Đã cập nhật Icon thương hiệu & biểu tượng tab trình duyệt.');
    } catch (err) {
      notify((err as Error).message, 'error');
    } finally {
      if (iconInputRef.current) iconInputRef.current.value = '';
    }
  };

  const handleRestoreFile = async (file: File | null) => {
    if (!file) return;
    try {
      await restoreJsonBackup(file, replaceAllOnRestore);
    } catch (err) {
      notify(`Lỗi phục hồi sao lưu: ${(err as Error).message}`, 'error');
    } finally {
      if (restoreInputRef.current) restoreInputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-3.5">
      {/* Admin-only Tab Switcher — completely hidden for regular users */}
      {isAiAdmin && (
        <div className="bg-white border border-slate-200 rounded-lg p-1.5 inline-flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSettingsTab('GENERAL')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors ${
              settingsTab === 'GENERAL'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            Cài đặt doanh nghiệp &amp; Hệ thống
          </button>
          <button
            type="button"
            onClick={() => setSettingsTab('AI_ADMIN')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors ${
              settingsTab === 'AI_ADMIN'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-700 hover:bg-indigo-50 hover:text-indigo-800'
            }`}
          >
            <Cpu className="w-3.5 h-3.5" />
            Quản trị AI (3 Tầng)
          </button>
        </div>
      )}

      {isAiAdmin && settingsTab === 'AI_ADMIN' ? (
        <AiAdminPanel
          adminEmail={user?.email || PRIMARY_ADMIN_EMAIL}
          defaultWorkerUrl={gdtProxyConfig.customProxyUrl}
          onNotify={notify}
          onOpenUserPermissions={openAdminModal}
        />
      ) : (
        <>
      {/* Multi-Company Switcher & Creation */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Danh sách hồ sơ doanh nghiệp trên máy ({companies.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Hỗ trợ đa loại hình doanh nghiệp (Thương mại, Ô tô, Xây dựng/M&E, Sản xuất, Dịch vụ kỹ thuật) với dữ
              liệu kho tách biệt độc lập.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => navigate({ view: 'tax-invoices', tab: 'BATCH_GDT' })}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-blue-800 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 whitespace-nowrap"
            >
              <Layers className="w-3.5 h-3.5" />
              Tải hóa đơn hàng loạt
            </button>
            <button
              type="button"
              onClick={() => {
                resetBatchImportModal();
                setShowBatchImportModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Nhập hàng loạt từ Excel (có pass)
            </button>
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Thêm hồ sơ doanh nghiệp
            </button>
          </div>
        </div>

        <div className="divide-y divide-slate-100">
          {companies.map((c) => {
            const isCurrent = c.id === dataset.company.id;
            const preset = INDUSTRY_PRESETS[c.industryType];
            return (
              <div
                key={c.id}
                className={`px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  isCurrent ? 'bg-blue-50/40' : 'hover:bg-slate-50/70'
                }`}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <Building2
                    className={`w-4 h-4 mt-0.5 shrink-0 ${isCurrent ? 'text-blue-700' : 'text-slate-400'}`}
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 truncate">{c.name}</div>
                    <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                      <span>{preset.label}</span>
                      <span aria-hidden="true">·</span>
                      <span className="num">MST: {c.mst || 'Chưa nhập'}</span>
                      <span aria-hidden="true">·</span>
                      <span>Thuế: {c.vatMethod === 'DIRECT' ? 'Trực tiếp' : 'Khấu trừ'}</span>
                      {c.address ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate max-w-[360px]" title={c.address}>
                            {c.address}
                          </span>
                        </>
                      ) : null}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  {isCurrent ? (
                    <span className="text-xs font-semibold text-blue-700">Đang làm việc</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void switchCompany(c.id)}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                    >
                      Chuyển sang hồ sơ này
                    </button>
                  )}
                  {companies.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(c.id)}
                      className="p-1.5 text-slate-400 hover:text-red-600"
                      title="Xóa hồ sơ doanh nghiệp"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Active Company Industry & Accounting Configuration */}
      <form onSubmit={handleSaveProfile} className="bg-white border border-slate-200 rounded-lg p-4 space-y-3.5">
        <div className="pb-3 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">
            Cấu hình nghiệp vụ & loại hình cho &quot;{dataset.company.name}&quot;
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Chọn loại hình doanh nghiệp để tự động nạp tiền tố mã hàng, nhãn đối tượng theo dõi và từ điển gợi ý phân
            loại dòng hóa đơn.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">Tên doanh nghiệp</label>
            <input
              type="text"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Mã số thuế (giữ số 0 đầu)</label>
            <input
              type="text"
              value={form.mst}
              onChange={(e) => setForm({ ...form, mst: e.target.value })}
              className="w-full text-xs num border border-slate-300 rounded-md px-3 py-2"
            />
          </div>
          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Địa chỉ trụ sở công ty (hiển thị trên Hợp đồng lao động, Phụ lục &amp; Chứng từ in)
            </label>
            <input
              type="text"
              value={form.address || ''}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              placeholder="VD: Số 123 Đường Nguyễn Huệ, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh"
              className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
            />
          </div>
        </div>

        {/* Industry selector grid */}
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-2">
            Loại hình doanh nghiệp (nhấn để áp dụng bộ quy tắc chuẩn ngành)
          </label>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {INDUSTRY_LIST.map((preset) => {
              const active = form.industryType === preset.type;
              return (
                <button
                  key={preset.type}
                  type="button"
                  onClick={() => handleIndustryPresetApply(preset.type)}
                  className={`text-left p-3.5 rounded-md border transition-colors ${
                    active ? 'border-blue-600 bg-blue-50/40' : 'border-slate-200 hover:border-slate-300 bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900">{preset.label}</span>
                    {active && <span className="text-[11px] font-semibold text-blue-700">Đang chọn</span>}
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500 leading-relaxed">{preset.description}</p>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Tiền tố tự sinh mã hàng</label>
            <input
              type="text"
              value={form.codePrefix}
              onChange={(e) => setForm({ ...form, codePrefix: e.target.value })}
              placeholder="VD: PT, HH, VT, NVL"
              className="w-full text-xs num border border-slate-300 rounded-md px-3 py-2"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Nhãn đối tượng theo dõi</label>
            <input
              type="text"
              value={form.referenceLabel}
              onChange={(e) => setForm({ ...form, referenceLabel: e.target.value })}
              placeholder="VD: Biển số xe, Công trình"
              className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Phương pháp thuế GTGT</label>
            <select
              value={form.vatMethod}
              onChange={(e) => setForm({ ...form, vatMethod: e.target.value as VatMethod })}
              className="w-full text-xs border border-slate-300 rounded-md px-2.5 py-2 bg-white"
            >
              <option value="DEDUCTION">Khấu trừ (giá kho chưa thuế)</option>
              <option value="DIRECT">Trực tiếp (giá kho gồm thuế)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Kỳ kê khai thuế GTGT</label>
            <select
              value={form.vatFilingCycle ?? 'MONTHLY'}
              onChange={(e) => setForm({ ...form, vatFilingCycle: e.target.value as VatFilingCycle })}
              className="w-full text-xs border border-slate-300 rounded-md px-2.5 py-2 bg-white"
            >
              <option value="MONTHLY">Kê khai theo Tháng</option>
              <option value="QUARTERLY">Kê khai theo Quý</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Phương pháp giá vốn</label>
            <select
              value={form.costingMethod}
              onChange={(e) => setForm({ ...form, costingMethod: e.target.value as CostingMethod })}
              className="w-full text-xs border border-slate-300 rounded-md px-2.5 py-2 bg-white"
            >
              <option value="WEIGHTED_END">Bình quân cuối kỳ (tháng)</option>
              <option value="WEIGHTED_MOVING">Bình quân sau mỗi lần nhập</option>
              <option value="FIFO">Nhập trước – Xuất trước (FIFO)</option>
            </select>
          </div>
        </div>

        <div className="rounded-md border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-slate-700">
              <Sparkles className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span>
                Biểu thức nhận diện tự động <strong>&quot;{form.referenceLabel}&quot;</strong> đã được cấu hình sẵn theo
                loại hình <strong>{INDUSTRY_PRESETS[form.industryType].label}</strong> ({activePatternCount} mẫu). Bạn
                chỉ cần chỉnh Tiền tố mã hàng và Nhãn đối tượng theo dõi ở trên.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowAdvancedPatterns((v) => !v)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:underline shrink-0"
            >
              {showAdvancedPatterns ? (
                <>
                  Thu gọn nâng cao <ChevronUp className="w-3.5 h-3.5" />
                </>
              ) : (
                <>
                  Xem / Tùy chỉnh nâng cao <ChevronDown className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </div>
          {showAdvancedPatterns && (
            <div className="pt-2 border-t border-slate-200 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-medium text-slate-600">
                  Biểu thức nhận diện tự động từ dòng ghi chú (mỗi dòng 1 mẫu Regex — tùy chọn nâng cao)
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const preset = INDUSTRY_PRESETS[form.industryType];
                    setPatternsText(preset.defaultReferencePatterns.join('\n'));
                    setForm({ ...form, referencePatterns: [...preset.defaultReferencePatterns] });
                  }}
                  className="text-[11px] font-medium text-slate-600 hover:text-slate-900 underline"
                >
                  Khôi phục mẫu chuẩn theo ngành
                </button>
              </div>
              <textarea
                rows={2}
                value={patternsText}
                onChange={(e) => setPatternsText(e.target.value)}
                className="w-full text-xs num bg-white border border-slate-300 rounded-md px-3 py-2"
              />
            </div>
          )}
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800"
          >
            Lưu cấu hình doanh nghiệp
          </button>
        </div>
      </form>

      {/* UI Appearance & Custom Branding Section */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Palette className="w-4 h-4 text-slate-500" />
              Giao diện &amp; Thương hiệu riêng (Màu nền, Font chữ, Logo, Icon)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Cá nhân hóa màu nền, phông chữ, cỡ chữ hiển thị và hình ảnh logo/icon thương hiệu của riêng doanh nghiệp
              bạn. Cài đặt được lưu cục bộ và đi kèm trong file sao lưu JSON.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void resetUiAppearance()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 self-start sm:self-auto whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
            Khôi phục mặc định
          </button>
        </div>

        <div className="p-4 grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Background color, Font family & Font size */}
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-2">Màu nền giao diện</label>
              <div className="flex flex-wrap items-center gap-2">
                {UI_BG_PRESETS.map((preset) => {
                  const active = uiAppearance.bgColor.toLowerCase() === preset.color.toLowerCase();
                  return (
                    <button
                      key={preset.color}
                      type="button"
                      onClick={() => void updateUiAppearance({ bgColor: preset.color })}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs transition-colors ${
                        active
                          ? 'border-blue-600 bg-blue-50/60 text-blue-900 font-semibold'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      <span
                        className="w-3.5 h-3.5 rounded-sm border border-slate-300 shrink-0"
                        style={{ backgroundColor: preset.color }}
                      />
                      <span>{preset.label}</span>
                    </button>
                  );
                })}
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-300 bg-white text-xs text-slate-700 cursor-pointer hover:bg-slate-50">
                  <input
                    type="color"
                    value={uiAppearance.bgColor}
                    onChange={(e) => void updateUiAppearance({ bgColor: e.target.value })}
                    className="w-4 h-4 border-0 p-0 bg-transparent cursor-pointer"
                    aria-label="Chọn màu nền tùy ý"
                  />
                  <span className="num text-[11px]">{uiAppearance.bgColor.toUpperCase()}</span>
                </label>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Phông chữ (Font chữ)</label>
                <select
                  value={uiAppearance.fontFamily}
                  onChange={(e) =>
                    void updateUiAppearance({
                      fontFamily: e.target.value as UiAppearanceSettings['fontFamily'],
                    })
                  }
                  className="w-full text-xs border border-slate-300 rounded-md px-2.5 py-2 bg-white"
                >
                  {UI_FONT_OPTIONS.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Cỡ chữ hiển thị ({uiAppearance.fontSizePx}px)
                </label>
                <div className="grid grid-cols-5 gap-1">
                  {[12, 13, 14, 15, 16].map((sz) => {
                    const active = uiAppearance.fontSizePx === sz;
                    return (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => void updateUiAppearance({ fontSizePx: sz })}
                        className={`py-2 text-xs num rounded-md border transition-colors ${
                          active
                            ? 'bg-slate-900 text-white border-slate-900 font-semibold'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {sz}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Tên thương hiệu hiển thị trên thanh menu
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  maxLength={60}
                  value={brandNameDraft}
                  onChange={(e) => setBrandNameDraft(e.target.value)}
                  onBlur={() => {
                    if (brandNameDraft.trim() !== (uiAppearance.brandName || '')) {
                      void updateUiAppearance({ brandName: brandNameDraft.trim() || 'Quản Lý Doanh Nghiệp' });
                    }
                  }}
                  placeholder="VD: Kế Toán Nội Bộ Minh Anh"
                  className="flex-1 text-xs border border-slate-300 rounded-md px-3 py-2"
                />
                <button
                  type="button"
                  onClick={() => {
                    void updateUiAppearance({ brandName: brandNameDraft.trim() || 'Quản Lý Doanh Nghiệp' });
                    notify('Đã cập nhật tên thương hiệu hiển thị.');
                  }}
                  className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 shrink-0"
                >
                  Áp dụng
                </button>
              </div>
            </div>
          </div>

          {/* Custom Logo & Brand Icon uploads */}
          <div className="space-y-4">
            <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                    <ImageIcon className="w-3.5 h-3.5 text-slate-500" />
                    Logo thương hiệu (Header menu trái)
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Ảnh ngang PNG / JPG / WebP (khuyên dùng nền trong suốt, tự động tối ưu kích thước).
                  </p>
                </div>
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => void handleLogoUpload(e.target.files?.[0] ?? null)}
                />
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => logoInputRef.current?.click()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Tải Logo
                  </button>
                  {uiAppearance.logoDataUrl && (
                    <button
                      type="button"
                      onClick={() => void updateUiAppearance({ logoDataUrl: undefined })}
                      className="px-2 py-1.5 text-xs text-slate-500 hover:text-red-600"
                      title="Xóa logo tùy chỉnh"
                    >
                      Xóa
                    </button>
                  )}
                </div>
              </div>
              <div className="h-12 px-3 rounded-md border border-slate-200 bg-white flex items-center">
                {uiAppearance.logoDataUrl ? (
                  <img
                    src={uiAppearance.logoDataUrl}
                    alt="Xem trước Logo"
                    className="max-h-9 max-w-[220px] w-auto object-contain"
                  />
                ) : (
                  <span className="text-[11px] text-slate-400">
                    Đang dùng Icon + Tên thương hiệu (chưa tải ảnh Logo ngang)
                  </span>
                )}
              </div>
            </div>

            <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                    <ImageIcon className="w-3.5 h-3.5 text-slate-500" />
                    Icon thương hiệu (Biểu tượng vuông &amp; Favicon tab)
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Ảnh vuông PNG / JPG / WebP (hiển thị trên tab trình duyệt và góc trái khi không dùng Logo ngang).
                  </p>
                </div>
                <input
                  ref={iconInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => void handleIconUpload(e.target.files?.[0] ?? null)}
                />
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => iconInputRef.current?.click()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Tải Icon
                  </button>
                  {uiAppearance.iconDataUrl && (
                    <button
                      type="button"
                      onClick={() => void updateUiAppearance({ iconDataUrl: undefined })}
                      className="px-2 py-1.5 text-xs text-slate-500 hover:text-red-600"
                      title="Xóa icon tùy chỉnh"
                    >
                      Xóa
                    </button>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-3 px-3 py-2 rounded-md border border-slate-200 bg-white">
                <img
                  src={uiAppearance.iconDataUrl || './favicon.svg'}
                  alt="Xem trước Icon"
                  className="w-8 h-8 rounded-md object-cover border border-slate-200 shrink-0"
                />
                <span className="text-xs font-semibold text-slate-800 truncate">{brandNameDraft || 'Quản Lý Doanh Nghiệp'}</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Dual-Mode Storage & Online Cloud Sync Section */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Cloud className="w-4 h-4 text-indigo-600" />
              Kiến trúc lưu trữ 2 Luồng Song Song (Lưu tại máy &amp; Online Cloud Hybrid)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Luồng 1 hoạt động 100% cục bộ bằng IndexedDB không cần đăng nhập. Luồng 2 (chỉ dành cho email được{' '}
              <strong>{PRIMARY_ADMIN_EMAIL}</strong> cấp phép) <strong>chỉ lưu trên Cloud cấu hình doanh nghiệp &amp; tài khoản đăng nhập tải hóa đơn (mã hóa AES-256)</strong> — toàn bộ file hóa đơn, chỉ mục và dữ liệu hạch toán luôn lưu 100% tại máy người dùng.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={openLocalStorageModal}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-md hover:bg-slate-100"
            >
              <HardDrive className="w-3.5 h-3.5" />
              Kho file máy ({localBreakdown.fileCount})
            </button>
            {userRole === 'admin' && (
              <button
                type="button"
                onClick={openAdminModal}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded-md hover:bg-amber-100"
              >
                <Shield className="w-3.5 h-3.5 text-amber-600" />
                Quản trị Hệ thống
              </button>
            )}
          </div>
        </div>

        <div className="p-4 space-y-3">
          {!authReady ? (
            <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/70 flex items-center gap-2 text-xs text-slate-600">
              <Loader2 className="w-4 h-4 animate-spin text-slate-500" />
              Đang kiểm tra phiên đăng nhập...
            </div>
          ) : appMode === 'LOCAL_ALL' || !user ? (
            <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="text-xs font-semibold text-slate-900">
                  Đang dùng Luồng 1 — Lưu tại máy (LOCAL_ALL · IndexedDB)
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  100% dữ liệu, chỉ mục &amp; file hóa đơn gốc ({localBreakdown.fileCount} file ·{' '}
                  {formatFileSize(localBreakdown.totalBytes)}) đang lưu trực tiếp trên trình duyệt này, không gửi dữ liệu
                  ra máy chủ ngoài. Nếu email của bạn đã được cấp phép, bạn có thể đăng nhập Luồng 2 để đồng bộ cấu hình
                  doanh nghiệp &amp; tài khoản đăng nhập tải hóa đơn lên Cloud.
                </p>
              </div>
              <button
                type="button"
                disabled={authBusy}
                onClick={openAuthModal}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-md hover:bg-indigo-700 disabled:opacity-50 shrink-0"
              >
                <LogIn className="w-3.5 h-3.5" />
                Đăng nhập Online (Email)
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="p-4 rounded-lg border border-indigo-200 bg-indigo-50/40 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  {user.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt={user.displayName || 'Avatar'}
                      referrerPolicy="no-referrer"
                      className="w-10 h-10 rounded-full object-cover border border-slate-200 shrink-0"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-full bg-indigo-100 text-indigo-800 flex items-center justify-center text-sm font-bold shrink-0">
                      {(user.displayName || user.email || 'U').charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900 truncate">
                        {user.displayName || 'Tài khoản Online'}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {isPrimaryAdmin
                          ? 'Primary Admin'
                          : userRole === 'admin'
                          ? 'Quản trị viên'
                          : 'Luồng 2 · Online'}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 truncate">{user.email}</div>
                    <div className="text-[11px] text-slate-500">
                      Tự động đồng bộ:{' '}
                      <span className="num font-medium text-slate-700">
                        {syncStatus === 'syncing'
                          ? 'Đang đồng bộ...'
                          : lastSyncedAt
                          ? formatHistoryTime(lastSyncedAt)
                          : 'Bật (khi có thay đổi)'}
                      </span>
                      {' · '}
                      Cloud:{' '}
                      <span className="num font-medium text-slate-700">
                        {cloudUsage?.entityCount ?? 0} cấu hình ĐV &amp; TK Thuế (
                        {formatFileSize(cloudUsage?.estimatedBytes ?? 0)})
                      </span>
                      {' · '}
                      Kho máy:{' '}
                      <span className="num font-medium text-slate-700">
                        {localBreakdown.fileCount} file ({formatFileSize(localBreakdown.totalBytes)})
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={syncStatus === 'syncing'}
                    onClick={() => void syncWorkspaceToActiveRepos({ silent: false })}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {syncStatus === 'syncing' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CloudUpload className="w-3.5 h-3.5" />
                    )}
                    {syncStatus === 'syncing' ? 'Đang đồng bộ...' : 'Đồng bộ ngay'}
                  </button>
                  <button
                    type="button"
                    disabled={syncStatus === 'syncing'}
                    onClick={() => void pullEntitiesFromCloud()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-blue-800 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 disabled:opacity-50"
                  >
                    <CloudDownload className="w-3.5 h-3.5" />
                    Tải cấu hình &amp; TK Thuế từ Cloud
                  </button>
                  <button
                    type="button"
                    onClick={() => void logout()}
                    className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-red-600 hover:text-red-700"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Đăng xuất
                  </button>
                </div>
              </div>

              {syncError && (
                <div className="p-3.5 rounded-lg border border-red-200 bg-red-50 text-xs text-red-900 flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <div className="space-y-1.5 min-w-0">
                    <div className="leading-relaxed break-words">{syncError}</div>
                    {quotaUpgradeUrl && (
                      <a
                        href={quotaUpgradeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-semibold text-red-800 underline hover:text-red-950"
                      >
                        Mở Firebase Console để xem hạn mức Firestore
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Auto-Backup Local Folder & 1-Year Retention Section */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-slate-500" />
              Thư mục tự động sao lưu cục bộ tại máy (lưu giữ 1 năm)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Dữ liệu được lưu hoàn toàn tại máy tính. Hệ thống tự động sao lưu mỗi phiên làm việc vào thư mục đã chọn
              và tự động xóa các file sao lưu cũ hơn 365 ngày khỏi thư mục.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={autoBackupEnabled}
              onChange={(e) => void setAutoBackupEnabled(e.target.checked)}
              className="rounded border-slate-300"
            />
            Bật tự động sao lưu phiên
          </label>
        </div>

        <div className="p-4 space-y-3">
          <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/70 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <div className="text-xs text-slate-500">Đường dẫn thư mục sao lưu đang gắn</div>
              {backupFolderName ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                    <FolderOpen className="w-4 h-4 text-blue-700 shrink-0" />
                    {backupFolderName}
                  </span>
                  <span
                    className={`text-xs font-medium ${
                      backupPermissionState === 'granted' ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    · {backupPermissionState === 'granted' ? 'Đã cấp quyền ghi tự động' : 'Cần xác nhận lại quyền ghi cho phiên này'}
                  </span>
                </div>
              ) : (
                <div className="text-sm font-medium text-slate-700">
                  Chưa chọn thư mục sao lưu (sẽ được hỏi khi bạn nhấn &quot;Thoát &amp; Sao lưu&quot;)
                </div>
              )}
              {!directoryPickerSupported && (
                <p className="text-[11px] text-amber-800 pt-1">
                  Trình duyệt hiện tại không hỗ trợ chọn thư mục trực tiếp — hãy mở bằng Chrome hoặc Microsoft Edge để
                  tự động ghi &amp; dọn file quá 1 năm trong thư mục trên ổ đĩa.
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {directoryPickerSupported && (
                <>
                  {backupFolderName && backupPermissionState === 'prompt' && (
                    <button
                      type="button"
                      disabled={backupInProgress}
                      onClick={() => void reconnectBackupFolderPermission(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-amber-900 bg-amber-100 border border-amber-300 rounded-md hover:bg-amber-200/70"
                    >
                      <FolderCheck className="w-3.5 h-3.5" />
                      Cấp lại quyền ghi
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={backupInProgress}
                    onClick={() => void selectBackupFolder(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    {backupFolderName ? 'Đổi thư mục sao lưu' : 'Chọn thư mục sao lưu'}
                  </button>
                  {backupFolderName && (
                    <>
                      <button
                        type="button"
                        disabled={backupInProgress}
                        onClick={() => void runSessionBackup('MANUAL_FOLDER', { allowDownloadFallback: false })}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 text-slate-500 ${backupInProgress ? 'animate-spin' : ''}`} />
                        Sao lưu ngay &amp; Dọn &gt; 1 năm
                      </button>
                      <button
                        type="button"
                        onClick={() => void clearBackupFolder()}
                        className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-slate-500 hover:text-red-600"
                        title="Gỡ liên kết thư mục sao lưu"
                      >
                        <Unlink className="w-3.5 h-3.5" />
                        Gỡ
                      </button>
                    </>
                  )}
                </>
              )}
              <button
                type="button"
                onClick={openFirstRunModal}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100"
              >
                <Upload className="w-3.5 h-3.5" />
                Phục hồi chuyển máy cũ
              </button>
            </div>
          </div>

          {/* Backup History Table */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                <Clock className="w-3.5 h-3.5 text-slate-500" />
                <span>Lịch sử sao lưu &amp; phục hồi ({backupHistory.length})</span>
              </div>
              {backupHistory.length > 0 && (
                <button
                  type="button"
                  onClick={() => void clearBackupHistoryLog()}
                  className="text-[11px] font-medium text-slate-500 hover:text-red-600"
                >
                  Xóa nhật ký hiển thị
                </button>
              )}
            </div>

            {backupHistory.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
                Chưa có bản ghi sao lưu nào. Khi bạn sao lưu hoặc thoát phiên, hệ thống sẽ tự động ghi nhận tại đây.
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="text-left font-medium px-3.5 py-2.5 whitespace-nowrap">Thời điểm</th>
                      <th className="text-left font-medium px-3.5 py-2.5 whitespace-nowrap">Hình thức</th>
                      <th className="text-left font-medium px-3.5 py-2.5">File &amp; Thư mục lưu</th>
                      <th className="text-right font-medium px-3.5 py-2.5 whitespace-nowrap">Dữ liệu</th>
                      <th className="text-right font-medium px-3.5 py-2.5 whitespace-nowrap">Tự xóa &gt; 1 năm</th>
                      <th className="text-right font-medium px-3.5 py-2.5 whitespace-nowrap">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {backupHistory.slice(0, 30).map((entry) => (
                      <tr key={entry.id} className="hover:bg-slate-50/70">
                        <td className="px-3.5 py-2.5 num text-slate-700 whitespace-nowrap">
                          {formatHistoryTime(entry.timestamp)}
                        </td>
                        <td className="px-3.5 py-2.5 font-medium text-slate-800 whitespace-nowrap">
                          {TRIGGER_LABELS[entry.trigger]}
                        </td>
                        <td className="px-3.5 py-2.5 min-w-[220px]">
                          <div className="num font-medium text-slate-900 truncate max-w-[340px]" title={entry.fileName}>
                            {entry.fileName}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate max-w-[340px]">
                            {entry.folderName ? `Thư mục: ${entry.folderName}` : entry.note || 'File cục bộ'}
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 text-right num text-slate-600 whitespace-nowrap">
                          <div>
                            {entry.companyCount} DN · {entry.invoiceCount} HĐ
                          </div>
                          <div className="text-[11px] text-slate-400">{formatFileSize(entry.fileSizeBytes)}</div>
                        </td>
                        <td className="px-3.5 py-2.5 text-right num whitespace-nowrap">
                          {entry.prunedOldFilesCount > 0 ? (
                            <span
                              className="font-medium text-amber-700"
                              title={entry.prunedFileNames?.join('\n')}
                            >
                              Đã xóa {entry.prunedOldFilesCount} file
                            </span>
                          ) : (
                            <span className="text-slate-400">0</span>
                          )}
                        </td>
                        <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                          {entry.status === 'SUCCESS' ? (
                            <span className="font-medium text-emerald-700">Thành công</span>
                          ) : (
                            <span className="font-medium text-red-600" title={entry.note}>
                              Thất bại
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Manual Backup, Restore & Sample Excel Tools */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
        <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Sao lưu & Phục hồi thủ công (.json)</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Xuất nhanh 1 file sao lưu JSON để gửi kế toán, lưu USB hoặc phục hồi thủ công bất kỳ lúc nào. File sao
              lưu đã bao gồm tài khoản Thuế (mã hóa AES-256 bằng mã PIN) và cấu hình kết nối GDT.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void exportJsonBackup('SINGLE')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
              Sao lưu công ty hiện tại (.json)
            </button>
            <button
              type="button"
              onClick={() => void exportJsonBackup('ALL')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
            >
              <Download className="w-3.5 h-3.5 text-slate-500" />
              Sao lưu toàn bộ máy ({companies.length} DN)
            </button>
          </div>

          <div className="pt-4 border-t border-slate-200 space-y-3">
            <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={replaceAllOnRestore}
                onChange={(e) => setReplaceAllOnRestore(e.target.checked)}
                className="rounded border-slate-300"
              />
              Xóa toàn bộ dữ liệu cũ trên máy trước khi phục hồi (nếu bỏ chọn sẽ chỉ cập nhật các công ty có trong file)
            </label>
            <input
              ref={restoreInputRef}
              type="file"
              accept=".json"
              className="hidden"
              onChange={(e) => void handleRestoreFile(e.target.files?.[0] ?? null)}
            />
            <button
              type="button"
              onClick={() => restoreInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100"
            >
              <Upload className="w-3.5 h-3.5" />
              Phục hồi từ file sao lưu (.json)
            </button>
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Tải file Excel mẫu chuẩn cấu trúc Bangke</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Các file mẫu đi kèm cả 2 sheet <span className="num">TongHop</span> và{' '}
              <span className="num">Bangke</span>, có MST bắt đầu bằng số 0, dòng chiết khấu, khuyến mãi, dòng trùng
              trong hóa đơn và dòng Tổng cộng để kiểm thử đầy đủ quy trình.
            </p>
          </div>

          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => downloadSampleBangkeExcel(dataset.company.industryType, 'PURCHASE')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
            >
              <Download className="w-3.5 h-3.5 text-slate-500" />
              Bảng kê Mua vào mẫu
            </button>
            <button
              type="button"
              onClick={() => downloadSampleBangkeExcel(dataset.company.industryType, 'SALE')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
            >
              <Download className="w-3.5 h-3.5 text-slate-500" />
              Bảng kê Bán ra mẫu
            </button>
            <button
              type="button"
              onClick={downloadOpeningBalanceTemplate}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
            >
              <Download className="w-3.5 h-3.5 text-slate-500" />
              Mẫu Tồn đầu kỳ
            </button>
            <a
              href="./huong-dan-su-dung.html"
              download="HuongDanSuDung_QuanLyDoanhNghiep.html"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100"
            >
              <Download className="w-3.5 h-3.5" />
              Tải file Hướng dẫn sử dụng (.html / In PDF A4)
            </a>
          </div>
        </section>
      </div>

      {/* Create Company Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateCompany}
            className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4"
          >
            <h3 className="text-base font-semibold text-slate-900">Tạo hồ sơ doanh nghiệp mới</h3>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Tên doanh nghiệp</label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="VD: Công ty TNHH Thương Mại An Khang"
                  className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Mã số thuế</label>
                <input
                  type="text"
                  value={newMst}
                  onChange={(e) => setNewMst(e.target.value)}
                  placeholder="VD: 0312345678"
                  className="w-full text-xs num border border-slate-300 rounded-md px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Địa chỉ trụ sở công ty</label>
                <input
                  type="text"
                  value={newAddress}
                  onChange={(e) => setNewAddress(e.target.value)}
                  placeholder="VD: Số 123 Lê Lợi, Quận 1, TP. Hồ Chí Minh"
                  className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Loại hình doanh nghiệp</label>
                <select
                  value={newIndustry}
                  onChange={(e) => setNewIndustry(e.target.value as IndustryType)}
                  className="w-full text-xs border border-slate-300 rounded-md px-2.5 py-2 bg-white"
                >
                  {INDUSTRY_LIST.map((p) => (
                    <option key={p.type} value={p.type}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Phương pháp thuế GTGT</label>
                <select
                  value={newVatMethod}
                  onChange={(e) => setNewVatMethod(e.target.value as VatMethod)}
                  className="w-full text-xs border border-slate-300 rounded-md px-2.5 py-2 bg-white"
                >
                  <option value="DEDUCTION">Khấu trừ (giá kho chưa thuế)</option>
                  <option value="DIRECT">Trực tiếp (giá kho gồm thuế)</option>
                </select>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800"
              >
                Tạo hồ sơ
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Batch Import Companies from Excel (with Password support) Modal */}
      {showBatchImportModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-lg">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                  Nhập hàng loạt hồ sơ doanh nghiệp từ Excel (hỗ trợ file có mật khẩu)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Hỗ trợ giải mã trực tiếp file Excel (.xlsx) đặt mật khẩu bảo vệ ngay trên máy tính. Nếu trùng Mã số
                  thuế sẽ tự cập nhật hồ sơ, chưa có sẽ tạo mới.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowBatchImportModal(false);
                  resetBatchImportModal();
                }}
                className="p-1.5 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              {/* Step 1: Download template + Select file + Optional Excel password */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end bg-slate-50 border border-slate-200 rounded-lg p-3.5">
                <div className="md:col-span-5">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Chọn file Excel danh sách doanh nghiệp (.xlsx / .xls)
                  </label>
                  <input
                    ref={companyExcelInputRef}
                    type="file"
                    accept=".xlsx,.xls"
                    onChange={(e) => void handlePickCompanyExcel(e.target.files?.[0] ?? null)}
                    className="w-full text-xs border border-slate-300 rounded-md px-2.5 py-1.5 bg-white"
                  />
                </div>

                <div className="md:col-span-4">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Mật khẩu mở file Excel {batchExcelNeedsPass ? '(Bắt buộc)' : '(nếu file có đặt pass)'}
                  </label>
                  <div className="relative">
                    <input
                      type={showExcelPass ? 'text' : 'password'}
                      value={batchExcelPassword}
                      onChange={(e) => setBatchExcelPassword(e.target.value)}
                      placeholder="Nhập mật khẩu mở file Excel..."
                      className={`w-full text-xs border rounded-md pl-3 pr-8 py-2 bg-white ${
                        batchExcelNeedsPass ? 'border-amber-500 ring-2 ring-amber-200' : 'border-slate-300'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowExcelPass((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    >
                      {showExcelPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                <div className="md:col-span-3 flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!batchExcelFile || batchParsing}
                    onClick={() => batchExcelFile && void parseSelectedCompanyExcel(batchExcelFile, batchExcelPassword)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    {batchParsing ? 'Đang giải mã...' : 'Đọc file'}
                  </button>
                  <button
                    type="button"
                    onClick={downloadCompanyImportTemplate}
                    className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 shrink-0"
                    title="Tải file Excel mẫu chuẩn cột"
                  >
                    <Download className="w-3.5 h-3.5 text-slate-500" />
                    Mẫu
                  </button>
                </div>
              </div>

              {batchExcelError && (
                <div className="px-3.5 py-2.5 rounded-md border border-amber-300 bg-amber-50 text-xs text-amber-900">
                  {batchExcelError}
                </div>
              )}

              {batchRows.length > 0 && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-800">
                      Xem trước {batchRows.length} hồ sơ doanh nghiệp đã đọc từ &quot;{batchExcelFile?.name}&quot;
                    </span>
                    <span className="text-slate-500">
                      Tạo mới:{' '}
                      <strong className="text-emerald-700">
                        {batchRows.filter((r) => !r.mst || !existingMstSet.has(normalizeMst(r.mst))).length}
                      </strong>{' '}
                      · Cập nhật theo MST:{' '}
                      <strong className="text-blue-700">
                        {batchRows.filter((r) => r.mst && existingMstSet.has(normalizeMst(r.mst))).length}
                      </strong>
                    </span>
                  </div>

                  <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-64 overflow-y-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0">
                        <tr>
                          <th className="text-left font-medium px-3 py-2">Dòng</th>
                          <th className="text-left font-medium px-3 py-2">Tên doanh nghiệp</th>
                          <th className="text-left font-medium px-3 py-2">MST</th>
                          <th className="text-left font-medium px-3 py-2">Loại hình</th>
                          <th className="text-left font-medium px-3 py-2">Tiền tố / Đối tượng</th>
                          <th className="text-left font-medium px-3 py-2">Cổng Thuế</th>
                          <th className="text-right font-medium px-3 py-2">Xử lý</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {batchRows.map((r) => {
                          const isUpdate = Boolean(r.mst && existingMstSet.has(normalizeMst(r.mst)));
                          return (
                            <tr key={`${r.rowNumber}-${r.mst}-${r.name}`} className="hover:bg-slate-50/70">
                              <td className="px-3 py-2 num text-slate-400">{r.rowNumber}</td>
                              <td className="px-3 py-2 font-medium text-slate-900 max-w-[240px] truncate" title={r.name}>
                                {r.name}
                              </td>
                              <td className="px-3 py-2 num text-slate-700">{r.mst || '—'}</td>
                              <td className="px-3 py-2 text-slate-600">
                                {INDUSTRY_PRESETS[r.industryType].shortLabel}
                              </td>
                              <td className="px-3 py-2 text-slate-600">
                                <span className="num font-medium">{r.codePrefix}</span> · {r.referenceLabel}
                              </td>
                              <td className="px-3 py-2 text-slate-600">
                                {r.gdtPassword ? (
                                  <span className="text-emerald-700 font-medium">Có mật khẩu (sẽ mã hóa)</span>
                                ) : (
                                  <span className="text-slate-400">Chưa nhập</span>
                                )}
                              </td>
                              <td className="px-3 py-2 text-right whitespace-nowrap">
                                {isUpdate ? (
                                  <span className="text-blue-700 font-medium">Cập nhật</span>
                                ) : (
                                  <span className="text-emerald-700 font-medium">Tạo mới</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {batchHasAnyTaxPassword && (
                    <div className="p-3.5 rounded-lg border border-blue-200 bg-blue-50/60 space-y-2.5">
                      <div className="text-xs font-semibold text-blue-900">
                        Bảo vệ mật khẩu cổng Thuế bằng mã hóa cục bộ AES-256
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">
                            Mã PIN bảo vệ (tối thiểu 4 ký tự)
                          </label>
                          <input
                            type="password"
                            value={batchTaxPin}
                            onChange={(e) => setBatchTaxPin(e.target.value)}
                            placeholder="VD: 123456"
                            className="w-full text-xs border border-slate-300 rounded-md px-3 py-2 bg-white"
                          />
                        </div>
                        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-4">
                          <input
                            type="checkbox"
                            checked={batchRememberOnDevice}
                            onChange={(e) => setBatchRememberOnDevice(e.target.checked)}
                            className="rounded border-slate-300"
                          />
                          Ghi nhớ mật khẩu trên máy này để tự động đăng nhập cổng Thuế
                        </label>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowBatchImportModal(false);
                  resetBatchImportModal();
                }}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Đóng
              </button>
              <button
                type="button"
                disabled={batchRows.length === 0 || batchImporting}
                onClick={() => void handleConfirmBatchImportCompanies()}
                className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50"
              >
                {batchImporting ? 'Đang nạp hồ sơ...' : `Nạp ${batchRows.length} hồ sơ doanh nghiệp`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Company Confirm Modal */}
      {confirmDeleteId && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">Xác nhận xóa hồ sơ doanh nghiệp?</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Toàn bộ hóa đơn, danh mục hàng hóa, tồn đầu kỳ và sổ kho của doanh nghiệp này trên máy sẽ bị xóa vĩnh
              viễn. Hãy sao lưu file JSON trước nếu bạn cần lưu trữ.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = confirmDeleteId;
                  setConfirmDeleteId(null);
                  await removeCompany(id);
                }}
                className="px-3.5 py-2 text-xs font-medium text-white bg-red-600 rounded-md hover:bg-red-700"
              >
                Xóa vĩnh viễn
              </button>
            </div>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
};
