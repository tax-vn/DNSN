import React, { useState } from 'react';
import {
  BookOpen,
  Building2,
  ClipboardList,
  Download,
  FileSpreadsheet,
  HelpCircle,
  Landmark,
  Package,
  Printer,
  ReceiptText,
  BarChart3,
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
  { id: 'quickstart', label: '1. Quy trình 5 bước', icon: Sparkles },
  { id: 'company', label: '2. Doanh nghiệp & Giao diện', icon: Building2 },
  { id: 'gdt', label: '3. Hóa đơn thuế (GDT)', icon: Landmark },
  { id: 'import', label: '4. Nhập bảng kê Excel', icon: FileSpreadsheet },
  { id: 'vouchers', label: '5. Chứng từ & Theo dõi', icon: ReceiptText },
  { id: 'catalog', label: '6. Danh mục & Chuẩn hóa', icon: Package },
  { id: 'operations', label: '7. Tồn đầu, Kiểm kê & Khóa sổ', icon: ClipboardList },
  { id: 'reports', label: '8. Báo cáo & Lợi nhuận', icon: BarChart3 },
  { id: 'faq', label: '9. Câu hỏi thường gặp', icon: HelpCircle },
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
      notify('Đã tải file "HuongDanSuDung_QuanLyDoanhNghiep.html". Bạn có thể mở đọc trực tiếp hoặc bấm In / Lưu PDF A4.');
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
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-5xl w-full h-[88vh] flex flex-col overflow-hidden shadow-xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/70">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
              <BookOpen className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Hướng dẫn sử dụng — Quản Lý Doanh Nghiệp
              </h2>
              <p className="text-xs text-slate-500">
                Tài liệu vận hành đầy đủ tất cả phân hệ Kho, Hóa đơn thuế (GDT), Kế toán &amp; Sao lưu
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
          <nav className="md:w-60 shrink-0 border-b md:border-b-0 md:border-r border-slate-200 bg-slate-50/50 p-3 overflow-y-auto flex md:flex-col gap-1">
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

          <div className="flex-1 overflow-y-auto p-6 text-xs text-slate-700 leading-relaxed space-y-4">
            {activeSection === 'quickstart' && (
              <>
                <h3 className="text-base font-semibold text-slate-900">
                  1. Tổng quan &amp; Quy trình làm việc nhanh 5 bước
                </h3>
                <p>
                  Toàn bộ dữ liệu kho, hóa đơn, danh mục hàng hóa và tài khoản thuế được lưu <strong>100% cục bộ tại
                  máy tính của bạn</strong> (IndexedDB + Thư mục sao lưu), không tải sổ sách lên máy chủ bên ngoài.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                  {[
                    ['Bước 1', 'Thiết lập hồ sơ', 'Tạo hoặc nạp hàng loạt doanh nghiệp từ Excel, gắn thư mục sao lưu tự động.'],
                    ['Bước 2', 'Lấy hóa đơn', 'Tải hóa đơn mua vào/bán ra + XML thật từ cổng Thuế (GDT) hoặc nạp Excel.'],
                    ['Bước 3', 'Phân loại dòng', 'Tích chọn hàng loạt để tách Hàng nhập kho, Chi phí hoạt động và Dịch vụ.'],
                    ['Bước 4', 'Chuẩn hóa & Kho', 'Ghép mã hàng trùng, quy đổi ĐVT, nhập tồn đầu kỳ, kiểm kê và khóa sổ kỳ.'],
                    ['Bước 5', 'Xuất báo cáo', 'Xuất Excel Nhập–Xuất–Tồn, Thẻ kho, Kê khai GTGT và Báo cáo lợi nhuận.'],
                  ].map(([step, title, desc]) => (
                    <div key={step} className="p-3 rounded-lg border border-slate-200 bg-slate-50/70 space-y-1">
                      <div className="text-[11px] font-bold text-blue-700">{step}</div>
                      <div className="font-semibold text-slate-900">{title}</div>
                      <p className="text-[11px] text-slate-600">{desc}</p>
                    </div>
                  ))}
                </div>
                <div className="p-3.5 rounded-lg border border-emerald-200 bg-emerald-50/70 text-emerald-900">
                  <strong>Khuyên dùng:</strong> Mở ứng dụng trên <strong>Google Chrome</strong> hoặc{' '}
                  <strong>Microsoft Edge</strong> để sử dụng tính năng tự động sao lưu vào thư mục trên ổ đĩa và tự dọn
                  file sao lưu cũ hơn 1 năm.
                </div>
              </>
            )}

            {activeSection === 'company' && (
              <>
                <h3 className="text-base font-semibold text-slate-900">
                  2. Doanh nghiệp, Tùy chỉnh giao diện &amp; Sao lưu
                </h3>
                <ul className="list-disc pl-5 space-y-2">
                  <li>
                    <strong>Đa doanh nghiệp trên cùng 1 máy:</strong> Thêm hồ sơ lẻ hoặc bấm{' '}
                    <strong>Nhập hàng loạt từ Excel (có pass)</strong> để nạp danh sách nhiều doanh nghiệp cùng lúc. Hỗ
                    trợ giải mã trực tiếp file <code>.xlsx</code> đặt mật khẩu trong Microsoft Excel ngay trên máy.
                  </li>
                  <li>
                    <strong>Tự động cấu hình theo loại hình:</strong> Khi chọn loại hình doanh nghiệp (Thương mại, Ô tô,
                    Xây dựng/M&amp;E, Sản xuất, Dịch vụ), biểu thức nhận diện tự động đã được thiết lập sẵn — bạn chỉ cần
                    điền <strong>Tiền tố mã hàng</strong> và <strong>Nhãn đối tượng theo dõi</strong>.
                  </li>
                  <li>
                    <strong>Giao diện &amp; Thương hiệu riêng:</strong> Tùy chọn màu nền dịu mắt, phông chữ, cỡ chữ
                    (12–16px), đổi tên thương hiệu và tải lên hình ảnh <strong>Logo</strong> / <strong>Icon</strong> riêng
                    (PNG/JPG/WebP).
                  </li>
                  <li>
                    <strong>Sao lưu &amp; Chuyển máy:</strong> Chọn thư mục sao lưu cố định (nên đặt trong ổ D hoặc Google
                    Drive/OneDrive). Khi đổi máy tính, xuất 1 file <code>.json</code> toàn bộ máy rồi phục hồi sang máy
                    mới.
                  </li>
                </ul>
              </>
            )}

            {activeSection === 'gdt' && (
              <>
                <h3 className="text-base font-semibold text-slate-900">
                  3. Hóa đơn thuế điện tử (Tổng cục Thuế — GDT)
                </h3>
                <ul className="list-disc pl-5 space-y-2">
                  <li>
                    <strong>Kết nối &amp; Tải hóa đơn:</strong> Đăng nhập bằng MST + Mật khẩu + Captcha. Có thể lưu tài
                    khoản mã hóa AES-256 bằng mã PIN hoặc cài đặt <strong>Cloudflare Worker</strong> miễn phí theo hướng
                    dẫn tích hợp sẵn để kết nối ổn định.
                  </li>
                  <li>
                    <strong>XML thật &amp; Ngày chuẩn Việt Nam:</strong> Hệ thống chỉ tải XML gốc trực tiếp từ Cổng Thuế
                    (tuyệt đối không tự sinh file) và đọc đúng ngày hóa đơn theo múi giờ Việt Nam (UTC+7).
                  </li>
                  <li>
                    <strong>Tab Chi tiết hóa đơn (Phân loại kho / chi phí):</strong> Cho phép phân loại từng dòng trên
                    cùng 1 hóa đơn hỗn hợp (vừa có hàng nhập kho vừa có chi phí), tích chọn hàng loạt và đẩy nhanh sang
                    <strong> Ghi nhận chi phí</strong>, <strong>Nhập kho</strong> hoặc <strong>Bán ra</strong>.
                  </li>
                  <li>
                    <strong>Mẫu 04/SS-HĐĐT thật:</strong> Chỉ tải và hiển thị khi Cổng Thuế thực sự có Thông báo sai sót
                    phát sinh cho hóa đơn.
                  </li>
                  <li>
                    <strong>PDF gốc NCC &amp; PDF A4 Chữ ký số:</strong> Tách riêng hoàn toàn — bấm <strong>Xem</strong>{' '}
                    để mở cổng tra cứu NCC kèm Mã tra cứu, hoặc tích chọn hóa đơn rồi bấm{' '}
                    <strong>Xuất PDF A4 (Chữ ký số)</strong> để tạo bộ PDF A4 chuẩn tiếng Việt có dấu chữ ký số hợp lệ.
                  </li>
                </ul>
              </>
            )}

            {activeSection === 'import' && (
              <>
                <h3 className="text-base font-semibold text-slate-900">
                  4. Nhập bảng kê Excel &amp; Xử lý phân loại hàng loạt
                </h3>
                <ol className="list-decimal pl-5 space-y-2">
                  <li>
                    Nhận dữ liệu trực tiếp từ mục <strong>Hóa đơn thuế (GDT)</strong> hoặc nạp file Excel có sheet{' '}
                    <code>Bangke</code> (tải file mẫu ngay trên màn hình).
                  </li>
                  <li>
                    Kiểm tra số liệu đối chiếu (Tổng tiền hàng, Thuế GTGT, Tổng thanh toán, hóa đơn trùng, kỳ đã khóa sổ).
                  </li>
                  <li>
                    Tại cột <strong>Phân loại dòng</strong>, tích chọn các dòng cần đổi (hoặc tích chọn tất cả ở đầu cột)
                    → chọn loại hạch toán hàng loạt (<em>Hàng tồn kho / Chi phí, dùng ngay / Dịch vụ / Ghi chú</em>) và bấm
                    <strong> Ghi nhớ tất cả</strong> nếu muốn tự động áp dụng cho các lần sau.
                  </li>
                  <li>
                    Bấm <strong>Ghi sổ hóa đơn hợp lệ</strong>. Có thể hủy toàn bộ đợt nhập trong bảng{' '}
                    <strong>Lịch sử đợt nhập</strong> nếu kỳ chưa khóa sổ.
                  </li>
                </ol>
              </>
            )}

            {activeSection === 'vouchers' && (
              <>
                <h3 className="text-base font-semibold text-slate-900">
                  5. Chứng từ &amp; Theo dõi đối tượng
                </h3>
                <ul className="list-disc pl-5 space-y-2">
                  <li>
                    <strong>Tab Hóa đơn:</strong> Tra cứu theo số HĐ, MST, tên hàng, đối tượng theo dõi; bấm mở rộng để
                    xem và điều chỉnh phân loại từng dòng chi tiết.
                  </li>
                  <li>
                    <strong>Tab Phiếu Nhập / Xuất kho:</strong> Xem chi tiết các phiếu kho tự động sinh ra, bao gồm quy
                    đổi ĐVT, hàng khuyến mãi 0đ và chiết khấu phân bổ.
                  </li>
                  <li>
                    <strong>Tab Theo đối tượng:</strong> Xem toàn bộ lịch sử vật tư, phụ tùng, chi phí theo từng Biển số
                    xe / Công trình / Đơn hàng.
                  </li>
                  <li>
                    <strong>Xuất Excel kiểm tra ghi sổ:</strong> Xuất file Excel gồm 3 sheet (
                    <code>TongHop_ChungTu</code>, <code>ChiTiet_DongGhiSo</code>, <code>PhieuNhapXuat_Kho</code>) theo đúng
                    bộ lọc đang xem để kiểm tra số liệu kế toán.
                  </li>
                </ul>
              </>
            )}

            {activeSection === 'catalog' && (
              <>
                <h3 className="text-base font-semibold text-slate-900">
                  6. Danh mục &amp; Chuẩn hóa hàng hóa
                </h3>
                <ul className="list-disc pl-5 space-y-2">
                  <li>
                    <strong>Khóa bảo vệ khi xóa:</strong> Mặt hàng đã có phát sinh chứng từ (hóa đơn, tồn đầu kỳ hoặc kiểm
                    kê) tự động bị khóa xóa để tránh sai lệch sổ kho.
                  </li>
                  <li>
                    <strong>Tích chọn sửa/xóa hàng loạt:</strong> Tích chọn nhiều dòng để cập nhật đồng loạt ĐVT chuẩn,
                    tồn tối thiểu, ghi chú hoặc xóa nhanh các mã chưa phát sinh.
                  </li>
                  <li>
                    <strong>Xuất / Nhập Excel danh mục:</strong> Bấm <strong>Xuất Excel</strong> để tải toàn bộ danh mục
                    kèm tồn hiện tại; bấm <strong>Mẫu</strong> và <strong>Nhập Excel</strong> để tạo mới hoặc cập nhật
                    hàng loạt (hỗ trợ nhập kèm Alias cách nhau bằng dấu <code>;</code>).
                  </li>
                  <li>
                    <strong>Gợi ý ghép tên &amp; Quy đổi ĐVT:</strong> Gộp các mã hàng bị trùng tên từ nhiều nhà cung cấp
                    về 1 mã chuẩn (tự lưu Alias), và khai báo tỷ lệ quy đổi ĐVT (VD: 1 Thùng = 24 Cái).
                  </li>
                </ul>
              </>
            )}

            {activeSection === 'operations' && (
              <>
                <h3 className="text-base font-semibold text-slate-900">
                  7. Nghiệp vụ kho: Tồn đầu kỳ, Kiểm kê &amp; Khóa sổ
                </h3>
                <ul className="list-disc pl-5 space-y-2">
                  <li>
                    <strong>Tồn đầu kỳ:</strong> Khai báo tay hoặc nhập từ file Excel mẫu cho số dư đầu kỳ trước khi ghi
                    sổ hóa đơn.
                  </li>
                  <li>
                    <strong>Kiểm kê &amp; Điều chỉnh kho:</strong> Lập phiếu điều chỉnh thừa/thiếu kiểm kê hoặc xuất hủy
                    hàng hỏng.
                  </li>
                  <li>
                    <strong>Cảnh báo âm kho &amp; Giá vốn:</strong> Theo dõi các mã bị xuất âm và chuyển linh hoạt giữa
                    Bình quân cuối tháng, Bình quân tức thời hoặc FIFO.
                  </li>
                  <li>
                    <strong>Khóa sổ kỳ:</strong> Chốt số dư tồn cuối tháng để bảo vệ số liệu đã báo cáo thuế; có thể mở
                    khóa lần lượt từ tháng gần nhất.
                  </li>
                </ul>
              </>
            )}

            {activeSection === 'reports' && (
              <>
                <h3 className="text-base font-semibold text-slate-900">
                  8. Báo cáo Kho, Thuế GTGT &amp; Kết quả kinh doanh
                </h3>
                <ul className="list-disc pl-5 space-y-2">
                  <li>
                    <strong>Bảng Tổng hợp Nhập – Xuất – Tồn:</strong> Số lượng và giá trị đầu kỳ, nhập, xuất, cuối kỳ theo
                    kỳ chọn lọc.
                  </li>
                  <li>
                    <strong>Thẻ kho chi tiết:</strong> Nhật ký nhập/xuất lũy kế theo từng chứng từ của từng mã hàng.
                  </li>
                  <li>
                    <strong>Kê khai thuế GTGT:</strong> Tổng hợp đầu vào, đầu ra theo Tháng hoặc Quý.
                  </li>
                  <li>
                    <strong>Kết quả kinh doanh (Lợi nhuận):</strong> Tự động tính Doanh thu, Giá vốn hàng bán, Lợi nhuận
                    gộp, Chi phí hoạt động và Lợi nhuận ròng trực tiếp từ chứng từ hóa đơn đã ghi sổ.
                  </li>
                </ul>
              </>
            )}

            {activeSection === 'faq' && (
              <>
                <h3 className="text-base font-semibold text-slate-900">9. Câu hỏi thường gặp (FAQ)</h3>
                <div className="space-y-3">
                  <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                    <div className="font-semibold text-slate-900 mb-1">
                      Vì sao tải PDF gốc từ nhà cung cấp báo không tải trực tiếp được?
                    </div>
                    <p className="text-slate-600">
                      Cổng Tổng cục Thuế không lưu file PDF của nhà cung cấp, còn đa số NCC (Viettel, VNPT, BKAV,
                      EasyInvoice, FPT...) bắt buộc nhập Captcha tại cổng tra cứu của họ. Bạn bấm <strong>Xem</strong> để
                      mở link tra cứu NCC kèm Mã tra cứu, hoặc bấm <strong>Xuất PDF A4 (Chữ ký số)</strong> để xuất nhanh
                      bản thể hiện A4 chuẩn tiếng Việt.
                    </p>
                  </div>
                  <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                    <div className="font-semibold text-slate-900 mb-1">
                      Mặt hàng bị &ldquo;Khóa xóa&rdquo; thì gộp hoặc xử lý thế nào?
                    </div>
                    <p className="text-slate-600">
                      Mặt hàng đã có phát sinh hóa đơn, tồn đầu kỳ hoặc kiểm kê được khóa xóa để bảo toàn sổ kho. Nếu bị
                      trùng mã, hãy vào <strong>Danh mục &amp; Chuẩn hóa → Gợi ý ghép tên</strong> để gộp về 1 mã chuẩn.
                    </p>
                  </div>
                  <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                    <div className="font-semibold text-slate-900 mb-1">
                      Làm sao chia sẻ file hướng dẫn này cho nhân viên kế toán khác?
                    </div>
                    <p className="text-slate-600">
                      Bấm nút <strong>Tải file Hướng dẫn (.html)</strong> ở góc trên để lưu file độc lập gửi qua Zalo /
                      Email, hoặc bấm <strong>In / Lưu PDF A4</strong> để xuất thành bản PDF đóng quyển.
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
