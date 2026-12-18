import React, { useState } from 'react';
import { MonitorDown, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'topbar' | 'sidebar';
  disabled?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'topbar',
  disabled = false,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);

  // Suppress completely when already running as an installed standalone PWA
  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuideModal(true);
  };

  // In topbar, show only when browser can trigger install directly or on iOS Safari
  if (variant === 'topbar' && !isInstallable && !isIOS) {
    return null;
  }

  return (
    <>
      {variant === 'topbar' ? (
        <button
          type="button"
          disabled={disabled}
          onClick={() => void handleClick()}
          title="Cài đặt ứng dụng Quản Lý Doanh Nghiệp ra màn hình máy tính / điện thoại (PWA)"
          className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-blue-800 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <MonitorDown className="w-3.5 h-3.5 text-blue-700" />
          <span>Cài App</span>
        </button>
      ) : (
        <button
          type="button"
          disabled={disabled}
          onClick={() => void handleClick()}
          title="Cài đặt ứng dụng web (PWA) thành phần mềm độc lập trên máy tính hoặc điện thoại"
          className="w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-lg text-[13px] font-medium text-blue-700 hover:bg-blue-50/80 hover:text-blue-900 transition-colors text-left leading-snug whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <span className="flex items-center gap-2.5">
            <MonitorDown className="w-4 h-4 shrink-0 text-blue-600" />
            <span className="whitespace-nowrap">Cài App máy tính</span>
          </span>
        </button>
      )}

      {showGuideModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => setShowGuideModal(false)}
        >
          <div
            className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {isIOS ? (
                  <Smartphone className="w-4 h-4 text-blue-700 shrink-0" />
                ) : (
                  <MonitorDown className="w-4 h-4 text-blue-700 shrink-0" />
                )}
                <h3 className="text-sm font-semibold text-slate-900">
                  {isIOS ? 'Cài đặt ứng dụng trên iPhone / iPad' : 'Cài đặt App máy tính (Chrome / Edge)'}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Đóng"
                onClick={() => setShowGuideModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs text-slate-600 leading-relaxed">
              {isIOS ? (
                <ol className="list-decimal pl-5 space-y-2">
                  <li>
                    Mở trang web bằng trình duyệt <strong>Safari</strong> trên iPhone/iPad.
                  </li>
                  <li>
                    Chạm vào biểu tượng{' '}
                    <span className="inline-flex items-center gap-1 font-semibold text-slate-900">
                      <Share className="w-3.5 h-3.5 text-blue-600" /> Chia sẻ (Share)
                    </span>{' '}
                    ở thanh công cụ dưới cùng.
                  </li>
                  <li>
                    Cuộn xuống và chọn <strong>Thêm vào Màn hình chính (Add to Home Screen)</strong> → bấm{' '}
                    <strong>Thêm</strong>.
                  </li>
                </ol>
              ) : (
                <>
                  <p>
                    Ứng dụng đã hỗ trợ chuẩn <strong>PWA (Progressive Web App)</strong> — chạy thành cửa sổ độc lập như
                    phần mềm máy tính và mở được ngay cả khi mất mạng.
                  </p>
                  <ol className="list-decimal pl-5 space-y-2">
                    <li>
                      Mở ứng dụng trực tiếp trong tab mới của <strong>Google Chrome</strong> hoặc{' '}
                      <strong>Microsoft Edge</strong> (không nằm trong khung nhúng).
                    </li>
                    <li>
                      Bấm vào biểu tượng{' '}
                      <span className="inline-flex items-center gap-1 font-semibold text-slate-900">
                        <MonitorDown className="w-3.5 h-3.5 text-blue-700" /> Cài đặt ứng dụng
                      </span>{' '}
                      ở góc phải thanh địa chỉ trình duyệt (hoặc bấm nút <strong>Cài App</strong> ngay trên thanh tiêu đề).
                    </li>
                    <li>
                      Chọn <strong>Cài đặt (Install)</strong> để tạo biểu tượng <strong>QLDN Kho</strong> ngay trên màn
                      hình Desktop / thanh Taskbar.
                    </li>
                  </ol>
                </>
              )}
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                className="px-4 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md"
              >
                Đã hiểu
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-medium text-white shadow-lg border border-amber-500"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>Đang ngoại tuyến — Dữ liệu lưu tại máy vẫn hoạt động bình thường.</span>
    </div>
  );
};
