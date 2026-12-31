import { getAiHealthSnapshot, runAi3Tier } from './aiPipeline';
import { buildCorsHeaders, isAiAdminOnlyEnabled, verifyAdminRequest, verifyRequestCaller } from './auth';
import { handleGdtProxyRequest } from './gdtProxy';
import { AiCleanMode, AiRequestPayload, ForceTierOption, WorkerEnv, WorkerExecutionContext } from './types';

const MAX_PROMPT_LENGTH = 32000;
const MAX_SYSTEM_PROMPT_LENGTH = 8000;
const VALID_FORCE_TIERS = new Set<ForceTierOption>(['auto', 'workers-ai', 'groq', 'gemini']);
const VALID_CLEAN_MODES = new Set<AiCleanMode>(['default', 'short', 'captcha']);

function jsonResponse(
  body: unknown,
  status: number,
  corsHeaders: Record<string, string>,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...corsHeaders,
      ...(extraHeaders || {}),
    },
  });
}

async function parseJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const text = await request.text();
    if (!text.trim()) return {};
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function parseAiPayload(body: Record<string, unknown>): { ok: true; payload: AiRequestPayload } | { ok: false; error: string } {
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt) {
    return { ok: false, error: 'Thiếu nội dung yêu cầu (prompt).' };
  }
  if (prompt.length > MAX_PROMPT_LENGTH) {
    return { ok: false, error: `Nội dung prompt vượt quá giới hạn ${MAX_PROMPT_LENGTH} ký tự.` };
  }

  const systemPrompt = typeof body.systemPrompt === 'string' ? body.systemPrompt.trim() : undefined;
  if (systemPrompt && systemPrompt.length > MAX_SYSTEM_PROMPT_LENGTH) {
    return { ok: false, error: `System prompt vượt quá giới hạn ${MAX_SYSTEM_PROMPT_LENGTH} ký tự.` };
  }

  const forceTierRaw = typeof body.forceTier === 'string' ? (body.forceTier.trim() as ForceTierOption) : 'auto';
  const forceTier: ForceTierOption = VALID_FORCE_TIERS.has(forceTierRaw) ? forceTierRaw : 'auto';

  const cleanModeRaw = typeof body.cleanMode === 'string' ? (body.cleanMode.trim() as AiCleanMode) : 'default';
  const cleanMode: AiCleanMode = VALID_CLEAN_MODES.has(cleanModeRaw) ? cleanModeRaw : 'default';

  const temperature =
    typeof body.temperature === 'number' && Number.isFinite(body.temperature)
      ? Math.min(Math.max(body.temperature, 0), 2)
      : undefined;
  const maxTokens =
    typeof body.maxTokens === 'number' && Number.isFinite(body.maxTokens)
      ? Math.min(Math.max(Math.round(body.maxTokens), 16), 4096)
      : undefined;

  return {
    ok: true,
    payload: {
      prompt,
      systemPrompt,
      expectJson: Boolean(body.expectJson),
      imageBase64: typeof body.imageBase64 === 'string' ? body.imageBase64 : undefined,
      imageMimeType: typeof body.imageMimeType === 'string' ? body.imageMimeType : undefined,
      cleanMode,
      temperature,
      maxTokens,
      forceTier,
    },
  };
}

export async function handleAiApiRequest(request: Request, env: WorkerEnv): Promise<Response | null> {
  const url = new URL(request.url);
  const pathname = url.pathname;
  const isAiRoute =
    pathname === '/api/ai-health' ||
    pathname === '/api/ai-test' ||
    pathname === '/api/ai/generate' ||
    pathname === '/api/ai';

  if (!isAiRoute) {
    return null;
  }

  const corsHeaders = buildCorsHeaders(request, env);

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: corsHeaders,
    });
  }

  // 1. GET /api/ai-health (Admin only)
  if (pathname === '/api/ai-health') {
    if (request.method !== 'GET') {
      return jsonResponse({ ok: false, error: 'Phương thức không được hỗ trợ.' }, 405, corsHeaders);
    }
    const caller = await verifyAdminRequest(request, env);
    if (!caller.authenticated) {
      return jsonResponse(
        { ok: false, error: caller.error || 'Yêu cầu đăng nhập tài khoản quản trị để xem trạng thái AI.' },
        401,
        corsHeaders
      );
    }
    if (!caller.isAdmin) {
      return jsonResponse(
        { ok: false, error: 'Chỉ tài khoản Quản trị viên hệ thống mới có quyền xem trạng thái AI.' },
        403,
        corsHeaders
      );
    }
    return jsonResponse(getAiHealthSnapshot(env, caller.email), 200, corsHeaders);
  }

  // 2. POST /api/ai-test (Admin only — supports forceTier & returns detailed attempts)
  if (pathname === '/api/ai-test') {
    if (request.method !== 'POST') {
      return jsonResponse({ ok: false, error: 'Phương thức không được hỗ trợ.' }, 405, corsHeaders);
    }
    const caller = await verifyAdminRequest(request, env);
    if (!caller.authenticated) {
      return jsonResponse(
        { ok: false, error: caller.error || 'Yêu cầu đăng nhập tài khoản quản trị để kiểm thử AI.' },
        401,
        corsHeaders
      );
    }
    if (!caller.isAdmin) {
      return jsonResponse(
        { ok: false, error: 'Chỉ tài khoản Quản trị viên hệ thống mới có quyền kiểm thử tầng AI.' },
        403,
        corsHeaders
      );
    }

    const body = await parseJsonBody(request);
    if (!body) {
      return jsonResponse({ ok: false, error: 'Dữ liệu JSON gửi lên không hợp lệ.' }, 400, corsHeaders);
    }

    const defaultTestPrompt =
      'Trả về đúng 1 đối tượng JSON duy nhất theo mẫu {"status":"ok","message":"Kết nối AI 3 tầng thành công"} và không thêm chữ nào khác.';
    const rawPrompt = typeof body.prompt === 'string' && body.prompt.trim() ? body.prompt.trim() : defaultTestPrompt;
    const expectJson = body.expectJson !== undefined ? Boolean(body.expectJson) : rawPrompt === defaultTestPrompt;
    const forceTierRaw = typeof body.forceTier === 'string' ? (body.forceTier.trim() as ForceTierOption) : 'auto';
    const forceTier: ForceTierOption = VALID_FORCE_TIERS.has(forceTierRaw) ? forceTierRaw : 'auto';

    if (rawPrompt.length > MAX_PROMPT_LENGTH) {
      return jsonResponse({ ok: false, error: 'Prompt kiểm thử vượt quá giới hạn cho phép.' }, 400, corsHeaders);
    }

    const result = await runAi3Tier(
      env,
      {
        prompt: rawPrompt,
        expectJson,
        forceTier,
        maxTokens: 256,
        temperature: 0.1,
      },
      { isAdmin: true }
    );

    if (!result.ok) {
      return jsonResponse(
        {
          ok: false,
          error: result.error,
          latencyMs: result.latencyMs,
          attempts: result.attempts,
        },
        result.statusCode,
        corsHeaders
      );
    }

    return jsonResponse(
      {
        ok: true,
        providerUsed: result.providerHeader,
        tier: result.tier,
        model: result.model,
        latencyMs: result.latencyMs,
        output: result.text,
        json: result.json,
        attempts: result.attempts,
      },
      200,
      corsHeaders,
      { 'X-AI-Provider': result.providerHeader }
    );
  }

  // 3. POST /api/ai/generate or /api/ai (General 3-tier AI endpoint)
  if (pathname === '/api/ai/generate' || pathname === '/api/ai') {
    if (request.method !== 'POST') {
      return jsonResponse({ ok: false, error: 'Phương thức không được hỗ trợ.' }, 405, corsHeaders);
    }

    const caller = await verifyRequestCaller(request, env);
    const adminOnly = isAiAdminOnlyEnabled(env);

    if (!caller.authenticated) {
      return jsonResponse(
        {
          ok: false,
          error:
            caller.error ||
            'Vui lòng đăng nhập tài khoản Google đã được cấp phép để sử dụng Trợ lý AI.',
        },
        401,
        corsHeaders
      );
    }

    if (adminOnly && !caller.isAdmin) {
      return jsonResponse(
        { ok: false, error: 'Hệ thống đang giới hạn quyền gọi AI chỉ dành cho Quản trị viên.' },
        403,
        corsHeaders
      );
    }

    if (!caller.aiAllowed) {
      return jsonResponse(
        {
          ok: false,
          error:
            'Tài khoản của bạn chưa được Quản trị viên bật Quyền AI. Vui lòng liên hệ Quản trị viên trong mục Quản trị Hệ thống.',
        },
        403,
        corsHeaders
      );
    }

    const body = await parseJsonBody(request);
    if (!body) {
      return jsonResponse({ ok: false, error: 'Dữ liệu JSON gửi lên không hợp lệ.' }, 400, corsHeaders);
    }

    const parsed = parseAiPayload(body);
    if (!parsed.ok) {
      return jsonResponse({ ok: false, error: parsed.error }, 400, corsHeaders);
    }

    // Only admin can force a specific tier; non-admins always run auto 3-tier failover
    const payload: AiRequestPayload = caller.isAdmin
      ? parsed.payload
      : { ...parsed.payload, forceTier: 'auto' };

    const result = await runAi3Tier(env, payload, { isAdmin: caller.isAdmin });

    if (!result.ok) {
      return jsonResponse(
        {
          ok: false,
          error: result.error,
          latencyMs: result.latencyMs,
          ...(caller.isAdmin ? { attempts: result.attempts } : {}),
        },
        result.statusCode,
        corsHeaders
      );
    }

    return jsonResponse(
      {
        ok: true,
        providerUsed: result.providerHeader,
        tier: result.tier,
        model: result.model,
        text: result.text,
        ...(result.json !== undefined ? { json: result.json } : {}),
        latencyMs: result.latencyMs,
        ...(caller.isAdmin ? { attempts: result.attempts } : {}),
      },
      200,
      corsHeaders,
      { 'X-AI-Provider': result.providerHeader }
    );
  }

  return null;
}

export default {
  async fetch(request: Request, env: WorkerEnv, _ctx?: WorkerExecutionContext): Promise<Response> {
    const aiResponse = await handleAiApiRequest(request, env);
    if (aiResponse) {
      return aiResponse;
    }

    const gdtResponse = await handleGdtProxyRequest(request, env);
    if (gdtResponse) {
      return gdtResponse;
    }

    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      return jsonResponse(
        { ok: false, error: `Endpoint API không tồn tại trên Worker: ${url.pathname}` },
        404,
        buildCorsHeaders(request, env)
      );
    }

    if (env.ASSETS && typeof env.ASSETS.fetch === 'function') {
      return env.ASSETS.fetch(request);
    }

    return new Response('Not Found', { status: 404 });
  },
};
