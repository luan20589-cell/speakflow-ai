import assert from 'node:assert/strict';
import {
  buildModelFallbackQueue,
  extractCompletedJsonStringField,
  extractJsonObject,
  filterAndCategorizeModels,
  getNextFallbackChatModel,
  isPermanentModelUnavailable,
  parseRetryDelayMs,
} from '../src/lib/models.ts';
import {
  buildWavBytesFromPcm,
  cleanMimeTypeForGemini,
  extractPcmRate,
  splitIntoSentences,
} from '../src/lib/audio.ts';
import { mergeBackupData, validateBackupJson } from '../src/lib/storage.ts';
import {
  clearModelHealthCache,
  GeminiApiError,
  runWithAutoModelFallback,
} from '../src/lib/gemini.ts';

// 1. Model filtering & TTS separation
const categorized = filterAndCategorizeModels([
  { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
  { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
  { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
  { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] },
  { name: 'models/gemini-3.8-flash-lite-tts', supportedGenerationMethods: ['generateContent'] },
  { name: 'models/gemini-2.5-flash-preview-tts', supportedGenerationMethods: ['generateContent'] },
  // Excluded families
  { name: 'models/gemma-3-27b-it', supportedGenerationMethods: ['generateContent'] },
  { name: 'models/gemini-2.5-flash-image', supportedGenerationMethods: ['generateContent'] },
  { name: 'models/nano-banana-pro', supportedGenerationMethods: ['generateContent'] },
  { name: 'models/lyria-realtime', supportedGenerationMethods: ['generateContent'] },
  { name: 'models/gemini-robotics-er', supportedGenerationMethods: ['generateContent'] },
  { name: 'models/gemini-computer-use-preview', supportedGenerationMethods: ['generateContent'] },
  { name: 'models/antigravity-internal', supportedGenerationMethods: ['generateContent'] },
  { name: 'models/gemini-transcribe-live', supportedGenerationMethods: ['generateContent'] },
  { name: 'models/gemini-omni-1.2-flash', supportedGenerationMethods: ['generateContent'] },
  { name: 'models/text-embedding-004', supportedGenerationMethods: ['generateContent'] },
  { name: 'models/deep-research-preview-04-2026', supportedGenerationMethods: ['generateContent'] },
  // Unsupported method
  { name: 'models/gemini-embed-only', supportedGenerationMethods: ['embedContent'] },
]);

assert.deepEqual(
  categorized.chatModels,
  ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-3.5-flash-lite', 'gemini-3.8-flash'],
  'Chat models must exclude all blacklisted keywords and TTS models'
);
assert.deepEqual(
  categorized.ttsModels,
  ['gemini-2.5-flash-preview-tts', 'gemini-3.8-flash-lite-tts'],
  'TTS models must be isolated into ttsModels'
);
assert.equal(categorized.recommendedChat, 'gemini-3.8-flash');
assert.equal(categorized.recommendedLite, 'gemini-3.5-flash-lite');
assert.equal(categorized.recommendedReport, 'gemini-2.5-pro');
assert.equal(categorized.recommendedTts, 'gemini-3.8-flash-lite-tts');

// Fallback chain rotation
assert.equal(
  getNextFallbackChatModel('gemini-3.8-flash', categorized.chatModels, []),
  'gemini-2.5-flash'
);

// 2. Defensive JSON parser
const parsed = extractJsonObject<{ ai_reply: string }>(
  'Here is the response:\n```json\n{"ai_reply": "Hello! {nice} to meet you."}\n```\nExtra text'
);
assert.equal(parsed.ai_reply, 'Hello! {nice} to meet you.');

// 3. MIME cleanup & WAV 44-byte RIFF header
assert.equal(cleanMimeTypeForGemini('audio/webm;codecs=opus'), 'audio/webm');
assert.equal(cleanMimeTypeForGemini('audio/mp4;codecs=mp4a.40.2'), 'audio/mp4');
assert.equal(extractPcmRate('audio/L16;codec=pcm;rate=16000'), 16000);
assert.equal(extractPcmRate('audio/pcm'), 24000);

const pcm = new Uint8Array([1, 2, 3, 4]);
const wav = buildWavBytesFromPcm(pcm, 24000);
assert.equal(wav.byteLength, 48);
assert.equal(String.fromCharCode(...wav.slice(0, 4)), 'RIFF');
assert.equal(String.fromCharCode(...wav.slice(8, 12)), 'WAVE');
assert.equal(String.fromCharCode(...wav.slice(36, 40)), 'data');

// 4. Sentence splitter for Chrome 15s TTS bug
const sentences = splitIntoSentences('First sentence. Second one! Third question?');
assert.equal(sentences.length, 3);

// 5. Backup validation & deduplication merge
const validPayload = validateBackupJson(
  JSON.stringify({
    version: 1,
    exportedAt: '2026-12-22T00:00:00Z',
    sessions: [
      {
        session_id: 's1',
        createdAt: 1000,
        durationSec: 120,
        scenarioId: 'daily-hotel-checkin',
        scenarioTitle: 'Hotel',
        scenarioCategory: 'daily',
        level: 'B1-B2',
        turns: [],
        hasAudioTurns: true,
        report: {
          overall_score: 7.5,
          scores: { pronunciation: 7.5, grammar: 7.5, naturalness: 7.5, critical_thinking: 7.5 },
          summary_vi: 'OK',
          top_priorities_vi: ['A'],
          pronunciation_details: { summary_vi: 'OK', items: [] },
          grammar_details: [],
          naturalness_details: [],
          critical_thinking_details: { analysis_vi: 'OK', strong_examples_en: [] },
        },
      },
    ],
    customScenarios: [
      {
        id: 'c1',
        category: 'custom',
        title: 'Custom 1',
        description: 'Desc',
        aiRole: 'Chef',
        userRole: 'Guest',
        contextGoal: 'Order',
        attitude: 'friendly',
      },
    ],
  })
);
const merged = mergeBackupData(validPayload.sessions, [], validPayload);
assert.equal(merged.addedSessions, 0, 'Duplicate session_id must be skipped');
assert.equal(merged.addedScenarios, 1, 'New custom scenario must be added');

// 6. Auto model failover + smart circuit breaker (0ms skip on cooled-down model!)
clearModelHealthCache();
assert.equal(parseRetryDelayMs('{"retryDelay": "42s"}'), 43500);
assert.equal(parseRetryDelayMs('Please retry in 18.2s.'), 19700);
assert.equal(isPermanentModelUnavailable(404, 'no longer available'), true);
assert.equal(isPermanentModelUnavailable(429, 'Quota exceeded, limit: 0'), true);
assert.equal(isPermanentModelUnavailable(429, 'Quota exceeded, retryDelay: "30s"'), false);

const queue = buildModelFallbackQueue(
  'gemini-3.8-flash',
  ['gemini-3.8-flash', 'gemini-3.1-flash-lite', 'gemini-3.5-flash-lite'],
  'chat'
);
assert.deepEqual(queue, ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);

const executedCalls: string[] = [];
const switchedLog: Array<{ from: string; to: string; status: number }> = [];
const failoverRes = await runWithAutoModelFallback({
  primaryModel: 'gemini-3.8-flash',
  availableModels: ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
  kind: 'chat',
  executor: async (model, tuning) => {
    executedCalls.push(`${model}:${tuning.retry503}`);
    if (model === 'gemini-3.8-flash') {
      throw new GeminiApiError(429, 'Hết token', '{"retryDelay": "45s"}');
    }
    return `ok-from-${model}`;
  },
  onModelSwitched: (from, to, status) => switchedLog.push({ from, to, status }),
});
assert.equal(failoverRes.result, 'ok-from-gemini-3.5-flash-lite');
assert.equal(failoverRes.usedModel, 'gemini-3.5-flash-lite');
assert.equal(failoverRes.switched, true);
assert.deepEqual(executedCalls, ['gemini-3.8-flash:0', 'gemini-3.5-flash-lite:0']);
assert.deepEqual(switchedLog, [
  { from: 'gemini-3.8-flash', to: 'gemini-3.5-flash-lite', status: 429 },
]);

// Call 2: even if caller asks for gemini-3.8-flash again, circuit breaker skips it in 0ms!
const call2Executed: string[] = [];
const res2 = await runWithAutoModelFallback({
  primaryModel: 'gemini-3.8-flash',
  availableModels: ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
  kind: 'chat',
  executor: async (model) => {
    call2Executed.push(model);
    return `fast-${model}`;
  },
});
assert.equal(res2.usedModel, 'gemini-3.5-flash-lite');
assert.deepEqual(call2Executed, ['gemini-3.5-flash-lite'], 'Cooled-down 429 model must be skipped in 0ms without re-calling it');

// 7. Partial SSE JSON string extraction for instant AI speech playback
assert.equal(
  extractCompletedJsonStringField('{"ai_reply": "Hello ', 'ai_reply'),
  null,
  'Incomplete JSON string must return null'
);
assert.equal(
  extractCompletedJsonStringField('{"ai_reply": "Hello \\"friend\\"! Ready?", "user_trans', 'ai_reply'),
  'Hello "friend"! Ready?'
);

console.log('ALL CORE SELF-CHECKS PASSED!');
