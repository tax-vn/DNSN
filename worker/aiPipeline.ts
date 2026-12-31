import { isAiAdminOnlyEnabled, PRIMARY_ADMIN_EMAIL } from './auth';
import {
  AiAttemptLog,
  AiCleanMode,
  AiHealthSnapshot,
  AiPipelineResult,
  AiRequestPayload,
  AiTierName,
  WorkerEnv,
} from './types';

export const AI_HTTP_TIMEOUT_MS = 12000;

export const DEFAULT_CF_TEXT_MODELS = [
  '@cf/google/gemma-4-26b-a4b-it',
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
];

const MODEL_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes
const badModelCooldownUntil = new Map<string, { until: number; reason: string }>();

function getCooldownKey(tier: AiTierName, model: string): string {
  return `${tier}:${model}`;
}

function getActiveModelCooldown(tier: AiTierName, model: string): string | null {
  const key = getCooldownKey(tier, model);
  const entry = badModelCooldownUntil.get(key);
  if (!entry) return null;
  if (entry.until <= Date.now()) {
    badModelCooldownUntil.delete(key);
    return null;
  }
  return entry.reason;
}

function maybeRecordModelCooldown(tier: AiTierName, model: string, status: number | undefined, message: string): void {
  const isPermanentModelError =
    status === 404 ||
    /deprecated|decommissioned|model[_\s-]*not[_\s-]*found|no longer supported|5028/i.test(message);
  if (isPermanentModelError) {
    badModelCooldownUntil.set(getCooldownKey(tier, model), {
      until: Date.now() + MODEL_COOLDOWN_MS,
      reason: message,
    });
  }
}

export const DEFAULT_CF_VISION_MODELS = [
  '@cf/google/gemma-4-26b-a4b-it',
  '@cf/meta/llama-4-scout-17b-16e-instruct',
  '@cf/meta/llama-3.2-11b-vision-instruct',
];

export const DEFAULT_GROQ_TEXT_MODELS = [
  'llama-3.3-70b-versatile',
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'openai/gpt-oss-20b',
];

export const DEFAULT_GROQ_VISION_MODELS = [
  'meta-llama/llama-4-scout-17b-16e-instruct',
];

export const DEFAULT_GEMINI_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
];

const PLACEHOLDER_KEY_PREFIXES = ['MY_', 'YOUR_', 'REPLACE_', 'EXAMPLE_'];

function parseCsvList(raw: string | undefined, fallback: string[]): string[] {
  const items = (raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return items.length > 0 ? Array.from(new Set(items)) : [...fallback];
}

export function collectApiKeys(multi?: string, single?: string): string[] {
  const combined = `${multi || ''},${single || ''}`
    .split(/[\n,]+/)
    .map((k) => k.trim().replace(/^["']|["']$/g, ''))
    .filter((k) => {
      if (!k || k.length < 10) return false;
      const upper = k.toUpperCase();
      return !PLACEHOLDER_KEY_PREFIXES.some((prefix) => upper.startsWith(prefix));
    });
  return Array.from(new Set(combined));
}

function collectAllConfiguredSecrets(env: WorkerEnv): string[] {
  return [
    ...collectApiKeys(env.GROQ_API_KEYS, env.GROQ_API_KEY),
    ...collectApiKeys(env.GEMINI_API_KEYS, env.GEMINI_API_KEY),
    ...(env.ADMIN_API_SECRET ? [env.ADMIN_API_SECRET.trim()] : []),
  ].filter(Boolean);
}

export function sanitizeErrorMessage(raw: unknown, secrets: string[]): string {
  let msg = raw instanceof Error ? raw.message : String(raw || 'Lỗi không xác định');
  for (const secret of secrets) {
    if (secret && secret.length >= 8 && msg.includes(secret)) {
      msg = msg.split(secret).join('[REDACTED]');
    }
  }
  msg = msg
    .replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._\-]+/gi, '$1[REDACTED]')
    .replace(/\b(gsk_[A-Za-z0-9_\-]{8,}|AIza[A-Za-z0-9_\-]{12,})\b/g, '[REDACTED]');
  return msg.slice(0, 260);
}

/**
 * Safely extract text output from all 3 Cloudflare Workers AI response formats:
 * 1) OpenAI-compatible choices[0].message.content
 * 2) Classic Workers AI { response: string | object | array }
 * 3) Responses API { output_text } / { output }
 */
export function extractWorkersAiText(result: unknown): string {
  if (typeof result === 'string') return result;
  if (!result || typeof result !== 'object') return '';

  const obj = result as Record<string, unknown>;

  // Format 1: choices[0].message.content
  if (Array.isArray(obj.choices) && obj.choices.length > 0) {
    const first = obj.choices[0] as Record<string, unknown> | undefined;
    const message = first?.message as Record<string, unknown> | undefined;
    const content = message?.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      const joined = content
        .map((part) => {
          if (typeof part === 'string') return part;
          if (part && typeof part === 'object' && typeof (part as Record<string, unknown>).text === 'string') {
            return String((part as Record<string, unknown>).text);
          }
          return '';
        })
        .join('');
      if (joined) return joined;
    }
    if (typeof first?.text === 'string') return first.text;
  }

  // Format 2: result.response (string or JSON object/array)
  if (obj.response !== undefined && obj.response !== null) {
    if (typeof obj.response === 'string') return obj.response;
    if (typeof obj.response === 'object') {
      return JSON.stringify(obj.response);
    }
    return String(obj.response);
  }

  // Format 3: result.output_text / result.output
  if (typeof obj.output_text === 'string') {
    return obj.output_text;
  }
  if (obj.output !== undefined && obj.output !== null) {
    if (typeof obj.output === 'string') return obj.output;
    if (Array.isArray(obj.output)) {
      const texts: string[] = [];
      for (const item of obj.output) {
        if (typeof item === 'string') {
          texts.push(item);
        } else if (item && typeof item === 'object') {
          const rec = item as Record<string, unknown>;
          if (typeof rec.text === 'string') texts.push(rec.text);
          else if (Array.isArray(rec.content)) {
            for (const c of rec.content) {
              if (c && typeof c === 'object' && typeof (c as Record<string, unknown>).text === 'string') {
                texts.push(String((c as Record<string, unknown>).text));
              }
            }
          }
        }
      }
      if (texts.length > 0) return texts.join('\n');
    }
    if (typeof obj.output === 'object') {
      return JSON.stringify(obj.output);
    }
  }

  return '';
}

function stripThinkTags(rawText: string): string {
  return rawText
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/gi, '')
    .trim();
}

function stripMarkdownFences(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json|text|markdown)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  return trimmed.replace(/^```(?:json|text|markdown)?\s*/i, '').replace(/```$/i, '').trim();
}

function extractBalancedJsonSlice(text: string): string {
  const firstObj = text.indexOf('{');
  const firstArr = text.indexOf('[');
  let start = -1;
  if (firstObj !== -1 && firstArr !== -1) {
    start = Math.min(firstObj, firstArr);
  } else {
    start = firstObj !== -1 ? firstObj : firstArr;
  }
  if (start === -1) {
    throw new Error('Phản hồi AI không chứa khối JSON hợp lệ.');
  }

  const stack: string[] = [];
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{' || ch === '[') {
      stack.push(ch === '{' ? '}' : ']');
    } else if (ch === '}' || ch === ']') {
      const expected = stack.pop();
      if (expected !== ch) {
        throw new Error('Cấu trúc ngoặc JSON từ AI bị hỏng.');
      }
      if (stack.length === 0) {
        return text.slice(start, i + 1);
      }
    }
  }

  throw new Error('Khối JSON từ AI bị cắt cụt chưa hoàn chỉnh.');
}

/**
 * Strip <think>...</think>, remove markdown fences, slice valid JSON {...} or [...],
 * and run JSON.parse. Throws on malformed output so failover advances automatically.
 */
export function extractCleanJson<T = unknown>(rawText: string): T {
  const noThink = stripThinkTags(rawText);
  const noFence = stripMarkdownFences(noThink);
  if (!noFence) {
    throw new Error('Phản hồi AI rỗng khi yêu cầu JSON.');
  }

  try {
    return JSON.parse(noFence) as T;
  } catch {
    const sliced = extractBalancedJsonSlice(noFence);
    return JSON.parse(sliced) as T;
  }
}

/**
 * Clean short text / Vision / OCR / CAPTCHA outputs:
 * strips <think>...</think>, markdown wrappers, and excess whitespace.
 */
export function cleanShortText(rawText: string, mode: AiCleanMode = 'default'): string {
  let cleaned = stripMarkdownFences(stripThinkTags(rawText));
  cleaned = cleaned.replace(/^\s*[*_`"'«»]+|[*_`"'«»]+\s*$/g, '').trim();

  if (mode === 'captcha') {
    return cleaned.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  }
  if (mode === 'short') {
    return cleaned.replace(/\s+/g, ' ').trim();
  }
  return cleaned.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

interface NormalizedImage {
  mimeType: string;
  data: string;
  dataUrl: string;
}

const ALLOWED_IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif']);

function normalizeBase64Image(rawBase64: string, fallbackMime?: string): NormalizedImage {
  const trimmed = rawBase64.trim();
  const dataUriMatch = trimmed.match(/^data:([a-zA-Z0-9/+.-]+);base64,([\s\S]+)$/);
  let mimeType = (fallbackMime || 'image/png').trim().toLowerCase();
  let data = trimmed;

  if (dataUriMatch) {
    mimeType = dataUriMatch[1].trim().toLowerCase();
    data = dataUriMatch[2].replace(/\s+/g, '');
  } else {
    data = trimmed.replace(/\s+/g, '');
  }

  if (mimeType === 'image/jpg') mimeType = 'image/jpeg';
  if (!ALLOWED_IMAGE_MIME.has(mimeType)) {
    throw new Error('Định dạng ảnh không được hỗ trợ (chỉ hỗ trợ PNG, JPEG, WebP, GIF).');
  }
  if (!data || data.length > 8_000_000) {
    throw new Error('Dữ liệu ảnh Base64 rỗng hoặc vượt quá giới hạn cho phép.');
  }

  return {
    mimeType,
    data,
    dataUrl: `data:${mimeType};base64,${data}`,
  };
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = AI_HTTP_TIMEOUT_MS
): Promise<{ response: Response; bodyText: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
    });
    const bodyText = await response.text();
    return { response, bodyText };
  } finally {
    clearTimeout(timer);
  }
}

function finalizeOutput(
  rawText: string,
  payload: AiRequestPayload
): { text: string; json?: unknown } {
  if (payload.expectJson) {
    const parsed = extractCleanJson(rawText);
    return {
      text: JSON.stringify(parsed),
      json: parsed,
    };
  }
  const cleaned = cleanShortText(rawText, payload.cleanMode || 'default');
  if (!cleaned) {
    throw new Error('Mô hình trả về nội dung rỗng.');
  }
  return { text: cleaned };
}

interface TierSuccess {
  tier: AiTierName;
  model: string;
  text: string;
  json?: unknown;
}

/**
 * TIER 1: Cloudflare Workers AI (0 VNĐ, no API key required)
 */
export async function callWorkersAI(
  env: WorkerEnv,
  payload: AiRequestPayload,
  attempts: AiAttemptLog[],
  secrets: string[]
): Promise<TierSuccess | null> {
  if (!env.AI || typeof env.AI.run !== 'function') {
    attempts.push({
      tier: 'workers-ai',
      model: 'binding:AI',
      ok: false,
      latencyMs: 0,
      error: 'Workers AI Binding (env.AI) chưa khả dụng trong môi trường hiện tại.',
    });
    return null;
  }

  const hasImage = Boolean(payload.imageBase64 && payload.imageBase64.trim());
  const image = hasImage
    ? normalizeBase64Image(payload.imageBase64!, payload.imageMimeType)
    : null;
  const models = hasImage
    ? parseCsvList(env.CF_AI_VISION_MODELS, DEFAULT_CF_VISION_MODELS)
    : parseCsvList(env.CF_AI_MODELS, DEFAULT_CF_TEXT_MODELS);

  const systemPrompt = (payload.systemPrompt || '').trim();
  const effectivePrompt = payload.expectJson
    ? `${payload.prompt.trim()}\n\nChỉ trả về JSON hợp lệ, không kèm giải thích hay markdown.`
    : payload.prompt.trim();

  for (const model of models) {
    const cooldownReason = getActiveModelCooldown('workers-ai', model);
    if (cooldownReason) {
      attempts.push({
        tier: 'workers-ai',
        model,
        ok: false,
        latencyMs: 0,
        status: 503,
        error: `Tạm bỏ qua (model đang ngừng hỗ trợ): ${cooldownReason}`,
      });
      continue;
    }

    const started = Date.now();
    try {
      const messages: Array<Record<string, unknown>> = [];
      if (systemPrompt) {
        messages.push({ role: 'system', content: systemPrompt });
      }
      if (image) {
        messages.push({
          role: 'user',
          content: [
            { type: 'text', text: effectivePrompt },
            { type: 'image_url', image_url: { url: image.dataUrl } },
          ],
        });
      } else {
        messages.push({ role: 'user', content: effectivePrompt });
      }

      const input: Record<string, unknown> = {
        messages,
        temperature: typeof payload.temperature === 'number' ? payload.temperature : payload.expectJson ? 0.1 : 0.2,
        max_tokens: typeof payload.maxTokens === 'number' ? payload.maxTokens : 1024,
      };

      const runTimeoutMs = payload.cleanMode === 'captcha' ? 6000 : AI_HTTP_TIMEOUT_MS;
      let runTimer: ReturnType<typeof setTimeout> | undefined;
      const rawResult = await Promise.race([
        env.AI.run(model, input),
        new Promise<never>((_, reject) => {
          runTimer = setTimeout(
            () => reject(new Error(`Workers AI quá thời gian chờ (${Math.round(runTimeoutMs / 1000)}s).`)),
            runTimeoutMs
          );
        }),
      ]).finally(() => {
        if (runTimer !== undefined) clearTimeout(runTimer);
      });
      const rawText = extractWorkersAiText(rawResult);
      const finalized = finalizeOutput(rawText, payload);

      attempts.push({
        tier: 'workers-ai',
        model,
        ok: true,
        latencyMs: Date.now() - started,
      });

      return {
        tier: 'workers-ai',
        model,
        text: finalized.text,
        json: finalized.json,
      };
    } catch (err) {
      const message = sanitizeErrorMessage(err, secrets);
      const isQuota = /429|quota|neuron|rate.?limit/i.test(message);
      const errStatus = isQuota ? 429 : 503;
      maybeRecordModelCooldown('workers-ai', model, errStatus, message);
      attempts.push({
        tier: 'workers-ai',
        model,
        ok: false,
        latencyMs: Date.now() - started,
        status: errStatus,
        error: message,
      });
    }
  }

  return null;
}

/**
 * TIER 2: Groq API (0 VNĐ free tier, ultra-fast failover with multi-key rotation)
 */
export async function callGroqAI(
  env: WorkerEnv,
  payload: AiRequestPayload,
  attempts: AiAttemptLog[],
  secrets: string[]
): Promise<TierSuccess | null> {
  const keys = collectApiKeys(env.GROQ_API_KEYS, env.GROQ_API_KEY);
  if (keys.length === 0) {
    attempts.push({
      tier: 'groq',
      model: 'unconfigured',
      ok: false,
      latencyMs: 0,
      error: 'Chưa cấu hình GROQ_API_KEY / GROQ_API_KEYS.',
    });
    return null;
  }

  const hasImage = Boolean(payload.imageBase64 && payload.imageBase64.trim());
  const image = hasImage
    ? normalizeBase64Image(payload.imageBase64!, payload.imageMimeType)
    : null;
  const models = hasImage
    ? parseCsvList(env.GROQ_VISION_MODELS, DEFAULT_GROQ_VISION_MODELS)
    : parseCsvList(env.GROQ_MODELS, DEFAULT_GROQ_TEXT_MODELS);

  const systemPrompt = (payload.systemPrompt || '').trim();
  const effectivePrompt = payload.expectJson
    ? `${payload.prompt.trim()}\n\nChỉ trả về duy nhất một khối JSON hợp lệ, không kèm giải thích.`
    : payload.prompt.trim();

  const messages: Array<Record<string, unknown>> = [];
  if (systemPrompt) {
    messages.push({ role: 'system', content: systemPrompt });
  }
  if (image) {
    messages.push({
      role: 'user',
      content: [
        { type: 'text', text: effectivePrompt },
        { type: 'image_url', image_url: { url: image.dataUrl } },
      ],
    });
  } else {
    messages.push({ role: 'user', content: effectivePrompt });
  }

  for (const model of models) {
    const cooldownReason = getActiveModelCooldown('groq', model);
    if (cooldownReason) {
      attempts.push({
        tier: 'groq',
        model,
        ok: false,
        latencyMs: 0,
        status: 404,
        error: `Tạm bỏ qua (model đang ngừng hỗ trợ): ${cooldownReason}`,
      });
      continue;
    }

    for (let keyIdx = 0; keyIdx < keys.length; keyIdx += 1) {
      const key = keys[keyIdx];
      const started = Date.now();
      try {
        const body: Record<string, unknown> = {
          model,
          messages,
          temperature: typeof payload.temperature === 'number' ? payload.temperature : payload.expectJson ? 0.1 : 0.2,
          max_tokens: typeof payload.maxTokens === 'number' ? payload.maxTokens : 1024,
        };

        const { response, bodyText } = await fetchJsonWithTimeout(
          'https://api.groq.com/openai/v1/chat/completions',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${key}`,
            },
            body: JSON.stringify(body),
          },
          AI_HTTP_TIMEOUT_MS
        );

        if (!response.ok) {
          let errDetail = `HTTP ${response.status}`;
          try {
            const errJson = JSON.parse(bodyText) as { error?: { message?: string } };
            if (errJson?.error?.message) {
              errDetail = `HTTP ${response.status}: ${errJson.error.message}`;
            }
          } catch {
            // Keep HTTP status detail
          }
          const safeDetail = sanitizeErrorMessage(errDetail, secrets);
          maybeRecordModelCooldown('groq', model, response.status, safeDetail);
          attempts.push({
            tier: 'groq',
            model,
            keyIndex: keyIdx + 1,
            ok: false,
            latencyMs: Date.now() - started,
            status: response.status,
            error: safeDetail,
          });
          // On 404 model not found, rotating keys for the same model won't help -> try next model
          if (response.status === 404) {
            break;
          }
          continue;
        }

        const parsed = JSON.parse(bodyText) as Record<string, unknown>;
        const rawText = extractWorkersAiText(parsed);
        const finalized = finalizeOutput(rawText, payload);

        attempts.push({
          tier: 'groq',
          model,
          keyIndex: keyIdx + 1,
          ok: true,
          latencyMs: Date.now() - started,
          status: response.status,
        });

        return {
          tier: 'groq',
          model,
          text: finalized.text,
          json: finalized.json,
        };
      } catch (err) {
        const isAbort = err instanceof Error && err.name === 'AbortError';
        attempts.push({
          tier: 'groq',
          model,
          keyIndex: keyIdx + 1,
          ok: false,
          latencyMs: Date.now() - started,
          status: isAbort ? 504 : 503,
          error: isAbort
            ? `Groq quá thời gian phản hồi (${AI_HTTP_TIMEOUT_MS}ms).`
            : sanitizeErrorMessage(err, secrets),
        });
      }
    }
  }

  return null;
}

/**
 * TIER 3: Google Gemini API (Final fallback, backward compatible with text & inlineData vision)
 */
export async function callGeminiAI(
  env: WorkerEnv,
  payload: AiRequestPayload,
  attempts: AiAttemptLog[],
  secrets: string[]
): Promise<TierSuccess | null> {
  const keys = collectApiKeys(env.GEMINI_API_KEYS, env.GEMINI_API_KEY);
  if (keys.length === 0) {
    attempts.push({
      tier: 'gemini',
      model: 'unconfigured',
      ok: false,
      latencyMs: 0,
      error: 'Chưa cấu hình GEMINI_API_KEY / GEMINI_API_KEYS.',
    });
    return null;
  }

  const hasImage = Boolean(payload.imageBase64 && payload.imageBase64.trim());
  const image = hasImage
    ? normalizeBase64Image(payload.imageBase64!, payload.imageMimeType)
    : null;
  const models = parseCsvList(env.GEMINI_MODELS, DEFAULT_GEMINI_MODELS);

  const systemPrompt = (payload.systemPrompt || '').trim();
  const effectivePrompt = payload.expectJson
    ? `${payload.prompt.trim()}\n\nChỉ trả về JSON hợp lệ, không kèm giải thích.`
    : payload.prompt.trim();

  const parts: Array<Record<string, unknown>> = [{ text: effectivePrompt }];
  if (image) {
    parts.push({
      inlineData: {
        mimeType: image.mimeType,
        data: image.data,
      },
    });
  }

  for (const model of models) {
    const cooldownReason = getActiveModelCooldown('gemini', model);
    if (cooldownReason) {
      attempts.push({
        tier: 'gemini',
        model,
        ok: false,
        latencyMs: 0,
        status: 404,
        error: `Tạm bỏ qua (model đang ngừng hỗ trợ): ${cooldownReason}`,
      });
      continue;
    }

    for (let keyIdx = 0; keyIdx < keys.length; keyIdx += 1) {
      const key = keys[keyIdx];
      const started = Date.now();
      try {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          model
        )}:generateContent?key=${encodeURIComponent(key)}`;

        const reqBody: Record<string, unknown> = {
          contents: [{ role: 'user', parts }],
          generationConfig: {
            temperature: typeof payload.temperature === 'number' ? payload.temperature : payload.expectJson ? 0.1 : 0.2,
            maxOutputTokens: typeof payload.maxTokens === 'number' ? payload.maxTokens : 1024,
            ...(payload.expectJson ? { responseMimeType: 'application/json' } : {}),
          },
        };
        if (systemPrompt) {
          reqBody.systemInstruction = { parts: [{ text: systemPrompt }] };
        }

        const { response, bodyText } = await fetchJsonWithTimeout(
          endpoint,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(reqBody),
          },
          AI_HTTP_TIMEOUT_MS
        );

        if (!response.ok) {
          let errDetail = `HTTP ${response.status}`;
          try {
            const errJson = JSON.parse(bodyText) as { error?: { message?: string } };
            if (errJson?.error?.message) {
              errDetail = `HTTP ${response.status}: ${errJson.error.message}`;
            }
          } catch {
            // Keep status
          }
          const safeDetail = sanitizeErrorMessage(errDetail, secrets);
          maybeRecordModelCooldown('gemini', model, response.status, safeDetail);
          attempts.push({
            tier: 'gemini',
            model,
            keyIndex: keyIdx + 1,
            ok: false,
            latencyMs: Date.now() - started,
            status: response.status,
            error: safeDetail,
          });
          if (response.status === 404) {
            break;
          }
          continue;
        }

        const parsed = JSON.parse(bodyText) as {
          candidates?: Array<{
            content?: { parts?: Array<{ text?: string }> };
          }>;
        };
        const rawText = (parsed?.candidates?.[0]?.content?.parts || [])
          .map((p) => (typeof p.text === 'string' ? p.text : ''))
          .join('');
        const finalized = finalizeOutput(rawText, payload);

        attempts.push({
          tier: 'gemini',
          model,
          keyIndex: keyIdx + 1,
          ok: true,
          latencyMs: Date.now() - started,
          status: response.status,
        });

        return {
          tier: 'gemini',
          model,
          text: finalized.text,
          json: finalized.json,
        };
      } catch (err) {
        const isAbort = err instanceof Error && err.name === 'AbortError';
        attempts.push({
          tier: 'gemini',
          model,
          keyIndex: keyIdx + 1,
          ok: false,
          latencyMs: Date.now() - started,
          status: isAbort ? 504 : 503,
          error: isAbort
            ? `Gemini quá thời gian phản hồi (${AI_HTTP_TIMEOUT_MS}ms).`
            : sanitizeErrorMessage(err, secrets),
        });
      }
    }
  }

  return null;
}

/**
 * 3-Tier Auto-Failover Orchestrator:
 *   workers-ai -> groq -> gemini
 * forceTier is strictly honored ONLY when options.isAdmin === true.
 */
export async function runAi3Tier(
  env: WorkerEnv,
  payload: AiRequestPayload,
  options: { isAdmin?: boolean } = {}
): Promise<AiPipelineResult> {
  const startedAll = Date.now();
  const attempts: AiAttemptLog[] = [];
  const secrets = collectAllConfiguredSecrets(env);

  const validTiers: AiTierName[] = ['workers-ai', 'groq', 'gemini'];
  const requestedTier =
    options.isAdmin && payload.forceTier && payload.forceTier !== 'auto' && validTiers.includes(payload.forceTier)
      ? payload.forceTier
      : null;

  const order: AiTierName[] = requestedTier ? [requestedTier] : ['workers-ai', 'groq', 'gemini'];

  for (const tier of order) {
    let result: TierSuccess | null = null;
    if (tier === 'workers-ai') {
      result = await callWorkersAI(env, payload, attempts, secrets);
    } else if (tier === 'groq') {
      result = await callGroqAI(env, payload, attempts, secrets);
    } else if (tier === 'gemini') {
      result = await callGeminiAI(env, payload, attempts, secrets);
    }

    if (result) {
      return {
        ok: true,
        tier: result.tier,
        model: result.model,
        providerHeader: `${result.tier}:${result.model}`,
        text: result.text,
        json: result.json,
        latencyMs: Date.now() - startedAll,
        attempts,
      };
    }
  }

  const executedAttempts = attempts.filter((a) => a.status !== undefined);
  const allRateLimited =
    executedAttempts.length > 0 && executedAttempts.every((a) => a.status === 429);

  const statusCode: 429 | 503 = allRateLimited ? 429 : 503;
  const error = requestedTier
    ? `Tầng kiểm thử "${requestedTier}" hiện không phản hồi hoặc chưa được cấu hình. Vui lòng kiểm tra biến môi trường/binding hoặc chuyển về chế độ Tự động 3 tầng.`
    : allRateLimited
    ? 'Cả 3 tầng AI (Workers AI, Groq, Gemini) đều đang chạm giới hạn hạn mức tạm thời (429). Vui lòng thử lại sau ít phút.'
    : 'Cả 3 tầng AI (Cloudflare Workers AI → Groq → Gemini) hiện chưa khả dụng. Vui lòng kiểm tra cấu hình Binding/API Key trên Cloudflare Dashboard.';

  return {
    ok: false,
    statusCode,
    error,
    latencyMs: Date.now() - startedAll,
    attempts,
  };
}

export function getAiHealthSnapshot(env: WorkerEnv, adminEmail: string | null): AiHealthSnapshot {
  const groqKeys = collectApiKeys(env.GROQ_API_KEYS, env.GROQ_API_KEY);
  const geminiKeys = collectApiKeys(env.GEMINI_API_KEYS, env.GEMINI_API_KEY);

  return {
    ok: true,
    admin: adminEmail || PRIMARY_ADMIN_EMAIL,
    aiAdminOnly: isAiAdminOnlyEnabled(env),
    activeOrder: ['workers-ai', 'groq', 'gemini'],
    tiers: {
      workersAI: {
        available: Boolean(env.AI && typeof env.AI.run === 'function'),
        textModels: parseCsvList(env.CF_AI_MODELS, DEFAULT_CF_TEXT_MODELS),
        visionModels: parseCsvList(env.CF_AI_VISION_MODELS, DEFAULT_CF_VISION_MODELS),
      },
      groq: {
        configured: groqKeys.length > 0,
        keyCount: groqKeys.length,
        textModels: parseCsvList(env.GROQ_MODELS, DEFAULT_GROQ_TEXT_MODELS),
        visionModels: parseCsvList(env.GROQ_VISION_MODELS, DEFAULT_GROQ_VISION_MODELS),
      },
      gemini: {
        configured: geminiKeys.length > 0,
        keyCount: geminiKeys.length,
        models: parseCsvList(env.GEMINI_MODELS, DEFAULT_GEMINI_MODELS),
      },
    },
    timestamp: new Date().toISOString(),
  };
}
