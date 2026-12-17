import { FirebaseApp, getApps, initializeApp } from 'firebase/app';
import { Auth, getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  doc,
  Firestore,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
} from 'firebase/firestore';
import appletConfig from '../../firebase-applet-config.json';

export const PRIMARY_ADMIN_EMAIL = 'thongbao.khaithue@gmail.com';

const env = (import.meta.env ?? {}) as Record<string, string | undefined>;

function cleanEnvValue(value: string | undefined): string {
  const trimmed = (value ?? '').trim();
  if (!trimmed || trimmed.startsWith('MY_') || trimmed === 'remixed-project-id') {
    return '';
  }
  return trimmed;
}

// Only apply VITE_FIREBASE_* overrides when a complete custom config is provided;
// otherwise always keep the provisioned firebase-applet-config.json intact.
const hasCompleteCustomEnvConfig = Boolean(
  cleanEnvValue(env.VITE_FIREBASE_API_KEY) &&
    cleanEnvValue(env.VITE_FIREBASE_AUTH_DOMAIN) &&
    cleanEnvValue(env.VITE_FIREBASE_PROJECT_ID) &&
    cleanEnvValue(env.VITE_FIREBASE_APP_ID)
);

const resolvedConfig = hasCompleteCustomEnvConfig
  ? {
      apiKey: cleanEnvValue(env.VITE_FIREBASE_API_KEY),
      authDomain: cleanEnvValue(env.VITE_FIREBASE_AUTH_DOMAIN),
      projectId: cleanEnvValue(env.VITE_FIREBASE_PROJECT_ID),
      appId: cleanEnvValue(env.VITE_FIREBASE_APP_ID),
      messagingSenderId: cleanEnvValue(env.VITE_FIREBASE_MESSAGING_SENDER_ID),
      firestoreDatabaseId: cleanEnvValue(env.VITE_FIREBASE_DATABASE_ID),
    }
  : {
      apiKey: (appletConfig.apiKey || '').trim(),
      authDomain: (appletConfig.authDomain || '').trim(),
      projectId: (appletConfig.projectId || '').trim(),
      appId: (appletConfig.appId || '').trim(),
      messagingSenderId: (appletConfig.messagingSenderId || '').trim(),
      firestoreDatabaseId: (appletConfig.firestoreDatabaseId || '').trim(),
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

  // Use experimentalAutoDetectLongPolling so Firestore connects reliably behind
  // proxies/VPNs/iframes without multi-tab IndexedDB lease stalls (Dexie handles local persistence).
  try {
    dbInstance = resolvedConfig.firestoreDatabaseId
      ? initializeFirestore(
          appInstance,
          { experimentalAutoDetectLongPolling: true },
          resolvedConfig.firestoreDatabaseId
        )
      : initializeFirestore(appInstance, {
          experimentalAutoDetectLongPolling: true,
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
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

  const attempt = async (): Promise<void> => {
    await getDocFromServer(doc(dbInstance!, 'test', 'connection'));
  };

  try {
    await attempt();
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      // Retry once after a brief settle delay in case iframe transport is still negotiating long-polling
      await new Promise((resolve) => setTimeout(resolve, 1500));
      try {
        await attempt();
      } catch (retryError) {
        if (retryError instanceof Error && retryError.message.includes('the client is offline')) {
          console.error('Please check your Firebase configuration.');
        }
      }
    }
  }
}

void testConnection();
