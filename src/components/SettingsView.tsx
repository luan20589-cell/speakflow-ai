import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  HelpCircle,
  KeyRound,
  Loader2,
  Mic,
  RefreshCw,
  Sliders,
  Sparkles,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import type { AppSettings, BrowserAccent } from '../types';
import {
  clearModelHealthCache,
  fetchAndVerifyAvailableModels,
  GeminiApiError,
  runWithAutoModelFallback,
  synthesizeGeminiTts,
  testModelConnection,
  type RemovedModelInfo,
} from '../lib/gemini';
import {
  cancelAllSpeech,
  getFilteredEnglishVoices,
  speakWithBrowserTts,
} from '../lib/audio';
import {
  buildBackupPayload,
  importBackupPayload,
  validateBackupJson,
} from '../lib/storage';

interface SettingsViewProps {
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onBackupImported: () => Promise<void>;
}

const GEMINI_VOICE_PRESETS = ['Zephyr', 'Puck', 'Kore', 'Aoede', 'Charon'];

type TestStatus = {
  loading: boolean;
  ok?: boolean;
  message?: string;
};

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onUpdateSettings,
  onBackupImported,
}) => {
  const [showKey, setShowKey] = useState(false);
  const [showKeyGuide, setShowKeyGuide] = useState(!settings.apiKey);
  const [loadingModels, setLoadingModels] = useState(false);
  const [probeProgress, setProbeProgress] = useState<{ checked: number; total: number } | null>(
    null
  );
  const [removedSummary, setRemovedSummary] = useState<RemovedModelInfo[]>([]);
  const [verifiedLatencies, setVerifiedLatencies] = useState<Record<string, number>>({});
  const [showRemovedList, setShowRemovedList] = useState(false);
  const [modelFetchStatus, setModelFetchStatus] = useState<{
    ok?: boolean;
    message: string;
  } | null>(null);

  const [testStates, setTestStates] = useState<Record<'chat' | 'lite' | 'report', TestStatus>>({
    chat: { loading: false },
    lite: { loading: false },
    report: { loading: false },
  });

  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [ttsTesting, setTtsTesting] = useState(false);
  const [ttsFeedback, setTtsFeedback] = useState<string | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewBlobUrlRef = useRef<string | null>(null);

  const [backupMessage, setBackupMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Async SpeechSynthesis voice loading (Chrome & Safari compatible)
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const synth = window.speechSynthesis;

    const loadVoices = () => {
      const list = synth.getVoices();
      if (list.length > 0) {
        setVoices(list);
      }
    };

    loadVoices();
    synth.onvoiceschanged = loadVoices;
    // Safari fallback poll once after short delay
    const timer = window.setTimeout(loadVoices, 350);

    return () => {
      window.clearTimeout(timer);
      if (synth.onvoiceschanged === loadVoices) {
        synth.onvoiceschanged = null;
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      cancelAllSpeech(previewAudioRef.current);
      if (previewBlobUrlRef.current) {
        URL.revokeObjectURL(previewBlobUrlRef.current);
      }
    };
  }, []);

  const filteredVoices = getFilteredEnglishVoices(voices, settings.browserAccent);

  const handleFetchModels = async () => {
    setLoadingModels(true);
    setModelFetchStatus(null);
    setProbeProgress(null);
    setRemovedSummary([]);
    setShowRemovedList(false);
    try {
      const res = await fetchAndVerifyAvailableModels(settings.apiKey, (checked, total) => {
        setProbeProgress({ checked, total });
      });
      onUpdateSettings({
        availableChatModels: res.chatModels,
        availableTtsModels: res.ttsModels,
        chatModel: res.recommendedChat || settings.chatModel,
        liteModel: res.recommendedLite || settings.liteModel,
        reportModel: res.recommendedReport || settings.reportModel,
        geminiTtsModel: res.recommendedTts || settings.geminiTtsModel,
      });
      const allRemoved = [...res.removedChatModels, ...res.removedTtsModels];
      setRemovedSummary(allRemoved);
      setVerifiedLatencies(res.latencies);
      const keptChat = res.chatModels.length;
      const keptTts = res.ttsModels.length;
      setModelFetchStatus({
        ok: keptChat > 0,
        message:
          keptChat > 0
            ? `Đã kiểm tra thực tế ${res.checkedChatCount} model chat & ${res.checkedTtsCount} model TTS: giữ lại ${keptChat} model chat và ${keptTts} model TTS khả dụng (đã tự loại bỏ ${allRemoved.length} model không khả dụng / hết hạn mức trên API Key của bạn).`
            : 'Không có model nào phản hồi OK lúc này (Google đang quá tải tạm thời). Vui lòng thử kiểm tra lại sau vài giây.',
      });
    } catch (err) {
      const msg =
        err instanceof GeminiApiError
          ? err.userMessageVi
          : err instanceof Error
            ? err.message
            : 'Lỗi không xác định khi tải danh sách model.';
      setModelFetchStatus({ ok: false, message: msg });
    } finally {
      setLoadingModels(false);
      setProbeProgress(null);
    }
  };

  const handleTestModel = async (slot: 'chat' | 'lite' | 'report', modelName: string) => {
    setTestStates((prev) => ({ ...prev, [slot]: { loading: true } }));
    try {
      const res = await testModelConnection(settings.apiKey, modelName);
      setTestStates((prev) => ({
        ...prev,
        [slot]: {
          loading: false,
          ok: true,
          message: `Hoạt động tốt (${res.latencyMs}ms)`,
        },
      }));
    } catch (err) {
      const msg =
        err instanceof GeminiApiError
          ? err.userMessageVi
          : err instanceof Error
            ? err.message
            : 'Kiểm tra thất bại.';
      setTestStates((prev) => ({
        ...prev,
        [slot]: { loading: false, ok: false, message: msg },
      }));
    }
  };

  const handleTestBrowserTts = () => {
    setTtsFeedback(null);
    cancelAllSpeech(previewAudioRef.current);
    setTtsTesting(true);
    speakWithBrowserTts(
      'Hello! Welcome to SpeakFlow AI. Let us practice speaking English naturally today.',
      {
        voiceURI: settings.browserVoiceURI,
        accent: settings.browserAccent,
        rate: settings.speechRate,
      },
      {
        onEnd: () => setTtsTesting(false),
        onError: (msg) => {
          setTtsTesting(false);
          setTtsFeedback(msg);
        },
      }
    );
  };

  const handleTestGeminiTts = async () => {
    setTtsFeedback(null);
    cancelAllSpeech(previewAudioRef.current);
    if (!settings.apiKey.trim()) {
      setTtsFeedback('Vui lòng nhập Gemini API Key trước khi nghe thử giọng AI Gemini.');
      return;
    }
    setTtsTesting(true);
    try {
      const { result: blob, usedModel, switched } = await runWithAutoModelFallback({
        primaryModel: settings.geminiTtsModel,
        availableModels: settings.availableTtsModels,
        kind: 'tts',
        executor: (model, tuning) =>
          synthesizeGeminiTts({
            apiKey: settings.apiKey,
            model,
            voiceName: settings.geminiVoiceName,
            text: 'Hello! Welcome to SpeakFlow AI. Your English speaking partner is ready.',
            tuning,
          }),
        onModelSwitched: (_from, to) => {
          onUpdateSettings({ geminiTtsModel: to });
        },
        onModelPermanentlyRemoved: (dead) => {
          onUpdateSettings({
            availableTtsModels: settings.availableTtsModels.filter((m) => m !== dead),
          });
        },
      });
      if (switched) {
        setTtsFeedback(`Đã tự động chuyển sang model TTS khả dụng: ${usedModel}`);
      }
      if (previewBlobUrlRef.current) {
        URL.revokeObjectURL(previewBlobUrlRef.current);
      }
      const url = URL.createObjectURL(blob);
      previewBlobUrlRef.current = url;
      const audio = previewAudioRef.current;
      if (audio) {
        audio.src = url;
        audio.onended = () => setTtsTesting(false);
        audio.onerror = () => {
          setTtsTesting(false);
          setTtsFeedback('Không thể phát âm thanh trả về trên trình duyệt này.');
        };
        await audio.play();
      } else {
        setTtsTesting(false);
      }
    } catch (err) {
      setTtsTesting(false);
      const msg =
        err instanceof GeminiApiError
          ? err.userMessageVi
          : err instanceof Error
            ? err.message
            : 'Không thể tạo giọng đọc Gemini TTS.';
      setTtsFeedback(`${msg} (Trong buổi nói, hệ thống sẽ tự dự phòng sang Giọng trình duyệt.)`);
    }
  };

  const handleExportBackup = async () => {
    setBackupMessage(null);
    try {
      const payload = await buildBackupPayload();
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const dateStr = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `speakflow-backup-${dateStr}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setBackupMessage({
        ok: true,
        text: `Đã xuất ${payload.sessions.length} buổi học và ${payload.customScenarios.length} kịch bản tự tạo (không bao gồm API Key).`,
      });
    } catch {
      setBackupMessage({ ok: false, text: 'Không thể xuất file sao lưu.' });
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBackupMessage(null);
    try {
      const text = await file.text();
      const payload = validateBackupJson(text);
      const res = await importBackupPayload(payload);
      await onBackupImported();
      setBackupMessage({
        ok: true,
        text: `Đã nhập thành công: thêm mới ${res.addedSessions} buổi học và ${res.addedScenarios} kịch bản (tự bỏ qua mục trùng lặp).`,
      });
    } catch (err) {
      setBackupMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'File sao lưu không hợp lệ.',
      });
    }
  };

  const chatModelList =
    settings.availableChatModels.length > 0
      ? settings.availableChatModels
      : [
          'gemini-3.1-flash-lite',
          'gemini-flash-lite-latest',
          'gemini-3-flash-preview',
          'gemini-3.5-flash-lite',
          'gemini-3.1-flash-lite-preview',
        ];

  const ttsModelList =
    settings.availableTtsModels.length > 0
      ? settings.availableTtsModels
      : [
          'gemini-3.1-flash-tts-preview',
          'gemini-3.8-flash-tts',
          'gemini-3.8-flash-lite-tts',
          'gemini-2.5-flash-preview-tts',
        ];

  const renderModelRow = (
    slot: 'chat' | 'lite' | 'report',
    label: string,
    hint: string,
    value: string,
    onChange: (val: string) => void,
    disabled = false
  ) => {
    const status = testStates[slot];
    const inList = chatModelList.includes(value);
    return (
      <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-900/50">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{label}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">{hint}</p>
          </div>
          <button
            type="button"
            disabled={disabled || status.loading || !value.trim()}
            onClick={() => handleTestModel(slot, value)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-xs font-medium text-indigo-700 transition hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-indigo-800 dark:bg-slate-800 dark:text-indigo-300 dark:hover:bg-slate-700"
          >
            {status.loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            Test thử
          </button>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <select
            aria-label={`${label} (danh sách)`}
            disabled={disabled}
            value={inList ? value : '__custom__'}
            onChange={(e) => {
              if (e.target.value !== '__custom__') onChange(e.target.value);
            }}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900 focus:border-indigo-500 focus:outline-none disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          >
            {chatModelList.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
            {!inList && <option value="__custom__">Tùy chỉnh ({value || 'chưa nhập'})</option>}
          </select>

          <input
            type="text"
            aria-label={`${label} (tự nhập)`}
            disabled={disabled}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder="Hoặc tự nhập tên model..."
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
        </div>

        {status.message && (
          <p
            className={`flex items-start gap-1.5 text-xs ${
              status.ok
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {status.ok ? (
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            ) : (
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            )}
            <span>{status.message}</span>
          </p>
        )}
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6 pb-8">
      <audio ref={previewAudioRef} className="hidden" />

      <div>
        <h1 className="text-xl font-bold text-slate-900 dark:text-white sm:text-2xl">
          Cài đặt hệ thống
        </h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Chạy 100% trên thiết bị của bạn — API Key chỉ lưu cục bộ trong LocalStorage trình duyệt.
        </p>
      </div>

      {/* Section 1: API Key & Dynamic Model Discovery */}
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Kết nối Google Gemini API (Miễn phí)
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setShowKeyGuide((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
          >
            <HelpCircle className="h-3.5 w-3.5" />
            {showKeyGuide ? 'Ẩn hướng dẫn' : 'Cách lấy key 0đ'}
          </button>
        </div>

        {showKeyGuide && (
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3.5 text-xs leading-relaxed text-indigo-950 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-200">
            <p className="font-semibold">3 bước lấy Gemini API Key miễn phí:</p>
            <ol className="mt-1.5 list-decimal space-y-1 pl-4">
              <li>
                Truy cập{' '}
                <a
                  href="https://aistudio.google.com/apikey"
                  target="_blank"
                  rel="noreferrer"
                  className="font-semibold underline"
                >
                  aistudio.google.com
                </a>{' '}
                và đăng nhập tài khoản Google.
              </li>
              <li>
                Nhấn <strong>Get API key → Create API key</strong> (chọn gói miễn phí, không cần thẻ tín dụng).
              </li>
              <li>
                Sao chép khóa dán vào ô bên dưới rồi nhấn <strong>Kiểm tra kết nối &amp; Tải Model</strong>.
              </li>
            </ol>
          </div>
        )}

        <div className="flex flex-col gap-2.5 sm:flex-row">
          <div className="relative flex-1">
            <input
              type={showKey ? 'text' : 'password'}
              value={settings.apiKey}
              onChange={(e) => {
                clearModelHealthCache();
                onUpdateSettings({ apiKey: e.target.value });
              }}
              placeholder="Dán Gemini API Key của bạn (AIza...)"
              autoComplete="off"
              className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-3.5 pr-11 text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <button
              type="button"
              aria-label={showKey ? 'Ẩn API Key' : 'Hiện API Key'}
              onClick={() => setShowKey((s) => !s)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>

          <button
            type="button"
            disabled={loadingModels || !settings.apiKey.trim()}
            onClick={handleFetchModels}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loadingModels ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
            {loadingModels && probeProgress
              ? `Đang lọc model (${probeProgress.checked}/${probeProgress.total})...`
              : 'Kiểm tra kết nối & Tải Model'}
          </button>
        </div>

        {modelFetchStatus && (
          <div
            className={`space-y-1.5 rounded-xl p-3 text-xs ${
              modelFetchStatus.ok
                ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                : 'bg-rose-50 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300'
            }`}
          >
            <div className="flex items-start gap-2">
              {modelFetchStatus.ok ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span>{modelFetchStatus.message}</span>
            </div>
            {modelFetchStatus.ok && settings.availableChatModels.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pl-6 pt-0.5">
                {settings.availableChatModels.map((m) => (
                  <span
                    key={m}
                    className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-200"
                  >
                    <span>{m}</span>
                    {verifiedLatencies[m] ? (
                      <span className="opacity-70">({verifiedLatencies[m]}ms)</span>
                    ) : null}
                  </span>
                ))}
              </div>
            )}
            {removedSummary.length > 0 && (
              <div className="pl-6">
                <button
                  type="button"
                  onClick={() => setShowRemovedList((v) => !v)}
                  className="font-semibold underline"
                >
                  {showRemovedList
                    ? 'Ẩn danh sách model đã loại bỏ'
                    : `Xem ${removedSummary.length} model đã tự loại bỏ`}
                </button>
                {showRemovedList && (
                  <ul className="mt-1.5 max-h-36 space-y-0.5 overflow-y-auto text-[11px] opacity-90">
                    {removedSummary.map((r) => (
                      <li key={r.name}>
                        <code>{r.name}</code> — {r.reason}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Section 2: 3 Independent Model Selectors */}
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900 sm:p-5">
        <div className="flex items-center gap-2">
          <Sliders className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Quản lý đa Model (Tối ưu gói Free Tier)
          </h2>
        </div>

        {renderModelRow(
          'chat',
          '1. Model hội thoại chính (nghe audio & giữ vai)',
          'Ưu tiên dòng Flash mới nhất có hỗ trợ âm thanh mượt và hạn mức miễn phí cao.',
          settings.chatModel,
          (chatModel) => onUpdateSettings({ chatModel })
        )}

        {renderModelRow(
          'lite',
          '2. Model gợi ý ý tưởng & dịch nhanh (text-only siêu nhanh)',
          'Dùng cho Nút cứu nguy khi bí từ để tiết kiệm hạn mức cho model hội thoại chính.',
          settings.liteModel,
          (liteModel) => onUpdateSettings({ liteModel })
        )}

        {/* Report model with default ON "Use same as main chat model" */}
        <div className="space-y-2.5">
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-900/50">
            <input
              type="checkbox"
              checked={settings.useSameModelForReport}
              onChange={(e) => onUpdateSettings({ useSameModelForReport: e.target.checked })}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <div className="text-sm">
              <p className="font-semibold text-slate-900 dark:text-slate-100">
                Dùng chung với Model hội thoại chính cho báo cáo cuối buổi
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Khuyên bật sẵn để tránh lỗi 429 (limit: 0) / 403 trên các Project Free Tier mới khi gọi dòng Pro.
              </p>
            </div>
          </label>

          {!settings.useSameModelForReport &&
            renderModelRow(
              'report',
              '3. Model chấm báo cáo cuối buổi (phân tích sâu, 1 lượt/buổi)',
              'Tắt tùy chọn dùng chung ở trên để chọn riêng model Pro hoặc model bạn muốn.',
              settings.reportModel,
              (reportModel) => onUpdateSettings({ reportModel })
            )}
        </div>

        {/* Reduce Thinking toggle */}
        <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border border-slate-200 p-3.5 dark:border-slate-800">
          <div>
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Giảm suy luận khi hội thoại để phản hồi nhanh
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Mặc định bật: tự gửi <code>thinkingLevel: MINIMAL</code> (Gemini 3+) hoặc <code>thinkingBudget: 0</code> (2.5) giúp phản hồi nhanh hơn 3–4 lần. Nếu model không hỗ trợ sẽ tự bỏ qua.
            </p>
          </div>
          <input
            type="checkbox"
            checked={settings.reduceThinking}
            onChange={(e) => onUpdateSettings({ reduceThinking: e.target.checked })}
            className="mt-1 h-4 w-4 shrink-0 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
          />
        </label>
      </section>

      {/* Section 3: Dual TTS Engine */}
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900 sm:p-5">
        <div className="flex items-center gap-2">
          <Volume2 className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Nguồn giọng đọc AI (Dual TTS Engine)
          </h2>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => onUpdateSettings({ ttsMode: 'browser' })}
            className={`rounded-xl border p-3.5 text-left transition ${
              settings.ttsMode === 'browser'
                ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40'
                : 'border-slate-200 hover:border-slate-300 dark:border-slate-800'
            }`}
          >
            <p className="text-sm font-semibold text-slate-900 dark:text-white">
              Giọng trình duyệt (Mặc định)
            </p>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Web Speech API — Miễn phí 0đ không giới hạn lượt đọc, phản hồi tức thì.
            </p>
          </button>

          <button
            type="button"
            onClick={() => onUpdateSettings({ ttsMode: 'gemini' })}
            className={`rounded-xl border p-3.5 text-left transition ${
              settings.ttsMode === 'gemini'
                ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40'
                : 'border-slate-200 hover:border-slate-300 dark:border-slate-800'
            }`}
          >
            <p className="text-sm font-semibold text-slate-900 dark:text-white">
              Giọng AI Gemini (Nâng cao)
            </p>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Tự nhiên hơn nhưng thêm ~2–4 giây tạo âm thanh. Tự dự phòng sang giọng trình duyệt nếu lỗi 429/403.
            </p>
          </button>
        </div>

        {settings.ttsMode === 'browser' ? (
          <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-900/50">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                  Giọng vùng miền
                </label>
                <select
                  value={settings.browserAccent}
                  onChange={(e) =>
                    onUpdateSettings({
                      browserAccent: e.target.value as BrowserAccent,
                      browserVoiceURI: '',
                    })
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="en-US">Anh – Mỹ (en-US)</option>
                  <option value="en-GB">Anh – Anh (en-GB)</option>
                  <option value="en-AU">Anh – Úc (en-AU)</option>
                  <option value="all">Tất cả giọng tiếng Anh</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                  Chọn giọng cụ thể ({filteredVoices.length} giọng)
                </label>
                <select
                  value={settings.browserVoiceURI}
                  onChange={(e) => onUpdateSettings({ browserVoiceURI: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="">Tự chọn giọng tốt nhất</option>
                  {filteredVoices.map((v) => (
                    <option key={v.voiceURI} value={v.voiceURI}>
                      {v.name} ({v.lang})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-600 dark:text-slate-300">
                  Tốc độ đọc mặc định
                </span>
                <span className="font-semibold text-indigo-600 dark:text-indigo-400">
                  {settings.speechRate.toFixed(2)}x
                </span>
              </div>
              <input
                type="range"
                min={0.7}
                max={1.3}
                step={0.05}
                value={settings.speechRate}
                onChange={(e) => onUpdateSettings({ speechRate: Number(e.target.value) })}
                className="w-full accent-indigo-600"
              />
            </div>

            <button
              type="button"
              onClick={handleTestBrowserTts}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              <Volume2 className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              {ttsTesting ? 'Đang phát mẫu...' : 'Nghe thử giọng trình duyệt'}
            </button>
          </div>
        ) : (
          <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-900/50">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                  Model Gemini TTS
                </label>
                <select
                  value={
                    ttsModelList.includes(settings.geminiTtsModel)
                      ? settings.geminiTtsModel
                      : '__custom__'
                  }
                  onChange={(e) => {
                    if (e.target.value !== '__custom__') {
                      onUpdateSettings({ geminiTtsModel: e.target.value });
                    }
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {ttsModelList.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                  {!ttsModelList.includes(settings.geminiTtsModel) && (
                    <option value="__custom__">Tùy chỉnh ({settings.geminiTtsModel})</option>
                  )}
                </select>
                <input
                  type="text"
                  value={settings.geminiTtsModel}
                  onChange={(e) => onUpdateSettings({ geminiTtsModel: e.target.value })}
                  placeholder="Tên model TTS tùy chỉnh..."
                  className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                  Giọng đọc (chọn sẵn hoặc tự gõ)
                </label>
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {GEMINI_VOICE_PRESETS.map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => onUpdateSettings({ geminiVoiceName: v })}
                      className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                        settings.geminiVoiceName === v
                          ? 'bg-indigo-600 text-white'
                          : 'bg-white text-slate-700 ring-1 ring-slate-300 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700'
                      }`}
                    >
                      {v}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={settings.geminiVoiceName}
                  onChange={(e) => onUpdateSettings({ geminiVoiceName: e.target.value })}
                  placeholder="Zephyr, Puck, Kore, Aoede, Charon..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            <button
              type="button"
              disabled={ttsTesting}
              onClick={handleTestGeminiTts}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              {ttsTesting ? (
                <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
              ) : (
                <Volume2 className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              )}
              {ttsTesting ? 'Đang tổng hợp & phát...' : 'Nghe thử giọng AI Gemini'}
            </button>
          </div>
        )}

        {ttsFeedback && (
          <p className="text-xs text-amber-700 dark:text-amber-300">{ttsFeedback}</p>
        )}
      </section>

      {/* Section 4: Hands-Free Calibration */}
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900 sm:p-5">
        <div className="flex items-center gap-2">
          <Mic className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Cài đặt chế độ Rảnh tay (Hands-free)
          </h2>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className="font-medium text-slate-600 dark:text-slate-300">
                Thời gian chờ im lặng để tự gửi câu
              </span>
              <span className="font-semibold text-indigo-600 dark:text-indigo-400">
                {(settings.handsFreeSilenceMs / 1000).toFixed(1)} giây
              </span>
            </div>
            <input
              type="range"
              min={1500}
              max={4000}
              step={100}
              value={settings.handsFreeSilenceMs}
              onChange={(e) => onUpdateSettings({ handsFreeSilenceMs: Number(e.target.value) })}
              className="w-full accent-indigo-600"
            />
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Mặc định 2.2s. Tăng lên nếu bạn hay ngập ngừng suy nghĩ giữa câu.
            </p>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className="font-medium text-slate-600 dark:text-slate-300">
                Độ nhạy micro (ngưỡng RMS)
              </span>
              <span className="font-semibold text-indigo-600 dark:text-indigo-400">
                {settings.micThreshold.toFixed(3)}
              </span>
            </div>
            <input
              type="range"
              min={0.01}
              max={0.12}
              step={0.005}
              value={settings.micThreshold}
              onChange={(e) => onUpdateSettings({ micThreshold: Number(e.target.value) })}
              className="w-full accent-indigo-600"
            />
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Phòng yên tĩnh: 0.015–0.03. Quán cà phê / nơi ồn: tăng lên 0.05–0.09.
            </p>
          </div>
        </div>
      </section>

      {/* Section 5: Backup & Device Transfer */}
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900 sm:p-5">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Sao lưu &amp; Chuyển thiết bị
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Xuất lịch sử luyện tập và kịch bản tự tạo ra file <code>.json</code> (tuyệt đối không kèm API Key).
          </p>
        </div>

        {!settings.dismissedIosNotice && (
          <div className="flex items-start justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200">
            <p>
              <strong>Mẹo cho người dùng iPhone (Safari iOS):</strong> Hãy cài ứng dụng ra Màn hình chính hoặc xuất file sao lưu định kỳ để tránh việc Safari tự dọn dữ liệu cục bộ nếu nhiều ngày không mở lại.
            </p>
            <button
              type="button"
              aria-label="Đóng lưu ý iOS"
              onClick={() => onUpdateSettings({ dismissedIosNotice: true })}
              className="rounded p-1 hover:bg-amber-200/50 dark:hover:bg-amber-900/50"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={handleExportBackup}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            <Download className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            Xuất file sao lưu (.json)
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            <Upload className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            Nhập file sao lưu (.json)
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportFile}
            className="hidden"
          />
        </div>

        {backupMessage && (
          <p
            className={`text-xs font-medium ${
              backupMessage.ok
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {backupMessage.text}
          </p>
        )}
      </section>
    </div>
  );
};
