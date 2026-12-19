import React, { useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Building2,
  ClipboardList,
  Cloud,
  Download,
  FileSpreadsheet,
  HelpCircle,
  Landmark,
  Package,
  Printer,
  ReceiptText,
  Sparkles,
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
  { id: 'import', label: '5. Nhập bảng kê Excel', icon: FileSpreadsheet },
  { id: 'vouchers', label: '6. Chứng từ & Theo dõi', icon: ReceiptText },
  { id: 'catalog', label: '7. Danh mục & Chuẩn hóa', icon: Package },
  { id: 'operations', label: '8. Nghiệp vụ & Khóa sổ', icon: ClipboardList },
  { id: 'reports', label: '9. Báo cáo & Xuất Excel', icon: BarChart3 },
  { id: 'faq', label: '10. Câu hỏi thường gặp', icon: HelpCircle },
];

export const UserGuideModal: React.FC<UserGuideModalProps> = ({ open, onClose }) => {
  const { notify } = useApp();
  const [activeSection, setActiveSection] = useState<GuideSectionId>('quickstart');
  const [downloading, setDownloading] = useState(false);
  const [printing, setPrinting] = useState(false);

  if (!open) return null;

  const handleDownloadGuideHtml = async () => {
    setDownloading(true);
    try {
      const res = await fetch('./huong-dan-su-dung.html');
      if (!res.ok) throw new Error('Không thể tải file hướng dẫn.');
      const htmlText = await res.text();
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

  const handlePrintGuideA4 = () => {
    setPrinting(true);
    try {
      const iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      iframe.src = './huong-dan-su-dung.html';
      iframe.onload = () => {
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
        } finally {
          window.setTimeout(() => {
            if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
            setPrinting(false);
          }, 1500);
        }
      };
      iframe.onerror = () => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
        setPrinting(false);
        notify('Không thể mở hộp thoại in trực tiếp. Vui lòng dùng nút "Tải file Hướng dẫn (.html)".', 'error');
      };
      document.body.appendChild(iframe);
    } catch {
      setPrinting(false);
      notify('Không thể in trực tiếp. Hãy tải file hướng dẫn về máy rồi mở in A4.', 'error');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white border border-slate-200 rounded-xl max-w-5xl w-full h-[88vh] flex flex-col overflow-hidden shadow-xl">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/70">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
              <BookOpen className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Hướng dẫn sử dụng — Quản Lý Doanh Nghiệp
              </h2>
              <p className="text-xs text-slate-500">
                Tài liệu đầy đủ về Chế độ lưu trữ, Đồng bộ Cloud, Hóa đơn thuế (GDT), Kho, Kế toán &amp; Quản trị
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              disabled={printing}
              onClick={handlePrintGuideA4}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5 text-slate-500" />
              {printing ? 'Đang chuẩn bị bản in...' : 'In / Lưu PDF A4'}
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
              className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md"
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
                  (GDT), Chi phí, Doanh thu, Tính giá vốn thập phân chính xác và Báo cáo Thuế – Lợi nhuận cho nhiều công
                  ty / hộ kinh doanh trên cùng một giao diện.
                </p>
                <div className="p-3.5 rounded-lg border border-blue-200 bg-blue-50/70 text-blue-950 space-y-1">
                  <div className="font-semibold">Kiến trúc bảo mật dữ liệu 2 lớp (Cloud nhẹ + 100% sổ sách tại máy)</div>
                  <p className="text-blue-900">
                    Mọi <strong>file hóa đơn gốc (XML, PDF, ZIP, Excel)</strong>, <strong>chỉ mục hóa đơn</strong> và{' '}
                    <strong>toàn bộ số liệu kho – kế toán</strong> luôn được lưu <strong>100% tại máy tính của bạn</strong>{' '}
                    (IndexedDB + thư mục sao lưu). Khi đăng nhập tài khoản Online (Luồng 2), Cloud chỉ tự động đồng bộ{' '}
                    <strong>cấu hình doanh nghiệp</strong> và <strong>tài khoản tải hóa đơn GDT (đã mã hóa AES-256)</strong>{' '}
                    để bạn làm việc nhanh trên nhiều máy mà không lộ sổ sách hay hóa đơn.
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
                        hoặc thu hồi email Gmail được phép đăng nhập, phân quyền <em>Thành viên / Admin</em>, theo dõi bảng
                        đo dung lượng Cloud &amp; kho máy từng email, xuất JSON Cloud hoặc dọn dữ liệu Cloud khi cần.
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
                    <strong>Đa doanh nghiệp trên cùng 1 máy:</strong> Vào <strong>Doanh nghiệp &amp; Sao lưu</strong> →
                    thêm hồ sơ lẻ hoặc bấm <strong>Nhập hàng loạt từ Excel (có pass)</strong> để nạp cùng lúc nhiều công
                    ty / hộ kinh doanh. Hỗ trợ giải mã trực tiếp file <code>.xlsx</code> đặt mật khẩu trong Microsoft Excel
                    ngay tại máy (nếu có cột mật khẩu Thuế, hệ thống mã hóa AES-256 bằng Mã PIN trước khi lưu).
                  </li>
                  <li>
                    <strong>Chuyển nhanh hồ sơ làm việc:</strong> Dùng hộp chọn <strong>Hồ sơ doanh nghiệp</strong> ở góc
                    trên menu trái. Số liệu kho, danh mục, hóa đơn giữa các đơn vị tách biệt hoàn toàn.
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
                    <strong>Kết nối &amp; Cấu hình Proxy / Worker v7:</strong> Nhập MST + Mật khẩu cổng Thuế (hỗ trợ{' '}
                    <strong>Tự nhập Captcha</strong> và lưu mật khẩu mã hóa AES-256 bằng Mã PIN; tự đồng bộ lên Cloud khi
                    dùng Luồng 2). Nếu dùng Cloudflare Worker riêng, mở <strong>Cấu hình Proxy / Worker</strong> và dùng
                    mã nguồn bản <strong>v7</strong> để hỗ trợ đầy đủ tải bảng kê Excel gốc GDT, Mẫu 04/SS và PDF NCC.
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
                  5. Nhập bảng kê Excel &amp; Xử lý phân loại hàng loạt
                </h3>
                <ol className="list-decimal pl-5 space-y-2">
                  <li>
                    Nhận dữ liệu đẩy trực tiếp từ mục <strong>Hóa đơn thuế (GDT)</strong> hoặc tải lên file Excel có sheet{' '}
                    <code>Bangke</code> (có sẵn nút tải file mẫu Mua vào / Bán ra ngay trên màn hình).
                  </li>
                  <li>
                    Kiểm tra thanh tóm tắt đối chiếu: Tổng tiền hàng, Thuế GTGT, Tổng thanh toán, cảnh báo hóa đơn trùng
                    lặp và kỳ đã khóa sổ.
                  </li>
                  <li>
                    Tại cột <strong>Phân loại dòng</strong>, tích chọn nhiều dòng (hoặc tích chọn tất cả) để đổi hàng loạt
                    sang <em>Hàng tồn kho / Chi phí, dùng ngay / Dịch vụ / Ghi chú</em>, bấm{' '}
                    <strong>Ghi nhớ tất cả</strong> để hệ thống tự áp dụng cho những lần nhập sau.
                  </li>
                  <li>
                    Bấm <strong>Ghi sổ hóa đơn hợp lệ</strong>. Nếu phát hiện sai sót và kỳ chưa khóa sổ, có thể mở{' '}
                    <strong>Lịch sử đợt nhập</strong> bên dưới để bấm <strong>Hủy đợt nhập</strong> hoàn tác gọn gàng.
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
              </>
            )}

            {activeSection === 'faq' && (
              <>
                <h3 className="text-base font-semibold text-slate-900">10. Câu hỏi thường gặp (FAQ)</h3>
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
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
