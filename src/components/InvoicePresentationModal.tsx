import React from 'react';
import { AlertTriangle, Download, FileCode2, Printer, RefreshCw, X } from 'lucide-react';
import { TaxInvoiceRecord } from '../types/inventory';
import { formatQty, formatVND } from '../utils/decimal';
import { getGdtStatusLabel } from '../utils/gdtClient';
import { formatDisplayDate } from '../utils/normalize';

interface Props {
  invoice: TaxInvoiceRecord | null;
  onClose: () => void;
  onDownloadXml: (inv: TaxInvoiceRecord) => void;
  onFetchXmlFromGdt?: (inv: TaxInvoiceRecord) => Promise<void>;
  onFetchDetailFromGdt?: (inv: TaxInvoiceRecord) => Promise<void>;
  canUseGdtOnline: boolean;
  busy?: boolean;
}

export const InvoicePresentationModal: React.FC<Props> = ({
  invoice,
  onClose,
  onDownloadXml,
  onFetchXmlFromGdt,
  onFetchDetailFromGdt,
  canUseGdtOnline,
  busy = false,
}) => {
  if (!invoice) return null;

  const isCancelled = invoice.gdtStatus === 'CANCELLED';
  const isWarningStatus =
    invoice.gdtStatus === 'REPLACEMENT' ||
    invoice.gdtStatus === 'ADJUSTMENT' ||
    invoice.gdtStatus === 'REPLACED' ||
    invoice.gdtStatus === 'ADJUSTED';

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 print:p-0 print:bg-white print:static">
      <div className="bg-white border border-slate-200 rounded-xl max-w-4xl w-full max-h-[92vh] flex flex-col shadow-xl overflow-hidden print:border-0 print:shadow-none print:max-h-none print:max-w-none print:rounded-none">
        {/* Toolbar (hidden on print) */}
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 print:hidden">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 truncate">
              Bản thể hiện hóa đơn điện tử · {invoice.serialNo}-{invoice.invoiceNo}
            </div>
            <div className="text-xs text-slate-500 flex items-center gap-2 mt-0.5">
              <span>{invoice.type === 'PURCHASE' ? 'Hóa đơn mua vào' : 'Hóa đơn bán ra'}</span>
              <span aria-hidden="true">·</span>
              <span>{getGdtStatusLabel(invoice.gdtStatus)}</span>
              <span aria-hidden="true">·</span>
              <span>{invoice.source === 'XML_UPLOAD' ? 'Nguồn file XML' : 'Nguồn cổng GDT'}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!invoice.hasDetailLines && canUseGdtOnline && onFetchDetailFromGdt && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void onFetchDetailFromGdt(invoice)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                Tải chi tiết dòng
              </button>
            )}

            {invoice.rawXml ? (
              <button
                type="button"
                onClick={() => onDownloadXml(invoice)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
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
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50"
                >
                  <FileCode2 className="w-3.5 h-3.5 text-slate-500" />
                  {busy ? 'Đang tải XML...' : 'Tải XML từ GDT'}
                </button>
              )
            )}

            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800"
            >
              <Printer className="w-3.5 h-3.5" />
              In / Lưu PDF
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

        {/* Printable Electronic Invoice Sheet (safe React JSX rendering — no raw HTML injection) */}
        <div className="p-6 sm:p-8 overflow-y-auto space-y-5 bg-white invoice-print-area">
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

          {/* Standard Circular 78 Header */}
          <div className="border-b border-slate-300 pb-4 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="space-y-1">
              <h3 className="text-lg font-bold tracking-tight text-slate-900">
                HÓA ĐƠN GIÁ TRỊ GIA TĂNG
              </h3>
              <p className="text-xs italic text-slate-600">
                (Bản thể hiện của hóa đơn điện tử theo Nghị định 123/2020/NĐ-CP &amp; Thông tư 78/2021/TT-BTC)
              </p>
              <div className="text-xs text-slate-700 pt-1">
                Ngày lập:{' '}
                <span className="num font-semibold text-slate-900">
                  {invoice.invoiceDate ? formatDisplayDate(invoice.invoiceDate) : '—'}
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

          {/* Seller & Buyer Blocks */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="p-3.5 rounded-lg border border-slate-200 space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-500">Đơn vị bán hàng</div>
              <div className="font-semibold text-slate-900 text-sm">{invoice.sellerName || '—'}</div>
              <div>
                <span className="text-slate-500">Mã số thuế:</span>{' '}
                <span className="num font-medium text-slate-900">{invoice.sellerMst || '—'}</span>
              </div>
              {invoice.sellerAddress && (
                <div className="text-slate-600 leading-relaxed">Địa chỉ: {invoice.sellerAddress}</div>
              )}
            </div>

            <div className="p-3.5 rounded-lg border border-slate-200 space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-500">Đơn vị mua hàng</div>
              <div className="font-semibold text-slate-900 text-sm">{invoice.buyerName || '—'}</div>
              <div>
                <span className="text-slate-500">Mã số thuế:</span>{' '}
                <span className="num font-medium text-slate-900">{invoice.buyerMst || '—'}</span>
              </div>
              {invoice.buyerAddress && (
                <div className="text-slate-600 leading-relaxed">Địa chỉ: {invoice.buyerAddress}</div>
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

          {/* Totals Summary */}
          <div className="flex justify-end">
            <div className="w-full sm:w-80 border border-slate-200 rounded-lg p-4 space-y-2 text-xs bg-slate-50/50">
              <div className="flex items-center justify-between text-slate-600">
                <span>Cộng tiền hàng (chưa thuế GTGT):</span>
                <span className="num font-semibold text-slate-900">{formatVND(invoice.totalAmount)} đ</span>
              </div>
              <div className="flex items-center justify-between text-slate-600">
                <span>Tiền thuế GTGT:</span>
                <span className="num font-semibold text-slate-900">{formatVND(invoice.totalTax)} đ</span>
              </div>
              <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-sm">
                <span className="font-semibold text-slate-900">Tổng cộng tiền thanh toán:</span>
                <span className="num font-bold text-blue-900">{formatVND(invoice.totalPayment)} đ</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
