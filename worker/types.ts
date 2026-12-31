export type AiTierName = 'workers-ai' | 'groq' | 'gemini';
export type ForceTierOption = 'auto' | AiTierName;
export type AiCleanMode = 'default' | 'short' | 'captcha';

export interface AiBinding {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
}

export interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

export interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

export interface WorkerEnv {
  AI?: AiBinding;
  ASSETS?: AssetsBinding;

  // Admin & security configuration
  ADMIN_EMAILS?: string;
  AI_ADMIN_ONLY?: string;
  ADMIN_API_SECRET?: string;
  FIREBASE_PROJECT_ID?: string;
  FIREBASE_DATABASE_ID?: string;
  FIREBASE_WEB_API_KEY?: string;
  ALLOWED_ORIGINS?: string;
  APP_URL?: string;

  // Tier 1: Cloudflare Workers AI model overrides
  CF_AI_MODELS?: string;
  CF_AI_VISION_MODELS?: string;

  // Tier 2: Groq API keys & model overrides
  GROQ_API_KEY?: string;
  GROQ_API_KEYS?: string;
  GROQ_MODELS?: string;
  GROQ_VISION_MODELS?: string;

  // Tier 3: Google Gemini API keys & model overrides
  GEMINI_API_KEY?: string;
  GEMINI_API_KEYS?: string;
  GEMINI_MODELS?: string;
}

export interface AiRequestPayload {
  prompt: string;
  systemPrompt?: string;
  expectJson?: boolean;
  imageBase64?: string;
  imageMimeType?: string;
  cleanMode?: AiCleanMode;
  temperature?: number;
  maxTokens?: number;
  forceTier?: ForceTierOption;
}

export interface AiAttemptLog {
  tier: AiTierName;
  model: string;
  ok: boolean;
  latencyMs: number;
  status?: number;
  keyIndex?: number;
  error?: string;
}

export interface AiPipelineSuccess {
  ok: true;
  tier: AiTierName;
  model: string;
  providerHeader: string;
  text: string;
  json?: unknown;
  latencyMs: number;
  attempts: AiAttemptLog[];
}

export interface AiPipelineFailure {
  ok: false;
  statusCode: 429 | 503;
  error: string;
  latencyMs: number;
  attempts: AiAttemptLog[];
}

export type AiPipelineResult = AiPipelineSuccess | AiPipelineFailure;

export interface VerifiedCaller {
  authenticated: boolean;
  isAdmin: boolean;
  aiAllowed: boolean;
  email: string | null;
  authMethod: 'firebase' | 'admin-key' | 'none';
  error?: string;
}

export interface AiHealthSnapshot {
  ok: true;
  admin: string;
  aiAdminOnly: boolean;
  activeOrder: AiTierName[];
  tiers: {
    workersAI: {
      available: boolean;
      textModels: string[];
      visionModels: string[];
    };
    groq: {
      configured: boolean;
      keyCount: number;
      textModels: string[];
      visionModels: string[];
    };
    gemini: {
      configured: boolean;
      keyCount: number;
      models: string[];
    };
  };
  timestamp: string;
}
