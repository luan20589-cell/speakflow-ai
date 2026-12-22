export interface RawGeminiModel {
  name?: string;
  displayName?: string;
  supportedGenerationMethods?: string[];
}

export const EXCLUDED_MODEL_KEYWORDS = [
  'gemma',
  'image',
  'nano-banana',
  'lyria',
  'robotics',
  'computer-use',
  'antigravity',
  'transcribe',
  'omni',
  'embedding',
  'deep-research',
] as const;

export const CHAT_MODEL_PRIORITY = [
  'gemini-3.8-flash',
  'gemini-helium',
  'gemini-3.6-flash',
  'gemini-4-hydrogen',
  'gemini-flash-latest',
  'gemini-3-flash-preview',
  'gemini-2.5-flash',
] as const;

export const LITE_MODEL_PRIORITY = [
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-3.1-flash-lite',
  'gemini-3.1-flash-lite-preview',
  'gemini-2.5-flash-lite',
] as const;

export const REPORT_MODEL_PRIORITY = [
  'gemini-pro-latest',
  'gemini-3.1-pro-preview',
  'gemini-2.5-pro',
] as const;

export const TTS_MODEL_PRIORITY = [
  'gemini-3.8-flash-lite-tts',
  'gemini-3.8-flash-tts',
  'gemini-3.1-flash-tts-preview',
  'gemini-2.5-flash-preview-tts',
] as const;

export function normalizeModelName(rawName: string): string {
  return rawName.trim().replace(/^models\//i, '');
}

export function isExcludedModel(modelName: string): boolean {
  const lower = normalizeModelName(modelName).toLowerCase();
  return EXCLUDED_MODEL_KEYWORDS.some((kw) => lower.includes(kw));
}

export function isTtsModel(modelName: string): boolean {
  return normalizeModelName(modelName).toLowerCase().includes('tts');
}

export interface CategorizedModels {
  chatModels: string[];
  ttsModels: string[];
  recommendedChat: string;
  recommendedLite: string;
  recommendedReport: string;
  recommendedTts: string;
}

export function pickPreferredModel(
  available: string[],
  priorities: readonly string[],
  fallback = ''
): string {
  const lowerMap = new Map<string, string>();
  for (const m of available) {
    lowerMap.set(m.toLowerCase(), m);
  }
  for (const p of priorities) {
    const exact = lowerMap.get(p.toLowerCase());
    if (exact) return exact;
  }
  // Secondary match: startsWith priority (e.g., versioned suffix)
  for (const p of priorities) {
    const partial = available.find((m) => m.toLowerCase().startsWith(p.toLowerCase()));
    if (partial) return partial;
  }
  return fallback || available[0] || '';
}

export function filterAndCategorizeModels(rawModels: RawGeminiModel[]): CategorizedModels {
  const seenChat = new Set<string>();
  const seenTts = new Set<string>();
  const chatModels: string[] = [];
  const ttsModels: string[] = [];

  for (const item of rawModels) {
    if (!item.name) continue;
    const methods = item.supportedGenerationMethods ?? [];
    if (!methods.includes('generateContent')) continue;

    const cleanName = normalizeModelName(item.name);
    if (!cleanName || isExcludedModel(cleanName)) continue;

    if (isTtsModel(cleanName)) {
      if (!seenTts.has(cleanName)) {
        seenTts.add(cleanName);
        ttsModels.push(cleanName);
      }
    } else {
      if (!seenChat.has(cleanName)) {
        seenChat.add(cleanName);
        chatModels.push(cleanName);
      }
    }
  }

  chatModels.sort((a, b) => a.localeCompare(b));
  ttsModels.sort((a, b) => a.localeCompare(b));

  const recommendedChat = pickPreferredModel(chatModels, CHAT_MODEL_PRIORITY, chatModels[0] ?? 'gemini-2.5-flash');
  const recommendedLite = pickPreferredModel(chatModels, LITE_MODEL_PRIORITY, recommendedChat);
  const recommendedReport = pickPreferredModel(chatModels, REPORT_MODEL_PRIORITY, recommendedChat);
  const recommendedTts = pickPreferredModel(ttsModels, TTS_MODEL_PRIORITY, ttsModels[0] ?? '');

  return {
    chatModels,
    ttsModels,
    recommendedChat,
    recommendedLite,
    recommendedReport,
    recommendedTts,
  };
}

export type ModelRoleKind = 'chat' | 'lite' | 'report' | 'tts';

export function getPriorityListForKind(kind: ModelRoleKind): readonly string[] {
  switch (kind) {
    case 'chat':
      return [...CHAT_MODEL_PRIORITY, ...LITE_MODEL_PRIORITY];
    case 'lite':
      return [...LITE_MODEL_PRIORITY, ...CHAT_MODEL_PRIORITY];
    case 'report':
      return [...REPORT_MODEL_PRIORITY, ...CHAT_MODEL_PRIORITY, ...LITE_MODEL_PRIORITY];
    case 'tts':
      return [...TTS_MODEL_PRIORITY];
  }
}

export function rankModelsByPriority(
  models: string[],
  kind: ModelRoleKind,
  latencies?: Record<string, number>
): string[] {
  const priorities = getPriorityListForKind(kind).map((p) => p.toLowerCase());
  const priorityIndex = (name: string): number => {
    const lower = normalizeModelName(name).toLowerCase();
    const exact = priorities.indexOf(lower);
    if (exact !== -1) return exact;
    const prefix = priorities.findIndex((p) => lower.startsWith(p));
    return prefix !== -1 ? prefix + 0.5 : Number.POSITIVE_INFINITY;
  };

  return [...models].sort((a, b) => {
    const pa = priorityIndex(a);
    const pb = priorityIndex(b);
    if (pa !== pb) return pa - pb;
    const la = latencies?.[a] ?? Number.POSITIVE_INFINITY;
    const lb = latencies?.[b] ?? Number.POSITIVE_INFINITY;
    if (la !== lb) return la - lb;
    return a.localeCompare(b);
  });
}

/**
 * Builds an ordered, deduplicated failover candidate queue starting with `primaryModel`,
 * followed by remaining models from `availableModels` prioritized for `kind`.
 */
export function buildModelFallbackQueue(
  primaryModel: string,
  availableModels: string[],
  kind: ModelRoleKind,
  triedModels: string[] = []
): string[] {
  const triedSet = new Set(triedModels.map((m) => normalizeModelName(m).toLowerCase()));
  const seen = new Set<string>();
  const queue: string[] = [];

  const pushIfValid = (raw: string) => {
    const norm = normalizeModelName(raw);
    if (!norm) return;
    const lower = norm.toLowerCase();
    if (seen.has(lower) || triedSet.has(lower)) return;
    if (isExcludedModel(norm)) return;
    if (kind === 'tts' && !isTtsModel(norm)) return;
    if (kind !== 'tts' && isTtsModel(norm)) return;
    seen.add(lower);
    queue.push(norm);
  };

  pushIfValid(primaryModel);

  const pool =
    availableModels.length > 0
      ? rankModelsByPriority(availableModels, kind)
      : [...getPriorityListForKind(kind)];

  for (const m of pool) {
    pushIfValid(m);
  }

  return queue;
}

/**
 * Parses Google Gemini API 429 retry delay (e.g. `"retryDelay": "42s"` or `Please retry in 38.4s`).
 */
export function parseRetryDelayMs(rawErrorBody: string): number | null {
  if (!rawErrorBody) return null;
  const jsonMatch = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i.exec(rawErrorBody);
  if (jsonMatch) {
    const sec = Number(jsonMatch[1]);
    if (Number.isFinite(sec) && sec > 0) {
      return Math.min(120_000, Math.max(10_000, Math.ceil(sec * 1000) + 1500));
    }
  }
  const textMatch = /retry in (\d+(?:\.\d+)?)s/i.exec(rawErrorBody);
  if (textMatch) {
    const sec = Number(textMatch[1]);
    if (Number.isFinite(sec) && sec > 0) {
      return Math.min(120_000, Math.max(10_000, Math.ceil(sec * 1000) + 1500));
    }
  }
  return null;
}

/**
 * Returns true when an error indicates the model is permanently unavailable on this API key
 * (HTTP 404 deprecated/missing, HTTP 403 billing/permission, or HTTP 429 with `limit: 0`).
 */
export function isPermanentModelUnavailable(status: number, rawErrorBody: string): boolean {
  if (status === 404 || status === 403) return true;
  if (status === 429) {
    const lower = rawErrorBody.toLowerCase();
    return (
      lower.includes('limit: 0') ||
      lower.includes('"limit": 0') ||
      lower.includes('no longer available')
    );
  }
  return false;
}

/**
 * Picks the next untried chat model from the fallback priority chain (filtered to models
 * present in `availableChatModels`). Falls back to other available chat models if needed.
 */
export function getNextFallbackChatModel(
  currentModel: string,
  availableChatModels: string[],
  triedModels: string[] = []
): string | null {
  const queue = buildModelFallbackQueue(currentModel, availableChatModels, 'chat', [
    currentModel,
    ...triedModels,
  ]);
  return queue[0] ?? null;
}

/**
 * Extracts a completed JSON string property (e.g. `"ai_reply": "..."`) from a partial SSE stream buffer.
 * Returns null until the closing unescaped quote has arrived.
 */
export function extractCompletedJsonStringField(
  partialJson: string,
  fieldName: string
): string | null {
  const regex = new RegExp(`"${fieldName}"\\s*:\\s*"`);
  const match = regex.exec(partialJson);
  if (!match) return null;

  const start = match.index + match[0].length;
  let escaped = false;
  for (let i = start; i < partialJson.length; i++) {
    const ch = partialJson[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      const rawLiteral = partialJson.slice(start - 1, i + 1);
      try {
        return JSON.parse(rawLiteral) as string;
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * Defensive JSON extractor: strips markdown code fences and extracts the first balanced JSON object.
 */
export function extractJsonObject<T>(rawText: string): T {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    // Locate first balanced {...}
    const start = cleaned.indexOf('{');
    if (start === -1) {
      throw new Error('Không tìm thấy dữ liệu JSON hợp lệ trong phản hồi AI.');
    }

    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = start; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\' && inString) {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (!inString) {
        if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (depth === 0) {
            const slice = cleaned.slice(start, i + 1);
            return JSON.parse(slice) as T;
          }
        }
      }
    }

    throw new Error('Phản hồi JSON từ AI bị cắt ngang hoặc sai định dạng.');
  }
}
