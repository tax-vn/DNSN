import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  Eye,
  FileCode2,
  FileText,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { CompanyProfile } from '../../types/inventory';
import {
  HrCompanySignatory,
  HrCustomTemplateItem,
  HrCustomTemplateKind,
  HrCustomTemplates,
  LaborContract,
  LaborContractAddendum,
  PayrollEmployee,
} from '../../types/payroll';
import {
  buildContractAddendumBodyHtml,
  buildLaborContractBodyHtml,
  downloadStarterMergeTemplateDoc,
} from '../../utils/hrDocuments';
import {
  getDefaultStarterMergeTemplateHtml,
  HR_ADDENDUM_PLACEHOLDERS,
  HR_CONTRACT_PLACEHOLDERS,
  HrPlaceholderDef,
  parseUploadedHrTemplateFile,
  sanitizeHrTemplateHtml,
} from '../../utils/hrTemplateEngine';

interface HrCustomTemplateModalProps {
  open: boolean;
  initialTab?: HrCustomTemplateKind;
  onClose: () => void;
  company: CompanyProfile;
  signatory: HrCompanySignatory;
  sampleEmployee?: PayrollEmployee;
  sampleContract?: LaborContract;
  sampleAddendum?: LaborContractAddendum;
  customTemplates: HrCustomTemplates | null;
  onSaveCustomTemplates: (next: HrCustomTemplates) => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const GROUP_LABELS: Record<HrPlaceholderDef['group'], string> = {
  CONG_TY: 'Bên A (Công ty)',
  HOP_DONG: 'Hợp đồng',
  NGUOI_LAO_DONG: 'Bên B (NLĐ)',
  LUONG: 'Lương & Phụ cấp',
  PHU_LUC: 'Phụ lục điều chỉnh',
};

export const HrCustomTemplateModal: React.FC<HrCustomTemplateModalProps> = ({
  open,
  initialTab = 'CONTRACT',
  onClose,
  company,
  signatory,
  sampleEmployee,
  sampleContract,
  sampleAddendum,
  customTemplates,
  onSaveCustomTemplates,
  onNotify,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const [activeKind, setActiveKind] = useState<HrCustomTemplateKind>(initialTab);
  const [viewMode, setViewMode] = useState<'EDIT' | 'PREVIEW'>('EDIT');
  const [groupFilter, setGroupFilter] = useState<'ALL' | HrPlaceholderDef['group']>('ALL');

  const [name, setName] = useState('');
  const [sourceFileName, setSourceFileName] = useState('');
  const [htmlContent, setHtmlContent] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setActiveKind(initialTab);
      setViewMode('EDIT');
      setGroupFilter('ALL');
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const item =
      activeKind === 'CONTRACT'
        ? customTemplates?.contractTemplate
        : customTemplates?.addendumTemplate;
    setName(
      item?.name ||
        (activeKind === 'CONTRACT'
          ? 'Mẫu Hợp đồng lao động của Công ty'
          : 'Mẫu Phụ lục HĐLĐ của Công ty')
    );
    setSourceFileName(item?.sourceFileName || '');
    setHtmlContent(item?.htmlContent || '');
    setEnabled(item ? item.enabled : true);
    setGroupFilter('ALL');
  }, [open, activeKind, customTemplates]);

  const placeholders = useMemo(
    () => (activeKind === 'CONTRACT' ? HR_CONTRACT_PLACEHOLDERS : HR_ADDENDUM_PLACEHOLDERS),
    [activeKind]
  );

  const availableGroups = useMemo(() => {
    const seen = new Set<HrPlaceholderDef['group']>();
    const out: HrPlaceholderDef['group'][] = [];
    for (const p of placeholders) {
      if (!seen.has(p.group)) {
        seen.add(p.group);
        out.push(p.group);
      }
    }
    return out;
  }, [placeholders]);

  const filteredPlaceholders = useMemo(
    () =>
      groupFilter === 'ALL'
        ? placeholders
        : placeholders.filter((p) => p.group === groupFilter),
    [placeholders, groupFilter]
  );

  const detectedTokensCount = useMemo(() => {
    const matches = htmlContent.match(/\{\{[A-Z0-9_]{2,40}\}\}/g) ?? [];
    return new Set(matches).size;
  }, [htmlContent]);

  const previewHtml = useMemo(() => {
    if (!open || !htmlContent.trim()) return '';
    const today = new Date().toISOString().slice(0, 10);
    const emp: PayrollEmployee = sampleEmployee ?? {
      id: 'sample_emp',
      companyId: company.id,
      code: 'NV01',
      fullName: 'Nguyễn Văn An',
      gender: 'NAM',
      birthDate: '1992-05-15',
      cccd: '079092001234',
      cccdIssueDate: '2021-08-10',
      cccdIssuePlace: 'Cục Cảnh sát QLHC về TTXH',
      taxCode: '8012345678',
      socialInsuranceNo: '7912345678',
      phone: '0909123456',
      email: 'nvan@congty.vn',
      education: 'Đại học',
      nationality: 'Việt Nam',
      permanentAddress: '123 Lê Lợi, Quận 1, TP. Hồ Chí Minh',
      address: '123 Lê Lợi, Quận 1, TP. Hồ Chí Minh',
      workPlace: company.address || 'Tại trụ sở Công ty',
      department: 'Phòng Kế toán',
      position: 'Kế toán tổng hợp',
      contractType: 'LONG_TERM',
      startDate: today,
      endDate: '',
      baseSalary: '12000000',
      insuranceSalary: '8000000',
      allocationWeight: '1',
      lunchAllowance: '730000',
      phoneAllowance: '300000',
      uniformAllowance: '400000',
      transportAllowance: '300000',
      positionAllowance: '0',
      otherAllowance: '0',
      enableInsurance: true,
      pitMode: 'PROGRESSIVE',
      commitment08: false,
      dependents: 1,
      bankName: 'Vietcombank',
      bankAccount: '0071001234567',
      active: true,
      note: '',
      createdAt: today,
      updatedAt: today,
    };

    const contract: LaborContract = sampleContract ?? {
      id: 'sample_hd',
      companyId: company.id,
      employeeId: emp.id,
      contractNumber: `01/${new Date().getFullYear()}/HĐLĐ-${emp.code}`,
      contractKind: 'DEFINITE_12M',
      status: 'ACTIVE',
      signedDate: today,
      effectiveDate: today,
      expiryDate: `${new Date().getFullYear() + 1}-${today.slice(5)}`,
      representativeName: signatory.representativeName || 'Nguyễn Văn Minh',
      representativeTitle: signatory.representativeTitle || 'Giám đốc',
      workPlace: company.address || signatory.defaultWorkPlace || 'Tại trụ sở Công ty',
      department: emp.department,
      position: emp.position,
      jobDescription: `Thực hiện nhiệm vụ chuyên môn theo vị trí ${emp.position}.`,
      workingHours: '08 giờ/ngày, từ Thứ 2 đến Thứ 7 (nghỉ Chủ nhật)',
      payDay: signatory.defaultPayDay || 5,
      payMethod: 'BANK_TRANSFER',
      probationSalaryPercent: 100,
      baseSalary: emp.baseSalary || '0',
      insuranceSalary: emp.insuranceSalary || emp.baseSalary || '0',
      lunchAllowance: emp.lunchAllowance || '0',
      phoneAllowance: emp.phoneAllowance || '0',
      uniformAllowance: emp.uniformAllowance || '0',
      transportAllowance: emp.transportAllowance || '0',
      positionAllowance: emp.positionAllowance || '0',
      otherAllowance: emp.otherAllowance || '0',
      enableInsurance: emp.enableInsurance,
      note: '',
      createdAt: today,
      updatedAt: today,
    };

    if (activeKind === 'ADDENDUM') {
      const addendum: LaborContractAddendum = sampleAddendum ?? {
        id: 'sample_pl',
        companyId: company.id,
        employeeId: emp.id,
        contractId: contract.id,
        contractNumberRef: contract.contractNumber,
        contractSignedDateRef: contract.signedDate,
        addendumNumber: `PL01/${contract.contractNumber.replace(/\//g, '-')}`,
        signedDate: today,
        effectiveDate: today,
        reasonType: 'SALARY_ADJUSTMENT',
        reasonText: 'Điều chỉnh tăng mức lương cơ bản theo đánh giá năng lực định kỳ.',
        oldPosition: contract.position,
        oldDepartment: contract.department,
        oldBaseSalary: contract.baseSalary,
        oldInsuranceSalary: contract.insuranceSalary,
        oldLunchAllowance: contract.lunchAllowance,
        oldPhoneAllowance: contract.phoneAllowance,
        oldUniformAllowance: contract.uniformAllowance,
        oldTransportAllowance: contract.transportAllowance,
        oldPositionAllowance: contract.positionAllowance,
        oldOtherAllowance: contract.otherAllowance,
        newPosition: contract.position,
        newDepartment: contract.department,
        newBaseSalary: String(Number(contract.baseSalary || 0) + 2000000),
        newInsuranceSalary: String(Number(contract.insuranceSalary || 0) + 1000000),
        newLunchAllowance: contract.lunchAllowance,
        newPhoneAllowance: contract.phoneAllowance,
        newUniformAllowance: contract.uniformAllowance,
        newTransportAllowance: contract.transportAllowance,
        newPositionAllowance: contract.positionAllowance,
        newOtherAllowance: contract.otherAllowance,
        representativeName: contract.representativeName,
        representativeTitle: contract.representativeTitle,
        otherTerms: '',
        appliedToPayroll: false,
        createdAt: today,
        updatedAt: today,
      };
      return sanitizeHrTemplateHtml(
        buildContractAddendumBodyHtml({
          company,
          signatory,
          employee: emp,
          contract,
          addendum,
          customTemplateHtml: htmlContent,
        })
      );
    }

    return sanitizeHrTemplateHtml(
      buildLaborContractBodyHtml({
        company,
        signatory,
        employee: emp,
        contract,
        customTemplateHtml: htmlContent,
      })
    );
  }, [open, htmlContent, activeKind, company, signatory, sampleEmployee, sampleContract, sampleAddendum]);

  if (!open) return null;

  const handleUploadFile = async (file: File | null) => {
    if (!file) return;
    setUploading(true);
    try {
      const parsed = await parseUploadedHrTemplateFile(file);
      setHtmlContent(parsed.html);
      setSourceFileName(file.name);
      if (!name.trim()) {
        setName(file.name.replace(/\.[^.]+$/, ''));
      }
      setEnabled(true);
      onNotify(
        `Đã nạp mẫu "${file.name}" (${parsed.detectedPlaceholders.length} biến trộn tự động được nhận diện). Bấm "Xem trước A4" để kiểm tra rồi Lưu.`,
        'success'
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Không đọc được file mẫu hợp đồng.',
        'error'
      );
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleInsertPlaceholder = (token: string) => {
    const el = textareaRef.current;
    if (el && viewMode === 'EDIT') {
      const start = el.selectionStart ?? htmlContent.length;
      const end = el.selectionEnd ?? htmlContent.length;
      const next = htmlContent.slice(0, start) + token + htmlContent.slice(end);
      setHtmlContent(next);
      window.requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(start + token.length, start + token.length);
      });
    } else if (navigator.clipboard) {
      void navigator.clipboard.writeText(token);
      onNotify(`Đã sao chép biến trộn ${token}`, 'info');
    }
  };

  const handleLoadStarterTemplate = () => {
    setHtmlContent(getDefaultStarterMergeTemplateHtml(activeKind));
    setSourceFileName('Mau_Chuan_HeThong.html');
    setEnabled(true);
    onNotify('Đã nạp khung mẫu chuẩn có sẵn biến trộn để bạn tùy chỉnh câu chữ theo Công ty.', 'info');
  };

  const handleSave = async () => {
    const cleaned = sanitizeHrTemplateHtml(htmlContent);
    if (!cleaned) {
      onNotify('Vui lòng tải file mẫu (.docx / .html / .txt) hoặc nhập nội dung mẫu trước khi lưu.', 'error');
      return;
    }
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const item: HrCustomTemplateItem = {
        name:
          name.trim() ||
          (activeKind === 'CONTRACT'
            ? 'Mẫu Hợp đồng lao động của Công ty'
            : 'Mẫu Phụ lục HĐLĐ của Công ty'),
        sourceFileName: sourceFileName || 'Mau_Tuy_Chinh.html',
        htmlContent: cleaned,
        enabled,
        updatedAt: now,
      };
      const next: HrCustomTemplates = {
        companyId: company.id,
        contractTemplate:
          activeKind === 'CONTRACT' ? item : customTemplates?.contractTemplate,
        addendumTemplate:
          activeKind === 'ADDENDUM' ? item : customTemplates?.addendumTemplate,
        updatedAt: now,
      };
      await onSaveCustomTemplates(next);
      onNotify(
        `Đã lưu ${activeKind === 'CONTRACT' ? 'Mẫu Hợp đồng lao động' : 'Mẫu Phụ lục HĐLĐ'} riêng của Công ty.`,
        'success'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveCurrentTemplate = async () => {
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const next: HrCustomTemplates = {
        companyId: company.id,
        contractTemplate:
          activeKind === 'CONTRACT' ? undefined : customTemplates?.contractTemplate,
        addendumTemplate:
          activeKind === 'ADDENDUM' ? undefined : customTemplates?.addendumTemplate,
        updatedAt: now,
      };
      await onSaveCustomTemplates(next);
      setHtmlContent('');
      setSourceFileName('');
      onNotify('Đã xóa mẫu tùy chỉnh và chuyển về Mẫu chuẩn hệ thống.', 'info');
    } finally {
      setSaving(false);
    }
  };

  const existingSaved =
    activeKind === 'CONTRACT'
      ? customTemplates?.contractTemplate
      : customTemplates?.addendumTemplate;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-6xl h-[92vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <FileText className="w-4 h-4 text-blue-700" />
              Nhập &amp; Quản lý Form Hợp đồng lao động riêng của Công ty
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Tải lên file Word (<strong>.docx</strong>), HTML (<strong>.html</strong>) hoặc văn bản (<strong>.txt</strong>) có gắn biến trộn <code className="px-1 py-0.5 rounded bg-slate-200/70 text-slate-800">{'{{HO_TEN_NLD}}'}</code> — hệ thống tự động điền thông tin từng nhân sự khi in A4 &amp; xuất Word.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-slate-400 hover:bg-slate-200 hover:text-slate-700"
            aria-label="Đóng"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Sub-tab & Action Bar */}
        <div className="px-5 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5 bg-white shrink-0">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveKind('CONTRACT')}
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-medium transition-colors ${
                activeKind === 'CONTRACT'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              Mẫu Hợp đồng lao động
              {customTemplates?.contractTemplate?.enabled && (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveKind('ADDENDUM')}
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-medium transition-colors ${
                activeKind === 'ADDENDUM'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              Mẫu Phụ lục HĐLĐ
              {customTemplates?.addendumTemplate?.enabled && (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              )}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".docx,.html,.htm,.txt,.doc"
              className="hidden"
              onChange={(e) => void handleUploadFile(e.target.files?.[0] ?? null)}
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              {uploading ? 'Đang đọc file...' : 'Tải file mẫu lên (.docx / .html / .txt)'}
            </button>
            <button
              type="button"
              onClick={() => {
                downloadStarterMergeTemplateDoc(activeKind);
                onNotify(
                  'Đã tải file Word mẫu có sẵn biến trộn. Bạn sửa trong Word, lưu dạng .docx rồi tải lên lại nhé.',
                  'info'
                );
              }}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-slate-500" />
              Tải mẫu biến trộn (.doc)
            </button>
            <button
              type="button"
              onClick={handleLoadStarterTemplate}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
              Nạp khung mẫu chuẩn
            </button>
          </div>
        </div>

        {/* Body: Left Editor/Preview + Right Merge Token Reference */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
          {/* Left 8 cols */}
          <div className="lg:col-span-8 flex flex-col min-h-0 border-b lg:border-b-0 lg:border-r border-slate-200">
            {/* Template meta bar */}
            <div className="px-4 py-2.5 bg-slate-50/70 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5 text-xs shrink-0">
              <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[200px]">
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Tên mẫu hợp đồng..."
                  className="h-8 px-2.5 rounded border border-slate-300 bg-white text-xs font-medium flex-1 min-w-[180px]"
                />
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => setEnabled(e.target.checked)}
                    className="rounded accent-slate-900"
                  />
                  Dùng làm mẫu mặc định khi in
                </label>
              </div>

              <div className="inline-flex rounded-md border border-slate-300 bg-white p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setViewMode('EDIT')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded font-medium ${
                    viewMode === 'EDIT'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <FileCode2 className="w-3 h-3" />
                  Nội dung mẫu
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('PREVIEW')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded font-medium ${
                    viewMode === 'PREVIEW'
                      ? 'bg-blue-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Eye className="w-3 h-3" />
                  Xem trước A4
                </button>
              </div>
            </div>

            {viewMode === 'EDIT' ? (
              <div className="flex-1 min-h-0 flex flex-col p-3.5 gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                  <span>
                    {sourceFileName ? (
                      <>
                        Nguồn file: <strong className="text-slate-700">{sourceFileName}</strong> ·{' '}
                      </>
                    ) : null}
                    Nhận diện <strong className="num text-blue-700">{detectedTokensCount}</strong> biến trộn tự động.
                  </span>
                  <span>Bấm vào bất kỳ biến trộn nào bên phải để chèn tại vị trí con trỏ.</span>
                </div>
                <textarea
                  ref={textareaRef}
                  value={htmlContent}
                  onChange={(e) => setHtmlContent(e.target.value)}
                  placeholder='Bấm "Tải file mẫu lên (.docx / .html / .txt)" hoặc "Nạp khung mẫu chuẩn" ở thanh trên để bắt đầu...'
                  className="flex-1 w-full rounded-lg border border-slate-300 p-3 text-xs font-mono leading-relaxed text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/30 resize-none"
                />
              </div>
            ) : (
              <div className="flex-1 min-h-0 overflow-y-auto bg-slate-200/80 p-4">
                {previewHtml ? (
                  <div
                    className="mx-auto bg-white shadow-md border border-slate-300 hr-legal-doc"
                    style={{
                      width: '210mm',
                      maxWidth: '100%',
                      minHeight: '260mm',
                      padding: '15mm 15mm 15mm 20mm',
                    }}
                    dangerouslySetInnerHTML={{ __html: previewHtml }}
                  />
                ) : (
                  <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-xs text-slate-500 max-w-md mx-auto mt-10">
                    Chưa có nội dung mẫu. Hãy bấm <strong>&quot;Tải file mẫu lên&quot;</strong> hoặc{' '}
                    <strong>&quot;Nạp khung mẫu chuẩn&quot;</strong> để xem trước bản A4.
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right 4 cols: Clickable Placeholder Chips */}
          <div className="lg:col-span-4 flex flex-col min-h-0 bg-slate-50/50">
            <div className="px-3.5 py-2.5 border-b border-slate-200 space-y-2 shrink-0">
              <div className="text-xs font-semibold text-slate-800">
                Biến trộn tự động ({placeholders.length})
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Gõ đúng mã <code className="text-slate-700">{'{{TEN_BIEN}}'}</code> trong file Word (.docx) hoặc bấm trực tiếp bên dưới để chèn.
              </p>
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() => setGroupFilter('ALL')}
                  className={`px-2 py-0.5 rounded text-[10px] font-medium border ${
                    groupFilter === 'ALL'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  Tất cả
                </button>
                {availableGroups.map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGroupFilter(g)}
                    className={`px-2 py-0.5 rounded text-[10px] font-medium border ${
                      groupFilter === g
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {GROUP_LABELS[g]}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-1.5">
              {filteredPlaceholders.map((p) => {
                const usedInDoc = htmlContent.includes(p.token);
                return (
                  <button
                    key={p.token}
                    type="button"
                    onClick={() => handleInsertPlaceholder(p.token)}
                    className={`w-full text-left px-2.5 py-1.5 rounded-md border transition-colors flex items-center justify-between gap-2 ${
                      usedInDoc
                        ? 'border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100/70'
                        : 'border-slate-200 bg-white hover:bg-blue-50/60 hover:border-blue-200'
                    }`}
                    title={`Bấm để chèn ${p.token}`}
                  >
                    <div className="min-w-0">
                      <div className="text-[11px] font-mono font-semibold text-blue-800 truncate">
                        {p.token}
                      </div>
                      <div className="text-[11px] text-slate-600 truncate">{p.label}</div>
                    </div>
                    <span className="shrink-0 text-slate-400">
                      {usedInDoc ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div>
            {existingSaved && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleRemoveCurrentTemplate()}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-red-200 bg-white text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Xóa mẫu này (dùng lại mẫu chuẩn)
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              Đóng
            </button>
            <button
              type="button"
              disabled={saving || !htmlContent.trim()}
              onClick={() => void handleSave()}
              className="h-8 px-4 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50"
            >
              {saving
                ? 'Đang lưu...'
                : activeKind === 'CONTRACT'
                ? 'Lưu Mẫu Hợp đồng lao động'
                : 'Lưu Mẫu Phụ lục HĐLĐ'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
