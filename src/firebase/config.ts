import { FirebaseApp, getApps, initializeApp } from 'firebase/app';
import { Auth, getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  Firestore,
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

const PROVISIONED_PROJECT_ID = 'gen-lang-client-0331175774';
const PROVISIONED_DATABASE_ID = 'ai-studio-qunldoanhnghipsi-142da569-f498-4090-8602-06e696ed680b';

function resolveFirestoreDatabaseId(projectId: string, rawDatabaseId: string): string {
  const cleaned = rawDatabaseId.trim();
  if (
    projectId === PROVISIONED_PROJECT_ID &&
    (!cleaned || cleaned === '(default)' || cleaned === 'ai-studio-applet-webapp')
  ) {
    return PROVISIONED_DATABASE_ID;
  }
  return cleaned;
}

const rawResolvedConfig = hasCompleteCustomEnvConfig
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

const resolvedConfig = {
  ...rawResolvedConfig,
  firestoreDatabaseId: resolveFirestoreDatabaseId(
    rawResolvedConfig.projectId,
    rawResolvedConfig.firestoreDatabaseId
  ),
};

export const FIREBASE_PROJECT_ID = resolvedConfig.projectId;
export const FIRESTORE_DATABASE_ID = resolvedConfig.firestoreDatabaseId;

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

  // Force HTTP long-polling so Firestore connects reliably behind proxies/VPNs/iframes
  // without WebChannel handshake failures ("Failed to get document because the client is offline").
  try {
    dbInstance = resolvedConfig.firestoreDatabaseId
      ? initializeFirestore(
          appInstance,
          { experimentalForceLongPolling: true },
          resolvedConfig.firestoreDatabaseId
        )
      : initializeFirestore(appInstance, {
          experimentalForceLongPolling: true,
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
