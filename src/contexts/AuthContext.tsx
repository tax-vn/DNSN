import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  User,
} from 'firebase/auth';
import {
  doc,
  DocumentData,
  DocumentReference,
  DocumentSnapshot,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  ALLOW_PUBLIC_SIGNUP,
  auth,
  db,
  EXTRA_ADMIN_EMAILS,
  googleProvider,
  isFirebaseConfigured,
  PRIMARY_ADMIN_EMAIL,
} from '../firebase/config';
import { handleFirestoreError, OperationType } from '../firebase/errors';
import { assertNumbersOnlyPayload } from '../services/storage/cloud/numbersOnlyGuard';
import { UserRole } from '../services/storage/types';

export { PRIMARY_ADMIN_EMAIL };

interface AuthContextValue {
  authReady: boolean;
  isFirebaseConfigured: boolean;
  allowPublicSignup: boolean;
  /** Authorized, email-verified user allowed into Stream 2 (CLOUD_HYBRID) */
  user: User | null;
  /** Signed-in Email/Password user awaiting email verification BEFORE any Firestore access */
  pendingVerificationUser: User | null;
  userRole: UserRole;
  isPrimaryAdmin: boolean;
  authBusy: boolean;
  authDenialMessage: string | null;
  clearAuthDenial: () => void;
  signInWithGoogle: () => Promise<boolean>;
  signInWithEmail: (email: string, password: string) => Promise<boolean>;
  registerWithEmail: (email: string, password: string, displayName: string) => Promise<boolean>;
  resendVerificationEmail: () => Promise<void>;
  confirmEmailVerified: () => Promise<boolean>;
  sendPasswordReset: (email: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function isBootstrapAdminEmail(emailLower: string): boolean {
  return emailLower === PRIMARY_ADMIN_EMAIL || EXTRA_ADMIN_EMAILS.includes(emailLower);
}

function buildUnauthorizedMessage(emailLower: string): string {
  return `Tài khoản ${emailLower} chưa được cấp quyền đăng nhập Online (hoặc đang tạm khóa). Vui lòng liên hệ quản trị viên ${PRIMARY_ADMIN_EMAIL} để được mở quyền, hoặc tiếp tục dùng chế độ Lưu tại máy.`;
}

function mapFirebaseAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return '';
    case 'auth/invalid-email':
      return 'Địa chỉ email không hợp lệ.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Email hoặc mật khẩu không đúng.';
    case 'auth/email-already-in-use':
      return 'Email này đã được đăng ký. Hãy chuyển sang tab Đăng nhập hoặc dùng Quên mật khẩu.';
    case 'auth/weak-password':
      return 'Mật khẩu quá yếu (cần tối thiểu 6 ký tự).';
    case 'auth/operation-not-allowed':
      return 'Phương thức đăng nhập Email/Mật khẩu chưa được bật trong Firebase Console (Authentication → Sign-in method → Email/Password). Bạn có thể dùng Đăng nhập Google hoặc bật Email/Password trong Firebase Console.';
    case 'auth/too-many-requests':
      return 'Quá nhiều lần thử liên tiếp. Vui lòng chờ vài phút rồi thử lại.';
    default:
      return err instanceof Error ? err.message : 'Đăng nhập không thành công.';
  }
}

function isTransientOfflineError(error: unknown): boolean {
  const code = (error as { code?: string })?.code || '';
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return code === 'unavailable' || /client is offline|unavailable/i.test(msg);
}

async function getDocWithOfflineRetry(
  ref: DocumentReference<DocumentData>
): Promise<DocumentSnapshot<DocumentData>> {
  const delays = [0, 800, 1800];
  let lastError: unknown;
  for (let i = 0; i < delays.length; i += 1) {
    if (delays[i] > 0) {
      await new Promise((resolve) => window.setTimeout(resolve, delays[i]));
    }
    try {
      return await getDoc(ref);
    } catch (err) {
      lastError = err;
      if (!isTransientOfflineError(err) || i === delays.length - 1) {
        throw err;
      }
    }
  }
  throw lastError;
}

async function ensureUserProfileDocOnLogin(fbUser: User): Promise<void> {
  const uid = fbUser.uid;
  const userPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);

  let snap;
  try {
    snap = await getDocWithOfflineRetry(userRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, userPath);
  }

  const emailLower = (fbUser.email || '').toLowerCase().trim();
  const displayName = (fbUser.displayName || emailLower || 'Người dùng').slice(0, 200);
  const photoURL = (fbUser.photoURL || '').slice(0, 1000);
  const nowIso = new Date().toISOString();

  if (!snap.exists()) {
    const createPayload: Record<string, unknown> = {
      uid,
      email: emailLower,
      displayName,
      phone: '',
      ...(photoURL ? { photoURL } : {}),
      defaultSettings: {},
      localStorageSummary: {
        fileCount: 0,
        totalBytes: 0,
        lastReportedAt: nowIso,
      },
      usageSnapshot: {
        entityCount: 0,
        summaryCount: 0,
        invoiceIndexCount: 0,
        estimatedBytes: 0,
        updatedAt: nowIso,
      },
    };
    assertNumbersOnlyPayload(createPayload, 'auth:createUserDoc');
    try {
      await setDoc(userRef, {
        ...createPayload,
        createdAt: serverTimestamp(),
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, userPath);
    }
  } else {
    const updatePayload: Record<string, unknown> = {
      email: emailLower,
      displayName,
      ...(photoURL ? { photoURL } : {}),
    };
    assertNumbersOnlyPayload(updatePayload, 'auth:updateUserLogin');
    try {
      await updateDoc(userRef, {
        ...updatePayload,
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, userPath);
    }
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [authReady, setAuthReady] = useState(!isFirebaseConfigured);
  const [user, setUser] = useState<User | null>(null);
  const [pendingVerificationUser, setPendingVerificationUser] = useState<User | null>(null);
  const [userRole, setUserRole] = useState<UserRole>('guest');
  const [isPrimaryAdmin, setIsPrimaryAdmin] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authDenialMessage, setAuthDenialMessage] = useState<string | null>(null);

  const clearAuthDenial = useCallback(() => setAuthDenialMessage(null), []);

  /**
   * Evaluates an authenticated Firebase user strictly AFTER confirming `emailVerified === true`.
   */
  const authorizeVerifiedFirebaseUser = useCallback(async (fbUser: User): Promise<boolean> => {
    const emailLower = (fbUser.email || '').toLowerCase().trim();
    if (!emailLower) {
      await signOut(auth);
      setUser(null);
      setUserRole('guest');
      setIsPrimaryAdmin(false);
      setAuthDenialMessage('Tài khoản không có địa chỉ email hợp lệ.');
      return false;
    }

    // 1. Primary Admin or VITE_ADMIN_EMAILS bootstrap
    if (isBootstrapAdminEmail(emailLower)) {
      const allowedPath = `allowedUsers/${emailLower}`;
      const allowedRef = doc(db, 'allowedUsers', emailLower);
      const displayName = (fbUser.displayName || emailLower).slice(0, 200);
      const photoURL = (fbUser.photoURL || '').slice(0, 1000);

      let existing;
      try {
        existing = await getDocWithOfflineRetry(allowedRef);
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, allowedPath);
      }

      if (!existing.exists()) {
        try {
          await setDoc(allowedRef, {
            email: emailLower,
            uid: fbUser.uid,
            displayName,
            photoURL,
            role: 'admin',
            active: true,
            note: emailLower === PRIMARY_ADMIN_EMAIL ? 'Quản trị viên chính tối cao' : 'Quản trị viên hệ thống',
            quotaLimitMB: 500,
            addedBy: PRIMARY_ADMIN_EMAIL,
            createdAt: serverTimestamp(),
            lastLoginAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, allowedPath);
        }
      } else {
        try {
          await updateDoc(allowedRef, {
            uid: fbUser.uid,
            displayName,
            photoURL,
            role: 'admin',
            active: true,
            lastLoginAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, allowedPath);
        }
      }

      await ensureUserProfileDocOnLogin(fbUser);

      setUser(fbUser);
      setPendingVerificationUser(null);
      setUserRole('admin');
      setIsPrimaryAdmin(emailLower === PRIMARY_ADMIN_EMAIL);
      setAuthDenialMessage(null);
      return true;
    }

    // 2. Non-primary email: ONLY single-document getDoc on allowedUsers/{emailLower} (NEVER list!)
    const allowedPath = `allowedUsers/${emailLower}`;
    const allowedRef = doc(db, 'allowedUsers', emailLower);
    let allowSnap;
    try {
      allowSnap = await getDocWithOfflineRetry(allowedRef);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, allowedPath);
    }

    if (!allowSnap.exists() || allowSnap.data()?.active !== true) {
      await signOut(auth);
      setUser(null);
      setPendingVerificationUser(null);
      setUserRole('guest');
      setIsPrimaryAdmin(false);
      setAuthDenialMessage(buildUnauthorizedMessage(emailLower));
      return false;
    }

    const allowData = allowSnap.data();
    const grantedRole: UserRole = allowData.role === 'admin' ? 'admin' : 'member';

    // Sync ONLY the 4 allowed login identity fields (+ updatedAt) back to allowedUsers/{emailLower}
    try {
      await updateDoc(allowedRef, {
        uid: fbUser.uid,
        displayName: (fbUser.displayName || allowData.displayName || emailLower).slice(0, 200),
        photoURL: (fbUser.photoURL || allowData.photoURL || '').slice(0, 1000),
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, allowedPath);
    }

    await ensureUserProfileDocOnLogin(fbUser);

    setUser(fbUser);
    setPendingVerificationUser(null);
    setUserRole(grantedRole);
    setIsPrimaryAdmin(false);
    setAuthDenialMessage(null);
    return true;
  }, []);

  // Subscribe to Firebase Auth state — never blocks Stream 1 (LOCAL_ALL) when unauthenticated
  useEffect(() => {
    if (!isFirebaseConfigured || !auth) {
      setAuthReady(true);
      return;
    }

    let cancelled = false;
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (cancelled) return;

      if (!fbUser) {
        setUser(null);
        setPendingVerificationUser(null);
        setUserRole('guest');
        setIsPrimaryAdmin(false);
        setAuthReady(true);
        return;
      }

      // Gate: strictly require emailVerified === true BEFORE ANY Firestore read/write
      if (!fbUser.emailVerified) {
        setUser(null);
        setPendingVerificationUser(fbUser);
        setUserRole('guest');
        setIsPrimaryAdmin(false);
        setAuthReady(true);
        return;
      }

      try {
        await authorizeVerifiedFirebaseUser(fbUser);
      } catch (err) {
        if (!cancelled) {
          setUser(null);
          setUserRole('guest');
          setIsPrimaryAdmin(false);
          setAuthDenialMessage(
            err instanceof Error
              ? err.message
              : 'Không thể xác thực quyền truy cập Firebase. Bạn vẫn có thể sử dụng chế độ Lưu tại máy.'
          );
          try {
            await signOut(auth);
          } catch {
            // ignore
          }
        }
      } finally {
        if (!cancelled) setAuthReady(true);
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [authorizeVerifiedFirebaseUser]);

  const signInWithGoogle = useCallback(async (): Promise<boolean> => {
    if (!isFirebaseConfigured || !auth) return false;
    setAuthBusy(true);
    setAuthDenialMessage(null);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      if (!cred.user.emailVerified) {
        setPendingVerificationUser(cred.user);
        return false;
      }
      return await authorizeVerifiedFirebaseUser(cred.user);
    } catch (err) {
      const msg = mapFirebaseAuthError(err);
      if (msg) setAuthDenialMessage(msg);
      return false;
    } finally {
      setAuthBusy(false);
    }
  }, [authorizeVerifiedFirebaseUser]);

  const signInWithEmail = useCallback(
    async (email: string, password: string): Promise<boolean> => {
      if (!isFirebaseConfigured || !auth) return false;
      setAuthBusy(true);
      setAuthDenialMessage(null);
      try {
        const cred = await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
        if (!cred.user.emailVerified) {
          setPendingVerificationUser(cred.user);
          return false;
        }
        return await authorizeVerifiedFirebaseUser(cred.user);
      } catch (err) {
        const msg = mapFirebaseAuthError(err);
        if (msg) setAuthDenialMessage(msg);
        return false;
      } finally {
        setAuthBusy(false);
      }
    },
    [authorizeVerifiedFirebaseUser]
  );

  const registerWithEmail = useCallback(
    async (email: string, password: string, displayName: string): Promise<boolean> => {
      if (!isFirebaseConfigured || !auth) return false;
      setAuthBusy(true);
      setAuthDenialMessage(null);
      try {
        const cleanEmail = email.trim().toLowerCase();
        const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
        if (displayName.trim()) {
          await updateProfile(cred.user, { displayName: displayName.trim().slice(0, 120) });
        }
        await sendEmailVerification(cred.user);
        // Do NOT call Firestore yet! Wait for user to verify email first.
        setPendingVerificationUser(cred.user);
        setUser(null);
        setUserRole('guest');
        setIsPrimaryAdmin(false);
        return true;
      } catch (err) {
        const msg = mapFirebaseAuthError(err);
        if (msg) setAuthDenialMessage(msg);
        return false;
      } finally {
        setAuthBusy(false);
      }
    },
    []
  );

  const resendVerificationEmail = useCallback(async (): Promise<void> => {
    const target = pendingVerificationUser ?? auth?.currentUser;
    if (!target) return;
    setAuthBusy(true);
    try {
      await sendEmailVerification(target);
    } finally {
      setAuthBusy(false);
    }
  }, [pendingVerificationUser]);

  const confirmEmailVerified = useCallback(async (): Promise<boolean> => {
    const target = pendingVerificationUser ?? auth?.currentUser;
    if (!target) return false;
    setAuthBusy(true);
    setAuthDenialMessage(null);
    try {
      await target.reload();
      await target.getIdToken(true);
      const refreshed = auth.currentUser;
      if (!refreshed || !refreshed.emailVerified) {
        setAuthDenialMessage(
          'Email vẫn chưa được xác thực. Vui lòng kiểm tra hộp thư (kể cả mục Spam/Quảng cáo), bấm đường link xác thực rồi thử lại.'
        );
        return false;
      }
      return await authorizeVerifiedFirebaseUser(refreshed);
    } catch (err) {
      const msg = mapFirebaseAuthError(err);
      if (msg) setAuthDenialMessage(msg);
      return false;
    } finally {
      setAuthBusy(false);
    }
  }, [authorizeVerifiedFirebaseUser, pendingVerificationUser]);

  const sendPasswordReset = useCallback(async (email: string): Promise<void> => {
    if (!isFirebaseConfigured || !auth) {
      throw new Error('Chưa cấu hình Firebase cho môi trường này.');
    }
    setAuthBusy(true);
    try {
      await sendPasswordResetEmail(auth, email.trim().toLowerCase());
    } catch (err) {
      const msg = mapFirebaseAuthError(err);
      throw new Error(msg || 'Không thể gửi email đặt lại mật khẩu.');
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const logout = useCallback(async (): Promise<void> => {
    setAuthBusy(true);
    try {
      if (isFirebaseConfigured && auth) {
        await signOut(auth);
      }
      setUser(null);
      setPendingVerificationUser(null);
      setUserRole('guest');
      setIsPrimaryAdmin(false);
      setAuthDenialMessage(null);
    } finally {
      setAuthBusy(false);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        authReady,
        isFirebaseConfigured,
        allowPublicSignup: ALLOW_PUBLIC_SIGNUP,
        user,
        pendingVerificationUser,
        userRole,
        isPrimaryAdmin,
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
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth phải được sử dụng bên trong AuthProvider');
  return ctx;
}
