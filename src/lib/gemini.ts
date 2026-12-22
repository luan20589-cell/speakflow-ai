import type {
  CefrLevel,
  ConversationTurn,
  HiddenNote,
  IdeaHintItem,
  QuickTranslateItem,
  ReportData,
  Scenario,
} from '../types';
import {
  buildModelFallbackQueue,
  extractCompletedJsonStringField,
  extractJsonObject,
  filterAndCategorizeModels,
  isPermanentModelUnavailable,
  normalizeModelName,
  parseRetryDelayMs,
  pickPreferredModel,
  rankModelsByPriority,
  CHAT_MODEL_PRIORITY,
  LITE_MODEL_PRIORITY,
  REPORT_MODEL_PRIORITY,
  TTS_MODEL_PRIORITY,
  type CategorizedModels,
  type ModelRoleKind,
  type RawGeminiModel,
} from './models';

export interface RequestTuning {
  timeoutMs?: number;
  retry503?: number;
}

interface CooldownEntry {
  until: number;
  permanent: boolean;
  status: number;
}

// In-memory smart circuit breaker & latency tracker so rate-limited or broken models
// are skipped in 0ms on subsequent turns instead of wasting time re-hitting them.
const modelCooldownMap = new Map<string, CooldownEntry>();
const modelEmaLatencyMap = new Map<string, number>();

export function clearModelHealthCache(): void {
  modelCooldownMap.clear();
  modelEmaLatencyMap.clear();
}

export function getModelCooldownEntry(model: string): CooldownEntry | null {
  const key = normalizeModelName(model).toLowerCase();
  const entry = modelCooldownMap.get(key);
  if (!entry) return null;
  if (!entry.permanent && Date.now() >= entry.until) {
    modelCooldownMap.delete(key);
    return null;
  }
  return entry;
}

export function recordModelSuccess(model: string, latencyMs: number): void {
  const key = normalizeModelName(model).toLowerCase();
  modelCooldownMap.delete(key);
  const prev = modelEmaLatencyMap.get(key);
  modelEmaLatencyMap.set(key, prev ? Math.round(prev * 0.6 + latencyMs * 0.4) : latencyMs);
}

export function recordModelFailure(
  model: string,
  status: number,
  rawDetail = ''
): { permanent: boolean; cooldownMs: number } {
  const key = normalizeModelName(model).toLowerCase();
  const permanent = isPermanentModelUnavailable(status, rawDetail);
  if (permanent) {
    const cooldownMs = 24 * 60 * 60 * 1000;
    modelCooldownMap.set(key, { until: Date.now() + cooldownMs, permanent: true, status });
    return { permanent: true, cooldownMs };
  }
  if (status === 429) {
    const cooldownMs = parseRetryDelayMs(rawDetail) ?? 65_000;
    modelCooldownMap.set(key, { until: Date.now() + cooldownMs, permanent: false, status });
    return { permanent: false, cooldownMs };
  }
  if (status === 503 || status === 500 || status === 408) {
    const cooldownMs = 45_000;
    modelCooldownMap.set(key, { until: Date.now() + cooldownMs, permanent: false, status });
    return { permanent: false, cooldownMs };
  }
  return { permanent: false, cooldownMs: 0 };
}
import { decodeGeminiAudioToBlob } from './audio';

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

export class GeminiApiError extends Error {
  status: number;
  userMessageVi: string;
  isRateLimit: boolean;
  isQuotaOrBilling: boolean;
  isRetryableWithFallback: boolean;
  rawDetail: string;

  constructor(status: number, userMessageVi: string, rawDetail = '') {
    super(userMessageVi);
    this.name = 'GeminiApiError';
    this.status = status;
    this.userMessageVi = userMessageVi;
    this.isRateLimit = status === 429;
    this.isQuotaOrBilling = status === 429 || status === 403;
    this.isRetryableWithFallback =
      status === 429 ||
      status === 403 ||
      status === 503 ||
      status === 500 ||
      status === 404 ||
      status === 408;
    this.rawDetail = rawDetail;
  }
}

export function formatGeminiErrorVi(status: number, rawBody: string): string {
  const lower = rawBody.toLowerCase();
  if (status === 0) {
    return 'Không thể kết nối mạng tới Google Gemini. Hãy kiểm tra kết nối Internet và thử lại.';
  }
  if (status === 408) {
    return 'Model phản hồi quá lâu (hết thời gian chờ). Bạn có thể chuyển sang model dự phòng nhanh hơn và thử lại.';
  }
  if (status === 401 || lower.includes('api_key_invalid') || lower.includes('api key not valid')) {
    return 'API Key không hợp lệ hoặc đã bị thu hồi. Hãy kiểm tra lại khóa trong mục Cài đặt.';
  }
  if (status === 429) {
    if (lower.includes('limit: 0') || lower.includes('limit": 0')) {
      return 'Model này có hạn mức miễn phí bằng 0 (HTTP 429 limit: 0) trên Project của bạn. Hãy chuyển sang model Flash khác hoặc dùng nút dự phòng.';
    }
    return 'Đã chạm giới hạn lượt gọi miễn phí của model này (HTTP 429). Bạn có thể chuyển sang model dự phòng hoặc đợi một lát rồi thử lại.';
  }
  if (status === 403) {
    if (lower.includes('billing') || lower.includes('permission')) {
      return 'Model hoặc API này yêu cầu bật thanh toán (Billing) hoặc chưa được cấp quyền trên Project (HTTP 403). Hãy chọn model thuộc gói Free Tier.';
    }
    return 'API Key không có quyền truy cập model này (HTTP 403). Hãy kiểm tra lại quyền tại Google AI Studio.';
  }
  if (status === 404) {
    return 'Không tìm thấy hoặc model này đã ngừng hỗ trợ trên API Key của bạn (HTTP 404). Hãy chuyển sang model dự phòng hoặc bấm "Kiểm tra kết nối & Tải Model".';
  }
  if (status === 503) {
    return 'Model này đang quá tải tạm thời trên máy chủ Google (HTTP 503). Hãy bấm chuyển sang model dự phòng hoặc thử lại sau vài giây.';
  }
  if (status === 500) {
    return 'Máy chủ Google Gemini gặp lỗi nội bộ với model này (HTTP 500). Hãy chuyển sang model dự phòng và thử lại.';
  }
  if (status === 400) {
    return 'Yêu cầu gửi lên Gemini chưa hợp lệ (HTTP 400). Hãy thử ghi âm rõ hơn hoặc đổi sang model khác.';
  }
  return `Lỗi từ Google Gemini API (HTTP ${status}). Vui lòng thử lại sau giây lát.`;
}

/**
 * Fetches ALL models from Gemini v1beta by following `nextPageToken`,
 * filters to `generateContent`, excludes unsupported model families, and separates TTS models.
 */
export async function fetchAvailableModels(apiKey: string): Promise<CategorizedModels> {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    throw new GeminiApiError(400, 'Vui lòng nhập Gemini API Key trước khi kiểm tra kết nối.');
  }

  const allRaw: RawGeminiModel[] = [];
  let pageToken = '';
  let guard = 0;

  while (guard < 20) {
    guard++;
    const params = new URLSearchParams({
      key: trimmedKey,
      pageSize: '100',
    });
    if (pageToken) {
      params.set('pageToken', pageToken);
    }

    let res: Response;
    try {
      res = await fetch(`${GEMINI_BASE_URL}/models?${params.toString()}`);
    } catch {
      throw new GeminiApiError(0, formatGeminiErrorVi(0, ''));
    }

    const text = await res.text();
    if (!res.ok) {
      throw new GeminiApiError(res.status, formatGeminiErrorVi(res.status, text), text);
    }

    const data = JSON.parse(text) as {
      models?: RawGeminiModel[];
      nextPageToken?: string;
    };

    if (Array.isArray(data.models)) {
      allRaw.push(...data.models);
    }
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }

  return filterAndCategorizeModels(allRaw);
}

interface GenerateContentPayload {
  systemInstruction?: { parts: Array<{ text: string }> };
  contents: Array<{
    role?: 'user' | 'model';
    parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }>;
  }>;
  generationConfig?: Record<string, unknown>;
}

interface GenerateContentResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
        inlineData?: { mimeType?: string; data?: string };
      }>;
    };
    finishReason?: string;
  }>;
}

function buildFastThinkingConfig(modelName: string): Record<string, unknown> {
  const lower = normalizeModelName(modelName).toLowerCase();
  // Gemini 2.5 models use thinkingBudget: 0; Gemini 3+ / latest models use thinkingLevel: "MINIMAL"
  if (lower.includes('2.5')) {
    return { thinkingBudget: 0 };
  }
  return { thinkingLevel: 'MINIMAL' };
}

async function callGenerateContent(
  apiKey: string,
  modelName: string,
  payload: GenerateContentPayload,
  options: { reduceThinking?: boolean; timeoutMs?: number; retry503?: number } = {}
): Promise<GenerateContentResponse> {
  const key = apiKey.trim();
  if (!key) {
    throw new GeminiApiError(401, 'Bạn chưa nhập Gemini API Key. Hãy mở mục Cài đặt để dán API Key miễn phí.');
  }

  const cleanModel = normalizeModelName(modelName);
  if (!cleanModel) {
    throw new GeminiApiError(400, 'Chưa chọn model Gemini. Hãy kiểm tra lại trong mục Cài đặt.');
  }

  const timeoutMs = options.timeoutMs ?? 35000;
  const max503Retries = options.retry503 ?? 1;

  const doFetch = async (
    includeThinkingZero: boolean,
    retry503Left: number
  ): Promise<GenerateContentResponse> => {
    const body: GenerateContentPayload = {
      ...payload,
      generationConfig: {
        ...(payload.generationConfig ?? {}),
        ...(includeThinkingZero ? { thinkingConfig: buildFastThinkingConfig(cleanModel) } : {}),
      },
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let res: Response;
    try {
      res = await fetch(
        `${GEMINI_BASE_URL}/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(key)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: controller.signal,
        }
      );
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof Error && err.name === 'AbortError') {
        throw new GeminiApiError(408, formatGeminiErrorVi(408, ''));
      }
      throw new GeminiApiError(0, formatGeminiErrorVi(0, ''));
    }
    clearTimeout(timer);

    const rawText = await res.text();
    if (!res.ok) {
      // Some models reject thinkingConfig with a generic HTTP 400 INVALID_ARGUMENT;
      // unconditionally retry immediately without thinkingConfig so the flow never breaks.
      if (includeThinkingZero && res.status === 400) {
        return doFetch(false, retry503Left);
      }
      // Quick retry on transient HTTP 503 high-demand spikes
      if (res.status === 503 && retry503Left > 0) {
        await new Promise((r) => setTimeout(r, 900));
        return doFetch(includeThinkingZero, retry503Left - 1);
      }
      throw new GeminiApiError(res.status, formatGeminiErrorVi(res.status, rawText), rawText);
    }

    return JSON.parse(rawText) as GenerateContentResponse;
  };

  return doFetch(Boolean(options.reduceThinking), max503Retries);
}

/**
 * Streams text chunks from Gemini SSE (`streamGenerateContent?alt=sse`), invoking `onTextAccumulated`
 * on each delta so the UI can speak `ai_reply` before the trailing JSON metadata finishes.
 */
async function callStreamGenerateContent(
  apiKey: string,
  modelName: string,
  payload: GenerateContentPayload,
  onTextAccumulated: (fullText: string) => void,
  options: { reduceThinking?: boolean; timeoutMs?: number; retry503?: number } = {}
): Promise<string> {
  const key = apiKey.trim();
  if (!key) {
    throw new GeminiApiError(401, 'Bạn chưa nhập Gemini API Key. Hãy mở mục Cài đặt để dán API Key miễn phí.');
  }
  const cleanModel = normalizeModelName(modelName);
  if (!cleanModel) {
    throw new GeminiApiError(400, 'Chưa chọn model Gemini. Hãy kiểm tra lại trong mục Cài đặt.');
  }

  const timeoutMs = options.timeoutMs ?? 20000;
  const max503Retries = options.retry503 ?? 0;

  const doStream = async (includeThinkingFast: boolean, retry503Left: number): Promise<string> => {
    const body: GenerateContentPayload = {
      ...payload,
      generationConfig: {
        ...(payload.generationConfig ?? {}),
        ...(includeThinkingFast ? { thinkingConfig: buildFastThinkingConfig(cleanModel) } : {}),
      },
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let res: Response;
    try {
      res = await fetch(
        `${GEMINI_BASE_URL}/models/${encodeURIComponent(cleanModel)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(key)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: controller.signal,
        }
      );
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof Error && err.name === 'AbortError') {
        throw new GeminiApiError(408, formatGeminiErrorVi(408, ''));
      }
      throw new GeminiApiError(0, formatGeminiErrorVi(0, ''));
    }

    if (!res.ok) {
      clearTimeout(timer);
      const rawText = await res.text();
      if (includeThinkingFast && res.status === 400) {
        return doStream(false, retry503Left);
      }
      if (res.status === 503 && retry503Left > 0) {
        await new Promise((r) => setTimeout(r, 900));
        return doStream(includeThinkingFast, retry503Left - 1);
      }
      throw new GeminiApiError(res.status, formatGeminiErrorVi(res.status, rawText), rawText);
    }

    if (!res.body) {
      clearTimeout(timer);
      throw new GeminiApiError(500, 'Trình duyệt không hỗ trợ đọc luồng phản hồi.');
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let sseBuf = '';
    let accumulated = '';

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        sseBuf += decoder.decode(value, { stream: true });
        const lines = sseBuf.split('\n');
        sseBuf = lines.pop() ?? '';

        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const jsonStr = line.slice(5).trim();
          if (!jsonStr || jsonStr === '[DONE]') continue;
          try {
            const chunk = JSON.parse(jsonStr) as GenerateContentResponse;
            const partText = (chunk.candidates?.[0]?.content?.parts ?? [])
              .map((p) => p.text ?? '')
              .join('');
            if (partText) {
              accumulated += partText;
              onTextAccumulated(accumulated);
            }
          } catch {
            // Skip malformed SSE keepalive frame
          }
        }
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new GeminiApiError(408, formatGeminiErrorVi(408, ''));
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }

    if (!accumulated.trim()) {
      throw new GeminiApiError(500, 'AI không trả về nội dung văn bản. Vui lòng thử lại.');
    }
    return accumulated;
  };

  return doStream(Boolean(options.reduceThinking), max503Retries);
}

function getTextFromResponse(resp: GenerateContentResponse): string {
  const parts = resp.candidates?.[0]?.content?.parts ?? [];
  const combined = parts
    .map((p) => p.text ?? '')
    .join('')
    .trim();
  if (!combined) {
    throw new GeminiApiError(500, 'AI không trả về nội dung văn bản. Vui lòng thử lại.');
  }
  return combined;
}

export async function testModelConnection(
  apiKey: string,
  modelName: string,
  options: { timeoutMs?: number; retry503?: number } = {}
): Promise<{ ok: true; latencyMs: number; sample: string }> {
  const start = performance.now();
  const resp = await callGenerateContent(
    apiKey,
    modelName,
    {
      contents: [{ role: 'user', parts: [{ text: 'Hi' }] }],
      generationConfig: { maxOutputTokens: 16 },
    },
    {
      timeoutMs: options.timeoutMs ?? 12000,
      retry503: options.retry503 ?? 0,
    }
  );
  const latencyMs = Math.round(performance.now() - start);
  const sample = getTextFromResponse(resp).slice(0, 60);
  return { ok: true, latencyMs, sample };
}

export interface RemovedModelInfo {
  name: string;
  status: number;
  reason: string;
}

export interface VerifiedModelsResult extends CategorizedModels {
  checkedChatCount: number;
  checkedTtsCount: number;
  removedChatModels: RemovedModelInfo[];
  removedTtsModels: RemovedModelInfo[];
  latencies: Record<string, number>;
}

/**
 * Fetches all candidate Gemini models AND live-probes each model against the user's API key
 * so permanently unavailable / quota-0 / broken models are eliminated and working models are prioritized.
 */
export async function fetchAndVerifyAvailableModels(
  apiKey: string,
  onProgress?: (checked: number, total: number) => void
): Promise<VerifiedModelsResult> {
  clearModelHealthCache();
  const discovered = await fetchAvailableModels(apiKey);
  const total = discovered.chatModels.length + discovered.ttsModels.length;
  let checked = 0;

  const workingChat: string[] = [];
  const removedChatModels: RemovedModelInfo[] = [];
  const workingTts: string[] = [];
  const removedTtsModels: RemovedModelInfo[] = [];
  const latencies: Record<string, number> = {};

  // Probe chat models in fast parallel batches of 8 (7.5s cap so total scan finishes in ~4-8s)
  const chatBatchSize = 8;
  for (let i = 0; i < discovered.chatModels.length; i += chatBatchSize) {
    const batch = discovered.chatModels.slice(i, i + chatBatchSize);
    await Promise.all(
      batch.map(async (model) => {
        try {
          const res = await testModelConnection(apiKey, model, {
            timeoutMs: 10000,
            retry503: 0,
          });
          workingChat.push(model);
          latencies[model] = res.latencyMs;
          recordModelSuccess(model, res.latencyMs);
        } catch (err) {
          const status = err instanceof GeminiApiError ? err.status : 0;
          const raw = err instanceof GeminiApiError ? err.rawDetail : '';
          recordModelFailure(model, status, raw);
          const reason =
            status === 404
              ? '404 Đã ngừng hỗ trợ'
              : status === 429
                ? isPermanentModelUnavailable(status, raw)
                  ? '429 Hạn mức bằng 0 (limit: 0)'
                  : '429 Đang chạm giới hạn lượt'
                : status === 403
                  ? '403 Chưa mở quyền'
                  : status === 503
                    ? '503 Đang quá tải'
                    : status === 500
                      ? '500 Lỗi máy chủ'
                      : status === 408
                        ? 'Phản hồi quá chậm (>7.5s)'
                        : `HTTP ${status}`;
          removedChatModels.push({ name: model, status, reason });
        } finally {
          checked++;
          onProgress?.(checked, total);
        }
      })
    );
  }

  // Probe TTS models in parallel (all 4-5 at once with 9s timeout)
  await Promise.all(
    discovered.ttsModels.map(async (model) => {
      const start = performance.now();
      try {
        await callGenerateContent(
          apiKey,
          model,
          {
            contents: [{ role: 'user', parts: [{ text: 'Hi' }] }],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: 'Zephyr' },
                },
              },
            },
          },
          { timeoutMs: 9000, retry503: 0 }
        );
        const ms = Math.round(performance.now() - start);
        workingTts.push(model);
        latencies[model] = ms;
        recordModelSuccess(model, ms);
      } catch (err) {
        const status = err instanceof GeminiApiError ? err.status : 0;
        const raw = err instanceof GeminiApiError ? err.rawDetail : '';
        recordModelFailure(model, status, raw);
        const reason =
          status === 429
            ? isPermanentModelUnavailable(status, raw)
              ? '429 Hạn mức bằng 0 (limit: 0)'
              : '429 Hết lượt tạm thời'
            : status === 404
              ? '404 Đã ngừng hỗ trợ'
              : status === 403
                ? '403 Chưa mở quyền'
                : status === 408
                  ? 'Phản hồi quá chậm (>9s)'
                  : `HTTP ${status}`;
        removedTtsModels.push({ name: model, status, reason });
      } finally {
        checked++;
        onProgress?.(checked, total);
      }
    })
  );

  // Rank verified working models: stable non-preview models first (higher Free Tier RPM),
  // then fastest measured latency within each tier.
  const sortByReliabilityAndSpeed = (list: string[], kind: ModelRoleKind) => {
    const priorityOrdered = rankModelsByPriority(list, kind, latencies);
    return [...priorityOrdered].sort((a, b) => {
      const aPreview = a.toLowerCase().includes('preview') ? 1 : 0;
      const bPreview = b.toLowerCase().includes('preview') ? 1 : 0;
      if (kind !== 'tts' && aPreview !== bPreview) return aPreview - bPreview;
      const la = latencies[a] ?? 99999;
      const lb = latencies[b] ?? 99999;
      const bucketA = la < 2500 ? 0 : la < 5000 ? 1 : 2;
      const bucketB = lb < 2500 ? 0 : lb < 5000 ? 1 : 2;
      if (bucketA !== bucketB) return bucketA - bucketB;
      return la - lb;
    });
  };

  // Prioritize working models; only keep temporarily-503/408 models as emergency fallback if literally 0 returned 200
  const finalChat =
    workingChat.length > 0
      ? sortByReliabilityAndSpeed(workingChat, 'chat')
      : rankModelsByPriority(
          removedChatModels
            .filter((r) => r.status === 503 || r.status === 408)
            .map((r) => r.name),
          'chat'
        );

  const finalTts =
    workingTts.length > 0
      ? sortByReliabilityAndSpeed(workingTts, 'tts')
      : rankModelsByPriority(
          removedTtsModels
            .filter((r) => r.status === 503 || r.status === 408)
            .map((r) => r.name),
          'tts'
        );

  const recommendedChat = finalChat[0] ?? '';
  // Split Lite onto a DIFFERENT verified model when >= 2 models are available so Rescue calls
  // do NOT eat into the Chat model's free-tier RPM bucket!
  const recommendedLite =
    finalChat.find((m) => m !== recommendedChat) ??
    pickPreferredModel(finalChat, [...LITE_MODEL_PRIORITY, ...CHAT_MODEL_PRIORITY], recommendedChat);
  const recommendedReport = pickPreferredModel(
    finalChat,
    [...REPORT_MODEL_PRIORITY, ...CHAT_MODEL_PRIORITY, ...LITE_MODEL_PRIORITY],
    recommendedChat
  );
  const recommendedTts = finalTts[0] ?? pickPreferredModel(finalTts, TTS_MODEL_PRIORITY, '');

  return {
    chatModels: finalChat,
    ttsModels: finalTts,
    recommendedChat,
    recommendedLite,
    recommendedReport,
    recommendedTts,
    checkedChatCount: discovered.chatModels.length,
    checkedTtsCount: discovered.ttsModels.length,
    removedChatModels,
    removedTtsModels,
    latencies,
  };
}

export interface AutoFailoverResult<T> {
  result: T;
  usedModel: string;
  switched: boolean;
  previousModel?: string;
}

/**
 * Executes an AI call with smart circuit-breaker cooldowns & fast seamless failover:
 * - Models already on cooldown (rate-limited 429 / overloaded 503 / dead 404) are skipped in 0ms.
 * - When backup models exist, uses crisp fail-fast timeouts (11s chat/lite, 7.5s TTS, 0 retries)
 *   so switching happens immediately instead of stalling 35 seconds.
 */
export async function runWithAutoModelFallback<T>(params: {
  primaryModel: string;
  availableModels: string[];
  kind: ModelRoleKind;
  executor: (model: string, tuning: RequestTuning) => Promise<T>;
  onModelSwitched?: (fromModel: string, toModel: string, status: number) => void;
  onModelPermanentlyRemoved?: (deadModel: string) => void;
}): Promise<AutoFailoverResult<T>> {
  const baseQueue = buildModelFallbackQueue(
    params.primaryModel,
    params.availableModels,
    params.kind
  );

  if (baseQueue.length === 0) {
    throw new GeminiApiError(
      400,
      'Chưa có model khả dụng nào. Hãy mở Cài đặt và bấm "Kiểm tra kết nối & Tải Model".'
    );
  }

  // Partition into healthy (not on cooldown) vs temporary-cooldown, dropping permanently dead models
  const healthy: string[] = [];
  const tempCooldown: Array<{ model: string; until: number }> = [];

  for (const m of baseQueue) {
    const cd = getModelCooldownEntry(m);
    if (!cd) {
      healthy.push(m);
    } else if (!cd.permanent) {
      tempCooldown.push({ model: m, until: cd.until });
    }
  }

  // Sort non-primary healthy models by fastest EMA latency so failover jumps to the snappiest model
  const primaryLower = normalizeModelName(params.primaryModel).toLowerCase();
  healthy.sort((a, b) => {
    if (a.toLowerCase() === primaryLower) return -1;
    if (b.toLowerCase() === primaryLower) return 1;
    const la = modelEmaLatencyMap.get(a.toLowerCase()) ?? 99999;
    const lb = modelEmaLatencyMap.get(b.toLowerCase()) ?? 99999;
    return la - lb;
  });

  tempCooldown.sort((a, b) => a.until - b.until);

  const orderedQueue = [
    ...healthy,
    ...tempCooldown.map((x) => x.model),
  ];

  // If literally every model was marked permanent (e.g. stale state), try baseQueue as last resort
  const finalQueue = orderedQueue.length > 0 ? orderedQueue : baseQueue;

  // If the primaryModel was already skipped in 0ms due to cooldown, notify UI immediately
  const firstCandidate = finalQueue[0];
  if (firstCandidate.toLowerCase() !== primaryLower) {
    const priorCd = getModelCooldownEntry(params.primaryModel);
    params.onModelSwitched?.(params.primaryModel, firstCandidate, priorCd?.status ?? 429);
  }

  let lastError: unknown;
  for (let i = 0; i < finalQueue.length; i++) {
    const candidate = finalQueue[i];
    const hasMoreBackups = i + 1 < finalQueue.length;
    const tuning: RequestTuning = hasMoreBackups
      ? {
          timeoutMs: params.kind === 'tts' ? 7500 : params.kind === 'report' ? 24000 : 11000,
          retry503: 0,
        }
      : {
          timeoutMs: params.kind === 'tts' ? 12000 : params.kind === 'report' ? 45000 : 22000,
          retry503: 1,
        };

    const start = performance.now();
    try {
      const result = await params.executor(candidate, tuning);
      recordModelSuccess(candidate, Math.round(performance.now() - start));
      return {
        result,
        usedModel: candidate,
        switched: candidate.toLowerCase() !== primaryLower,
        previousModel:
          candidate.toLowerCase() !== primaryLower ? params.primaryModel : undefined,
      };
    } catch (err) {
      lastError = err;
      if (err instanceof GeminiApiError && err.isRetryableWithFallback) {
        const failure = recordModelFailure(candidate, err.status, err.rawDetail);
        if (failure.permanent) {
          params.onModelPermanentlyRemoved?.(candidate);
        }
        if (hasMoreBackups) {
          const nextCandidate = finalQueue[i + 1];
          params.onModelSwitched?.(candidate, nextCandidate, err.status);
          continue;
        }
      }
      throw err;
    }
  }

  throw lastError;
}

export interface TurnApiResult {
  user_transcript: string;
  ai_reply: string;
  hidden_note: HiddenNote;
}

const ATTITUDE_PROMPTS: Record<Scenario['attitude'], string> = {
  friendly: 'Warm, encouraging, approachable, natural conversational energy.',
  professional: 'Polite, articulate, realistic professional tone.',
  strict:
    'Sharp, demanding, skeptical, asks probing follow-up questions and challenges weak points without breaking character.',
  humorous: 'Witty, lighthearted, playful while staying firmly in character.',
};

const LEVEL_GUIDANCE: Record<CefrLevel, string> = {
  'A2-B1':
    'Target learner level: A2-B1 (Elementary-Intermediate). Use clear, everyday vocabulary, shorter sentences, and gentle guiding questions.',
  'B1-B2':
    'Target learner level: B1-B2 (Intermediate-Upper Intermediate). Use natural everyday idioms and phrasal verbs, and ask follow-up questions that encourage elaboration.',
  'C1+':
    'Target learner level: C1+ (Advanced). Use nuanced phrasing, natural idioms, and actively challenge logic, assumptions, and depth of arguments.',
};

export function buildRoleplaySystemPrompt(scenario: Scenario, level: CefrLevel): string {
  const examInstruction =
    scenario.examType === 'ielts'
      ? `You are an official IELTS Speaking Examiner. Seamlessly guide the candidate through Part 1 (2-3 brief warm-up questions), then transition to Part 2 (introduce the cue card topic "${scenario.ieltsCueCard?.topic ?? 'a memorable challenge'}" and let them speak), then transition to Part 3 (abstract, analytical discussion questions).`
      : scenario.examType === 'toeic'
        ? 'You are an official TOEIC Speaking Examiner. Present concise workplace situation prompts and opinion questions, evaluating clarity and responsiveness while staying strictly in the examiner role.'
        : '';

  return [
    'You are performing a live spoken English roleplay.',
    `YOUR ROLE: ${scenario.aiRole}`,
    `USER ROLE: ${scenario.userRole}`,
    `CONTEXT & GOAL: ${scenario.contextGoal}`,
    `ATTITUDE: ${ATTITUDE_PROMPTS[scenario.attitude]}`,
    LEVEL_GUIDANCE[level],
    examInstruction,
    'STRICT ROLEPLAY RULES:',
    '1. Stay 100% in character. NEVER say you are an AI assistant, language tutor, or chatbot.',
    '2. NEVER interrupt the conversation to correct grammar, teach vocabulary, or give feedback inside `ai_reply`.',
    '3. Keep `ai_reply` natural and spoken-style: 2 to 4 sentences max, ending with a natural hook or open-ended follow-up question to keep the user talking.',
    '4. Output MUST be strictly valid JSON matching the requested schema.',
  ]
    .filter(Boolean)
    .join('\n');
}

export async function generateOpeningLine(params: {
  apiKey: string;
  model: string;
  scenario: Scenario;
  level: CefrLevel;
  reduceThinking: boolean;
  tuning?: RequestTuning;
}): Promise<string> {
  const systemPrompt = buildRoleplaySystemPrompt(params.scenario, params.level);
  const resp = await callGenerateContent(
    params.apiKey,
    params.model,
    {
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: 'Begin the roleplay now. Greet the user in character (2-3 natural spoken English sentences) and ask an engaging opening question. Return ONLY valid JSON: { "ai_reply": "..." }',
            },
          ],
        },
      ],
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.8,
        maxOutputTokens: 160,
      },
    },
    {
      reduceThinking: params.reduceThinking,
      timeoutMs: params.tuning?.timeoutMs,
      retry503: params.tuning?.retry503,
    }
  );

  const parsed = extractJsonObject<{ ai_reply?: string }>(getTextFromResponse(resp));
  return (parsed.ai_reply ?? '').trim() || 'Hello! Thanks for coming today. How can I help you get started?';
}

export async function sendConversationTurn(params: {
  apiKey: string;
  model: string;
  scenario: Scenario;
  level: CefrLevel;
  history: ConversationTurn[];
  inputType: 'audio' | 'text';
  audioBase64?: string;
  audioMimeType?: string;
  userText?: string;
  reduceThinking: boolean;
  tuning?: RequestTuning;
  onAiReplyReady?: (aiReply: string) => void;
}): Promise<TurnApiResult> {
  // Put "ai_reply" FIRST so SSE streaming lets the app speak it immediately before trailing notes finish
  const systemPrompt = `${buildRoleplaySystemPrompt(params.scenario, params.level)}

CRITICAL OUTPUT CONTRACT (return ONLY a single compact JSON object, keeping "ai_reply" FIRST and hidden_note concise with max 1 item per array if notable):
{
  "ai_reply": "Natural in-character English response (2-3 crisp spoken sentences) with an open follow-up question.",
  "user_transcript": "Verbatim transcription of what the user actually said (preserve mistakes; never fix).",
  "hidden_note": {
    "pronunciation_issues": ["Only clearly audible pronunciation issues; MUST be [] if clear or typed text."],
    "grammar_issues": [{"said": "exact flaw", "better": "fix", "reason_vi": "lý do ngắn"}],
    "naturalness_upgrades": [{"said": "phrase", "native_way": "native phrasing", "context_vi": "ngữ cảnh ngắn"}],
    "critical_thinking_note": "1 câu nhận xét logic ngắn gọn bằng tiếng Việt"
  }
}`;

  // Build text-only history of prior turns (NEVER re-send older audio blobs)
  const contents: GenerateContentPayload['contents'] = params.history.slice(-10).map((turn) => ({
    role: turn.role === 'user' ? 'user' : 'model',
    parts: [{ text: turn.text }],
  }));

  if (params.inputType === 'audio' && params.audioBase64 && params.audioMimeType) {
    contents.push({
      role: 'user',
      parts: [
        {
          inlineData: {
            mimeType: params.audioMimeType,
            data: params.audioBase64,
          },
        },
        {
          text: 'Transcribe verbatim, reply in character first, and fill concise hidden_note. Only report pronunciation_issues if genuinely heard. If only silence/noise, set user_transcript to "(Không nghe rõ lời nói)".',
        },
      ],
    });
  } else {
    contents.push({
      role: 'user',
      parts: [
        {
          text: `[TYPED TEXT TURN — pronunciation_issues MUST be []]\nUser said: ${params.userText ?? ''}`,
        },
      ],
    });
  }

  let rawResponseText = '';
  let emittedEarlyReply = false;

  if (params.onAiReplyReady) {
    rawResponseText = await callStreamGenerateContent(
      params.apiKey,
      params.model,
      {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.75,
          maxOutputTokens: 420,
        },
      },
      (accumulated) => {
        if (emittedEarlyReply) return;
        const early = extractCompletedJsonStringField(accumulated, 'ai_reply');
        if (early && early.trim().length > 0) {
          emittedEarlyReply = true;
          params.onAiReplyReady?.(early.trim());
        }
      },
      {
        reduceThinking: params.reduceThinking,
        timeoutMs: params.tuning?.timeoutMs,
        retry503: params.tuning?.retry503,
      }
    );
  } else {
    const resp = await callGenerateContent(
      params.apiKey,
      params.model,
      {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.75,
          maxOutputTokens: 420,
        },
      },
      {
        reduceThinking: params.reduceThinking,
        timeoutMs: params.tuning?.timeoutMs,
        retry503: params.tuning?.retry503,
      }
    );
    rawResponseText = getTextFromResponse(resp);
  }

  const parsed = extractJsonObject<Partial<TurnApiResult>>(rawResponseText);

  const rawNote = parsed.hidden_note;
  const hidden_note: HiddenNote = {
    pronunciation_issues:
      params.inputType === 'text'
        ? []
        : Array.isArray(rawNote?.pronunciation_issues)
          ? rawNote.pronunciation_issues.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
          : [],
    grammar_issues: Array.isArray(rawNote?.grammar_issues) ? rawNote.grammar_issues : [],
    naturalness_upgrades: Array.isArray(rawNote?.naturalness_upgrades)
      ? rawNote.naturalness_upgrades
      : [],
    critical_thinking_note:
      typeof rawNote?.critical_thinking_note === 'string' ? rawNote.critical_thinking_note : '',
  };

  return {
    user_transcript:
      params.inputType === 'text'
        ? (params.userText ?? parsed.user_transcript ?? '').trim()
        : (parsed.user_transcript ?? '').trim() || '(Không nghe rõ nội dung)',
    ai_reply: (parsed.ai_reply ?? '').trim() || 'Could you tell me a bit more about that?',
    hidden_note,
  };
}

export async function fetchIdeaHint(params: {
  apiKey: string;
  liteModel: string;
  scenario: Scenario;
  level: CefrLevel;
  recentTurns: ConversationTurn[];
  tuning?: RequestTuning;
}): Promise<IdeaHintItem[]> {
  const lastThree = params.recentTurns
    .slice(-3)
    .map((t) => `${t.role === 'ai' ? params.scenario.aiRole : params.scenario.userRole}: ${t.text}`)
    .join('\n');

  const prompt = `Context: English speaking roleplay (${params.scenario.title}).
AI Role: ${params.scenario.aiRole} | User Role: ${params.scenario.userRole} | Target Level: ${params.level}.
Recent 3 turns:
${lastThree || '(Start of conversation)'}

The learner is stuck and needs 2-3 quick speaking directions to reply right now.
Return ONLY valid JSON:
{
  "ideas": [
    {
      "angle_vi": "Hướng triển khai ý ngắn gọn bằng tiếng Việt",
      "sample_en": "Natural spoken English sentence(s) suited to ${params.level}",
      "meaning_vi": "Nghĩa tiếng Việt ngắn gọn"
    }
  ]
}`;

  const resp = await callGenerateContent(
    params.apiKey,
    params.liteModel,
    {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.7 },
    },
    { timeoutMs: params.tuning?.timeoutMs, retry503: params.tuning?.retry503 }
  );

  const parsed = extractJsonObject<{ ideas?: IdeaHintItem[] }>(getTextFromResponse(resp));
  return Array.isArray(parsed.ideas) ? parsed.ideas.slice(0, 3) : [];
}

export async function fetchQuickTranslate(params: {
  apiKey: string;
  liteModel: string;
  scenario: Scenario;
  level: CefrLevel;
  recentTurns: ConversationTurn[];
  vietnamesePhrase: string;
  tuning?: RequestTuning;
}): Promise<QuickTranslateItem[]> {
  const lastThree = params.recentTurns
    .slice(-3)
    .map((t) => `${t.role === 'ai' ? 'AI' : 'User'}: ${t.text}`)
    .join('\n');

  const prompt = `Roleplay scenario: ${params.scenario.title} (${params.scenario.contextGoal}). Target level: ${params.level}.
Recent turns:
${lastThree || '(Start of conversation)'}

The learner wants to say this Vietnamese idea naturally in English in this exact context (NO literal word-for-word translation):
"${params.vietnamesePhrase}"

Provide 2 natural spoken English ways to express it. Return ONLY valid JSON:
{
  "options": [
    {
      "english": "Natural contextual English expression",
      "nuance_vi": "Giải thích sắc thái và lý do hợp ngữ cảnh (tiếng Việt, ngắn gọn)"
    }
  ]
}`;

  const resp = await callGenerateContent(
    params.apiKey,
    params.liteModel,
    {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.6 },
    },
    { timeoutMs: params.tuning?.timeoutMs, retry503: params.tuning?.retry503 }
  );

  const parsed = extractJsonObject<{ options?: QuickTranslateItem[] }>(getTextFromResponse(resp));
  return Array.isArray(parsed.options) ? parsed.options.slice(0, 2) : [];
}

export async function generateSessionReport(params: {
  apiKey: string;
  model: string;
  scenario: Scenario;
  level: CefrLevel;
  turns: ConversationTurn[];
  hasAudioTurns: boolean;
  tuning?: RequestTuning;
}): Promise<ReportData> {
  const transcriptText = params.turns
    .map((t, idx) => {
      const speaker = t.role === 'ai' ? `AI (${params.scenario.aiRole})` : `USER [${t.inputType ?? 'audio'}]`;
      return `#${idx + 1} ${speaker}: ${t.text}`;
    })
    .join('\n');

  const collectedNotes = params.turns
    .filter((t) => t.role === 'user' && t.hiddenNote)
    .map((t, idx) => ({
      turn: idx + 1,
      inputType: t.inputType ?? 'audio',
      said: t.text,
      note: t.hiddenNote,
    }));

  const prompt = `You are a strict, honest senior English Speaking Assessor. Analyze this completed roleplay session and produce a detailed Vietnamese-language coaching report (with English examples/corrections).

SESSION INFO:
- Scenario: ${params.scenario.title}
- AI Role: ${params.scenario.aiRole} | User Role: ${params.scenario.userRole}
- Goal: ${params.scenario.contextGoal}
- Target CEFR Level: ${params.level}
- Has Audio Turns: ${params.hasAudioTurns ? 'YES' : 'NO (all turns were typed text)'}

ANTI-FLATTERY STRICT RUBRIC (0.0 to 10.0, 1 decimal place):
- Do NOT flatter or inflate scores. Grade strictly against ${params.level} standards.
- 8.5-10.0: Exceptionally clear, accurate, idiomatic, persuasive with minimal flaws.
- 7.0-8.4: Solid performance with minor slips or room for sharper phrasing/logic.
- 5.5-6.9: Understandable but noticeable grammar errors, unnatural phrasing, or thin reasoning.
- Below 5.5: Frequent breakdowns, very short/fragmented turns, or major accuracy issues.
- ${
    params.hasAudioTurns
      ? 'For pronunciation, ONLY rely on real pronunciation_issues observed in the hidden_notes; never fabricate issues.'
      : 'Because Has Audio Turns is NO, scores.pronunciation MUST be null, overall_score MUST be the average of the remaining 3 scores (grammar, naturalness, critical_thinking), and pronunciation_details.items MUST be [].'
  }

FULL TRANSCRIPT:
${transcriptText}

COLLECTED HIDDEN NOTES PER USER TURN:
${JSON.stringify(collectedNotes, null, 2)}

Return ONLY valid JSON matching this exact structure:
{
  "overall_score": 7.2,
  "scores": {
    "pronunciation": ${params.hasAudioTurns ? '7.0' : 'null'},
    "grammar": 7.1,
    "naturalness": 7.3,
    "critical_thinking": 7.4
  },
  "summary_vi": "Nhận xét tổng quan thẳng thắn, thực tế bằng tiếng Việt (3-4 câu).",
  "top_priorities_vi": [
    "Ưu tiên cải thiện 1 cụ thể cho buổi sau",
    "Ưu tiên cải thiện 2 cụ thể cho buổi sau",
    "Ưu tiên cải thiện 3 cụ thể cho buổi sau"
  ],
  "pronunciation_details": {
    "summary_vi": "Nhận xét phát âm, trọng âm, ngữ điệu bằng tiếng Việt (hoặc ghi rõ không đánh giá vì chỉ gõ chữ).",
    "items": [
      { "word_or_sound": "từ hoặc âm", "issue_vi": "lỗi thực tế nghe được", "tip_vi": "mẹo sửa ngắn gọn" }
    ]
  },
  "grammar_details": [
    { "said": "câu người dùng nói sai", "better": "cách sửa đúng", "reason_vi": "giải thích tiếng Việt ngắn gọn" }
  ],
  "naturalness_details": [
    { "said": "câu người dùng đã nói", "native_way": "cách người bản xứ diễn đạt tự nhiên hơn", "context_vi": "ghi chú ngữ cảnh tiếng Việt" }
  ],
  "critical_thinking_details": {
    "analysis_vi": "Nhận xét về logic, cách xử lý câu hỏi vặn và độ sâu lập luận bằng tiếng Việt.",
    "strong_examples_en": [
      "Sharp example argument 1 in natural English",
      "Sharp example argument 2 in natural English"
    ]
  }
}`;

  const resp = await callGenerateContent(
    params.apiKey,
    params.model,
    {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.35,
      },
    },
    {
      timeoutMs: params.tuning?.timeoutMs ?? 45000,
      retry503: params.tuning?.retry503,
    }
  );

  const raw = extractJsonObject<Partial<ReportData>>(getTextFromResponse(resp));

  const clamp = (v: unknown, fallback: number): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.round(Math.min(10, Math.max(0, n)) * 10) / 10;
  };

  const grammar = clamp(raw.scores?.grammar, 6.0);
  const naturalness = clamp(raw.scores?.naturalness, 6.0);
  const critical_thinking = clamp(raw.scores?.critical_thinking, 6.0);
  const pronunciation = params.hasAudioTurns
    ? clamp(raw.scores?.pronunciation, 6.5)
    : null;

  const computedOverall =
    pronunciation !== null
      ? Math.round(((pronunciation + grammar + naturalness + critical_thinking) / 4) * 10) / 10
      : Math.round(((grammar + naturalness + critical_thinking) / 3) * 10) / 10;

  return {
    overall_score: params.hasAudioTurns
      ? clamp(raw.overall_score, computedOverall)
      : computedOverall,
    scores: {
      pronunciation,
      grammar,
      naturalness,
      critical_thinking,
    },
    summary_vi: raw.summary_vi || 'Đã hoàn thành buổi luyện nói. Hãy xem các mục chi tiết bên dưới để cải thiện.',
    top_priorities_vi:
      Array.isArray(raw.top_priorities_vi) && raw.top_priorities_vi.length > 0
        ? raw.top_priorities_vi.slice(0, 3)
        : ['Luyện phản xạ trả lời đầy đủ ý hơn', 'Chú ý thì động từ khi nói nhanh', 'Bổ sung ví dụ cụ thể cho lập luận'],
    pronunciation_details: {
      summary_vi: params.hasAudioTurns
        ? raw.pronunciation_details?.summary_vi || 'Không ghi nhận lỗi phát âm nghiêm trọng trong buổi này.'
        : 'Buổi luyện này bạn chỉ sử dụng nhập văn bản (không ghi âm), nên mục Phát âm hiển thị N/A và không tính vào điểm trung bình phát âm.',
      items:
        params.hasAudioTurns && Array.isArray(raw.pronunciation_details?.items)
          ? raw.pronunciation_details.items
          : [],
    },
    grammar_details: Array.isArray(raw.grammar_details) ? raw.grammar_details : [],
    naturalness_details: Array.isArray(raw.naturalness_details) ? raw.naturalness_details : [],
    critical_thinking_details: {
      analysis_vi:
        raw.critical_thinking_details?.analysis_vi ||
        'Bạn đã duy trì mạch hội thoại ổn định. Hãy thử bổ sung lý do và dẫn chứng để câu trả lời thuyết phục hơn.',
      strong_examples_en: Array.isArray(raw.critical_thinking_details?.strong_examples_en)
        ? raw.critical_thinking_details.strong_examples_en
        : [],
    },
  };
}

/**
 * Generates natural audio via Gemini TTS model (`responseModalities: ["AUDIO"]`),
 * decoding PCM L16/raw PCM into standard 44-byte RIFF/WAVE Blob when needed.
 */
export async function synthesizeGeminiTts(params: {
  apiKey: string;
  model: string;
  text: string;
  voiceName: string;
  tuning?: RequestTuning;
}): Promise<Blob> {
  const resp = await callGenerateContent(
    params.apiKey,
    params.model,
    {
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `Read the following English text naturally and clearly as spoken conversation:\n${params.text}`,
            },
          ],
        },
      ],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: params.voiceName.trim() || 'Zephyr',
            },
          },
        },
      },
    },
    {
      timeoutMs: params.tuning?.timeoutMs ?? 10000,
      retry503: params.tuning?.retry503 ?? 0,
    }
  );

  const parts = resp.candidates?.[0]?.content?.parts ?? [];
  const audioPart = parts.find((p) => p.inlineData?.data);
  if (!audioPart?.inlineData?.data) {
    throw new GeminiApiError(500, 'Gemini TTS không trả về dữ liệu âm thanh.');
  }

  return decodeGeminiAudioToBlob(
    audioPart.inlineData.data,
    audioPart.inlineData.mimeType || 'audio/L16;rate=24000'
  );
}
