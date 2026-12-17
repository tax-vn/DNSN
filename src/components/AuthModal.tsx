import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  KeyRound,
  Lock,
  LogIn,
  Mail,
  MailCheck,
  RefreshCw,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { PRIMARY_ADMIN_EMAIL, useAuth } from '../contexts/AuthContext';
import { useStorage } from '../contexts/StorageContext';

type AuthTab = 'login' | 'register' | 'reset';

export const AuthModal: React.FC = () => {
  const {
    isFirebaseConfigured,
    allowPublicSignup,
    user,
    pendingVerificationUser,
    authBusy,
    authDenialMessage,
    clearAuthDenial,
    signInWithGoogle,
    signInWithEmail,
    registerWithEmail,
    resendVerificationEmail,
    confirmEmailVerified,
    sendPasswordReset,
    logout,
  } = useAuth();

  const { authModalOpen, closeAuthModal } = useStorage();

  const [tab, setTab] = useState<AuthTab>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  useEffect(() => {
    if (authModalOpen) {
      setLocalError(null);
      setInfoMessage(null);
    }
  }, [authModalOpen]);

  // Auto-close modal once user successfully signs in & is verified
  useEffect(() => {
    if (authModalOpen && user && user.emailVerified) {
      closeAuthModal();
    }
  }, [authModalOpen, closeAuthModal, user]);

  if (!authModalOpen) return null;

  const handleClose = () => {
    clearAuthDenial();
    setLocalError(null);
    setInfoMessage(null);
    closeAuthModal();
  };

  const handleGoogleSignIn = async () => {
    setLocalError(null);
    setInfoMessage(null);
    clearAuthDenial();
    const ok = await signInWithGoogle();
    if (ok) {
      closeAuthModal();
    }
  };

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setInfoMessage(null);
    clearAuthDenial();
    if (!email.trim() || !password) {
      setLocalError('Vui lòng nhập đầy đủ Email và Mật khẩu.');
      return;
    }
    const ok = await signInWithEmail(email, password);
    if (ok) {
      closeAuthModal();
    }
  };

  const handleEmailRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setInfoMessage(null);
    clearAuthDenial();
    if (!email.trim() || !password) {
      setLocalError('Vui lòng nhập đầy đủ Email và Mật khẩu.');
      return;
    }
    if (password.length < 6) {
      setLocalError('Mật khẩu cần tối thiểu 6 ký tự.');
      return;
    }
    if (password !== confirmPassword) {
      setLocalError('Mật khẩu xác nhận không khớp.');
      return;
    }
    const created = await registerWithEmail(email, password, displayName);
    if (created) {
      setInfoMessage(
        'Đã tạo tài khoản và gửi email xác thực. Vui lòng mở hộp thư, bấm đường link xác thực rồi nhấn nút "Tôi đã xác thực".'
      );
    }
  };

  const handlePasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setInfoMessage(null);
    clearAuthDenial();
    if (!email.trim()) {
      setLocalError('Vui lòng nhập địa chỉ email cần đặt lại mật khẩu.');
      return;
    }
    try {
      await sendPasswordReset(email);
      setInfoMessage(`Đã gửi liên kết đặt lại mật khẩu tới ${email.trim().toLowerCase()}. Vui lòng kiểm tra hộp thư.`);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Không thể gửi email đặt lại mật khẩu.');
    }
  };

  const handleResendVerification = async () => {
    setLocalError(null);
    setInfoMessage(null);
    try {
      await resendVerificationEmail();
      setInfoMessage('Đã gửi lại email xác thực. Vui lòng kiểm tra Hộp thư đến và mục Spam/Quảng cáo.');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Không thể gửi lại email xác thực.');
    }
  };

  const handleConfirmVerified = async () => {
    setLocalError(null);
    setInfoMessage(null);
    const ok = await confirmEmailVerified();
    if (ok) {
      closeAuthModal();
    }
  };

  const displayedError = localError || authDenialMessage;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !authBusy) handleClose();
      }}
    >
      <div className="w-full max-w-lg rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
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

        <div className="p-6 space-y-4 max-h-[82vh] overflow-y-auto">
          {/* Case 1: Firebase not configured */}
          {!isFirebaseConfigured ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                  <div className="space-y-2">
                    <p className="font-semibold">Môi trường hiện tại chưa cấu hình Firebase Cloud</p>
                    <p className="text-xs leading-relaxed text-amber-800">
                      Ứng dụng vẫn hoạt động đầy đủ ở <strong>Luồng 1 (Lưu tại máy — IndexedDB)</strong> mà không cần đăng nhập. Để bật Luồng 2 (Đăng nhập Online theo Email), vui lòng khai báo các biến môi trường trong tệp <code className="px-1 py-0.5 rounded bg-amber-100 font-mono">.env</code>:
                    </p>
                    <pre className="text-[11px] font-mono bg-white/80 border border-amber-200 rounded-lg p-2.5 text-slate-700 overflow-x-auto">
{`VITE_FIREBASE_API_KEY="..."
VITE_FIREBASE_AUTH_DOMAIN="..."
VITE_FIREBASE_PROJECT_ID="..."
VITE_FIREBASE_APP_ID="..."
VITE_ADMIN_EMAILS="${PRIMARY_ADMIN_EMAIL}"
VITE_ALLOW_PUBLIC_SIGNUP="false"`}
                    </pre>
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
          ) : pendingVerificationUser ? (
            /* Case 2: Email Verification Mandatory Gate */
            <div className="space-y-4">
              <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-4 space-y-2">
                <div className="flex items-center gap-2 text-indigo-900 font-semibold text-sm">
                  <MailCheck className="w-5 h-5 text-indigo-600" />
                  Xác thực địa chỉ email trước khi truy cập dữ liệu
                </div>
                <p className="text-xs text-indigo-800 leading-relaxed">
                  Tài khoản <strong>{pendingVerificationUser.email}</strong> cần xác thực email trước khi hệ thống kiểm tra quyền đăng nhập Cloud. Hãy mở hộp thư của bạn (kiểm tra cả mục Spam/Quảng cáo) và bấm đường link xác thực.
                </p>
              </div>

              {displayedError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{displayedError}</span>
                </div>
              )}

              {infoMessage && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-700 flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{infoMessage}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={handleConfirmVerified}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-60"
                >
                  <RefreshCw className={`w-4 h-4 ${authBusy ? 'animate-spin' : ''}`} />
                  Tôi đã xác thực
                </button>
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={handleResendVerification}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50 disabled:opacity-60"
                >
                  <Mail className="w-4 h-4" />
                  Gửi lại email xác thực
                </button>
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                <span>Muốn đổi tài khoản khác?</span>
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={() => void logout()}
                  className="font-medium text-rose-600 hover:underline"
                >
                  Đăng xuất phiên chờ xác thực
                </button>
              </div>
            </div>
          ) : (
            /* Case 3: Normal Login / Register / Reset Flow */
            <>
              {/* Security & whitelist policy info */}
              <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs text-slate-600 flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                <span>
                  Chỉ các email đã được Quản trị viên chính (<strong>{PRIMARY_ADMIN_EMAIL}</strong>) cấp phép mới có thể truy cập Luồng 2. Bạn luôn có thể đóng hộp thoại này để tiếp tục dùng <strong>Luồng 1 (Lưu tại máy)</strong>.
                </span>
              </div>

              {displayedError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 flex items-start gap-2 leading-relaxed">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{displayedError}</span>
                </div>
              )}

              {infoMessage && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-700 flex items-start gap-2 leading-relaxed">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{infoMessage}</span>
                </div>
              )}

              {/* Google Sign-In Primary Button */}
              <button
                type="button"
                disabled={authBusy}
                onClick={handleGoogleSignIn}
                className="w-full flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-50 shadow-xs transition-colors disabled:opacity-60"
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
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
                {authBusy ? 'Đang xử lý...' : 'Đăng nhập bằng Google'}
              </button>

              <div className="relative flex items-center py-1">
                <div className="flex-grow border-t border-slate-200" />
                <span className="mx-3 text-[11px] font-medium uppercase tracking-wide text-slate-400">
                  Hoặc Email / Mật khẩu
                </span>
                <div className="flex-grow border-t border-slate-200" />
              </div>

              {/* Tabs */}
              <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => {
                    setTab('login');
                    setLocalError(null);
                    setInfoMessage(null);
                  }}
                  className={`py-1.5 rounded-lg transition-colors ${
                    tab === 'login' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Đăng nhập
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTab('register');
                    setLocalError(null);
                    setInfoMessage(null);
                  }}
                  className={`py-1.5 rounded-lg transition-colors ${
                    tab === 'register' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Tạo mật khẩu
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTab('reset');
                    setLocalError(null);
                    setInfoMessage(null);
                  }}
                  className={`py-1.5 rounded-lg transition-colors ${
                    tab === 'reset' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Quên mật khẩu
                </button>
              </div>

              {tab === 'login' && (
                <form onSubmit={handleEmailLogin} className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Email đã được cấp phép</label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="ten.email@congty.com"
                        className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Mật khẩu</label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-60"
                  >
                    <LogIn className="w-4 h-4" />
                    Đăng nhập bằng Email
                  </button>
                </form>
              )}

              {tab === 'register' && (
                <form onSubmit={handleEmailRegister} className="space-y-3">
                  {!allowPublicSignup && (
                    <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] text-amber-800 leading-relaxed">
                      <strong>Lưu ý:</strong> Chế độ đăng ký công khai đang tắt (<code className="font-mono">VITE_ALLOW_PUBLIC_SIGNUP=false</code>). Bạn vẫn có thể đăng ký mật khẩu cho email đã được Admin cấp phép, sau đó xác thực hộp thư để vào hệ thống; email chưa có trong danh sách cấp phép sẽ bị từ chối khi kiểm tra quyền.
                    </div>
                  )}
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Họ và tên hiển thị</label>
                    <input
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="VD: Nguyễn Văn A"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="ten.email@congty.com"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Mật khẩu</label>
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Tối thiểu 6 ký tự"
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Nhập lại mật khẩu</label>
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Nhập lại mật khẩu"
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-60"
                  >
                    <UserPlus className="w-4 h-4" />
                    Đăng ký & Gửi email xác thực
                  </button>
                </form>
              )}

              {tab === 'reset' && (
                <form onSubmit={handlePasswordReset} className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Email cần khôi phục mật khẩu</label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="ten.email@congty.com"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-60"
                  >
                    <KeyRound className="w-4 h-4" />
                    Gửi email đặt lại mật khẩu
                  </button>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
