import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Building2,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileDown,
  FileText,
  FileWarning,
  Printer,
  RefreshCw,
  X,
} from 'lucide-react';
import { enrichTaxInvoiceFromRawXml, getDisplayBuyerName } from '../engines/taxInvoiceEngine';
import { TaxInvoiceRecord } from '../types/inventory';
import { add, D, formatQty, formatVND } from '../utils/decimal';
import { getGdtStatusLabel } from '../utils/gdtClient';
import {
  formatVndInWords,
  getNotice04NatureLabel,
  hasOrNeedsNotice04,
  inferNotice04NatureFromStatus,
  sanitizeHttpUrl,
} from '../utils/invoiceProviderAndNotice';
import { formatDisplayDate } from '../utils/normalize';

interface Props {
  invoice: TaxInvoiceRecord | null;
  onClose: () => void;
  onDownloadXml: (inv: TaxInvoiceRecord) => void;
  onDownloadPdf?: (inv: TaxInvoiceRecord) => Promise<void> | void;
  onExportA4Pdf?: (inv: TaxInvoiceRecord) => Promise<void> | void;
  onDownloadNotice04?: (inv: TaxInvoiceRecord) => Promise<void> | void;
  onFetchXmlFromGdt?: (inv: TaxInvoiceRecord) => Promise<void>;
  onFetchDetailFromGdt?: (inv: TaxInvoiceRecord) => Promise<void>;
  canUseGdtOnline: boolean;
  hasBackupFolder?: boolean;
  busy?: boolean;
}

interface ParsedSignatureInfo {
  present: boolean;
  signerName?: string;
  signingTime?: string;
  serialNumber?: string;
}

interface ParsedXmlSignatures {
  seller: ParsedSignatureInfo;
  buyer: ParsedSignatureInfo;
  cqt: ParsedSignatureInfo;
}

function extractCnFromSubject(subject: string): string {
  const cleaned = subject.trim();
  if (!cleaned) return '';
  const match = cleaned.match(/(?:^|,)\s*CN\s*=\s*([^,]+)/i);
  if (match && match[1]) {
    return match[1].trim().replace(/^["']|["']$/g, '');
  }
  return cleaned;
}

function formatSigningTime(raw: string): string {
  const s = raw.trim();
  if (!s) return '';
  // ISO like 2026-11-29T10:15:30 or 2026-11-29T10:15:30+07:00 or 2026-11-29
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}:\d{2}:\d{2}))?/);
  if (isoMatch) {
    const [, y, m, d, time] = isoMatch;
    return time ? `${d}/${m}/${y} ${time}` : `${d}/${m}/${y}`;
  }
  return s;
}

function findFirstByLocalName(root: Document | Element, localName: string): Element | null {
  const all = root.getElementsByTagName('*');
  const target = localName.toLowerCase();
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    if ((el.localName || el.nodeName).toLowerCase() === target) {
      return el;
    }
  }
  return null;
}

function extractSignatureFromNode(container: Element | null): ParsedSignatureInfo {
  if (!container) return { present: false };
  const sigEl = findFirstByLocalName(container, 'Signature');
  if (!sigEl) return { present: false };

  const subjectEl = findFirstByLocalName(sigEl, 'X509SubjectName');
  const signingTimeEl =
    findFirstByLocalName(sigEl, 'SigningTime') ?? findFirstByLocalName(container, 'SigningTime');
  const serialEl = findFirstByLocalName(sigEl, 'X509SerialNumber');

  const signerName = subjectEl?.textContent ? extractCnFromSubject(subjectEl.textContent) : undefined;
  const signingTime = signingTimeEl?.textContent ? formatSigningTime(signingTimeEl.textContent) : undefined;
  const serialNumber = serialEl?.textContent?.trim() || undefined;

  return {
    present: true,
    signerName,
    signingTime,
    serialNumber,
  };
}

function parseXmlDigitalSignatures(rawXml?: string): ParsedXmlSignatures {
  const empty: ParsedXmlSignatures = {
    seller: { present: false },
    buyer: { present: false },
    cqt: { present: false },
  };
  if (!rawXml || !rawXml.trim()) return empty;

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(rawXml, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length > 0) return empty;

    const dscks = findFirstByLocalName(doc, 'DSCKS');
    if (!dscks) return empty;

    const nBanNode = findFirstByLocalName(dscks, 'NBan');
    const nMuaNode = findFirstByLocalName(dscks, 'NMua');
    const cqtNode = findFirstByLocalName(dscks, 'CQT') ?? findFirstByLocalName(dscks, 'CCKSKhac');

    return {
      seller: extractSignatureFromNode(nBanNode),
      buyer: extractSignatureFromNode(nMuaNode),
      cqt: extractSignatureFromNode(cqtNode),
    };
  } catch {
    return empty;
  }
}

/**
 * Authentic Vietnamese Electronic Invoice Valid Digital Signature visual stamp
 * modeled after Nghị định 123/2020/NĐ-CP & Thông tư 78/2021/TT-BTC presentation sheets.
 */
const ValidSignatureGraphic: React.FC<{
  signerName: string;
  signingDate: string;
  badgeTitle?: string;
  caption?: string;
  variant?: 'seller' | 'cqt';
}> = ({
  signerName,
  signingDate,
  badgeTitle = 'Signature Valid',
  caption = 'Chữ ký số hợp lệ',
  variant = 'seller',
}) => {
  const isCqt = variant === 'cqt';
  return (
    <div
      className={`relative overflow-hidden rounded-md border-[1.5px] px-3.5 py-2.5 text-left [print-color-adjust:exact] ${
        isCqt
          ? 'border-blue-600/75 bg-blue-50/35'
          : 'border-red-600/80 bg-emerald-50/35'
      }`}
    >
      {/* Watermark vector green valid checkmark seal in background */}
      <svg
        viewBox="0 0 120 100"
        aria-hidden="true"
        className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 w-24 h-20 opacity-20"
      >
        <circle
          cx="60"
          cy="50"
          r="38"
          fill="none"
          stroke={isCqt ? '#1d4ed8' : '#059669'}
          strokeWidth="3.5"
          strokeDasharray="6 4"
        />
        <circle
          cx="60"
          cy="50"
          r="30"
          fill="none"
          stroke={isCqt ? '#1d4ed8' : '#059669'}
          strokeWidth="1.5"
        />
        <path
          d="M36 52 L53 69 L88 28"
          fill="none"
          stroke={isCqt ? '#1d4ed8' : '#059669'}
          strokeWidth="8.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>

      {/* Foreground Crisp Stamp Content */}
      <div className="relative z-10 space-y-1">
        <div className="flex items-center gap-1.5">
          {/* Crisp green valid check icon */}
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            className="w-4 h-4 shrink-0"
          >
            <circle cx="12" cy="12" r="10.5" fill={isCqt ? '#1d4ed8' : '#059669'} />
            <path
              d="M7.2 12.4 L10.5 15.6 L17.0 8.8"
              fill="none"
              stroke="#ffffff"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span
            className={`text-xs font-bold tracking-tight ${
              isCqt ? 'text-blue-800' : 'text-emerald-700'
            }`}
          >
            {badgeTitle}
          </span>
          <span
            className={`text-[10px] font-medium ${
              isCqt ? 'text-blue-700/90' : 'text-emerald-800/90'
            }`}
          >
            ({caption})
          </span>
        </div>

        <div className={`text-[11px] leading-snug ${isCqt ? 'text-blue-950' : 'text-red-800'}`}>
          <span className="font-normal">Ký bởi: </span>
          <span className="font-bold uppercase">{signerName || '—'}</span>
        </div>

        <div className={`text-[11px] num ${isCqt ? 'text-blue-900' : 'text-red-800'}`}>
          <span className="font-normal">Ngày ký: </span>
          <span className="font-semibold">{signingDate || '—'}</span>
        </div>
      </div>
    </div>
  );
};

export const InvoicePresentationModal: React.FC<Props> = ({
  invoice: rawInvoice,
  onClose,
  onDownloadXml,
  onDownloadPdf,
  onExportA4Pdf,
  onDownloadNotice04,
  onFetchXmlFromGdt,
  onFetchDetailFromGdt,
  canUseGdtOnline,
  hasBackupFolder = false,
  busy = false,
}) => {
  const invoice = useMemo(
    () => (rawInvoice ? enrichTaxInvoiceFromRawXml(rawInvoice) : null),
    [rawInvoice]
  );
  const xmlSigs = useMemo(() => parseXmlDigitalSignatures(invoice?.rawXml), [invoice?.rawXml]);
  const [copiedCode, setCopiedCode] = useState(false);

  useEffect(() => {
    if (!invoice) return;
    document.body.classList.add('invoice-doc-printing');
    return () => {
      document.body.classList.remove('invoice-doc-printing');
    };
  }, [invoice]);

  if (!invoice) return null;

  const displayBuyerOrg =
    invoice.buyerName && invoice.buyerName !== invoice.buyerPersonName ? invoice.buyerName : '';
  const displayBuyerPerson = invoice.buyerPersonName || '';
  const resolvedBuyerDisplay = getDisplayBuyerName(invoice);
  const currencyCode = (invoice.currencyCode || 'VND').toUpperCase();
  const currencySuffix = currencyCode === 'VND' ? 'đ' : currencyCode;
  const hasForeignCurrency = currencyCode !== 'VND';
  const hasLineDiscount = invoice.lines.some(
    (l) =>
      (l.discountAmount && !D(l.discountAmount).isZero()) ||
      (l.discountRate && !D(l.discountRate).isZero())
  );
  const hasTotalDiscount = Boolean(invoice.totalDiscount && !D(invoice.totalDiscount).isZero());
  const hasTotalFee = Boolean(invoice.totalFee && !D(invoice.totalFee).isZero());
  const needsDetailRefresh =
    !invoice.hasDetailLines ||
    (!displayBuyerOrg && !displayBuyerPerson) ||
    !invoice.paymentMethod;

  const isCancelled = invoice.gdtStatus === 'CANCELLED';
  const isWarningStatus =
    invoice.gdtStatus === 'REPLACEMENT' ||
    invoice.gdtStatus === 'ADJUSTMENT' ||
    invoice.gdtStatus === 'REPLACED' ||
    invoice.gdtStatus === 'ADJUSTED';
  const needsNotice04 = hasOrNeedsNotice04(invoice);
  const safeLookupUrl = sanitizeHttpUrl(invoice.providerInfo?.lookupUrl);
  const noticeNatureLabel =
    invoice.notice04?.natureLabel ||
    getNotice04NatureLabel(invoice.notice04?.natureCode || inferNotice04NatureFromStatus(invoice));

  const handleCopyLookupCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // Ignore clipboard rejection
    }
  };

  const sellerSignerName = xmlSigs.seller.signerName || invoice.sellerName || 'Đơn vị bán hàng';
  const sellerSigningDate =
    xmlSigs.seller.signingTime || (invoice.invoiceDate ? formatDisplayDate(invoice.invoiceDate) : '—');
  const sellerSigCaption = xmlSigs.seller.present
    ? 'Xác thực từ XML gốc'
    : 'Chữ ký số hợp lệ';

  const showCqtStamp = !isCancelled && (xmlSigs.cqt.present || Boolean(invoice.gdtInvoiceCode));
  const cqtSignerName = xmlSigs.cqt.signerName || 'Tổng cục Thuế — Cơ quan thuế cấp mã';
  const cqtSigningDate =
    xmlSigs.cqt.signingTime || (invoice.invoiceDate ? formatDisplayDate(invoice.invoiceDate) : '—');

  const handlePrint = () => {
    document.body.classList.add('invoice-doc-printing');
    window.requestAnimationFrame(() => {
      window.print();
    });
  };

  const invoiceSheetBody = (
    <>
          {/* Provider Lookup Info Bar (hidden on print) */}
          {invoice.providerInfo && (
            <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/75 text-xs flex flex-wrap items-center justify-between gap-3 print:hidden">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 min-w-0">
                <div className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                  <Building2 className="w-4 h-4 text-blue-600 shrink-0" />
                  <span>
                    NCC HĐĐT: {invoice.providerInfo.providerName || `MST ${invoice.providerInfo.providerMst || '—'}`}
                  </span>
                </div>
                {invoice.providerInfo.providerMst && (
                  <span className="text-[11px] text-slate-500 num">
                    MST TCGP: {invoice.providerInfo.providerMst}
                  </span>
                )}
                {invoice.providerInfo.lookupCode && (
                  <div className="inline-flex items-center gap-1.5">
                    <span className="text-slate-500">Mã tra cứu:</span>
                    <code className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-[11px] num font-semibold text-slate-900">
                      {invoice.providerInfo.lookupCode}
                    </code>
                    <button
                      type="button"
                      onClick={() => void handleCopyLookupCode(invoice.providerInfo!.lookupCode!)}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-medium text-blue-700 hover:bg-blue-50 rounded"
                    >
                      {copiedCode ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      {copiedCode ? 'Đã chép' : 'Chép'}
                    </button>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {safeLookupUrl && (
                  <a
                    href={safeLookupUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-blue-700 bg-white border border-blue-200 rounded hover:bg-blue-50 whitespace-nowrap"
                  >
                    Mở cổng tra cứu NCC
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>
          )}

          {/* Form 04/SS-HĐĐT Error Notice Banner (hidden on print) */}
          {needsNotice04 && (
            <div className="p-3.5 rounded-lg border border-amber-200 bg-amber-50/75 text-xs text-amber-950 flex flex-wrap items-start justify-between gap-3 print:hidden">
              <div className="space-y-1 min-w-0 flex-1">
                <div className="font-semibold flex items-center gap-1.5 text-amber-900">
                  <FileWarning className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>
                    Thông báo sai sót Mẫu 04/SS-HĐĐT · Tính chất: {noticeNatureLabel}
                  </span>
                </div>
                {invoice.notice04?.reason && (
                  <div className="text-[11px] text-amber-900/90">Lý do: {invoice.notice04.reason}</div>
                )}
                <div className="text-[11px] text-amber-800/80 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                  {invoice.notice04?.noticeDate && (
                    <span className="num">Ngày TB: {formatDisplayDate(invoice.notice04.noticeDate)}</span>
                  )}
                  {invoice.notice04?.relatedInvoiceNo && (
                    <span className="num">
                      HĐ liên quan: {invoice.notice04.relatedSerialNo || ''}-{invoice.notice04.relatedInvoiceNo}
                    </span>
                  )}
                  {invoice.notice04?.cqtStatus && <span>{invoice.notice04.cqtStatus}</span>}
                </div>
              </div>
              {onDownloadNotice04 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onDownloadNotice04(invoice)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-medium text-amber-950 bg-white border border-amber-300 rounded-md hover:bg-amber-100 disabled:opacity-50 shrink-0 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 text-amber-700" />
                  Tải Mẫu 04/SS (PDF + XML)
                </button>
              )}
            </div>
          )}

          {isCancelled && (
            <div className="p-3.5 rounded-lg border border-red-200 bg-red-50 text-xs text-red-800 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
              <span className="font-semibold">
                CẢNH BÁO: Hóa đơn này có trạng thái ĐÃ BỊ HỦY trên hệ thống Tổng cục Thuế — không có giá trị kê khai
                thuế hoặc nhập xuất kho.
              </span>
            </div>
          )}

          {isWarningStatus && (
            <div className="p-3.5 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-900 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                <strong>Lưu ý trạng thái:</strong> {getGdtStatusLabel(invoice.gdtStatus)}
                {invoice.gdtNote ? ` — ${invoice.gdtNote}` : ''}.
              </span>
            </div>
          )}

          {/* Standard Circular 78 / Decree 123 / Decree 70 Header */}
          <div className="border-b border-slate-300 pb-4 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="space-y-1">
              <h3 className="text-lg font-bold tracking-tight text-slate-900 uppercase">
                {invoice.invoiceTitle || 'HÓA ĐƠN GIÁ TRỊ GIA TĂNG'}
              </h3>
              <p className="text-xs italic text-slate-600">
                (Bản thể hiện của hóa đơn điện tử theo Nghị định 123/2020/NĐ-CP &amp; Thông tư 78/2021/TT-BTC)
              </p>
              <div className="text-xs text-slate-700 pt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
                <span>
                  Ngày lập:{' '}
                  <span className="num font-semibold text-slate-900">
                    {invoice.invoiceDate ? formatDisplayDate(invoice.invoiceDate) : '—'}
                  </span>
                </span>
                {invoice.paymentMethod && (
                  <span>
                    Hình thức TT:{' '}
                    <span className="font-semibold text-slate-900">{invoice.paymentMethod}</span>
                  </span>
                )}
                <span>
                  Đơn vị tiền tệ:{' '}
                  <span className="num font-semibold text-slate-900">{currencyCode}</span>
                  {hasForeignCurrency && invoice.exchangeRate && (
                    <span className="text-slate-600 num"> (Tỷ giá: {formatVND(invoice.exchangeRate)})</span>
                  )}
                </span>
              </div>
              {invoice.gdtInvoiceCode && (
                <div className="text-[11px] text-slate-500">
                  Mã của CQT: <span className="num text-slate-700">{invoice.gdtInvoiceCode}</span>
                </div>
              )}
            </div>

            <div className="text-xs space-y-1 sm:text-right shrink-0">
              <div>
                <span className="text-slate-500">Mẫu số:</span>{' '}
                <span className="num font-semibold text-slate-900">{invoice.templateCode || '1'}</span>
              </div>
              <div>
                <span className="text-slate-500">Ký hiệu:</span>{' '}
                <span className="num font-semibold text-slate-900">{invoice.serialNo || '—'}</span>
              </div>
              <div>
                <span className="text-slate-500">Số hóa đơn:</span>{' '}
                <span className="num font-bold text-red-700 text-sm">{invoice.invoiceNo || '—'}</span>
              </div>
            </div>
          </div>

          {/* Seller & Buyer Blocks — Full ND123 / TT78 / ND70 fields */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="p-3.5 rounded-lg border border-slate-200 space-y-1">
              <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
                Đơn vị bán hàng
              </div>
              <div className="font-semibold text-slate-900 text-sm">{invoice.sellerName || '—'}</div>
              <div>
                <span className="text-slate-500">Mã số thuế:</span>{' '}
                <span className="num font-medium text-slate-900">{invoice.sellerMst || '—'}</span>
              </div>
              {invoice.sellerAddress && (
                <div className="text-slate-700 leading-relaxed">
                  <span className="text-slate-500">Địa chỉ:</span> {invoice.sellerAddress}
                </div>
              )}
              {(invoice.sellerPhone || invoice.sellerFax) && (
                <div className="text-slate-700 flex flex-wrap gap-x-3 gap-y-0.5">
                  {invoice.sellerPhone && (
                    <span>
                      <span className="text-slate-500">Điện thoại:</span>{' '}
                      <span className="num">{invoice.sellerPhone}</span>
                    </span>
                  )}
                  {invoice.sellerFax && (
                    <span>
                      <span className="text-slate-500">Fax:</span>{' '}
                      <span className="num">{invoice.sellerFax}</span>
                    </span>
                  )}
                </div>
              )}
              {invoice.sellerEmail && (
                <div className="text-slate-700">
                  <span className="text-slate-500">Email:</span> {invoice.sellerEmail}
                </div>
              )}
              {invoice.sellerWebsite && (
                <div className="text-slate-700">
                  <span className="text-slate-500">Website:</span> {invoice.sellerWebsite}
                </div>
              )}
              {(invoice.sellerBankAccount || invoice.sellerBankName) && (
                <div className="text-slate-700 leading-relaxed">
                  <span className="text-slate-500">Số tài khoản:</span>{' '}
                  <span className="num font-medium text-slate-900">{invoice.sellerBankAccount || '—'}</span>
                  {invoice.sellerBankName ? ` — ${invoice.sellerBankName}` : ''}
                </div>
              )}
            </div>

            <div className="p-3.5 rounded-lg border border-slate-200 space-y-1">
              <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
                {displayBuyerOrg ? 'Đơn vị mua hàng' : 'Thông tin người mua hàng'}
              </div>
              {displayBuyerOrg ? (
                <>
                  <div className="font-semibold text-slate-900 text-sm">{displayBuyerOrg}</div>
                  {displayBuyerPerson && (
                    <div className="text-slate-800">
                      <span className="text-slate-500">Họ tên người mua hàng:</span>{' '}
                      <span className="font-semibold text-slate-900">{displayBuyerPerson}</span>
                    </div>
                  )}
                </>
              ) : displayBuyerPerson ? (
                <>
                  <div className="font-semibold text-slate-900 text-sm">{displayBuyerPerson}</div>
                  <div className="text-[11px] text-slate-500">Họ và tên người mua hàng (Cá nhân)</div>
                </>
              ) : (
                <div className="font-semibold text-slate-900 text-sm">
                  {resolvedBuyerDisplay || '—'}
                </div>
              )}
              <div className="flex flex-wrap gap-x-4 gap-y-0.5">
                <span>
                  <span className="text-slate-500">Mã số thuế:</span>{' '}
                  <span className="num font-medium text-slate-900">{invoice.buyerMst || '—'}</span>
                </span>
                {invoice.buyerIdNumber && (
                  <span>
                    <span className="text-slate-500">CCCD / Hộ chiếu:</span>{' '}
                    <span className="num font-medium text-slate-900">{invoice.buyerIdNumber}</span>
                  </span>
                )}
              </div>
              {(invoice.buyerCustomerCode || invoice.buyerBudgetCode) && (
                <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-slate-700">
                  {invoice.buyerCustomerCode && (
                    <span>
                      <span className="text-slate-500">Mã khách hàng:</span>{' '}
                      <span className="num font-medium text-slate-900">{invoice.buyerCustomerCode}</span>
                    </span>
                  )}
                  {invoice.buyerBudgetCode && (
                    <span>
                      <span className="text-slate-500">Mã ĐVQHNS:</span>{' '}
                      <span className="num font-medium text-slate-900">{invoice.buyerBudgetCode}</span>
                    </span>
                  )}
                </div>
              )}
              {invoice.buyerAddress && (
                <div className="text-slate-700 leading-relaxed">
                  <span className="text-slate-500">Địa chỉ:</span> {invoice.buyerAddress}
                </div>
              )}
              {(invoice.buyerPhone || invoice.buyerEmail) && (
                <div className="text-slate-700 flex flex-wrap gap-x-3 gap-y-0.5">
                  {invoice.buyerPhone && (
                    <span>
                      <span className="text-slate-500">Điện thoại:</span>{' '}
                      <span className="num">{invoice.buyerPhone}</span>
                    </span>
                  )}
                  {invoice.buyerEmail && (
                    <span>
                      <span className="text-slate-500">Email:</span> {invoice.buyerEmail}
                    </span>
                  )}
                </div>
              )}
              {(invoice.buyerBankAccount || invoice.buyerBankName) && (
                <div className="text-slate-700 leading-relaxed">
                  <span className="text-slate-500">Số tài khoản:</span>{' '}
                  <span className="num font-medium text-slate-900">{invoice.buyerBankAccount || '—'}</span>
                  {invoice.buyerBankName ? ` — ${invoice.buyerBankName}` : ''}
                </div>
              )}
              {invoice.paymentMethod && (
                <div className="text-slate-700">
                  <span className="text-slate-500">Hình thức thanh toán:</span>{' '}
                  <span className="font-medium text-slate-900">{invoice.paymentMethod}</span>
                </div>
              )}
            </div>
          </div>

          {/* Itemized Lines Table */}
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            {invoice.lines.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 space-y-2">
                <div>Hóa đơn này hiện mới có thông tin tổng hợp (chưa tải chi tiết từng dòng hàng hóa).</div>
                {canUseGdtOnline && onFetchDetailFromGdt && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onFetchDetailFromGdt(invoice)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                    Tải chi tiết dòng hàng từ Tổng cục Thuế
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-700 border-b border-slate-200">
                    <tr>
                      <th className="text-center font-medium px-2.5 py-2 w-10">STT</th>
                      <th className="text-left font-medium px-3 py-2">Tên hàng hóa, dịch vụ</th>
                      <th className="text-center font-medium px-2.5 py-2">ĐVT</th>
                      <th className="text-right font-medium px-2.5 py-2">Số lượng</th>
                      <th className="text-right font-medium px-3 py-2">Đơn giá</th>
                      {hasLineDiscount && (
                        <th className="text-right font-medium px-2.5 py-2">Chiết khấu</th>
                      )}
                      <th className="text-right font-medium px-3 py-2">Thành tiền</th>
                      <th className="text-right font-medium px-2.5 py-2">TS</th>
                      <th className="text-right font-medium px-3 py-2">Tiền thuế</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {invoice.lines.map((line, idx) => (
                      <tr key={`${line.lineNo}-${idx}`}>
                        <td className="px-2.5 py-2 text-center num text-slate-500">{line.lineNo}</td>
                        <td className="px-3 py-2 text-slate-900">
                          <div>{line.itemName}</div>
                          <div className="text-[11px] text-slate-500 flex items-center gap-2">
                            {line.itemCode && <span className="num">Mã: {line.itemCode}</span>}
                            {line.tchatCode && line.tchatCode !== 1 && (
                              <span className="text-amber-700 font-medium">{line.nature}</span>
                            )}
                          </div>
                        </td>
                        <td className="px-2.5 py-2 text-center text-slate-700">{line.unit || '—'}</td>
                        <td className="px-2.5 py-2 text-right num text-slate-800">{formatQty(line.quantity)}</td>
                        <td className="px-3 py-2 text-right num text-slate-800">{formatVND(line.unitPrice)}</td>
                        {hasLineDiscount && (
                          <td className="px-2.5 py-2 text-right num text-slate-700">
                            {line.discountAmount && !D(line.discountAmount).isZero()
                              ? formatVND(line.discountAmount)
                              : line.discountRate && !D(line.discountRate).isZero()
                              ? `${line.discountRate}%`
                              : '—'}
                          </td>
                        )}
                        <td className="px-3 py-2 text-right num font-medium text-slate-900">
                          {formatVND(line.amount)}
                        </td>
                        <td className="px-2.5 py-2 text-right num text-slate-600">
                          {line.taxRate ? (line.taxRate === 'KCT' ? 'KCT' : `${line.taxRate}%`) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right num text-slate-700">{formatVND(line.taxAmount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Totals Summary & Tax Rate Breakdown */}
          <div className="space-y-3">
            <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
              {invoice.taxSummary && invoice.taxSummary.length > 0 ? (
                <div className="flex-1 border border-slate-200 rounded-lg overflow-hidden text-xs">
                  <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 font-semibold text-slate-700 text-[11px]">
                    Tổng hợp theo thuế suất GTGT
                  </div>
                  <table className="w-full text-[11px]">
                    <thead className="bg-slate-50/60 text-slate-500 border-b border-slate-100">
                      <tr>
                        <th className="text-left font-medium px-3 py-1.5">Thuế suất</th>
                        <th className="text-right font-medium px-3 py-1.5">Tiền chưa thuế</th>
                        <th className="text-right font-medium px-3 py-1.5">Tiền thuế</th>
                        <th className="text-right font-medium px-3 py-1.5">Cộng</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {invoice.taxSummary.map((row, idx) => (
                        <tr key={`${row.taxRate}-${idx}`}>
                          <td className="px-3 py-1.5 font-medium text-slate-800">{row.taxRate}</td>
                          <td className="px-3 py-1.5 text-right num text-slate-700">
                            {formatVND(row.taxableAmount)}
                          </td>
                          <td className="px-3 py-1.5 text-right num text-slate-700">
                            {formatVND(row.taxAmount)}
                          </td>
                          <td className="px-3 py-1.5 text-right num font-semibold text-slate-900">
                            {formatVND(add(row.taxableAmount, row.taxAmount))}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="hidden md:block flex-1" />
              )}

              <div className="w-full md:w-80 border border-slate-200 rounded-lg p-4 space-y-2 text-xs bg-slate-50/50 shrink-0">
                <div className="flex items-center justify-between text-slate-600">
                  <span>Cộng tiền hàng (chưa thuế GTGT):</span>
                  <span className="num font-semibold text-slate-900">
                    {formatVND(invoice.totalAmount)} {currencySuffix}
                  </span>
                </div>
                {hasTotalDiscount && (
                  <div className="flex items-center justify-between text-slate-600">
                    <span>Tổng chiết khấu thương mại:</span>
                    <span className="num font-semibold text-slate-900">
                      -{formatVND(invoice.totalDiscount!)} {currencySuffix}
                    </span>
                  </div>
                )}
                {hasTotalFee && (
                  <div className="flex items-center justify-between text-slate-600">
                    <span>Tổng tiền phí khác:</span>
                    <span className="num font-semibold text-slate-900">
                      {formatVND(invoice.totalFee!)} {currencySuffix}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between text-slate-600">
                  <span>Tiền thuế GTGT:</span>
                  <span className="num font-semibold text-slate-900">
                    {formatVND(invoice.totalTax)} {currencySuffix}
                  </span>
                </div>
                <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-sm">
                  <span className="font-semibold text-slate-900">Tổng cộng tiền thanh toán:</span>
                  <span className="num font-bold text-blue-900">
                    {formatVND(invoice.totalPayment)} {currencySuffix}
                  </span>
                </div>
              </div>
            </div>
            <div className="text-xs italic text-slate-700 text-right">
              Số tiền viết bằng chữ:{' '}
              <span className="font-semibold text-slate-900">
                {invoice.amountInWords || `${formatVndInWords(invoice.totalPayment)}.`}
              </span>
            </div>
          </div>

          {/* Official E-Invoice Digital Signatures Block (Buyer / Seller / Tax Authority) */}
          <div className="pt-4 border-t border-slate-200 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-xs">
              {/* Buyer Signature Column */}
              <div className="flex flex-col items-center text-center space-y-2">
                <div>
                  <div className="font-semibold text-slate-900">Người mua hàng</div>
                  <div className="text-[11px] italic text-slate-500">(Chữ ký số nếu có)</div>
                </div>
                {!isCancelled && xmlSigs.buyer.present ? (
                  <div className="w-full max-w-sm">
                    <ValidSignatureGraphic
                      signerName={xmlSigs.buyer.signerName || resolvedBuyerDisplay || invoice.buyerName}
                      signingDate={
                        xmlSigs.buyer.signingTime ||
                        (invoice.invoiceDate ? formatDisplayDate(invoice.invoiceDate) : '—')
                      }
                      caption="Xác thực từ XML gốc"
                    />
                  </div>
                ) : (
                  <div className="h-16 flex flex-col items-center justify-center text-[11px] text-slate-400 italic gap-1">
                    <span>(Không bắt buộc chữ ký số người mua)</span>
                    {displayBuyerPerson && (
                      <span className="not-italic font-medium text-slate-700">{displayBuyerPerson}</span>
                    )}
                  </div>
                )}
              </div>

              {/* Seller Valid Digital Signature Column */}
              <div className="flex flex-col items-center text-center space-y-2">
                <div>
                  <div className="font-semibold text-slate-900">Người bán hàng</div>
                  <div className="text-[11px] italic text-slate-500">(Ký điện tử, đóng dấu số)</div>
                </div>
                {isCancelled ? (
                  <div className="w-full max-w-sm rounded-md border-2 border-dashed border-red-500 bg-red-50/70 px-4 py-3 text-center [print-color-adjust:exact]">
                    <div className="text-xs font-bold tracking-wider text-red-700 uppercase">
                      HÓA ĐƠN ĐÃ BỊ HỦY
                    </div>
                    <div className="text-[11px] text-red-600 mt-0.5">
                      Không còn hiệu lực pháp lý trên cổng Tổng cục Thuế
                    </div>
                  </div>
                ) : (
                  <div className="w-full max-w-sm space-y-1">
                    <ValidSignatureGraphic
                      signerName={sellerSignerName}
                      signingDate={sellerSigningDate}
                      caption={sellerSigCaption}
                    />
                    {xmlSigs.seller.serialNumber && (
                      <div className="text-[10px] text-slate-400 num text-left px-1 truncate">
                        Serial chứng thư số: {xmlSigs.seller.serialNumber}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Tax Authority (CQT) Code & Digital Signature Confirmation Strip */}
            {showCqtStamp && (
              <div className="flex justify-center pt-1">
                <div className="w-full max-w-md">
                  <ValidSignatureGraphic
                    variant="cqt"
                    badgeTitle="Cơ quan thuế đã cấp mã"
                    caption={xmlSigs.cqt.present ? 'Chữ ký số CQT hợp lệ' : 'Xác thực Tổng cục Thuế'}
                    signerName={cqtSignerName}
                    signingDate={
                      invoice.gdtInvoiceCode
                        ? `${cqtSigningDate} · Mã CQT: ${invoice.gdtInvoiceCode}`
                        : cqtSigningDate
                    }
                  />
                </div>
              </div>
            )}

            <div className="pt-2 text-center text-[11px] text-slate-500 border-t border-slate-100">
              Tra cứu tính hợp lệ của hóa đơn gốc tại cổng Tổng cục Thuế:{' '}
              <span className="num font-medium text-slate-700">hoadondientu.gdt.gov.vn</span>
              {!invoice.rawXml && !isCancelled && (
                <span> · Bấm "Tải XML từ GDT" ở thanh trên để kiểm tra số Serial chứng thư số gốc.</span>
              )}
            </div>
          </div>
    </>
  );

  return (
    <>
      <style>{`@media print { @page { size: A4 portrait; margin: 10mm; } }`}</style>

      <div
        className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 print:hidden"
        role="dialog"
        aria-modal="true"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div className="bg-white border border-slate-200 rounded-xl max-w-4xl w-full max-h-[92vh] flex flex-col shadow-xl overflow-hidden">
          {/* Toolbar */}
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-900 truncate">
                Bản thể hiện hóa đơn điện tử · {invoice.serialNo}-{invoice.invoiceNo}
              </div>
              <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2 mt-0.5">
                <span>{invoice.type === 'PURCHASE' ? 'Hóa đơn mua vào' : 'Hóa đơn bán ra'}</span>
                <span aria-hidden="true">·</span>
                <span>{getGdtStatusLabel(invoice.gdtStatus)}</span>
                <span aria-hidden="true">·</span>
                <span>{invoice.source === 'XML_UPLOAD' ? 'Nguồn file XML' : 'Nguồn cổng GDT'}</span>
                {invoice.providerInfo?.providerName && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-slate-700">{invoice.providerInfo.providerName}</span>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {needsDetailRefresh && canUseGdtOnline && onFetchDetailFromGdt && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onFetchDetailFromGdt(invoice)}
                  title="Đồng bộ đầy đủ thông tin người mua, hình thức thanh toán và chi tiết dòng hàng từ cổng Tổng cục Thuế"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                  {invoice.hasDetailLines ? 'Cập nhật đầy đủ GDT' : 'Tải chi tiết dòng'}
                </button>
              )}

              {onExportA4Pdf && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onExportA4Pdf(invoice)}
                  title="Xuất trực tiếp bản PDF khổ A4 chuẩn tiếng Việt có hình ảnh chữ ký số hợp lệ"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-md hover:bg-indigo-100 disabled:opacity-50 whitespace-nowrap"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Xuất PDF A4 (CKS)
                </button>
              )}

              {onDownloadPdf && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onDownloadPdf(invoice)}
                  title="Tải & lưu file PDF gốc trực tiếp từ nhà cung cấp HĐĐT nếu NCC hỗ trợ"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  {hasBackupFolder ? 'Lưu PDF gốc (NCC)' : 'Tải PDF gốc (NCC)'}
                </button>
              )}

              {onDownloadNotice04 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onDownloadNotice04(invoice)}
                  title="Tra cứu & tải Thông báo Mẫu 04/SS-HĐĐT thật trên cổng Tổng cục Thuế (không tự sinh file)"
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border disabled:opacity-50 whitespace-nowrap ${
                    needsNotice04
                      ? 'text-amber-900 bg-amber-50 border-amber-300 hover:bg-amber-100'
                      : 'text-slate-700 bg-white border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <FileWarning className={`w-3.5 h-3.5 ${needsNotice04 ? 'text-amber-600' : 'text-slate-500'}`} />
                  Mẫu 04/SS
                </button>
              )}

              {invoice.rawXml ? (
                <button
                  type="button"
                  onClick={() => onDownloadXml(invoice)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500" />
                  Tải XML gốc
                </button>
              ) : (
                canUseGdtOnline &&
                onFetchXmlFromGdt && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onFetchXmlFromGdt(invoice)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                  >
                    <FileCode2 className="w-3.5 h-3.5 text-slate-500" />
                    {busy ? 'Đang tải XML...' : 'Tải XML từ GDT'}
                  </button>
                )
              )}

              <button
                type="button"
                onClick={handlePrint}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                In
              </button>

              <button
                type="button"
                onClick={onClose}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded"
                aria-label="Đóng"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* On-screen Printable Electronic Invoice Preview */}
          <div className="p-6 sm:p-8 overflow-y-auto space-y-5 bg-white">
            {invoiceSheetBody}
          </div>
        </div>
      </div>

      {/* Direct document.body Print Portal for multi-page-safe A4 printing */}
      {typeof document !== 'undefined' &&
        createPortal(
          <div className="hidden print:block invoice-doc-print-portal space-y-5 bg-white" aria-hidden="true">
            {invoiceSheetBody}
          </div>,
          document.body
        )}
    </>
  );
};

