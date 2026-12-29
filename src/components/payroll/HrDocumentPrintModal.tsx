import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, FileCog, FileText, Printer, X } from 'lucide-react';
import { CompanyProfile } from '../../types/inventory';
import {
  HrCompanySignatory,
  HrCustomTemplates,
  LaborContract,
  LaborContractAddendum,
  PayrollEmployee,
} from '../../types/payroll';
import {
  buildContractAddendumBodyHtml,
  buildEmployeeDossierBodyHtml,
  buildLaborContractBodyHtml,
  downloadHtmlAsWordDoc,
  wrapStandaloneLegalDocHtml,
} from '../../utils/hrDocuments';
import { sanitizeHrTemplateHtml } from '../../utils/hrTemplateEngine';

export type HrPrintRequest =
  | { kind: 'CONTRACT'; employee: PayrollEmployee; contract: LaborContract }
  | {
      kind: 'ADDENDUM';
      employee: PayrollEmployee;
      contract: LaborContract;
      addendum: LaborContractAddendum;
    }
  | { kind: 'DOSSIER'; employee: PayrollEmployee };

interface HrDocumentPrintModalProps {
  request: HrPrintRequest | null;
  onClose: () => void;
  company: CompanyProfile;
  signatory: HrCompanySignatory;
  contracts: LaborContract[];
  addenda: LaborContractAddendum[];
  customTemplates?: HrCustomTemplates | null;
  onOpenTemplateManager?: (tab: 'CONTRACT' | 'ADDENDUM') => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const HrDocumentPrintModal: React.FC<HrDocumentPrintModalProps> = ({
  request,
  onClose,
  company,
  signatory,
  contracts,
  addenda,
  customTemplates,
  onOpenTemplateManager,
  onNotify,
}) => {
  const [printing, setPrinting] = useState(false);

  const availableCustomItem = useMemo(() => {
    if (!request || !customTemplates) return null;
    if (request.kind === 'CONTRACT' && customTemplates.contractTemplate?.htmlContent) {
      return customTemplates.contractTemplate;
    }
    if (request.kind === 'ADDENDUM' && customTemplates.addendumTemplate?.htmlContent) {
      return customTemplates.addendumTemplate;
    }
    return null;
  }, [request, customTemplates]);

  const [templateSource, setTemplateSource] = useState<'STANDARD' | 'CUSTOM'>('STANDARD');

  useEffect(() => {
    if (availableCustomItem?.enabled) {
      setTemplateSource('CUSTOM');
    } else {
      setTemplateSource('STANDARD');
    }
  }, [availableCustomItem, request]);

  // Keep body.hr-doc-printing active while preview modal is open so both the Print button AND Ctrl+P print cleanly across multiple A4 pages
  useEffect(() => {
    if (!request) return;
    document.body.classList.add('hr-doc-printing');
    const handleAfterPrint = () => setPrinting(false);
    window.addEventListener('afterprint', handleAfterPrint);
    return () => {
      document.body.classList.remove('hr-doc-printing');
      window.removeEventListener('afterprint', handleAfterPrint);
    };
  }, [request]);

  const docMeta = useMemo(() => {
    if (!request) return null;
    const customHtmlToUse =
      templateSource === 'CUSTOM' && availableCustomItem?.htmlContent
        ? availableCustomItem.htmlContent
        : undefined;

    if (request.kind === 'CONTRACT') {
      const bodyHtml = sanitizeHrTemplateHtml(
        buildLaborContractBodyHtml({
          company,
          signatory,
          employee: request.employee,
          contract: request.contract,
          customTemplateHtml: customHtmlToUse,
        })
      );
      const safeNo = request.contract.contractNumber.replace(/[^a-zA-Z0-9_-]/g, '_');
      const title = `Hợp đồng lao động — ${request.contract.contractNumber}`;
      return {
        title,
        subtitle: `${request.employee.code} · ${request.employee.fullName}`,
        fileName: `HDLD_${safeNo}_${request.employee.code}.doc`,
        bodyHtml,
        standaloneHtml: wrapStandaloneLegalDocHtml(title, bodyHtml),
      };
    }

    if (request.kind === 'ADDENDUM') {
      const bodyHtml = sanitizeHrTemplateHtml(
        buildContractAddendumBodyHtml({
          company,
          signatory,
          employee: request.employee,
          contract: request.contract,
          addendum: request.addendum,
          customTemplateHtml: customHtmlToUse,
        })
      );
      const safeNo = request.addendum.addendumNumber.replace(/[^a-zA-Z0-9_-]/g, '_');
      const title = `Phụ lục Hợp đồng lao động — ${request.addendum.addendumNumber}`;
      return {
        title,
        subtitle: `${request.employee.code} · ${request.employee.fullName}`,
        fileName: `PhuLuc_HDLD_${safeNo}_${request.employee.code}.doc`,
        bodyHtml,
        standaloneHtml: wrapStandaloneLegalDocHtml(title, bodyHtml),
      };
    }

    const bodyHtml = sanitizeHrTemplateHtml(
      buildEmployeeDossierBodyHtml({
        company,
        employee: request.employee,
        contracts,
        addenda,
      })
    );
    const title = `Phiếu Hồ sơ nhân sự — ${request.employee.fullName}`;
    return {
      title,
      subtitle: `${request.employee.code} · ${request.employee.position}`,
      fileName: `HoSoNhanSu_${request.employee.code}.doc`,
      bodyHtml,
      standaloneHtml: wrapStandaloneLegalDocHtml(title, bodyHtml),
    };
  }, [request, company, signatory, contracts, addenda, templateSource, availableCustomItem]);

  if (!request || !docMeta) return null;

  const handlePrintA4 = () => {
    setPrinting(true);
    document.body.classList.add('hr-doc-printing');
    window.requestAnimationFrame(() => {
      try {
        window.print();
      } catch {
        onNotify(
          'Trình duyệt không mở được hộp thoại in trực tiếp. Vui lòng dùng "Tải file Word (.doc)" để in.',
          'error'
        );
      } finally {
        window.setTimeout(() => setPrinting(false), 800);
      }
    });
  };

  const handleDownloadWord = () => {
    downloadHtmlAsWordDoc(docMeta.standaloneHtml, docMeta.fileName);
    onNotify(
      `Đã tải file Word "${docMeta.fileName}". Bạn có thể mở chỉnh sửa hoặc in trong Microsoft Word.`,
      'success'
    );
  };

  return (
    <>
      <style>{`@media print { @page { size: A4 portrait; margin: 16mm 16mm 16mm 22mm; } }`}</style>
      <div
        className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-2 sm:p-5 print:hidden"
        role="dialog"
        aria-modal="true"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div className="bg-white border border-slate-200 rounded-xl w-full max-w-5xl h-[93vh] flex flex-col overflow-hidden shadow-2xl">
          {/* Toolbar */}
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
                <FileText className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-900 truncate">{docMeta.title}</h3>
                <p className="text-xs text-slate-500 truncate">
                  {docMeta.subtitle} · Khổ giấy A4 dọc (lề chuẩn 22/16/16/16 mm)
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {request.kind !== 'DOSSIER' && availableCustomItem && (
                <div className="inline-flex rounded-md border border-slate-300 bg-white p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setTemplateSource('STANDARD')}
                    className={`px-2 py-1 rounded font-medium transition-colors ${
                      templateSource === 'STANDARD'
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Mẫu chuẩn
                  </button>
                  <button
                    type="button"
                    onClick={() => setTemplateSource('CUSTOM')}
                    className={`px-2 py-1 rounded font-medium transition-colors ${
                      templateSource === 'CUSTOM'
                        ? 'bg-blue-700 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                    title={availableCustomItem.name}
                  >
                    Mẫu Công ty
                  </button>
                </div>
              )}

              {request.kind !== 'DOSSIER' && onOpenTemplateManager && (
                <button
                  type="button"
                  onClick={() => {
                    const kind = request.kind === 'ADDENDUM' ? 'ADDENDUM' : 'CONTRACT';
                    onClose();
                    onOpenTemplateManager(kind);
                  }}
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                  title="Tải lên hoặc chỉnh sửa form Hợp đồng lao động riêng của Công ty"
                >
                  <FileCog className="w-3.5 h-3.5 text-slate-500" />
                  Mẫu HĐ riêng
                </button>
              )}

              <button
                type="button"
                onClick={handleDownloadWord}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-blue-200 bg-blue-50 text-xs font-medium text-blue-800 hover:bg-blue-100 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Tải file Word (.doc)
              </button>
              <button
                type="button"
                disabled={printing}
                onClick={handlePrintA4}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                {printing ? 'Đang mở hộp thoại in...' : 'In / Lưu PDF A4'}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-md text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                aria-label="Đóng xem trước"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Authentic A4 Paper Preview */}
          <div className="flex-1 min-h-0 bg-slate-200/85 overflow-y-auto py-6 px-3 sm:px-6">
            <div
              className="mx-auto bg-white shadow-lg border border-slate-300/90 hr-legal-doc"
              style={{
                width: '210mm',
                maxWidth: '100%',
                minHeight: '297mm',
                padding: '16mm 16mm 16mm 22mm',
              }}
              dangerouslySetInnerHTML={{ __html: docMeta.bodyHtml }}
            />
          </div>
        </div>
      </div>

      {/* Multi-page-safe Print Portal mounted directly on document.body */}
      {typeof document !== 'undefined' &&
        createPortal(
          <div
            className="hr-doc-print-portal hidden print:block hr-legal-doc"
            dangerouslySetInnerHTML={{ __html: docMeta.bodyHtml }}
          />,
          document.body
        )}
    </>
  );
};
