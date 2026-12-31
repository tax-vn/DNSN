import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BarChart3,
  BookOpen,
  Building2,
  ClipboardList,
  Cloud,
  Cpu,
  Download,
  FileSpreadsheet,
  HelpCircle,
  Landmark,
  Package,
  Printer,
  ReceiptText,
  Sparkles,
  Wallet,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';

interface UserGuideModalProps {
  open: boolean;
  onClose: () => void;
}

type GuideSectionId =
  | 'quickstart'
  | 'account-cloud'
  | 'company'
  | 'gdt'
  | 'import'
  | 'vouchers'
  | 'catalog'
  | 'operations'
  | 'reports'
  | 'payroll'
  | 'ai-3tier'
  | 'faq';

const GUIDE_SECTIONS: {
  id: GuideSectionId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'quickstart', label: '1. Tổng quan & Quy trình 5 bước', icon: Sparkles },
  { id: 'account-cloud', label: '2. Đăng nhập, Cloud & Kho máy', icon: Cloud },
  { id: 'company', label: '3. Doanh nghiệp & Sao lưu', icon: Building2 },
  { id: 'gdt', label: '4. Hóa đơn thuế (GDT)', icon: Landmark },
  { id: 'import', label: '5. Nhập Excel & AI Vision', icon: FileSpreadsheet },
  { id: 'vouchers', label: '6. Chứng từ & Theo dõi', icon: ReceiptText },
  { id: 'catalog', label: '7. Danh mục & Chuẩn hóa', icon: Package },
  { id: 'operations', label: '8. Nghiệp vụ & Khóa sổ', icon: ClipboardList },
  { id: 'reports', label: '9. Báo cáo & Xuất Excel', icon: BarChart3 },
  { id: 'payroll', label: '10. Bảng lương, Nhân sự & MISA', icon: Wallet },
  { id: 'ai-3tier', label: '11. Trợ lý AI 3 Tầng & Admin', icon: Cpu },
  { id: 'faq', label: '12. Câu hỏi thường gặp', icon: HelpCircle },
];

function extractSafeGuideBodyHtml(fullHtml: string): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(fullHtml, 'text/html');
  const mainDoc = doc.querySelector('main.doc') || doc.body;
  mainDoc.querySelectorAll('script, iframe, object, embed').forEach((el) => el.remove());
  mainDoc.querySelectorAll('*').forEach((el) => {
    Array.from(el.attributes).forEach((attr) => {
      if (attr.name.toLowerCase().startsWith('on')) {
        el.removeAttribute(attr.name);
      }
    });
  });
  return mainDoc.innerHTML;
}

export const UserGuideModal: React.FC<UserGuideModalProps> = ({ open, onClose }) => {
  const { notify } = useApp();
  const [activeSection, setActiveSection] = useState<GuideSectionId>('quickstart');
  const [downloading, setDownloading] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [printBodyHtml, setPrintBodyHtml] = useState<string>('');
  const rawHtmlCacheRef = useRef<string | null>(null);

  // Preload full A4 HTML guide when modal opens so clicking Print calls window.print() synchronously
  useEffect(() => {
    if (!open) {
      document.body.classList.remove('user-guide-printing');
      return;
    }
    let cancelled = false;
    if (rawHtmlCacheRef.current) {
      setPrintBodyHtml(extractSafeGuideBodyHtml(rawHtmlCacheRef.current));
      return;
    }
    void fetch('./huong-dan-su-dung.html', { cache: 'no-cache' })
      .then((res) => (res.ok ? res.text() : Promise.reject(new Error('Không thể tải tài liệu hướng dẫn.'))))
      .then((htmlText) => {
        if (cancelled) return;
        rawHtmlCacheRef.current = htmlText;
        setPrintBodyHtml(extractSafeGuideBodyHtml(htmlText));
      })
      .catch(() => {
        // Handled lazily on Print/Download click if preload failed
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  // Clean up printing class whenever browser finishes printing or component unmounts
  useEffect(() => {
    const handleAfterPrint = () => {
      document.body.classList.remove('user-guide-printing');
      setPrinting(false);
    };
    window.addEventListener('afterprint', handleAfterPrint);
    return () => {
      window.removeEventListener('afterprint', handleAfterPrint);
      document.body.classList.remove('user-guide-printing');
    };
  }, []);

  if (!open) return null;

  const ensureGuideHtmlLoaded = async (): Promise<string> => {
    if (rawHtmlCacheRef.current) return rawHtmlCacheRef.current;
    const res = await fetch('./huong-dan-su-dung.html', { cache: 'no-cache' });
    if (!res.ok) throw new Error('Không thể tải file hướng dẫn.');
    const htmlText = await res.text();
    rawHtmlCacheRef.current = htmlText;
    setPrintBodyHtml(extractSafeGuideBodyHtml(htmlText));
    return htmlText;
  };

  const handleDownloadGuideHtml = async () => {
    setDownloading(true);
    try {
      const htmlText = await ensureGuideHtmlLoaded();
      const blob = new Blob([htmlText], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'HuongDanSuDung_QuanLyDoanhNghiep.html';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      notify(
        'Đã tải file "HuongDanSuDung_QuanLyDoanhNghiep.html". Bạn có thể mở đọc trực tiếp hoặc bấm In / Lưu PDF A4.'
      );
    } catch (err) {
      notify((err as Error).message, 'error');
    } finally {
      setDownloading(false);
    }
  };

  const triggerNativePrint = () => {
    document.body.classList.add('user-guide-printing');
    window.requestAnimationFrame(() => {
      try {
        window.print();
      } catch {
        document.body.classList.remove('user-guide-printing');
        notify('Trình duyệt không mở được hộp thoại in trực tiếp. Vui lòng dùng nút "Tải file Hướng dẫn (.html)".', 'error');
      } finally {
        window.setTimeout(() => {
          setPrinting(false);
        }, 800);
      }
    });
  };

  const handlePrintGuideA4 = async () => {
    setPrinting(true);
    try {
      if (!printBodyHtml) {
        await ensureGuideHtmlLoaded();
        // Allow portal DOM to mount before opening print dialog
        window.setTimeout(() => {
          triggerNativePrint();
        }, 120);
        return;
      }
      triggerNativePrint();
    } catch {
      document.body.classList.remove('user-guide-printing');
      setPrinting(false);
      notify('Không thể chuẩn bị bản in trực tiếp. Hãy bấm "Tải file Hướng dẫn (.html)" rồi mở in A4.', 'error');
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 print:hidden"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div className="bg-white border border-slate-200 rounded-xl max-w-5xl w-full h-[88vh] flex flex-col overflow-hidden shadow-xl">
          {/* Header */}
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/70">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
                <BookOpen className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-900 truncate">
                  Hướng dẫn sử dụng — Quản Lý Doanh Nghiệp
                </h2>
                <p className="text-xs text-slate-500 truncate">
                  Kho · Hóa đơn thuế (GDT) · Bảng lương – Nhân sự – HĐLĐ – HTKK – MISA · Trợ lý AI 3 Tầng
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={printing}
                onClick={() => void handlePrintGuideA4()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5 text-slate-500" />
                {printing ? 'Đang mở hộp thoại in...' : 'In / Lưu PDF A4'}
              </button>
              <button
                type="button"
                disabled={downloading}
                onClick={() => void handleDownloadGuideHtml()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                {downloading ? 'Đang tải...' : 'Tải file Hướng dẫn (.html)'}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md shrink-0"
                aria-label="Đóng hướng dẫn"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

        {/* Body: Sidebar TOC + Content */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row">
          <nav className="md:w-64 shrink-0 border-b md:border-b-0 md:border-r border-slate-200 bg-slate-50/50 p-3 overflow-y-auto flex md:flex-col gap-1">
            {GUIDE_SECTIONS.map((sec) => {
              const Icon = sec.icon;
              const active = activeSection === sec.id;
              return (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => setActiveSection(sec.id)}
                  className={`flex items-center gap-2 px-3 py-2 rounded-md text-xs font-medium text-left transition-colors whitespace-nowrap md:whitespace-normal ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
                  }`}
                >
                  <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-white' : 'text-slate-400'}`} />
                  <span>{sec.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex-1 overflow-y-auto p-5 text-xs text-slate-700 leading-relaxed space-y-4">
            {activeSection === 'quickstart' && (
              <>
                <h3 className="text-base font-semibold text-slate-900">
                  1. Tổng quan &amp; Quy trình làm việc nhanh 5 bước
                </h3>
                <p>
                  <strong>Quản Lý Doanh Nghiệp</strong> là phần mềm quản lý Kho hàng, Hóa đơn điện tử Tổng cục Thuế
                  (GDT), Chi phí, Doanh thu, Tính giá vốn thập phân chính xác, <strong>Bảng lương – Bảng chấm công – Thuế
                  TNCN (HTKK &amp; MISA)</strong> và Báo cáo Thuế – Lợi nhuận cho nhiều công ty / hộ kinh doanh trên cùng
                  một giao diện.
                </p>
                <div className="p-3.5 rounded-lg border border-blue-200 bg-blue-50/70 text-blue-950 space-y-1">
                  <div className="font-semibold">Kiến trúc bảo mật dữ liệu 2 lớp (Cloud nhẹ + 100% sổ sách tại máy)</div>
                  <p className="text-blue-900">
                    Mọi <strong>file hóa đơn gốc (XML, PDF, ZIP, Excel)</strong>, <strong>chỉ mục hóa đơn</strong>,{' '}
                    <strong>hồ sơ nhân sự – chấm công – bảng lương</strong> và <strong>toàn bộ số liệu kho – kế toán</strong>{' '}
                    luôn được lưu <strong>100% tại máy tính của bạn</strong> (IndexedDB + thư mục sao lưu). Khi đăng nhập
                    tài khoản Online (Luồng 2), Cloud chỉ tự động đồng bộ <strong>cấu hình doanh nghiệp</strong> và{' '}
                    <strong>tài khoản tải hóa đơn GDT (đã mã hóa AES-256)</strong> để bạn làm việc nhanh trên nhiều máy mà
                    không lộ sổ sách, hóa đơn hay thông tin nhân sự.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                  {[
                    [
                      'Bước 1',
                      'Thiết lập & Đăng nhập',
                      'Dùng ngay tại máy hoặc đăng nhập Gmail được cấp phép để tự đồng bộ cấu hình DN & TK Thuế.',
                    ],
                    [
                      'Bước 2',
                      'Lấy hóa đơn GDT',
                      'Tải trọn bộ hóa đơn, chi tiết dòng, XML gốc, Excel GDT & PDF A4 (Chữ ký số) từ cổng Thuế.',
                    ],
                    [
                      'Bước 3',
                      'Phân loại dòng',
                      'Tích chọn hàng loạt để tách Hàng nhập kho, Chi phí hoạt động và Dịch vụ trên từng hóa đơn.',
                    ],
                    [
                      'Bước 4',
                      'Chuẩn hóa & Kho',
                      'Ghép mã hàng trùng, quy đổi ĐVT, nhập tồn đầu kỳ, kiểm kê, rà soát âm kho và khóa sổ kỳ.',
                    ],
                    [
                      'Bước 5',
                      'Báo cáo & Sao lưu',
                      'Xuất Excel Nhập–Xuất–Tồn, Thẻ kho, GTGT, Lợi nhuận; bấm Thoát để sao lưu & đăng xuất an toàn.',
                    ],
                  ].map(([step, title, desc]) => (
                    <div key={step} className="p-3 rounded-lg border border-slate-200 bg-slate-50/70 space-y-1">
                      <div className="text-[11px] font-bold text-blue-700">{step}</div>
                      <div className="font-semibold text-slate-900">{title}</div>
                      <p className="text-[11px] text-slate-600">{desc}</p>
                    </div>
                  ))}
                </div>
                <div className="p-3.5 rounded-lg border border-emerald-200 bg-emerald-50/70 text-emerald-900">
                  <strong>Khuyên dùng:</strong> Sử dụng <strong>Google Chrome</strong> hoặc{' '}
                  <strong>Microsoft Edge</strong> (chế độ thường, <strong>không dùng Ẩn danh / Incognito</strong>) để
                  bật tính năng tự động sao lưu trực tiếp vào thư mục trên ổ đĩa và tự dọn bản sao lưu cũ quá 1 năm.
                </div>
              </>
            )}

            {activeSection === 'account-cloud' && (
              <>
                <h3 className="text-base font-semibold text-slate-900">
                  2. Đăng nhập Online, Tự động đồng bộ Cloud, Kho file máy &amp; Quản trị
                </h3>

                <div className="space-y-3">
                  <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/60 space-y-1.5">
                    <div className="font-semibold text-slate-900">2.1. Hai chế độ hoạt động (Luồng 1 &amp; Luồng 2)</div>
                    <ul className="list-disc pl-5 space-y-1.5">
                      <li>
                        <strong>Luồng 1 — Lưu tại máy (không cần đăng nhập):</strong> Mở lên là dùng ngay. Toàn bộ hồ sơ
                        doanh nghiệp, sổ kho, hóa đơn và file gốc lưu 100% cục bộ trong trình duyệt. Có nút{' '}
                        <strong>Tạo dữ liệu mẫu dùng thử</strong> tại Tổng quan kho hoặc Kho file gốc máy để trải nghiệm
                        nhanh.
                      </li>
                      <li>
                        <strong>Luồng 2 — Đăng nhập Online bằng Google (Gmail được cấp phép):</strong> Hệ thống{' '}
                        <strong>không mở đăng ký công khai</strong>. Chỉ các địa chỉ Gmail đã được Quản trị viên thêm vào
                        danh sách cấp phép mới có thể đăng nhập bằng nút <strong>Đăng nhập Online</strong> ở góc trên bên
                        phải.
                      </li>
                    </ul>
                  </div>

                  <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/60 space-y-1.5">
                    <div className="font-semibold text-slate-900">
                      2.2. Tự động đồng bộ Cloud khi có thay đổi (chỉ đồng bộ cấu hình &amp; TK Thuế)
                    </div>
                    <ul className="list-disc pl-5 space-y-1.5">
                      <li>
                        <strong>Lưu trên Cloud:</strong> Danh sách cấu hình doanh nghiệp (tên, MST, ngành nghề, phương pháp
                        thuế/giá vốn), tài khoản đăng nhập cổng Thuế GDT (mã hóa AES-256-GCM), cấu hình Proxy/Worker và tùy
                        chỉnh giao diện.
                      </li>
                      <li>
                        <strong>Giữ 100% tại máy tính:</strong> Toàn bộ file hóa đơn gốc (XML, PDF, ZIP, Excel...), chỉ mục
                        hóa đơn và sổ sách hạch toán — <strong>không bao giờ đẩy lên Cloud</strong> và được cô lập riêng
                        theo từng tài khoản trên trình duyệt.
                      </li>
                      <li>
                        <strong>Tự động đồng bộ:</strong> Mỗi khi bạn thêm/sửa/xóa doanh nghiệp, lưu/xóa tài khoản Thuế,
                        đổi Proxy hoặc phục hồi file JSON, hệ thống tự động đồng bộ lên Cloud sau khoảng 1–2 giây (bao gồm
                        cả việc gỡ bỏ các doanh nghiệp bạn đã xóa để không bị kéo ngược lại). Khi đăng nhập trên máy mới
                        chưa có dữ liệu, hệ thống tự kéo cấu hình &amp; tài khoản Thuế về ngay.
                      </li>
                    </ul>
                  </div>

                  <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/60 space-y-1.5">
                    <div className="font-semibold text-slate-900">
                      2.3. Quản lý &amp; Dọn dẹp Kho file gốc tại máy (IndexedDB)
                    </div>
                    <ul className="list-disc pl-5 space-y-1.5">
                      <li>
                        Mở mục <strong>Kho file gốc máy</strong> ở góc dưới menu trái (hoặc trong menu tài khoản) để xem
                        tổng số file, dung lượng đang chiếm theo từng loại (<code>XML</code>, <code>PDF</code>,{' '}
                        <code>ZIP</code>, <code>Excel</code>, <code>CSV</code>, <code>Ảnh</code>).
                      </li>
                      <li>
                        Có thể tìm kiếm, tải lẻ từng file về máy, xóa từng file hoặc bấm <strong>Dọn kho file gốc</strong>{' '}
                        để xóa sạch tệp gốc và bản XML nhúng nhằm giải phóng bộ nhớ trình duyệt. Thao tác này{' '}
                        <strong>không làm mất số liệu hóa đơn &amp; sổ sách đã hạch toán</strong>.
                      </li>
                    </ul>
                  </div>

                  <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/60 space-y-1.5">
                    <div className="font-semibold text-slate-900">
                      2.4. Quản trị Hệ thống (dành cho Quản trị viên) &amp; Thoát phiên an toàn
                    </div>
                    <ul className="list-disc pl-5 space-y-1.5">
                      <li>
                        <strong>Quản trị Hệ thống:</strong> Hiển thị trên menu trái đối với tài khoản Admin. Cho phép thêm
                        hoặc thu hồi email Gmail được phép đăng nhập, phân quyền <em>Thành viên / Admin</em>,{' '}
                        <strong>Bật / Tắt Quyền AI (3 Tầng) theo từng email</strong>, theo dõi bảng đo dung lượng Cloud
                        &amp; kho máy từng email, xuất JSON Cloud hoặc dọn dữ liệu Cloud khi cần.
                      </li>
                      <li>
                        <strong>Thoát &amp; Đăng xuất an toàn:</strong> Bấm nút <strong>Thoát</strong> ở góc trên bên phải
                        để mở hộp thoại kết thúc phiên. Khi đang đăng nhập Online, tùy chọn{' '}
                        <strong>Đăng xuất khỏi tài khoản Online khi thoát</strong> được bật sẵn — bạn có thể sao lưu JSON
                        hoặc bấm <strong>Thoát &amp; Đăng xuất ngay</strong> để thoát hẳn phiên Google, tránh tự động đăng
                        nhập lại trên máy dùng chung.
                      </li>
                    </ul>
                  </div>
                </div>
              </>
            )}

            {activeSection === 'company' && (
              <>
                <h3 className="text-base font-semibold text-slate-900">
                  3. Doanh nghiệp, Tùy chỉnh giao diện &amp; Sao lưu
                </h3>
                <ul className="list-disc pl-5 space-y-2">
                  <li>
                    <strong>Đa doanh nghiệp &amp; Địa chỉ trụ sở công ty:</strong> Vào <strong>Doanh nghiệp &amp; Sao lưu</strong> →
                    thêm/sửa hồ sơ (bao gồm <strong>Địa chỉ trụ sở công ty</strong> để tự động đồng bộ lên Hợp đồng lao động,
                    Phụ lục lương và mẫu in chứng từ A4) hoặc bấm <strong>Nhập hàng loạt từ Excel (có pass)</strong> để nạp
                    cùng lúc nhiều công ty / hộ kinh doanh. Hỗ trợ giải mã trực tiếp file <code>.xlsx</code> đặt mật khẩu trong
                    Microsoft Excel ngay tại máy (mật khẩu Thuế được mã hóa AES-256 bằng Mã PIN).
                  </li>
                  <li>
                    <strong>Chuyển nhanh hồ sơ &amp; Tab Quản trị AI (Admin):</strong> Dùng hộp chọn{' '}
                    <strong>Hồ sơ doanh nghiệp</strong> ở góc trên menu trái. Số liệu kho, danh mục, hóa đơn giữa các đơn vị
                    tách biệt hoàn toàn. Tài khoản Admin có thêm tab <strong>Quản trị AI (3 Tầng)</strong> ngay trong mục này
                    (xem <em>Mục 11</em>).
                  </li>
                  <li>
                    <strong>Tự động cấu hình theo loại hình:</strong> Chọn loại hình doanh nghiệp (Thương mại, Ô tô &amp;
                    Phụ tùng, Xây dựng/M&amp;E, Sản xuất, Dịch vụ kỹ thuật, Tùy chỉnh) để hệ thống tự nạp sẵn tiền tố mã
                    hàng, nhãn đối tượng theo dõi và bộ quy tắc gợi ý phân loại dòng hóa đơn.
                  </li>
                  <li>
                    <strong>Giao diện &amp; Thương hiệu riêng:</strong> Tùy chọn màu nền dịu mắt, phông chữ, cỡ chữ
                    (12–16px), đổi tên thương hiệu và tải lên <strong>Logo</strong> / <strong>Icon</strong> riêng
                    (PNG/JPG/WebP dưới 2MB).
                  </li>
                  <li>
                    <strong>Thư mục sao lưu tự động &amp; Chuyển máy:</strong> Gắn thư mục sao lưu cố định (khuyên đặt
                    trong ổ D hoặc Google Drive / OneDrive) để tự động lưu phiên và tự dọn file cũ hơn 365 ngày. Khi đổi
                    máy, dùng nút <strong>Sao lưu toàn bộ máy (.json)</strong> rồi nạp lại bằng{' '}
                    <strong>Phục hồi từ file sao lưu (.json)</strong> trên máy mới.
                  </li>
                </ul>
              </>
            )}

            {activeSection === 'gdt' && (
              <>
                <h3 className="text-base font-semibold text-slate-900">
                  4. Hóa đơn thuế điện tử (Tổng cục Thuế — GDT)
                </h3>
                <ul className="list-disc pl-5 space-y-2">
                  <li>
                    <strong>Kết nối Worker thống nhất (<code>dnsn</code>) &amp; Tự nhập Captcha 2 lớp (AI Vision dự phòng):</strong>{' '}
                    Nhập MST + Mật khẩu cổng Thuế (lưu mã hóa AES-256 bằng Mã PIN; tự đồng bộ lên Cloud khi dùng Luồng 2).
                    Hệ thống tự giải Captcha tại máy trước và tự động chuyển sang <strong>AI Vision dự phòng</strong> khi ảnh
                    Captcha khó đọc (áp dụng cả tải đơn lẻ lẫn tải hàng loạt). Nếu dùng Cloudflare Worker riêng, mở{' '}
                    <strong>Cấu hình Proxy / Worker</strong> để gắn URL Worker <code>dnsn</code> (hỗ trợ trọn bộ Proxy GDT
                    v7 và hệ thống AI 3 Tầng).
                  </li>
                  <li>
                    <strong>Mở khóa mật khẩu đã lưu trên máy mới:</strong> Khi đăng nhập trên máy tính khác, hệ thống nhận
                    diện tài khoản Thuế đã lưu từ Cloud và hiện thanh <strong>Mở khóa mật khẩu</strong> — chỉ cần nhập đúng
                    Mã PIN 1 lần và tích <em>Ghi nhớ trên máy này</em> cho các lần sau.
                  </li>
                  <li>
                    <strong>Cảnh báo &amp; Khóa thao tác khi đang tải:</strong> Khi bấm <strong>Tải hóa đơn từ Thuế</strong>,
                    hệ thống bật màn hình cảnh báo <strong>không thoát trang, không F5, không tắt ứng dụng</strong> và tạm
                    khóa chuyển tab để bảo toàn tiến trình. Nếu cần dừng sớm, bấm{' '}
                    <strong>Dừng tải (Lưu phần đã tải)</strong> — mọi hóa đơn và file đã tải trước đó vẫn được lưu an toàn.
                  </li>
                  <li>
                    <strong>Tự động tải trọn bộ 5 bước:</strong> Chọn kỳ (Tháng / Quý / Năm / Tùy chọn ngày), chiều hóa đơn
                    (Mua vào / Bán ra / Cả hai) và nguồn (<em>HĐ điện tử thông thường</em> / <em>Máy tính tiền POS</em>).
                    Hệ thống tự chạy liên hoàn: (1) Danh sách hóa đơn, (2) Chi tiết từng dòng hàng, (3) File{' '}
                    <strong>XML gốc từ GDT</strong> (chuẩn múi giờ UTC+7), (4) <strong>Bảng kê Excel gốc GDT</strong> +{' '}
                    <strong>Bảng kê Excel chi tiết</strong> + kiểm tra <strong>Mẫu 04/SS-HĐĐT thật</strong>, (5) Tự động
                    xuất <strong>PDF A4 (Chữ ký số)</strong> cho cả Mua vào và Bán ra.
                  </li>
                  <li>
                    <strong>Cấu trúc thư mục lưu trữ:</strong> Toàn bộ file được xếp gọn vào{' '}
                    <code>&lt;Thư mục sao lưu&gt;/&lt;MST_DN&gt;/</code> gồm <code>XML_MuaVao</code>,{' '}
                    <code>XML_BanRa</code>, <code>BangKe_Excel</code>, <code>PDF_MuaVao</code>, <code>PDF_BanRa</code> và{' '}
                    <code>Mau04_TBSS</code>. Nếu chưa gắn thư mục cục bộ, hệ thống tự đóng gói thành 1 tệp{' '}
                    <code>.zip</code> tải về máy.
                  </li>
                  <li>
                    <strong>Nạp XML / ZIP ngoại tuyến &amp; Tab Chi tiết phân loại:</strong> Chuyển tab{' '}
                    <strong>Nạp file XML / ZIP (Ngoại tuyến)</strong> để kéo thả trực tiếp file XML/ZIP không cần mật khẩu
                    GDT. Trong tab <strong>Chi tiết hóa đơn &amp; Phân loại Kho / Chi phí</strong>, có thể tách riêng từng
                    dòng Hàng nhập kho / Chi phí trên cùng một hóa đơn hỗn hợp và đẩy nhanh sang Nhập kho hoặc Ghi nhận chi
                    phí.
                  </li>
                  <li>
                    <strong>Xem hóa đơn &amp; PDF gốc (NCC):</strong> Bấm <strong>Xem</strong> trên từng dòng hóa đơn để
                    xem bản thể hiện có dấu chữ ký số hợp lệ, tải <strong>PDF gốc (NCC)</strong> hoặc mở nhanh liên kết tra
                    cứu kèm Mã tra cứu của nhà cung cấp.
                  </li>
                  <li>
                    <strong>Tải hàng loạt nhiều hồ sơ doanh nghiệp:</strong> Chuyển sang tab{' '}
                    <strong>Tải hàng loạt nhiều hồ sơ</strong> (hoặc bấm nút <strong>Tải hóa đơn hàng loạt</strong> ngay
                    trong mục <em>Doanh nghiệp &amp; Sao lưu</em>) để chọn nhiều công ty cùng lúc, mở khóa đồng loạt bằng 1{' '}
                    <strong>Mã PIN chung</strong>, chọn kỳ và chỉ định một thư mục đích duy nhất. Hệ thống tự chạy tuần tự
                    trọn bộ 5 bước (Chi tiết · XML · Excel GDT · Mẫu 04/SS · PDF A4), ghi ngay ra{' '}
                    <code>&lt;Thư mục chỉ định&gt;/&lt;MST&gt;/...</code> (hoặc tự tải .zip theo MST khi trình duyệt không hỗ
                    trợ ghi đĩa), tự bỏ qua hồ sơ lỗi để chạy tiếp và hỗ trợ nút{' '}
                    <strong>Chạy lại riêng các hồ sơ lỗi</strong>.
                  </li>
                  <li>
                    <strong>Lịch tự động tải hóa đơn hằng ngày (PWA khởi động cùng Windows):</strong> Trong tab{' '}
                    <strong>Tải hàng loạt nhiều hồ sơ</strong>, chuyển sang chế độ{' '}
                    <strong>Lịch tự động &amp; Nhật ký</strong> để hẹn giờ cố định hằng ngày, chọn các ngày trong tuần và
                    danh sách doanh nghiệp cố định đã nhớ mật khẩu trên máy. Hệ thống tự quét nối tiếp từ{' '}
                    <strong>ngày thành công gần nhất</strong> của từng doanh nghiệp đến hôm nay, tự chạy bù khi mở máy trễ
                    giờ hẹn (đếm ngược 15 giây kèm nút Hoãn), tự ngắt an toàn nếu đứng yên quá <strong>90 giây</strong>,
                    và tự thử lại lỗi tạm thời (Captcha/quá giờ/mạng) theo nhịp{' '}
                    <strong>15 phút → 45 phút → 2 giờ</strong> (dừng trước 21:00; lỗi sai mật khẩu không tự thử lại). Nếu
                    trình duyệt khóa quyền thư mục sau khi khởi động lại Windows, dữ liệu vẫn được lưu an toàn vào kho ứng
                    dụng kèm thanh nhắc <strong>Cấp quyền &amp; Xuất tệp ngay</strong> khi bạn mở máy.
                  </li>
                </ul>
              </>
            )}

            {activeSection === 'import' && (
              <>
                <h3 className="text-base font-semibold text-slate-900">
                  5. Nhập bảng kê Excel, Đọc ảnh hóa đơn (AI Vision) &amp; Ghi sổ
                </h3>
                <ol className="list-decimal pl-5 space-y-2">
                  <li>
                    <strong>Nạp bảng kê Excel hoặc đẩy từ Hóa đơn thuế:</strong> Nhận dữ liệu đẩy trực tiếp từ mục{' '}
                    <strong>Hóa đơn thuế (GDT)</strong> hoặc tải lên file Excel có sheet <code>Bangke</code> (có sẵn nút tải
                    file mẫu Mua vào / Bán ra ngay trên màn hình).
                  </li>
                  <li>
                    <strong>Đọc ảnh hóa đơn bằng AI Vision (Bước 1):</strong> Bấm nút{' '}
                    <strong>Đọc ảnh hóa đơn (AI Vision)</strong> để chọn ảnh chụp / bản scan hóa đơn (<code>.jpg</code>,{' '}
                    <code>.png</code>, <code>.webp</code>). AI tự bóc tách Số HĐ, Ký hiệu, Ngày lập, MST/Tên đối tác và từng
                    dòng hàng hóa đổ thẳng vào bảng xem trước Bước 2 kèm cảnh báo rà soát lại số liệu trước khi ghi sổ.
                  </li>
                  <li>
                    <strong>Phân loại hàng loạt &amp; AI phân loại – ghép mã hàng hóa (Bước 2):</strong> Tích chọn nhiều dòng
                    để đổi thủ công sang <em>Hàng tồn kho / Chi phí, dùng ngay / Dịch vụ / Ghi chú</em>, hoặc bấm nút{' '}
                    <strong>AI phân loại &amp; ghép mã</strong> (hoặc <em>AI phân loại (N dòng chọn)</em>) để AI phân tích theo
                    ngành nghề công ty và tự khớp về đúng <strong>Mã hàng</strong> đã có trong Danh mục. Bấm{' '}
                    <strong>Ghi nhớ tất cả</strong> để các lần nhập sau tự áp dụng.
                  </li>
                  <li>
                    <strong>Ghi sổ &amp; Hoàn tác an toàn:</strong> Kiểm tra thanh tóm tắt đối chiếu Tổng tiền hàng, Thuế
                    GTGT, Tổng thanh toán → bấm <strong>Ghi sổ hóa đơn hợp lệ</strong>. Nếu phát hiện sai sót và kỳ chưa khóa
                    sổ, mở <strong>Lịch sử đợt nhập</strong> bên dưới để bấm <strong>Hủy đợt nhập</strong> hoàn tác gọn gàng.
                  </li>
                </ol>
              </>
            )}

            {activeSection === 'vouchers' && (
              <>
                <h3 className="text-base font-semibold text-slate-900">
                  6. Chứng từ &amp; Theo dõi đối tượng
                </h3>
                <ul className="list-disc pl-5 space-y-2">
                  <li>
                    <strong>Tab Hóa đơn:</strong> Tra cứu theo số HĐ, MST, tên đối tác, tên hàng, đối tượng theo dõi; bấm
                    mở rộng từng hóa đơn để xem và điều chỉnh phân loại dòng chi tiết (khi kỳ chưa khóa sổ).
                  </li>
                  <li>
                    <strong>Tab Phiếu Nhập / Xuất kho:</strong> Theo dõi toàn bộ phiếu kho sinh tự động từ các dòng hàng
                    tồn kho, bao gồm tỷ lệ quy đổi ĐVT, hàng khuyến mãi 0đ và chiết khấu phân bổ.
                  </li>
                  <li>
                    <strong>Tab Theo đối tượng:</strong> Tổng hợp toàn bộ lịch sử vật tư, phụ tùng và chi phí theo từng Biển
                    số xe / Công trình / Đơn hàng / Dự án.
                  </li>
                  <li>
                    <strong>Xuất Excel kiểm tra ghi sổ:</strong> Xuất workbook 3 sheet (<code>TongHop_ChungTu</code>,{' '}
                    <code>ChiTiet_DongGhiSo</code>, <code>PhieuNhapXuat_Kho</code>) theo đúng bộ lọc đang xem để đối chiếu
                    kế toán và thuế.
                  </li>
                </ul>
              </>
            )}

            {activeSection === 'catalog' && (
              <>
                <h3 className="text-base font-semibold text-slate-900">
                  7. Danh mục &amp; Chuẩn hóa hàng hóa
                </h3>
                <ul className="list-disc pl-5 space-y-2">
                  <li>
                    <strong>Khóa bảo vệ khi xóa:</strong> Mặt hàng đã có phát sinh chứng từ (hóa đơn, tồn đầu kỳ hoặc kiểm
                    kê) tự động bị khóa xóa để tránh sai lệch sổ kho và giá vốn.
                  </li>
                  <li>
                    <strong>Sửa / xóa hàng loạt:</strong> Tích chọn nhiều mã hàng để cập nhật đồng loạt ĐVT chuẩn, mức tồn
                    tối thiểu, ghi chú hoặc xóa nhanh các mã chưa có phát sinh.
                  </li>
                  <li>
                    <strong>Xuất / Nhập Excel danh mục:</strong> Bấm <strong>Xuất Excel</strong> để tải toàn bộ danh mục
                    kèm số tồn hiện tại; bấm <strong>Mẫu</strong> → <strong>Nhập Excel</strong> để tạo mới hoặc cập nhật
                    hàng loạt (hỗ trợ cột Alias cách nhau bằng dấu <code>;</code>).
                  </li>
                  <li>
                    <strong>Gợi ý ghép tên &amp; Quy đổi ĐVT:</strong> Gộp các mã hàng trùng tên từ nhiều nhà cung cấp về 1
                    mã chuẩn (tự lưu Alias để lần sau tự khớp) và khai báo quy đổi ĐVT (VD: 1 Thùng = 24 Lon).
                  </li>
                  <li>
                    <strong>Quy tắc phân loại:</strong> Quản lý các từ khóa đã ghi nhớ để tự động phân loại Hàng tồn kho,
                    Chi phí, Dịch vụ ngay khi nạp bảng kê.
                  </li>
                </ul>
              </>
            )}

            {activeSection === 'operations' && (
              <>
                <h3 className="text-base font-semibold text-slate-900">
                  8. Nghiệp vụ kho: Tồn đầu kỳ, Kiểm kê &amp; Khóa sổ
                </h3>
                <ul className="list-disc pl-5 space-y-2">
                  <li>
                    <strong>Tồn đầu kỳ:</strong> Khai báo thủ công hoặc nhập từ file Excel mẫu cho số lượng và giá trị tồn
                    ban đầu trước khi ghi sổ hóa đơn.
                  </li>
                  <li>
                    <strong>Cảnh báo âm kho:</strong> Liệt kê chi tiết các hóa đơn/mã hàng xuất vượt tồn để rà soát thiếu
                    hóa đơn đầu vào, sai quy đổi ĐVT hoặc lệch mã hàng.
                  </li>
                  <li>
                    <strong>Kiểm kê &amp; Điều chỉnh kho:</strong> Lập phiếu điều chỉnh thừa/thiếu kiểm kê hoặc xuất hủy
                    hàng hỏng; số liệu tự động phản ánh trên Thẻ kho.
                  </li>
                  <li>
                    <strong>Phương pháp giá vốn &amp; Khóa sổ kỳ:</strong> Chuyển linh hoạt giữa{' '}
                    <strong>Bình quân cuối tháng</strong>, <strong>Bình quân tức thời</strong> và <strong>FIFO</strong>{' '}
                    (tính bằng số thập phân chính xác). Khóa sổ theo tháng để bảo vệ kỳ đã báo cáo thuế; có thể mở khóa lần
                    lượt từ tháng gần nhất.
                  </li>
                </ul>
              </>
            )}

            {activeSection === 'reports' && (
              <>
                <h3 className="text-base font-semibold text-slate-900">
                  9. Báo cáo Kho, Thuế GTGT &amp; Kết quả kinh doanh
                </h3>
                <ul className="list-disc pl-5 space-y-2">
                  <li>
                    <strong>Kết quả kinh doanh (Lợi nhuận — B02):</strong> Tự động tổng hợp Doanh thu thuần, Giá vốn hàng
                    bán, Lợi nhuận gộp, Chi phí hoạt động và Lợi nhuận ròng theo kỳ chọn lọc.
                  </li>
                  <li>
                    <strong>Tổng hợp Nhập – Xuất – Tồn:</strong> Theo dõi số lượng và giá trị đầu kỳ, nhập, xuất, cuối kỳ
                    của toàn bộ danh mục.
                  </li>
                  <li>
                    <strong>Thẻ kho chi tiết:</strong> Nhật ký nhập/xuất lũy kế theo từng chứng từ, đối tác và đơn giá vốn
                    của từng mã hàng.
                  </li>
                  <li>
                    <strong>Kê khai thuế GTGT:</strong> Tổng hợp thuế GTGT đầu vào được khấu trừ, đầu ra và số thuế phải nộp
                    / còn khấu trừ theo Tháng hoặc Quý (hỗ trợ cả phương pháp Khấu trừ và Trực tiếp).
                  </li>
                  <li>
                    Tất cả báo cáo đều có nút <strong>Xuất Excel</strong> chuẩn bảng tính phục vụ kiểm tra và lưu trữ.
                  </li>
                </ul>
                <div className="p-3.5 rounded-lg border border-emerald-200 bg-emerald-50/70 text-emerald-950">
                  <strong>Rà soát thông minh trước khi khóa sổ:</strong> Tại màn hình <strong>Tổng quan kho</strong>, bấm nút{' '}
                  <strong>Phân tích kỳ này bằng AI</strong> để Trợ lý AI chấm điểm sức khỏe kỳ, cảnh báo sớm âm kho, chênh
                  lệch thuế GTGT và tỷ trọng quỹ lương (xem chi tiết tại <em>Mục 11</em>).
                </div>
              </>
            )}

            {activeSection === 'payroll' && (
              <>
                <h3 className="text-base font-semibold text-slate-900">
                  10. Bảng lương, Bảng chấm công, Thuế TNCN (HTKK) &amp; Kết xuất MISA
                </h3>
                <p>
                  Phân hệ <strong>Bảng lương &amp; Chấm công</strong> cho phép lập trọn bộ bảng chấm công 12 tháng, phân bổ
                  tự động từ tổng chi phí lương mục tiêu năm, chỉnh sửa chi tiết lương/thưởng/BHXH từng tháng, tự động khấu
                  trừ thuế TNCN theo đúng biểu thuế từng năm, kết xuất <strong>05/KK-TNCN (HTKK)</strong>,{' '}
                  <strong>05/QTT-TNCN</strong> và xuất chứng từ hạch toán vào <strong>MISA SME / AMIS</strong>. Toàn bộ dữ
                  liệu nhân sự và lương lưu <strong>100% tại máy (IndexedDB)</strong> và đi kèm trong file sao lưu{' '}
                  <code>.json</code>.
                </p>

                <div className="space-y-3">
                  <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/60 space-y-1.5">
                    <div className="font-semibold text-slate-900">
                      10.1. Tab 1 — Quỹ lương &amp; Thông số (Tự phân bổ năm &amp; Biểu thuế TNCN tự động)
                    </div>
                    <ul className="list-disc pl-5 space-y-1.5">
                      <li>
                        <strong>Tổng chi phí lương mục tiêu cả năm &amp; Các thông số phân bổ:</strong> Nhập tổng quỹ năm theo
                        bản chất <em>Tổng thu nhập Gross</em> hoặc <em>Tổng chi phí DN (Gross + BHXH/KPCĐ công ty đóng)</em>,
                        chọn lịch làm việc (<code>Thứ 2 – Thứ 7</code> hoặc <code>Thứ 2 – Thứ 6</code>) tự nạp{' '}
                        <strong>Lịch nghỉ Lễ, Tết Việt Nam (2022–2030)</strong>. Các tùy chọn phân bổ hoạt động khi quỹ năm{' '}
                        <code>&gt; 0</code>:
                        <ul className="list-disc pl-5 mt-1 space-y-1">
                          <li>
                            <strong>Cộng thêm trọng số tháng lương 13 / Thưởng Tết vào Tháng 12</strong> (VD{' '}
                            <em>Hệ số cộng thêm T12 = 1</em>): Cộng thêm <code>1</code> vào trọng số riêng T12 (từ{' '}
                            <code>1</code> thành <code>2</code>, tức gấp đôi tháng thường) để tự động dồn quỹ thưởng Tết /
                            lương tháng 13 vào T12.
                          </li>
                          <li>
                            <strong>Tính phụ cấp theo tỷ lệ ngày công thực tế:</strong> Bỏ tích (mặc định) thì nhân sự nhận
                            đủ 100% phụ cấp tháng; tích chọn thì phụ cấp nhân theo{' '}
                            <code>Công thực tế / Công chuẩn</code>.
                          </li>
                          <li>
                            <strong>Làm tròn phân bổ (<code>1.000đ</code> / <code>10.000đ</code> / <code>1đ</code>):</strong>{' '}
                            Làm tròn số tiền phân bổ chẵn nghìn hoặc chẵn chục nghìn cho đẹp sổ.
                          </li>
                          <li>
                            <strong>Trọng số phân bổ theo mùa vụ 12 tháng (T1 → T12):</strong> Mặc định đều <code>1,0</code>{' '}
                            (chia đều). Có thể tăng tháng cao điểm (VD <code>1,5</code> hoặc <code>2</code>) để dồn thêm quỹ
                            KPI, và giảm tháng thấp điểm (VD <code>0,5</code>).
                          </li>
                        </ul>
                      </li>
                      <li>
                        <strong>Tự động áp Biểu thuế TNCN theo năm tài chính:</strong>
                        <ul className="list-disc pl-5 mt-1 space-y-1">
                          <li>
                            <strong>Năm ≤ 2025:</strong> Tự động áp dụng <strong>Biểu lũy tiến 7 bậc</strong> (5% → 35%) với
                            giảm trừ bản thân <strong>11.000.000 đ/tháng</strong> và người phụ thuộc{' '}
                            <strong>4.400.000 đ/tháng</strong>.
                          </li>
                          <li>
                            <strong>Năm ≥ 2026:</strong> Tự động chuyển sang <strong>Biểu lũy tiến 5 bậc mới</strong>{' '}
                            (<code>≤10tr: 5%</code> · <code>10–30tr: 10%</code> · <code>30–60tr: 20%</code> ·{' '}
                            <code>60–100tr: 30%</code> · <code>&gt;100tr: 35%</code>) với mức giảm trừ gia cảnh mới{' '}
                            <strong>15.500.000 đ/tháng</strong> (bản thân) và <strong>6.200.000 đ/tháng</strong> (mỗi NPT).
                          </li>
                        </ul>
                      </li>
                      <li>
                        <strong>Khóa / Mở tháng đã chốt:</strong> Bấm khóa những tháng đã chi trả lương. Khi bấm{' '}
                        <strong>Tự động phân bổ 12 tháng</strong>, hệ thống giữ nguyên các tháng đã khóa và chỉ tự cân đối
                        phần quỹ còn lại trên các tháng đang mở.
                      </li>
                    </ul>
                  </div>

                  <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/60 space-y-1.5">
                    <div className="font-semibold text-slate-900">
                      10.2. Tab 2 — Hồ sơ nhân sự (Nhập nhanh từng ô, tách Lương đóng BHXH &amp; Nhập Excel)
                    </div>
                    <ul className="list-disc pl-5 space-y-1.5">
                      <li>
                        <strong>Nhập trực tiếp trên bảng:</strong> Chỉnh nhanh <em>Mã / Họ tên</em>, <em>CCCD / MST</em>,{' '}
                        <em>Chức danh / Phòng ban</em>, <em>Hệ số phân bổ</em>, <em>Tháng làm (T1–T12)</em>, tích bật/tắt{' '}
                        <strong>BHXH riêng từng người</strong>, chọn chế độ <strong>Thuế TNCN</strong> (<em>Lũy tiến 5 bậc
                        / 7 bậc</em>, <em>Khấu trừ 10%</em>, <em>Miễn</em>) cùng số <strong>NPT</strong>.
                      </li>
                      <li>
                        <strong>Tách riêng Lương cơ bản &amp; Lương đóng BHXH:</strong> Mỗi nhân sự có ô{' '}
                        <strong>Lương đóng BHXH</strong> riêng (không bắt buộc bằng lương cơ bản) và các phụ cấp{' '}
                        <em>Ăn trưa</em> (miễn thuế theo trần 730.000đ), <em>Điện thoại</em>, <em>Trang phục</em> (miễn
                        thuế tối đa 5tr/năm), <em>Xăng xe</em>.
                      </li>
                      <li>
                        <strong>Chi tiết mở rộng &amp; Nạp hàng loạt:</strong> Bấm nút chỉnh chi tiết trên từng dòng để bổ
                        sung Loại HĐLĐ, ngày vào/nghỉ chính xác, Ngân hàng/STK, PC chức vụ, PC khác và tích{' '}
                        <strong>Cam kết 08/CK-TNCN</strong>. Có sẵn nút <strong>Gợi ý từ hồ sơ DN</strong>,{' '}
                        <strong>Tải mẫu Excel</strong> và <strong>Nhập Excel</strong> (xem trước và báo lỗi thiếu/trùng
                        trước khi lưu).
                      </li>
                      <li>
                        <strong>Chuyển trạng thái Nghỉ việc &amp; Lưu trữ hồ sơ lâu dài (thay vì Xóa):</strong> Khi nhân sự
                        nghỉ việc, bấm <strong>Nghỉ việc (Lưu trữ)</strong> trên dòng nhân sự → chọn{' '}
                        <strong>Ngày nghỉ việc chính thức</strong>, ghi lý do và chọn tự động chấm dứt HĐLĐ đang hiệu lực. Hệ
                        thống giữ nguyên 100% lịch sử HĐLĐ, Phụ lục, Bảng chấm công, Bảng lương &amp; Quyết toán{' '}
                        <code>05/QTT-TNCN</code> các tháng đã làm để tra cứu lâu dài, đồng thời ẩn khỏi danh sách đang làm
                        việc, tắt cảnh báo thiếu/hết hạn HĐ và ngừng tính lương các tháng sau (hỗ trợ xem lại qua bộ lọc{' '}
                        <em>Đã nghỉ việc / Lưu trữ</em> hoặc bấm <strong>Khôi phục làm việc</strong>).
                      </li>
                    </ul>
                  </div>

                  <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/60 space-y-1.5">
                    <div className="font-semibold text-slate-900">
                      10.3. Tab 3 — Bảng chấm công 12 tháng (Khớp Lễ Tết &amp; Sửa tay từng ngày)
                    </div>
                    <ul className="list-disc pl-5 space-y-1.5">
                      <li>
                        Hệ thống tự động sinh đủ 12 tháng chấm công chi tiết từng ngày khớp ngày Chủ nhật và lịch nghỉ Lễ,
                        Tết Việt Nam; đồng thời áp dụng quy tắc nghỉ không lương từ <strong>14 ngày làm việc trở lên</strong>{' '}
                        trong tháng sẽ không tính đóng BHXH tháng đó.
                      </li>
                      <li>
                        Click trực tiếp từng ô ngày để đổi ký hiệu (<code>X</code>, <code>X/2</code>, <code>P</code>,{' '}
                        <code>L</code>, <code>KL</code>, <code>CN</code>, <code>OT</code>) hoặc nhập giờ tăng ca{' '}
                        <code>OT</code> (tự động tách phần phụ trội làm thêm giờ miễn thuế TNCN). Hỗ trợ in PDF A4 chuẩn{' '}
                        <strong>Mẫu 01a-LĐTL</strong>.
                      </li>
                    </ul>
                  </div>

                  <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/60 space-y-1.5">
                    <div className="font-semibold text-slate-900">
                      10.4. Tab 4 — Bảng lương từng tháng, Tự khấu trừ Thuế TNCN &amp; In PDF A4
                    </div>
                    <ul className="list-disc pl-5 space-y-1.5">
                      <li>
                        <strong>Cột PB Quỹ/KPI (Phân bổ Quỹ lương / KPI — luôn ≥ 0):</strong> Đây là phần chênh lệch giữa{' '}
                        <em>Tổng quỹ lương mục tiêu cả năm</em> (Tab 1) với tổng Lương cơ bản + Phụ cấp + Thưởng đã có của
                        12 tháng:
                        <ul className="list-disc pl-5 mt-1 space-y-1">
                          <li>
                            Khi <strong>Quỹ năm &gt; tổng lương cứng 12 tháng</strong>: Phần dư tự chia vào cột{' '}
                            <strong>PB Quỹ/KPI</strong> theo công thức{' '}
                            <code>Lương CB × Hệ số chức danh × Tỷ lệ ngày công × Trọng số tháng</code>.
                          </li>
                          <li>
                            Khi <strong>Quỹ năm ≤ hoặc sát bằng tổng lương cứng</strong>: Hệ thống tự hạ nhẹ lương cơ bản
                            xuống bội số làm tròn (VD <code>1.000đ</code>) để cột <strong>PB Quỹ/KPI không bao giờ âm</strong>;
                            nếu xuất hiện số nhỏ vài nghìn đến vài chục nghìn (VD <code>28.000</code>, <code>1.000</code>)
                            là phần bù chênh lệch làm tròn để tổng 12 tháng khớp chính xác 100% với Quỹ năm mục tiêu.
                          </li>
                          <li>
                            <em>Mẹo:</em> Nếu muốn tự nhập hoàn toàn lương/thưởng từng tháng và không cần phân bổ quỹ tự
                            động, chỉ cần đặt <strong>Tổng chi phí lương mục tiêu năm = 0</strong> ở Tab 1 → cột{' '}
                            <strong>PB Quỹ/KPI</strong> sẽ bằng <code>0</code> toàn bộ.
                          </li>
                        </ul>
                      </li>
                      <li>
                        <strong>Chỉnh sửa linh hoạt từng tháng:</strong> Khi tăng lương giữa năm, chi thưởng tháng hoặc đổi
                        mức đóng BHXH, bạn sửa trực tiếp trên dòng hoặc bấm biểu tượng <strong>Sửa chi tiết</strong> để mở
                        khung <strong>Xem trước trực tiếp (Live Preview)</strong> Gross / BHXH-BHYT-BHTN / Thuế TNCN / Thực
                        lĩnh, dùng nút <strong>Lấy mức lương T&#123;m-1&#125;</strong> và chọn{' '}
                        <strong>Lưu riêng Tháng &#123;m&#125;</strong> hoặc{' '}
                        <strong>Lưu &amp; Áp dụng Lương + BHXH từ T&#123;m&#125; → T12</strong>.
                      </li>
                      <li>
                        <strong>Tự động khấu trừ Thuế TNCN vào Thực lĩnh (Net):</strong> Hệ thống tự tính và tự trừ BHXH
                        (10,5%) cùng Thuế TNCN phải nộp vào số tiền Thực lĩnh của từng nhân viên. Bảng chính được tối ưu
                        gọn gàng (ẩn cột <em>Khấu trừ</em>; nếu có tạm ứng/khấu trừ riêng vẫn nhập được trong cửa sổ{' '}
                        <em>Sửa chi tiết</em>).
                      </li>
                      <li>
                        <strong>In PDF A4:</strong> In <strong>Bảng thanh toán tiền lương (Mẫu 02-LĐTL)</strong> trình bày
                        gọn sạch (không hiện dòng địa chỉ thừa) và in <strong>Phiếu lương ký nhận</strong> từng nhân sự hoặc
                        hàng loạt (2 phiếu/trang A4 dọc).
                      </li>
                    </ul>
                  </div>

                  <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/60 space-y-1.5">
                    <div className="font-semibold text-slate-900">
                      10.5. Tab 5 — Kê khai Quý 05/KK-TNCN (HTKK) &amp; Quyết toán Năm 05/QTT-TNCN
                    </div>
                    <ul className="list-disc pl-5 space-y-1.5">
                      <li>
                        <strong>Kê khai theo Quý — Mẫu 05/KK-TNCN (TT 80/2021 / HTKK):</strong> Chọn Quý 1–4 để xem tự động
                        đầy đủ các chỉ tiêu <code>[21]</code> đến <code>[34]</code> trên HTKK, kèm bộ lọc danh sách cá nhân
                        phát sinh số thuế TNCN phải nộp (<code>&gt; 0</code>) chi tiết theo từng tháng trong quý. Hỗ trợ{' '}
                        <strong>Xuất Excel Quý đang chọn</strong> hoặc <strong>Xuất Excel cả 4 Quý</strong> (3 sheet chuẩn
                        đối chiếu HTKK).
                      </li>
                      <li>
                        <strong>Quyết toán Năm — Mẫu 05/QTT-TNCN:</strong> Tự động tổng hợp và tách riêng{' '}
                        <code>05-1/BK-QTT-TNCN</code> (biểu lũy tiến) và <code>05-2/BK-QTT-TNCN</code> (khấu trừ 10% / HĐ
                        dưới 3 tháng / Cam kết 08), tự cảnh báo hồ sơ thiếu MST hoặc CCCD, hỗ trợ xuất Excel và in A4.
                      </li>
                    </ul>
                  </div>

                  <div className="p-3.5 rounded-lg border border-blue-200 bg-blue-50/60 text-blue-950 space-y-1.5">
                    <div className="font-semibold">
                      10.6. Xuất Excel đối chiếu BHXH chi tiết &amp; Import phần mềm kế toán MISA SME / AMIS
                    </div>
                    <ul className="list-disc pl-5 space-y-1.5 text-blue-900">
                      <li>
                        <strong>Xuất Excel 12T (BHXH chi tiết):</strong> Bấm <strong>Xuất Excel 12T</strong> trên thanh
                        công cụ Bảng lương để tải workbook gồm <code>TongHop_Nam</code>, <code>05-1BK</code>,{' '}
                        <code>05-2BK</code>, 12 sheet <code>Luong_T01..T12</code> và 12 sheet{' '}
                        <code>ChamCong_T01..T12</code>. Các sheet lương tách rõ từng cột{' '}
                        <strong>BHXH / BHYT / BHTN / KPCĐ</strong> của cả <strong>NLĐ</strong> và <strong>Công ty</strong>{' '}
                        cùng tổng tiền phải nộp cơ quan BHXH để dễ đối chiếu.
                      </li>
                      <li>
                        <strong>Xuất Excel MISA SME / MISA AMIS Kế toán:</strong> Bấm <strong>Xuất MISA SME/AMIS</strong>,
                        chọn Chế độ kế toán (<strong>Thông tư 133</strong> dùng TK{' '}
                        <code>6422 / 3341 / 3383 / 3384 / 3385 / 3382 / 3335</code> hoặc <strong>Thông tư 200</strong>{' '}
                        dùng TK <code>6421 / 3341 / 3383 / 3384 / 3386 / 3382 / 3335</code>), phạm vi (<em>Cả năm 12 tháng</em>{' '}
                        hoặc <em>Riêng tháng đang chọn</em>) và cách lập (<em>Gộp tổng theo tháng</em> hoặc <em>Chi tiết
                        theo Mã nhân viên</em>). Workbook gồm 3 sheet (<code>ChungTu_NghiepVuKhac</code>,{' '}
                        <code>DanhMuc_NhanVien_MISA</code>, <code>DoiChieu_CanDoi</code>) để nhập trực tiếp vào{' '}
                        <strong>Tổng hợp → Chứng từ nghiệp vụ khác</strong> trên MISA.
                      </li>
                    </ul>
                  </div>

                  <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/60 space-y-1.5">
                    <div className="font-semibold text-slate-900">
                      10.7. Tab 6 — Quản lý Hồ sơ nhân sự, Hợp đồng lao động &amp; Phụ lục điều chỉnh lương
                    </div>
                    <ul className="list-disc pl-5 space-y-1.5">
                      <li>
                        <strong>Hồ sơ nhân sự chi tiết &amp; Checklist 7 giấy tờ:</strong> Quản lý đầy đủ thông tin cá nhân
                        (ngày/nơi cấp CCCD, SĐT, email, trình độ, mã số BHXH, hộ khẩu thường trú, chỗ ở hiện tại) và theo
                        dõi tình trạng tiếp nhận 7 loại giấy tờ hồ sơ nhân sự; hỗ trợ in <strong>Phiếu Hồ sơ nhân sự</strong>{' '}
                        kèm lịch sử hợp đồng – lương.
                      </li>
                      <li>
                        <strong>Lập Hợp đồng lao động (chuẩn Bộ luật Lao động 2019):</strong> Hỗ trợ đầy đủ các loại HĐ
                        (<em>Không XĐTH, XĐTH 12/24/36 tháng, Thử việc, Thời vụ &lt;3 tháng</em>), tự điền thông tin từ Hồ
                        sơ nhân sự, tự tính ngày hết hạn &amp; cảnh báo sắp hết hạn trước 30 ngày, cấu hình <strong>Đại diện
                        Bên A</strong> dùng chung, đồng bộ ngược lương &amp; chức danh về Hồ sơ nhân sự.
                      </li>
                      <li>
                        <strong>Lập Phụ lục Hợp đồng tự động khi thay đổi mức lương:</strong> Hệ thống tự đối chiếu giữa
                        HĐLĐ hiện hành và Bảng lương 12 tháng để <strong>cảnh báo ngay các thay đổi lương/BHXH chưa lập
                        Phụ lục</strong> (kèm nút <strong>Lưu &amp; Lập Phụ lục HĐ</strong> ngay khi sửa lương tháng ở Tab 4).
                        Khi lập Phụ lục mới, có bảng đối chiếu <em>Mức cũ → Mức mới → Chênh lệch</em> và tùy chọn{' '}
                        <strong>tự động áp dụng mức lương &amp; BHXH mới từ Tháng hiệu lực → T12</strong> vào Bảng lương.
                      </li>
                      <li>
                        <strong>Nhập form Hợp đồng lao động riêng của Công ty &amp; Địa chỉ trụ sở:</strong> Bấm nút{' '}
                        <strong>Bên A &amp; Địa chỉ</strong> (hoặc mục <em>Doanh nghiệp &amp; Sao lưu</em>) để cập nhật Địa chỉ
                        trụ sở công ty đồng bộ lên mọi hợp đồng. Bấm <strong>Mẫu HĐ riêng</strong> để tải lên file Word{' '}
                        (<code>.docx</code>), <code>.html</code> hoặc <code>.txt</code> theo mẫu riêng của Công ty có gắn biến
                        trộn tự động (như <code>{'{{TEN_CONG_TY}}'}</code>, <code>{'{{HO_TEN_NLD}}'}</code>,{' '}
                        <code>{'{{LUONG_CO_BAN}}'}</code>, <code>{'{{BANG_LUONG_PHU_CAP}}'}</code>) và chuyển đổi nhanh giữa{' '}
                        <em>Mẫu chuẩn</em> / <em>Mẫu Công ty</em> ngay khi xem trước bản in.
                      </li>
                      <li>
                        <strong>In PDF A4, Tải file Word (.doc) &amp; Xuất Excel:</strong> Mọi Hợp đồng lao động, Phụ lục
                        điều chỉnh lương và Phiếu hồ sơ nhân sự đều hỗ trợ xem trước đúng khổ giấy A4, <strong>In / Lưu PDF A4</strong>{' '}
                        nhiều trang chuẩn thể thức văn bản Việt Nam (có sẵn số tiền bằng chữ), <strong>Tải file Word (.doc)</strong>{' '}
                        để chỉnh sửa thêm trong MS Word, và <strong>Xuất Excel HĐ &amp; Phụ lục</strong> 3 sheet để theo dõi tập trung.
                      </li>
                    </ul>
                  </div>
                </div>
              </>
            )}

            {activeSection === 'ai-3tier' && (
              <>
                <h3 className="text-base font-semibold text-slate-900">
                  11. Trợ lý AI 3 Tầng thông minh &amp; Quản trị AI (Admin)
                </h3>
                <p>
                  Hệ thống tích hợp kiến trúc <strong>AI 3 Tầng tự động chuyển mạch (Failover)</strong> chạy trên Cloudflare
                  Worker thống nhất (<code>dnsn</code>), ưu tiên tuyệt đối động cơ miễn phí tốc độ cao và tự chuyển tầng dự
                  phòng khi quá hạn mức trong ngày — không cần dán API Key trên trình duyệt.
                </p>

                <div className="space-y-3">
                  <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/60 space-y-1.5">
                    <div className="font-semibold text-slate-900">11.1. Kiến trúc 3 Tầng tự động dự phòng (Ưu tiên 0 VNĐ)</div>
                    <ul className="list-disc pl-5 space-y-1">
                      <li>
                        <strong>Tầng 1 (Chính · 0 VNĐ):</strong> <strong>Cloudflare Workers AI</strong> (10.000 Neurons miễn
                        phí/ngày, ưu tiên <code>@cf/google/gemma-4-26b-a4b-it</code> và Vision).
                      </li>
                      <li>
                        <strong>Tầng 2 (Dự phòng · 0 VNĐ):</strong> <strong>Groq API</strong> (<code>llama-3.3-70b-versatile</code>)
                        tự tiếp nhận khi Tầng 1 hết hạn mức hoặc lỗi tạm thời.
                      </li>
                      <li>
                        <strong>Tầng 3 (Tối thượng):</strong> <strong>Google Gemini API</strong> (<code>gemini-2.5-flash</code>)
                        đảm bảo không bao giờ gián đoạn khi cả Tầng 1 &amp; 2 quá tải.
                      </li>
                    </ul>
                  </div>

                  <div className="p-3.5 rounded-lg border border-blue-200 bg-blue-50/60 text-blue-950 space-y-1.5">
                    <div className="font-semibold">11.2. 4 Tính năng AI thực tế gắn trực tiếp vào nghiệp vụ</div>
                    <ul className="list-disc pl-5 space-y-1.5 text-blue-900">
                      <li>
                        <strong>1. Giải Captcha Cổng Thuế dự phòng (AI Vision):</strong> Tự chạy tại{' '}
                        <strong>Hóa đơn thuế (GDT)</strong> (cả đơn lẻ &amp; tải hàng loạt) khi bộ giải cục bộ chưa chắc chắn,
                        giúp tăng tỷ lệ đăng nhập tự động thành công.
                      </li>
                      <li>
                        <strong>2. Đọc ảnh hóa đơn bằng AI Vision:</strong> Vào <strong>Nhập bảng kê Excel → Bước 1</strong>{' '}
                        → bấm <strong>Đọc ảnh hóa đơn (AI Vision)</strong> để trích xuất ảnh chụp/scan (<code>.jpg/.png/.webp</code>)
                        thành dữ liệu hóa đơn và dòng hàng sẵn sàng đối chiếu ghi sổ.
                      </li>
                      <li>
                        <strong>3. AI phân loại &amp; ghép mã hàng hóa:</strong> Vào{' '}
                        <strong>Nhập bảng kê Excel → Bước 2</strong> → bấm <strong>AI phân loại &amp; ghép mã</strong> để tự
                        phân nhóm Hàng tồn kho / Chi phí / Dịch vụ và khớp về đúng Mã hàng có sẵn trong Danh mục.
                      </li>
                      <li>
                        <strong>4. Trợ lý AI Rà soát Thuế · Kho · Quỹ lương:</strong> Tại màn hình{' '}
                        <strong>Tổng quan kho</strong> → bấm <strong>Phân tích kỳ này bằng AI</strong> để chấm điểm sức khỏe
                        kỳ, cảnh báo âm kho, chênh lệch GTGT, chi phí bất thường và tỷ trọng quỹ lương.
                      </li>
                    </ul>
                  </div>

                  <div className="p-3.5 rounded-lg border border-emerald-200 bg-emerald-50/60 text-emerald-950 space-y-1.5">
                    <div className="font-semibold">11.3. Bảo mật dữ liệu &amp; Bộ nhớ đệm tiết kiệm hạn mức</div>
                    <ul className="list-disc pl-5 space-y-1 text-emerald-900">
                      <li>
                        <strong>Tuyệt đối không gửi dữ liệu nhạy cảm:</strong> Chỉ gửi chỉ số tổng hợp hoặc tên dòng hàng cần
                        phân loại — không bao giờ gửi CCCD, mật khẩu cổng Thuế, Mã PIN hay số tài khoản ngân hàng.
                      </li>
                      <li>
                        <strong>Bộ nhớ đệm cục bộ (<code>localStorage</code>):</strong> Lưu kết quả mặc định{' '}
                        <strong>72 giờ</strong> theo Hash đầu vào; bấm chạy lại cùng dữ liệu sẽ trả tức thì (<code>0 ms</code>,
                        tốn <code>0 Neurons</code>).
                      </li>
                    </ul>
                  </div>

                  <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/60 space-y-1.5">
                    <div className="font-semibold text-slate-900">
                      11.4. Hướng dẫn Quản trị AI 3 Tầng (Chỉ hiển thị cho Quản trị viên — Admin)
                    </div>
                    <ol className="list-decimal pl-5 space-y-1.5">
                      <li>
                        Mở <strong>Doanh nghiệp &amp; Sao lưu → tab Quản trị AI (3 Tầng)</strong> (chỉ hiển thị với tài khoản
                        Admin đã đăng nhập Online).
                      </li>
                      <li>
                        Nếu chạy app trên GitHub Pages, nhập URL Cloudflare Worker (<code>https://dnsn.&lt;subdomain&gt;.workers.dev</code>)
                        vào ô <strong>Cổng kết nối Worker</strong> rồi bấm <strong>Lưu</strong>.
                      </li>
                      <li>
                        Bấm <strong>Kiểm tra kết nối 3 tầng</strong> để xem trạng thái Tầng 1–2–3, sau đó bấm{' '}
                        <strong>Chạy thử AI ngay</strong> (khi thành công sẽ hiện nhãn xanh{' '}
                        <code>X-AI-Provider: workers-ai:@cf/google/gemma-4-26b-a4b-it</code>).
                      </li>
                      <li>
                        <strong>Kiểm soát Quyền AI cho từng người dùng:</strong> Bấm nút{' '}
                        <strong>Phân quyền AI theo người dùng</strong> (hoặc mở <em>Quản trị Hệ thống → Danh sách Email cấp phép</em>)
                        để bật/tắt <strong>Quyền AI</strong> cho từng tài khoản thành viên; máy chủ Worker xác thực trực tiếp
                        quyền này trước khi xử lý mọi yêu cầu AI.
                      </li>
                      <li>
                        <strong>Gắn khóa dự phòng Groq / Gemini (an toàn):</strong> Vào{' '}
                        <em>Cloudflare Dashboard → Workers &amp; Pages → dnsn → Settings → Variables and Secrets → + Add</em>,
                        chọn kiểu <strong>Secret (mã hóa)</strong> cho <code>GROQ_API_KEY</code> và/hoặc{' '}
                        <code>GEMINI_API_KEY</code> rồi bấm <strong>Deploy</strong>.
                      </li>
                    </ol>
                  </div>
                </div>
              </>
            )}

            {activeSection === 'faq' && (
              <>
                <h3 className="text-base font-semibold text-slate-900">12. Câu hỏi thường gặp (FAQ)</h3>
                <div className="space-y-2.5">
                  <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                    <div className="font-semibold text-slate-900 mb-1">
                      1. Tại sao tôi đăng nhập bằng Gmail nhưng hệ thống báo chưa được cấp phép?
                    </div>
                    <p className="text-slate-600">
                      Hệ thống không mở đăng ký công khai để bảo mật nội bộ. Hãy gửi địa chỉ Gmail của bạn cho{' '}
                      <strong>Quản trị viên</strong> để thêm vào danh sách cấp phép trong mục{' '}
                      <strong>Quản trị Hệ thống</strong>, sau đó đăng nhập lại. Bạn vẫn luôn có thể dùng đầy đủ tính năng ở
                      chế độ <strong>Lưu tại máy</strong> mà không cần đăng nhập.
                    </p>
                  </div>
                  <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                    <div className="font-semibold text-slate-900 mb-1">
                      2. Dữ liệu nào được đồng bộ lên Cloud và dữ liệu nào giữ tại máy?
                    </div>
                    <p className="text-slate-600">
                      <strong>Trên Cloud</strong> chỉ tự động lưu cấu hình doanh nghiệp, tài khoản tải hóa đơn GDT (đã mã
                      hóa AES-256), cấu hình Proxy/Worker và tùy chỉnh giao diện. <strong>100% file hóa đơn gốc</strong>{' '}
                      (XML, PDF, Excel...), chỉ mục hóa đơn và sổ sách hạch toán luôn lưu cục bộ trên máy tính của bạn.
                    </p>
                  </div>
                  <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                    <div className="font-semibold text-slate-900 mb-1">
                      3. Dọn kho file gốc tại máy có làm mất số liệu hóa đơn và sổ kho không?
                    </div>
                    <p className="text-slate-600">
                      <strong>Không.</strong> Chức năng <strong>Dọn kho file gốc</strong> trong mục{' '}
                      <strong>Kho file gốc máy</strong> chỉ xóa các tệp XML/PDF gốc lưu trữ và XML nhúng để giải phóng dung
                      lượng trình duyệt; toàn bộ danh sách hóa đơn, dòng chi tiết và số liệu kho – kế toán đã ghi sổ vẫn
                      được giữ nguyên.
                    </p>
                  </div>
                  <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                    <div className="font-semibold text-slate-900 mb-1">
                      4. Làm sao thoát hẳn tài khoản Online để không bị tự đăng nhập lại?
                    </div>
                    <p className="text-slate-600">
                      Bấm nút <strong>Thoát</strong> ở góc trên bên phải (giữ dấu tích{' '}
                      <em>Đăng xuất khỏi tài khoản Online khi thoát</em>) rồi chọn <strong>Thoát &amp; Đăng xuất ngay</strong>{' '}
                      hoặc sao lưu kèm đăng xuất. Bạn cũng có thể mở menu tài khoản ở góc trên phải → bấm{' '}
                      <strong>Đăng xuất (Về Lưu tại máy)</strong>.
                    </p>
                  </div>
                  <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                    <div className="font-semibold text-slate-900 mb-1">
                      5. Nút Lưu PDF gốc từ nhà cung cấp ở đâu và vì sao có hóa đơn không tải thẳng được?
                    </div>
                    <p className="text-slate-600">
                      Nút <strong>Lưu / Tải PDF gốc (NCC)</strong> nằm bên trong cửa sổ <strong>Xem</strong> từng hóa đơn
                      (còn bản <strong>PDF A4 Chữ ký số</strong> đã tự động xuất sẵn khi tải hóa đơn). Do nhiều nhà cung cấp
                      (Viettel, VNPT, BKAV, EasyInvoice...) yêu cầu nhập Captcha trên cổng riêng, nếu không tải thẳng được
                      hãy bấm liên kết mở trang tra cứu kèm Mã tra cứu ngay trong cửa sổ <strong>Xem</strong>.
                    </p>
                  </div>
                  <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                    <div className="font-semibold text-slate-900 mb-1">
                      6. Mặt hàng bị &ldquo;Khóa xóa&rdquo; thì gộp hoặc xử lý thế nào?
                    </div>
                    <p className="text-slate-600">
                      Mặt hàng đã có phát sinh hóa đơn, tồn đầu kỳ hoặc kiểm kê được khóa xóa để bảo toàn sổ kho. Nếu bị
                      trùng mã, hãy vào <strong>Danh mục &amp; Chuẩn hóa → Gợi ý ghép tên</strong> để gộp về 1 mã chuẩn duy
                      nhất.
                    </p>
                  </div>
                  <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                    <div className="font-semibold text-slate-900 mb-1">
                      7. Làm sao chia sẻ tài liệu hướng dẫn này cho đồng nghiệp?
                    </div>
                    <p className="text-slate-600">
                      Bấm nút <strong>Tải file Hướng dẫn (.html)</strong> ở góc trên để lưu file đọc ngoại tuyến gửi qua
                      Zalo / Email, hoặc bấm <strong>In / Lưu PDF A4</strong> để xuất thành bản PDF đóng quyển.
                    </p>
                  </div>
                  <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                    <div className="font-semibold text-slate-900 mb-1">
                      8. Thuế TNCN trên Bảng lương áp dụng biểu thuế nào cho năm 2025 và năm 2026 trở đi?
                    </div>
                    <p className="text-slate-600">
                      Hệ thống tự động nhận diện theo năm bảng lương: từ <strong>2025 trở về trước</strong> áp dụng{' '}
                      <strong>Biểu lũy tiến 7 bậc</strong> (giảm trừ 11 triệu / 4,4 triệu NPT); từ{' '}
                      <strong>2026 trở đi</strong> tự động chuyển sang <strong>Biểu lũy tiến 5 bậc mới</strong> (giảm trừ
                      15,5 triệu / 6,2 triệu NPT) và tự động khấu trừ thẳng vào số tiền <strong>Thực lĩnh (Net)</strong> của
                      từng người lao động.
                    </p>
                  </div>
                  <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                    <div className="font-semibold text-slate-900 mb-1">
                      9. Khi nhân sự tăng lương, thưởng hoặc đổi mức đóng BHXH giữa năm thì xử lý thế nào?
                    </div>
                    <p className="text-slate-600">
                      Tại <strong>Tab 4 — Bảng lương &amp; Phiếu lương</strong>, chọn đúng tháng thay đổi rồi sửa trực tiếp
                      <em>Lương CB tháng</em>, <em>Thưởng</em>, <em>Lương đóng BHXH</em> hoặc bấm <strong>Sửa chi tiết</strong>{' '}
                      → chọn <strong>Lưu &amp; Áp dụng Lương + BHXH từ T&#123;m&#125; → T12</strong> để tự động cập nhật
                      cho các tháng còn lại. Khi tổng quỹ mục tiêu nhỏ hơn định mức, hệ thống tự điều chỉnh vào lương cơ bản
                      của các tháng mở để cột <strong>PB Quỹ/KPI luôn ≥ 0</strong>.
                    </p>
                  </div>
                  <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                    <div className="font-semibold text-slate-900 mb-1">
                      10. Làm sao xuất số liệu lương để kê khai HTKK (05/KK-TNCN) và nhập vào MISA SME / AMIS?
                    </div>
                    <p className="text-slate-600">
                      Để kê khai thuế TNCN theo Quý, vào <strong>Tab 5 — Thuế TNCN (05/KK &amp; 05/QTT)</strong> chọn Quý cần
                      nộp để xem các chỉ tiêu <code>[21]–[34]</code> và bấm <strong>Xuất Excel 05/KK-TNCN</strong>. Để nhập
                      bút toán hạch toán lương vào MISA, bấm nút <strong>Xuất MISA SME/AMIS</strong> ở thanh công cụ Bảng
                      lương, chọn <em>Thông tư 133</em> hoặc <em>Thông tư 200</em> rồi import sheet{' '}
                      <code>ChungTu_NghiepVuKhac</code> vào mục <em>Tổng hợp → Chứng từ nghiệp vụ khác</em> trên MISA.
                    </p>
                  </div>
                  <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                    <div className="font-semibold text-slate-900 mb-1">
                      11. Khi nhân sự nghỉ việc giữa năm, nên bấm &ldquo;Xóa&rdquo; hay &ldquo;Nghỉ việc (Lưu trữ)&rdquo;?
                    </div>
                    <p className="text-slate-600">
                      Luôn dùng nút <strong>Nghỉ việc (Lưu trữ)</strong> (chỉ xóa khi tạo nhầm nhân sự chưa phát sinh lương).
                      Tính năng lưu trữ giữ nguyên 100% Hợp đồng, Phụ lục, Bảng chấm công, Bảng lương và Quyết toán{' '}
                      <code>05/QTT-TNCN</code> các tháng cũ để tra cứu và thanh tra thuế, đồng thời tự ngừng theo dõi hồ sơ
                      và ngừng tính lương các tháng sau ngày nghỉ.
                    </p>
                  </div>
                  <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                    <div className="font-semibold text-slate-900 mb-1">
                      12. Dùng 4 tính năng AI có mất phí hay lộ mật khẩu Thuế / CCCD không?
                    </div>
                    <p className="text-slate-600">
                      <strong>Không.</strong> Hệ thống ưu tiên Tầng 1 (Cloudflare Workers AI miễn phí 10.000 Neurons/ngày) và
                      Tầng 2 (Groq miễn phí) kèm bộ nhớ đệm 72 giờ nên chi phí vận hành thực tế là <strong>0 VNĐ</strong>.
                      Mật khẩu GDT, Mã PIN, CCCD và số tài khoản ngân hàng không bao giờ được gửi lên AI.
                    </p>
                  </div>
                  <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                    <div className="font-semibold text-slate-900 mb-1">
                      13. Vì sao chạy ứng dụng trên GitHub Pages bấm AI báo không kết nối được?
                    </div>
                    <p className="text-slate-600">
                      Quản trị viên cần vào <strong>Doanh nghiệp &amp; Sao lưu → tab Quản trị AI (3 Tầng)</strong>, nhập URL
                      Cloudflare Worker <code>https://dnsn.&lt;subdomain&gt;.workers.dev</code> vào ô{' '}
                      <strong>Cổng kết nối Worker</strong> rồi bấm <strong>Lưu</strong> và{' '}
                      <strong>Kiểm tra kết nối 3 tầng</strong>.
                    </p>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
      </div>

      {/* Dedicated A4 Print Portal mounted directly on document.body (works reliably across Chrome/Edge/PWA) */}
      {typeof document !== 'undefined' &&
        printBodyHtml &&
        createPortal(
          <div className="user-guide-print-portal hidden print:block">
            <div
              className="user-guide-print-doc"
              dangerouslySetInnerHTML={{ __html: printBodyHtml }}
            />
          </div>,
          document.body
        )}
    </>
  );
};
