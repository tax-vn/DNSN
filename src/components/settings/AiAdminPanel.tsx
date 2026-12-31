import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  Loader2,
  Play,
  RefreshCw,
  Server,
  Shield,
  Sparkles,
  Trash2,
  UserCheck,
  XCircle,
  Zap,
} from 'lucide-react';
import { PRIMARY_ADMIN_EMAIL } from '../../firebase/config';
import {
  AiCacheStats,
  AiHealthSnapshot,
  AiTestClientResult,
  clearAiCache,
  fetchAiHealth,
  ForceTierOption,
  getAiCacheStats,
  getSavedAiWorkerUrl,
  normalizeWorkerBaseUrl,
  runAiAdminTest,
  setAiCacheTtlHours,
  setSavedAiWorkerUrl,
} from '../../utils/aiClient';
import { formatFileSize } from '../../utils/localBackupManager';

interface AiAdminPanelProps {
  adminEmail: string;
  defaultWorkerUrl?: string;
  onNotify?: (msg: string, tone?: 'success' | 'error' | 'info') => void;
  onOpenUserPermissions?: () => void;
}

const DEFAULT_TEST_PROMPT =
  'Trả về đúng 1 đối tượng JSON duy nhất theo mẫu {"status":"ok","message":"Kết nối AI 3 tầng thành công"} và không thêm chữ nào khác.';

const TIER_MODE_OPTIONS: Array<{
  value: ForceTierOption;
  label: string;
  sublabel: string;
}> = [
  {
    value: 'auto',
    label: 'Tự động 3 tầng (Khuyên dùng)',
    sublabel: 'Workers AI → Groq → Gemini',
  },
  {
    value: 'workers-ai',
    label: 'Test Tầng 1 (Workers AI)',
    sublabel: 'Ép chạy Cloudflare env.AI',
  },
  {
    value: 'groq',
    label: 'Test Tầng 2 (Groq)',
    sublabel: 'Ép chạy Groq API',
  },
  {
    value: 'gemini',
    label: 'Test Tầng 3 (Gemini)',
    sublabel: 'Ép chạy Google Gemini API',
  },
];

function formatTierLabel(tier?: string): string {
  if (tier === 'workers-ai') return 'Tầng 1 · Cloudflare Workers AI';
  if (tier === 'groq') return 'Tầng 2 · Groq API';
  if (tier === 'gemini') return 'Tầng 3 · Google Gemini API';
  return tier || '—';
}

export const AiAdminPanel: React.FC<AiAdminPanelProps> = ({
  adminEmail,
  defaultWorkerUrl,
  onNotify,
  onOpenUserPermissions,
}) => {
  const isGitHubPagesHost =
    typeof window !== 'undefined' && window.location.hostname.toLowerCase().endsWith('.github.io');
  const initialWorkerUrl =
    getSavedAiWorkerUrl() || (isGitHubPagesHost ? normalizeWorkerBaseUrl(defaultWorkerUrl) : '');

  const [workerUrlDraft, setWorkerUrlDraft] = useState<string>(initialWorkerUrl);
  const [activeWorkerUrl, setActiveWorkerUrl] = useState<string>(initialWorkerUrl);

  useEffect(() => {
    if (!isGitHubPagesHost) return;
    if (getSavedAiWorkerUrl() || activeWorkerUrl) return;
    const normalizedDefault = normalizeWorkerBaseUrl(defaultWorkerUrl);
    if (normalizedDefault) {
      setWorkerUrlDraft(normalizedDefault);
      setActiveWorkerUrl(normalizedDefault);
    }
  }, [isGitHubPagesHost, defaultWorkerUrl, activeWorkerUrl]);

  const [health, setHealth] = useState<AiHealthSnapshot | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState<string>('');
  const [isStaticPreview, setIsStaticPreview] = useState(false);

  const [selectedMode, setSelectedMode] = useState<ForceTierOption>('auto');
  const [testPrompt, setTestPrompt] = useState(DEFAULT_TEST_PROMPT);
  const [expectJson, setExpectJson] = useState(true);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<AiTestClientResult | null>(null);

  const [cacheStats, setCacheStats] = useState<AiCacheStats>(() => getAiCacheStats());

  const refreshCacheStats = useCallback(() => {
    setCacheStats(getAiCacheStats());
  }, []);

  const handleCheckHealth = useCallback(async (silent = false, overrideUrl?: string) => {
    setHealthLoading(true);
    setHealthError('');
    setIsStaticPreview(false);
    const targetUrl = overrideUrl !== undefined ? overrideUrl : activeWorkerUrl;
    try {
      const res = await fetchAiHealth(targetUrl);
      if (res.ok && res.data) {
        setHealth(res.data);
        if (!silent) {
          onNotify?.('Đã cập nhật trạng thái kết nối 3 tầng AI.', 'success');
        }
      } else {
        setHealth(null);
        setIsStaticPreview(Boolean(res.isStaticPreviewUnavailable));
        setHealthError(res.error || 'Không thể kiểm tra trạng thái hệ thống AI.');
        if (!silent) {
          onNotify?.(res.error || 'Không thể kiểm tra trạng thái 3 tầng AI.', 'error');
        }
      }
    } finally {
      setHealthLoading(false);
    }
  }, [activeWorkerUrl, onNotify]);

  useEffect(() => {
    void handleCheckHealth(true);
  }, [handleCheckHealth]);

  const handleSaveWorkerUrl = () => {
    const trimmed = workerUrlDraft.trim();
    if (!trimmed) {
      setSavedAiWorkerUrl('');
      setActiveWorkerUrl('');
      setWorkerUrlDraft('');
      onNotify?.('Đã chuyển về địa chỉ API cùng tên miền (/api/ai-*).', 'info');
      void handleCheckHealth(false, '');
      return;
    }
    const normalized = normalizeWorkerBaseUrl(trimmed);
    if (!normalized) {
      onNotify?.('URL Cloudflare Worker phải bắt đầu bằng https:// (VD: https://dnsn.ten-ban.workers.dev).', 'error');
      return;
    }
    setSavedAiWorkerUrl(normalized);
    setActiveWorkerUrl(normalized);
    setWorkerUrlDraft(normalized);
    onNotify?.(`Đã lưu địa chỉ Worker AI: ${normalized}`, 'success');
    void handleCheckHealth(false, normalized);
  };

  const handleRunTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await runAiAdminTest(selectedMode, testPrompt, expectJson, activeWorkerUrl);
      setTestResult(res);
      if (res.isStaticPreviewUnavailable) {
        setIsStaticPreview(true);
      }
      if (res.ok) {
        onNotify?.(
          `Chạy thử thành công qua ${res.providerUsed || res.model} (${res.latencyMs ?? 0}ms).`,
          'success'
        );
      } else {
        onNotify?.(res.error || 'Kiểm thử AI không thành công.', 'error');
      }
    } finally {
      setTesting(false);
    }
  };

  const handleChangeCacheTtl = (hours: number) => {
    setAiCacheTtlHours(hours);
    refreshCacheStats();
    onNotify?.(`Đã cập nhật thời gian lưu đệm kết quả AI thành ${hours} giờ.`, 'info');
  };

  const handleClearCache = () => {
    clearAiCache();
    refreshCacheStats();
    onNotify?.('Đã xóa toàn bộ bộ nhớ đệm AI cục bộ trên trình duyệt này.', 'success');
  };

  return (
    <div className="space-y-4">
      {/* Header Control Bar */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Shield className="w-4 h-4 text-amber-600 shrink-0" />
              <h2 className="text-sm font-semibold text-slate-900">
                Quản trị AI (3 Tầng tự động chuyển mạch)
              </h2>
              <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                Quyền Quản trị: {adminEmail || PRIMARY_ADMIN_EMAIL}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Thứ tự ưu tiên chuẩn: <strong>Tầng 1 (Cloudflare Workers AI — 0 VNĐ)</strong> →{' '}
              <strong>Tầng 2 (Groq API — 0 VNĐ siêu nhanh)</strong> →{' '}
              <strong>Tầng 3 (Google Gemini API — Dự phòng cuối)</strong>. Toàn bộ API Key chỉ lưu bảo mật trên
              Backend Worker/Cloudflare Secret, không bao giờ gửi xuống trình duyệt.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onOpenUserPermissions && (
              <button
                type="button"
                onClick={onOpenUserPermissions}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-md hover:bg-indigo-100 whitespace-nowrap"
              >
                <UserCheck className="w-3.5 h-3.5" />
                Phân quyền AI theo người dùng
              </button>
            )}
            <button
              type="button"
              disabled={healthLoading}
              onClick={() => void handleCheckHealth(false)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              {healthLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              Kiểm tra kết nối 3 tầng
            </button>
          </div>
        </div>

        {/* Cloudflare Worker URL connector (for GitHub Pages or custom Worker domain) */}
        <div className="px-5 py-3 bg-slate-50/70 border-b border-slate-200 flex flex-col md:flex-row md:items-center gap-2.5">
          <div className="text-[11px] font-medium text-slate-700 shrink-0">
            Endpoint Worker AI:
          </div>
          <input
            type="url"
            value={workerUrlDraft}
            onChange={(e) => setWorkerUrlDraft(e.target.value)}
            placeholder="Để trống nếu chạy cùng miền, hoặc dán https://dnsn.ten-ban.workers.dev (khi dùng GitHub Pages)"
            className="flex-1 text-xs font-mono bg-white border border-slate-300 rounded-md px-3 py-1.5 text-slate-800"
          />
          <div className="flex items-center gap-1.5 shrink-0">
            {defaultWorkerUrl && normalizeWorkerBaseUrl(defaultWorkerUrl) && workerUrlDraft !== normalizeWorkerBaseUrl(defaultWorkerUrl) && (
              <button
                type="button"
                onClick={() => setWorkerUrlDraft(normalizeWorkerBaseUrl(defaultWorkerUrl))}
                className="px-2.5 py-1.5 text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 whitespace-nowrap"
              >
                Lấy URL Proxy Thuế
              </button>
            )}
            <button
              type="button"
              onClick={handleSaveWorkerUrl}
              className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-100 whitespace-nowrap"
            >
              Áp dụng &amp; Kiểm tra
            </button>
          </div>
        </div>

        {/* Status Banner when static preview or error */}
        {healthError && (
          <div
            className={`mx-5 mt-4 p-3.5 rounded-lg border text-xs flex items-start gap-2.5 ${
              isStaticPreview
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-semibold">
                {isStaticPreview
                  ? 'Đang ở chế độ Preview tĩnh (Chưa kết nối Cloudflare Worker)'
                  : 'Không thể lấy trạng thái từ máy chủ AI'}
              </div>
              <p className="leading-relaxed">{healthError}</p>
            </div>
          </div>
        )}

        {/* 3 Tier Status Cards */}
        <div className="p-5 grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Tier 1: Cloudflare Workers AI */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-4 flex flex-col justify-between gap-3">
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-md bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
                    <Cpu className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-blue-700">
                      Tầng 1 · Ưu tiên số 1
                    </div>
                    <h3 className="text-xs font-bold text-slate-900">Cloudflare Workers AI</h3>
                  </div>
                </div>
                {health ? (
                  health.tiers.workersAI.available ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Sẵn sàng
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Chưa gắn Binding
                    </span>
                  )
                ) : (
                  <span className="text-[11px] text-slate-400">Chưa kiểm tra</span>
                )}
              </div>

              <div className="text-[11px] text-slate-600">
                <strong>0 VNĐ • Không cần API Key</strong> — Chạy trực tiếp trên Cloudflare Edge qua{' '}
                <code className="text-[10px] bg-white px-1 py-0.5 rounded border border-slate-200">env.AI.run</code>.
              </div>

              <div className="pt-2 border-t border-slate-200/80 space-y-1.5 text-[11px]">
                <div className="font-medium text-slate-700">Chuỗi model Text/JSON:</div>
                <ul className="space-y-0.5 text-slate-600 font-mono text-[10px]">
                  {(
                    health?.tiers.workersAI.textModels || [
                      '@cf/google/gemma-4-26b-a4b-it',
                      '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
                    ]
                  ).map((m, idx) => (
                    <li key={m} className="truncate" title={m}>
                      {idx + 1}. {m}
                    </li>
                  ))}
                </ul>
                <div className="font-medium text-slate-700 pt-1">Chuỗi model Vision/OCR:</div>
                <ul className="space-y-0.5 text-slate-600 font-mono text-[10px]">
                  {(
                    health?.tiers.workersAI.visionModels || [
                      '@cf/google/gemma-4-26b-a4b-it',
                      '@cf/meta/llama-4-scout-17b-16e-instruct',
                      '@cf/meta/llama-3.2-11b-vision-instruct',
                    ]
                  ).map((m, idx) => (
                    <li key={m} className="truncate" title={m}>
                      {idx + 1}. {m}
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {health && !health.tiers.workersAI.available && (
              <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
                Binding <code className="font-mono">env.AI</code> chỉ kích hoạt khi chạy trên Cloudflare Workers. Ở
                môi trường này, hệ thống sẽ tự động chuyển xuống Tầng 2/Tầng 3.
              </div>
            )}
          </div>

          {/* Tier 2: Groq API */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-4 flex flex-col justify-between gap-3">
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-md bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                    <Zap className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                      Tầng 2 · Dự phòng 1
                    </div>
                    <h3 className="text-xs font-bold text-slate-900">Groq API</h3>
                  </div>
                </div>
                {health ? (
                  health.tiers.groq.configured ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {health.tiers.groq.keyCount} key
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500">
                      <XCircle className="w-3.5 h-3.5" />
                      Chưa cấu hình
                    </span>
                  )
                ) : (
                  <span className="text-[11px] text-slate-400">Chưa kiểm tra</span>
                )}
              </div>

              <div className="text-[11px] text-slate-600">
                <strong>0 VNĐ • Tốc độ siêu nhanh</strong> — Tự động xoay vòng nhiều key từ{' '}
                <code className="text-[10px] bg-white px-1 py-0.5 rounded border border-slate-200">GROQ_API_KEYS</code>{' '}
                / <code className="text-[10px] bg-white px-1 py-0.5 rounded border border-slate-200">GROQ_API_KEY</code>{' '}
                khi gặp 429/5xx.
              </div>

              <div className="pt-2 border-t border-slate-200/80 space-y-1.5 text-[11px]">
                <div className="font-medium text-slate-700">Chuỗi model Text/JSON:</div>
                <ul className="space-y-0.5 text-slate-600 font-mono text-[10px]">
                  {(health?.tiers.groq.textModels || ['openai/gpt-oss-20b', 'qwen/qwen3.8-27b']).map((m, idx) => (
                    <li key={m} className="truncate" title={m}>
                      {idx + 1}. {m}
                    </li>
                  ))}
                </ul>
                <div className="font-medium text-slate-700 pt-1">Chuỗi model Vision/OCR:</div>
                <ul className="space-y-0.5 text-slate-600 font-mono text-[10px]">
                  {(health?.tiers.groq.visionModels || ['qwen/qwen3.8-27b']).map((m, idx) => (
                    <li key={m} className="truncate" title={m}>
                      {idx + 1}. {m}
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {health && !health.tiers.groq.configured && (
              <div className="text-[11px] text-slate-600 bg-white border border-slate-200 rounded px-2.5 py-1.5">
                Thêm <code className="font-mono">GROQ_API_KEY</code> vào Cloudflare Worker Secrets để kích hoạt lớp dự
                phòng siêu nhanh miễn phí.
              </div>
            )}
          </div>

          {/* Tier 3: Google Gemini API */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-4 flex flex-col justify-between gap-3">
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-md bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-indigo-700">
                      Tầng 3 · Dự phòng cuối
                    </div>
                    <h3 className="text-xs font-bold text-slate-900">Google Gemini API</h3>
                  </div>
                </div>
                {health ? (
                  health.tiers.gemini.configured ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {health.tiers.gemini.keyCount} key
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500">
                      <XCircle className="w-3.5 h-3.5" />
                      Chưa cấu hình
                    </span>
                  )
                ) : (
                  <span className="text-[11px] text-slate-400">Chưa kiểm tra</span>
                )}
              </div>

              <div className="text-[11px] text-slate-600">
                <strong>Tương thích ngược</strong> — Hỗ trợ cả văn bản &amp; ảnh Base64 (<code className="text-[10px]">inlineData</code>), tự xoay vòng nhiều key{' '}
                <code className="text-[10px] bg-white px-1 py-0.5 rounded border border-slate-200">GEMINI_API_KEYS</code>{' '}
                khi chạm 429/503.
              </div>

              <div className="pt-2 border-t border-slate-200/80 space-y-1.5 text-[11px]">
                <div className="font-medium text-slate-700">Chuỗi model mặc định:</div>
                <ul className="space-y-0.5 text-slate-600 font-mono text-[10px]">
                  {(health?.tiers.gemini.models || ['gemini-2.5-flash', 'gemini-2.5-flash-lite']).map((m, idx) => (
                    <li key={m} className="truncate" title={m}>
                      {idx + 1}. {m}
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {health && (
              <div className="text-[11px] text-slate-500 flex items-center justify-between pt-1">
                <span>
                  Chế độ <code className="font-mono">AI_ADMIN_ONLY</code>:{' '}
                  <strong className="text-slate-700">{health.aiAdminOnly ? 'Bật (Chỉ Admin)' : 'Tắt (Tự động)'}</strong>
                </span>
                <span className="num text-[10px]">
                  {new Date(health.timestamp).toLocaleTimeString('vi-VN')}
                </span>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Admin Live Testing & Force-Tier Console */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Activity className="w-4 h-4 text-indigo-600" />
              Kiểm thử trực tiếp &amp; Ép chọn tầng AI (Chỉ dành cho Quản trị viên)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Chạy thử prompt thực tế qua <code className="font-mono text-[11px]">POST /api/ai-test</code> để kiểm tra
              độ trễ (ms), header <code className="font-mono text-[11px]">X-AI-Provider</code> và nhật ký chuyển mạch
              dự phòng.
            </p>
          </div>
        </div>

        <div className="p-5 space-y-4">
          {/* Mode selector */}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-2">Chọn chế độ kiểm thử tầng AI</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {TIER_MODE_OPTIONS.map((opt) => {
                const active = selectedMode === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setSelectedMode(opt.value)}
                    className={`text-left p-3 rounded-md border transition-colors ${
                      active
                        ? 'border-indigo-600 bg-indigo-50/60 ring-1 ring-indigo-600'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className={`text-xs font-semibold ${active ? 'text-indigo-900' : 'text-slate-900'}`}>
                      {opt.label}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{opt.sublabel}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Prompt input */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-medium text-slate-700">Nội dung kiểm thử (Prompt)</label>
              <div className="flex items-center gap-3">
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={expectJson}
                    onChange={(e) => setExpectJson(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  Kiểm tra lọc JSON chuẩn (<code className="font-mono text-[10px]">extractCleanJson</code>)
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setTestPrompt(DEFAULT_TEST_PROMPT);
                    setExpectJson(true);
                  }}
                  className="text-[11px] text-blue-700 hover:underline"
                >
                  Dùng mẫu mặc định
                </button>
              </div>
            </div>
            <textarea
              rows={2}
              value={testPrompt}
              onChange={(e) => setTestPrompt(e.target.value)}
              className="w-full text-xs border border-slate-300 rounded-md px-3 py-2 bg-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
              placeholder="Nhập câu lệnh kiểm thử AI..."
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
              <Server className="w-3.5 h-3.5 text-slate-400" />
              Mọi request ngoài (Groq/Gemini) đều áp dụng AbortController timeout 12.000ms.
            </div>
            <button
              type="button"
              disabled={testing || !testPrompt.trim()}
              onClick={() => void handleRunTest()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-md hover:bg-indigo-700 disabled:opacity-50"
            >
              {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              {testing ? 'Đang gọi AI...' : 'Chạy thử AI ngay'}
            </button>
          </div>

          {/* Test Result Output */}
          {testResult && (
            <div
              className={`rounded-lg border p-4 space-y-3 ${
                testResult.ok ? 'border-emerald-200 bg-emerald-50/40' : 'border-red-200 bg-red-50/40'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {testResult.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <XCircle className="w-4 h-4 text-red-600 shrink-0" />
                  )}
                  <span className={`text-xs font-bold ${testResult.ok ? 'text-emerald-900' : 'text-red-900'}`}>
                    {testResult.ok ? 'Phản hồi AI thành công' : 'Kiểm thử thất bại'}
                  </span>
                  {testResult.providerUsed && (
                    <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-white border border-emerald-200 text-emerald-800">
                      X-AI-Provider: {testResult.providerUsed}
                    </span>
                  )}
                </div>
                {typeof testResult.latencyMs === 'number' && (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 num">
                    <Clock className="w-3.5 h-3.5 text-slate-400" />
                    {testResult.latencyMs} ms
                  </span>
                )}
              </div>

              {testResult.ok ? (
                <div className="space-y-1.5">
                  <div className="text-[11px] text-slate-600">
                    Động cơ xử lý thực tế: <strong>{formatTierLabel(testResult.tier)}</strong> · Model:{' '}
                    <code className="font-mono text-slate-800">{testResult.model}</code>
                  </div>
                  <pre className="text-xs font-mono bg-white border border-slate-200 rounded-md p-3 overflow-x-auto text-slate-800 whitespace-pre-wrap break-words">
                    {testResult.output}
                  </pre>
                </div>
              ) : (
                <p className="text-xs text-red-800 leading-relaxed">{testResult.error}</p>
              )}

              {/* Fallback Attempts Log */}
              {Array.isArray(testResult.attempts) && testResult.attempts.length > 0 && (
                <div className="pt-2 border-t border-slate-200/80 space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-700">
                    Nhật ký chuyển mạch dự phòng ({testResult.attempts.length} lượt thử — đã ẩn hoàn toàn API Key):
                  </div>
                  <div className="overflow-x-auto bg-white border border-slate-200 rounded-md">
                    <table className="w-full text-[11px]">
                      <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                        <tr>
                          <th className="text-left px-2.5 py-1.5 font-semibold">#</th>
                          <th className="text-left px-2.5 py-1.5 font-semibold">Tầng</th>
                          <th className="text-left px-2.5 py-1.5 font-semibold">Model</th>
                          <th className="text-center px-2.5 py-1.5 font-semibold">Trạng thái</th>
                          <th className="text-right px-2.5 py-1.5 font-semibold">Độ trễ</th>
                          <th className="text-left px-2.5 py-1.5 font-semibold">Chi tiết</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {testResult.attempts.map((a, idx) => (
                          <tr key={`${a.tier}-${a.model}-${idx}`}>
                            <td className="px-2.5 py-1.5 num text-slate-500">{idx + 1}</td>
                            <td className="px-2.5 py-1.5 font-medium text-slate-800">{a.tier}</td>
                            <td className="px-2.5 py-1.5 font-mono text-[10px] text-slate-700">
                              {a.model}
                              {a.keyIndex ? ` (key #${a.keyIndex})` : ''}
                            </td>
                            <td className="px-2.5 py-1.5 text-center">
                              {a.ok ? (
                                <span className="font-semibold text-emerald-700">OK</span>
                              ) : (
                                <span className="font-semibold text-amber-700">
                                  {a.status ? `HTTP ${a.status}` : 'Bỏ qua'}
                                </span>
                              )}
                            </td>
                            <td className="px-2.5 py-1.5 text-right num text-slate-600">{a.latencyMs}ms</td>
                            <td className="px-2.5 py-1.5 text-slate-600 max-w-[340px] truncate" title={a.error || 'Thành công'}>
                              {a.ok ? 'Thành công' : a.error || '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Client-side Hash Cache Management (Free Neurons Saver) */}
      <section className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
            <Database className="w-4 h-4 text-slate-500" />
            Bộ nhớ đệm AI cục bộ theo Hash đầu vào (Tiết kiệm 10.000 Neurons miễn phí/ngày)
          </div>
          <p className="text-[11px] text-slate-500">
            Đang lưu <strong className="num text-slate-800">{cacheStats.count}</strong> kết quả (
            <span className="num">{formatFileSize(cacheStats.estimatedBytes)}</span>) trong{' '}
            <code className="font-mono">localStorage</code>. Các yêu cầu trùng lặp sẽ trả kết quả tức thì không tốn
            Neurons.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            value={cacheStats.ttlHours}
            onChange={(e) => handleChangeCacheTtl(Number(e.target.value))}
            className="text-xs border border-slate-300 rounded-md px-2.5 py-1.5 bg-white text-slate-700"
            aria-label="Thời gian lưu bộ nhớ đệm AI"
          >
            <option value={24}>Lưu đệm 24 giờ (1 ngày)</option>
            <option value={72}>Lưu đệm 72 giờ (3 ngày)</option>
            <option value={168}>Lưu đệm 168 giờ (7 ngày)</option>
          </select>
          <button
            type="button"
            disabled={cacheStats.count === 0}
            onClick={handleClearCache}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40"
          >
            <Trash2 className="w-3.5 h-3.5 text-slate-500" />
            Xóa bộ đệm ({cacheStats.count})
          </button>
        </div>
      </section>
    </div>
  );
};
