import { FirebaseApp, getApps, initializeApp } from 'firebase/app';
import { Auth, getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  doc,
  Firestore,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import appletConfig from '../../firebase-applet-config.json';

export const PRIMARY_ADMIN_EMAIL = 'thongbao.khaithue@gmail.com';

const env = (import.meta.env ?? {}) as Record<string, string | undefined>;

const resolvedConfig = {
  apiKey: (env.VITE_FIREBASE_API_KEY || appletConfig.apiKey || '').trim(),
  authDomain: (env.VITE_FIREBASE_AUTH_DOMAIN || appletConfig.authDomain || '').trim(),
  projectId: (env.VITE_FIREBASE_PROJECT_ID || appletConfig.projectId || '').trim(),
  appId: (env.VITE_FIREBASE_APP_ID || appletConfig.appId || '').trim(),
  messagingSenderId: (env.VITE_FIREBASE_MESSAGING_SENDER_ID || appletConfig.messagingSenderId || '').trim(),
  firestoreDatabaseId: (env.VITE_FIREBASE_DATABASE_ID || appletConfig.firestoreDatabaseId || '').trim(),
};

export const FIREBASE_PROJECT_ID = resolvedConfig.projectId;
export const FIRESTORE_DATABASE_ID = resolvedConfig.firestoreDatabaseId;

export const ALLOW_PUBLIC_SIGNUP =
  String(env.VITE_ALLOW_PUBLIC_SIGNUP ?? 'false').toLowerCase() === 'true';

export const EXTRA_ADMIN_EMAILS: string[] = String(env.VITE_ADMIN_EMAILS ?? PRIMARY_ADMIN_EMAIL)
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

export const isFirebaseConfigured = Boolean(
  resolvedConfig.apiKey &&
    resolvedConfig.authDomain &&
    resolvedConfig.projectId &&
    resolvedConfig.appId &&
    resolvedConfig.projectId !== 'remixed-project-id'
);

let appInstance: FirebaseApp | null = null;
let dbInstance: Firestore | null = null;
let authInstance: Auth | null = null;

if (isFirebaseConfigured) {
  appInstance = getApps().length > 0 ? getApps()[0] : initializeApp(resolvedConfig);
  authInstance = getAuth(appInstance);

  try {
    dbInstance = resolvedConfig.firestoreDatabaseId
      ? initializeFirestore(
          appInstance,
          {
            localCache: persistentLocalCache({
              tabManager: persistentMultipleTabManager(),
            }),
          },
          resolvedConfig.firestoreDatabaseId
        )
      : initializeFirestore(appInstance, {
          localCache: persistentLocalCache({
            tabManager: persistentMultipleTabManager(),
          }),
        });
  } catch {
    dbInstance = resolvedConfig.firestoreDatabaseId
      ? getFirestore(appInstance, resolvedConfig.firestoreDatabaseId)
      : getFirestore(appInstance);
  }
}

export const firebaseApp = appInstance;
export const db = dbInstance as Firestore;
export const auth = authInstance as Auth;

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

async function testConnection(): Promise<void> {
  if (!isFirebaseConfigured || !dbInstance) return;
  try {
    await getDocFromServer(doc(dbInstance, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
