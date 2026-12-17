import React, { useEffect } from 'react';
import {
  AlertTriangle,
  Cloud,
  HardDrive,
  ShieldCheck,
  X,
} from 'lucide-react';
import { PRIMARY_ADMIN_EMAIL, useAuth } from '../contexts/AuthContext';
import { useStorage } from '../contexts/StorageContext';

export const AuthModal: React.FC = () => {
  const {
    isFirebaseConfigured,
    user,
    authBusy,
    authDenialMessage,
    clearAuthDenial,
    signInWithGoogle,
  } = useAuth();

  const { authModalOpen, closeAuthModal } = useStorage();

  // Auto-close modal once an allowlisted Gmail user signs in
  useEffect(() => {
    if (authModalOpen && user && user.emailVerified) {
      closeAuthModal();
    }
  }, [authModalOpen, closeAuthModal, user]);

  if (!authModalOpen) return null;

  const handleClose = () => {
    clearAuthDenial();
    closeAuthModal();
  };

  const handleGoogleSignIn = async () => {
    clearAuthDenial();
    const ok = await signInWithGoogle();
    if (ok) {
      closeAuthModal();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !authBusy) handleClose();
      }}
    >
      <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
              <Cloud className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">Đăng nhập Online (Luồng 2)</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Cloud chỉ lưu cấu hình doanh nghiệp &amp; TK đăng nhập tải hóa đơn — file &amp; chỉ mục hóa đơn giữ 100% tại máy
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={authBusy}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors"
            title="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {!isFirebaseConfigured ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                  <div className="space-y-2">
                    <p className="font-semibold">Môi trường hiện tại chưa cấu hình Firebase Cloud</p>
                    <p className="text-xs leading-relaxed text-amber-800">
                      Ứng dụng vẫn hoạt động đầy đủ ở <strong>Luồng 1 (Lưu tại máy — IndexedDB)</strong> mà không cần đăng nhập. Để bật Luồng 2 (Đăng nhập Online bằng Gmail), vui lòng cấu hình tệp <code className="px-1 py-0.5 rounded bg-amber-100 font-mono">firebase-applet-config.json</code> hoặc các biến <code className="px-1 py-0.5 rounded bg-amber-100 font-mono">VITE_FIREBASE_*</code>.
                    </p>
                  </div>
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleClose}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800"
                >
                  Tiếp tục dùng Lưu tại máy
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Admin-allowlist-only policy info */}
              <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-3 text-xs text-slate-600 flex items-start gap-2.5 leading-relaxed">
                <ShieldCheck className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                <span>
                  Hệ thống chỉ cho phép <strong>tài khoản Gmail đã được Quản trị viên ({PRIMARY_ADMIN_EMAIL})</strong> thêm vào danh sách cấp phép đăng nhập Luồng 2. Không hỗ trợ tự đăng ký công khai.
                </span>
              </div>

              {authDenialMessage && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 flex items-start gap-2 leading-relaxed">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{authDenialMessage}</span>
                </div>
              )}

              {/* Google Sign-In Only Button */}
              <button
                type="button"
                disabled={authBusy}
                onClick={handleGoogleSignIn}
                className="w-full flex items-center justify-center gap-2.5 px-4 py-3 rounded-xl border border-slate-300 bg-white text-slate-900 text-sm font-semibold hover:bg-slate-50 hover:border-slate-400 shadow-xs transition-colors disabled:opacity-60"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                  />
                  <path
                    fill="#34A853"
                    d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 000 10.76l3.98-3.09z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                  />
                </svg>
                {authBusy ? 'Đang xác thực quyền Gmail...' : 'Đăng nhập bằng Google (Gmail)'}
              </button>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500">Chưa có trong danh sách cấp phép?</span>
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={handleClose}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-slate-900"
                >
                  <HardDrive className="w-3.5 h-3.5 text-slate-500" />
                  Tiếp tục dùng Lưu tại máy
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
