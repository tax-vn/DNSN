import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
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
import { clearAiCache, setAiClientScope } from '../utils/aiClient';

export { PRIMARY_ADMIN_EMAIL };

interface AuthContextValue {
  authReady: boolean;
  isFirebaseConfigured: boolean;
  /** Authorized, Google-verified user allowed into Stream 2 (CLOUD_HYBRID) */
  user: User | null;
  userRole: UserRole;
  isPrimaryAdmin: boolean;
  /** Whether the currently signed-in account is authorized to call 3-tier AI endpoints */
  aiAllowed: boolean;
  authBusy: boolean;
  authDenialMessage: string | null;
  clearAuthDenial: () => void;
  signInWithGoogle: () => Promise<boolean>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function isBootstrapAdminEmail(emailLower: string): boolean {
  return emailLower === PRIMARY_ADMIN_EMAIL || EXTRA_ADMIN_EMAILS.includes(emailLower);
}

function buildUnauthorizedMessage(emailLower: string): string {
  return `Tài khoản Gmail ${emailLower} chưa được Quản trị viên cấp phép truy cập hệ thống (hoặc đang tạm khóa). Vui lòng liên hệ ${PRIMARY_ADMIN_EMAIL} để thêm Gmail vào danh sách cấp phép, hoặc tiếp tục dùng chế độ Lưu tại máy.`;
}

function mapFirebaseAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return '';
    case 'auth/popup-blocked':
      return 'Trình duyệt đang chặn cửa sổ đăng nhập Google. Vui lòng cho phép popup rồi thử lại.';
    case 'auth/too-many-requests':
      return 'Quá nhiều lần thử liên tiếp. Vui lòng chờ vài phút rồi thử lại.';
    default:
      return err instanceof Error ? err.message : 'Đăng nhập Google không thành công.';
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
  const [userRole, setUserRole] = useState<UserRole>('guest');
  const [isPrimaryAdmin, setIsPrimaryAdmin] = useState(false);
  const [aiAllowed, setAiAllowed] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authDenialMessage, setAuthDenialMessage] = useState<string | null>(null);
  const authSessionSeqRef = useRef(0);

  useEffect(() => {
    setAiClientScope(user?.email ?? null, aiAllowed);
  }, [user?.email, aiAllowed]);

  const clearAuthDenial = useCallback(() => setAuthDenialMessage(null), []);

  /**
   * Evaluates a Google-authenticated Firebase user strictly AFTER confirming `emailVerified === true`
   * and checking the Admin-managed allowlist (`allowedUsers/{emailLower}`).
   */
  const authorizeVerifiedFirebaseUser = useCallback(
    async (fbUser: User, expectedSeq?: number): Promise<boolean> => {
      const isStale = () =>
        (expectedSeq !== undefined && expectedSeq !== authSessionSeqRef.current) ||
        auth?.currentUser?.uid !== fbUser.uid;
    const emailLower = (fbUser.email || '').toLowerCase().trim();
    if (!emailLower) {
      await signOut(auth);
      setUser(null);
      setUserRole('guest');
      setIsPrimaryAdmin(false);
      setAiAllowed(false);
      setAuthDenialMessage('Tài khoản không có địa chỉ Gmail hợp lệ.');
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
            aiEnabled: true,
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
            aiEnabled: true,
            lastLoginAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, allowedPath);
        }
      }

      await ensureUserProfileDocOnLogin(fbUser);
      if (isStale()) return false;

      setUser(fbUser);
      setUserRole('admin');
      setIsPrimaryAdmin(emailLower === PRIMARY_ADMIN_EMAIL);
      setAiAllowed(true);
      setAuthDenialMessage(null);
      return true;
    }

    // 2. Non-primary Gmail: ONLY single-document getDoc on allowedUsers/{emailLower} (NEVER list!)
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
      setUserRole('guest');
      setIsPrimaryAdmin(false);
      setAiAllowed(false);
      setAuthDenialMessage(buildUnauthorizedMessage(emailLower));
      return false;
    }

    const allowData = allowSnap.data();
    const grantedRole: UserRole = allowData.role === 'admin' ? 'admin' : 'member';
    const grantedAi = grantedRole === 'admin' || allowData.aiEnabled === true;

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
    if (isStale()) return false;

    setUser(fbUser);
    setUserRole(grantedRole);
    setIsPrimaryAdmin(false);
    setAiAllowed(grantedAi);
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
      const seq = ++authSessionSeqRef.current;

      if (!fbUser) {
        setUser(null);
        setUserRole('guest');
        setIsPrimaryAdmin(false);
        setAiAllowed(false);
        setAuthReady(true);
        return;
      }

      // Gate: strictly require verified Google account before accessing Firestore
      if (!fbUser.emailVerified) {
        try {
          await signOut(auth);
        } catch {
          // ignore
        }
        if (!cancelled && seq === authSessionSeqRef.current) {
          setUser(null);
          setUserRole('guest');
          setIsPrimaryAdmin(false);
          setAiAllowed(false);
          setAuthReady(true);
        }
        return;
      }

      try {
        await authorizeVerifiedFirebaseUser(fbUser, seq);
      } catch (err) {
        if (!cancelled && seq === authSessionSeqRef.current) {
          setUser(null);
          setUserRole('guest');
          setIsPrimaryAdmin(false);
          setAiAllowed(false);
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
        if (!cancelled && seq === authSessionSeqRef.current) setAuthReady(true);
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
        await signOut(auth);
        setAuthDenialMessage('Tài khoản Google chưa xác thực email. Vui lòng dùng tài khoản Gmail hợp lệ.');
        return false;
      }
      const seq = ++authSessionSeqRef.current;
      return await authorizeVerifiedFirebaseUser(cred.user, seq);
    } catch (err) {
      const msg = mapFirebaseAuthError(err);
      if (msg) setAuthDenialMessage(msg);
      return false;
    } finally {
      setAuthBusy(false);
    }
  }, [authorizeVerifiedFirebaseUser]);

  const logout = useCallback(async (): Promise<void> => {
    authSessionSeqRef.current += 1;
    setAuthBusy(true);
    try {
      setUser(null);
      setUserRole('guest');
      setIsPrimaryAdmin(false);
      setAiAllowed(false);
      setAiClientScope(null, false);
      clearAiCache();
      setAuthDenialMessage(null);
      if (isFirebaseConfigured && auth) {
        await signOut(auth);
      }
    } finally {
      setAuthBusy(false);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        authReady,
        isFirebaseConfigured,
        user,
        userRole,
        isPrimaryAdmin,
        aiAllowed,
        authBusy,
        authDenialMessage,
        clearAuthDenial,
        signInWithGoogle,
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
