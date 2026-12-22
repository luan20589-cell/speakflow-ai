import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Captions,
  CaptionsOff,
  CheckSquare,
  Clock,
  Hand,
  Keyboard,
  Languages,
  Lightbulb,
  Loader2,
  Mic,
  MicOff,
  Radio,
  RefreshCw,
  Send,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  CefrLevel,
  ConversationTurn,
  IdeaHintItem,
  QuickTranslateItem,
  Scenario,
} from '../types';
import { LEVEL_CONFIGS } from '../data/scenarios';
import {
  blobToCleanBase64,
  cancelAllSpeech,
  cleanMimeTypeForGemini,
  getOrCreateAudioContext,
  pickRecorderMimeType,
  releaseScreenWakeLock,
  requestScreenWakeLock,
  speakWithBrowserTts,
  type BrowserSpeakHandle,
} from '../lib/audio';
import {
  fetchIdeaHint,
  fetchQuickTranslate,
  GeminiApiError,
  generateOpeningLine,
  runWithAutoModelFallback,
  sendConversationTurn,
  synthesizeGeminiTts,
} from '../lib/gemini';
import { getNextFallbackChatModel } from '../lib/models';

type RoomState = 'IDLE' | 'LISTENING' | 'PROCESSING' | 'SPEAKING';
type SpeakMode = 'ptt' | 'handsfree';

interface PendingTurnPayload {
  kind: 'opening' | 'turn';
  inputType?: 'audio' | 'text';
  audioBase64?: string;
  audioMimeType?: string;
  audioUrl?: string;
  userText?: string;
}

interface ConversationRoomProps {
  scenario: Scenario;
  level: CefrLevel;
  settings: AppSettings;
  audioElementRef: React.RefObject<HTMLAudioElement | null>;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onExit: () => void;
  onFinishSession: (turns: ConversationTurn[], durationSec: number) => void;
  onOpenSettings: () => void;
}

const STATE_META: Record<RoomState, { label: string; color: string; hint: string }> = {
  IDLE: {
    label: 'Sẵn sàng',
    color: 'text-slate-600 dark:text-slate-300',
    hint: 'Nhấn giữ hoặc bấm nút Micro để nói, hoặc chuyển sang Rảnh tay',
  },
  LISTENING: {
    label: 'Đang lắng nghe...',
    color: 'text-rose-600 dark:text-rose-400',
    hint: 'Hãy nói tiếng Anh tự nhiên',
  },
  PROCESSING: {
    label: 'AI đang suy nghĩ...',
    color: 'text-indigo-600 dark:text-indigo-400',
    hint: 'Đang lắng nghe & chuẩn bị phản hồi nhập vai',
  },
  SPEAKING: {
    label: 'AI đang trả lời...',
    color: 'text-emerald-600 dark:text-emerald-400',
    hint: 'Micro đã tạm ngắt chống vọng. Bấm "Ngắt lời" nếu muốn nói ngay',
  },
};

export const ConversationRoom: React.FC<ConversationRoomProps> = ({
  scenario,
  level,
  settings,
  audioElementRef,
  onUpdateSettings,
  onExit,
  onFinishSession,
  onOpenSettings,
}) => {
  const [roomState, setRoomState] = useState<RoomState>('IDLE');
  const [speakMode, setSpeakMode] = useState<SpeakMode>('ptt');
  const [turns, setTurns] = useState<ConversationTurn[]>([]);
  const [showSubtitles, setShowSubtitles] = useState(true);
  const [showTextInput, setShowTextInput] = useState(false);
  const [textDraft, setTextDraft] = useState('');
  const [rmsLevel, setRmsLevel] = useState(0);
  const [toastNotice, setToastNotice] = useState<string | null>(null);
  const [lastReplyLatencyMs, setLastReplyLatencyMs] = useState<number | null>(null);

  const [errorBanner, setErrorBanner] = useState<{
    message: string;
    canFallback429: boolean;
    needsKey?: boolean;
  } | null>(null);
  const [pendingRetry, setPendingRetry] = useState<PendingTurnPayload | null>(null);
  const triedFallbackModelsRef = useRef<string[]>([]);

  // Rescue Drawer state
  const [rescueOpen, setRescueOpen] = useState(false);
  const [rescueTab, setRescueTab] = useState<'idea' | 'translate'>('idea');
  const [ideaLoading, setIdeaLoading] = useState(false);
  const [ideas, setIdeas] = useState<IdeaHintItem[]>([]);
  const [ideaError, setIdeaError] = useState<string | null>(null);
  const [vnInput, setVnInput] = useState('');
  const [transLoading, setTransLoading] = useState(false);
  const [translations, setTranslations] = useState<QuickTranslateItem[]>([]);
  const [transError, setTransError] = useState<string | null>(null);

  // IELTS Cue Card & 1-min optional prep timer
  const [showCueCard, setShowCueCard] = useState(Boolean(scenario.ieltsCueCard));
  const [prepSeconds, setPrepSeconds] = useState<number | null>(null);

  // Session timer
  const sessionStartRef = useRef<number>(Date.now());
  const [elapsedSec, setElapsedSec] = useState(0);

  // Strict Audio Engine refs
  const roomStateRef = useRef<RoomState>('IDLE');
  const speakModeRef = useRef<SpeakMode>('ptt');
  const rescueOpenRef = useRef(false);
  const turnsRef = useRef<ConversationTurn[]>([]);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordingStartedAtRef = useRef<number>(0);
  const discardNextRecordingRef = useRef<boolean>(false);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const cooldownTimerRef = useRef<number | null>(null);
  const browserSpeakRef = useRef<BrowserSpeakHandle | null>(null);
  const ttsBlobUrlRef = useRef<string | null>(null);
  const pointerHoldStartRef = useRef<number>(0);
  const pttHoldModeRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);
  const subtitleEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    roomStateRef.current = roomState;
  }, [roomState]);

  useEffect(() => {
    speakModeRef.current = speakMode;
  }, [speakMode]);

  useEffect(() => {
    rescueOpenRef.current = rescueOpen;
  }, [rescueOpen]);

  useEffect(() => {
    turnsRef.current = turns;
    subtitleEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [turns]);

  // Session elapsed timer
  useEffect(() => {
    const id = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - sessionStartRef.current) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // IELTS 1-minute prep timer
  useEffect(() => {
    if (prepSeconds === null || prepSeconds <= 0) return;
    const id = window.setTimeout(() => {
      setPrepSeconds((s) => (s !== null && s > 0 ? s - 1 : 0));
    }, 1000);
    return () => window.clearTimeout(id);
  }, [prepSeconds]);

  // Screen WakeLock while inside Conversation Room
  useEffect(() => {
    let active = true;
    let sentinel: Awaited<ReturnType<typeof requestScreenWakeLock>> = null;
    requestScreenWakeLock().then((s) => {
      if (active) sentinel = s;
      else void releaseScreenWakeLock(s);
    });
    return () => {
      active = false;
      void releaseScreenWakeLock(sentinel);
    };
  }, []);

  const stopMicHardware = useCallback((discardRecording = true) => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    if (cooldownTimerRef.current !== null) {
      window.clearTimeout(cooldownTimerRef.current);
      cooldownTimerRef.current = null;
    }

    discardNextRecordingRef.current = discardRecording;

    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // Ignore stop errors
      }
    }
    mediaRecorderRef.current = null;

    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.disconnect();
      } catch {
        // Ignore
      }
      sourceNodeRef.current = null;
    }
    analyserRef.current = null;

    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
    setRmsLevel(0);
  }, []);

  const stopAiPlayback = useCallback(() => {
    browserSpeakRef.current?.cancel();
    browserSpeakRef.current = null;
    cancelAllSpeech(audioElementRef.current);
    if (ttsBlobUrlRef.current) {
      URL.revokeObjectURL(ttsBlobUrlRef.current);
      ttsBlobUrlRef.current = null;
    }
  }, [audioElementRef]);

  // Cleanup everything on unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopMicHardware(true);
      stopAiPlayback();
    };
  }, [stopMicHardware, stopAiPlayback]);

  // Compute effective speech rate based on user setting & CEFR level suggestion
  const effectiveSpeechRate = (() => {
    const levelRec = LEVEL_CONFIGS.find((l) => l.id === level)?.recommendedRate ?? 1.0;
    // Blend if user kept default 1.0, otherwise respect explicit slider
    return settings.speechRate === 1.0 ? levelRec : settings.speechRate;
  })();

  const startListeningRef = useRef<() => Promise<void>>(async () => {});

  const handleAfterAiSpeaks = useCallback(() => {
    if (!mountedRef.current) return;
    setRoomState('IDLE');
    roomStateRef.current = 'IDLE';

    // Anti-Echo 400ms cooldown before re-opening mic in Hands-free mode
    if (speakModeRef.current === 'handsfree' && !rescueOpenRef.current) {
      if (cooldownTimerRef.current !== null) {
        window.clearTimeout(cooldownTimerRef.current);
      }
      cooldownTimerRef.current = window.setTimeout(() => {
        if (
          mountedRef.current &&
          roomStateRef.current === 'IDLE' &&
          speakModeRef.current === 'handsfree' &&
          !rescueOpenRef.current
        ) {
          void startListeningRef.current();
        }
      }, 400);
    }
  }, []);

  const speakAiReply = useCallback(
    async (text: string) => {
      // Strictly shut down mic BEFORE AI speaks (Anti-Echo)
      stopMicHardware(true);
      stopAiPlayback();
      setRoomState('SPEAKING');
      roomStateRef.current = 'SPEAKING';

      const fallbackToBrowser = (reasonToast?: string) => {
        if (!mountedRef.current) return;
        if (reasonToast) {
          setToastNotice(reasonToast);
          window.setTimeout(() => {
            if (mountedRef.current) setToastNotice(null);
          }, 5000);
        }
        browserSpeakRef.current = speakWithBrowserTts(
          text,
          {
            voiceURI: settings.browserVoiceURI,
            accent: settings.browserAccent,
            rate: effectiveSpeechRate,
          },
          {
            onEnd: handleAfterAiSpeaks,
            onError: () => handleAfterAiSpeaks(),
          }
        );
      };

      if (settings.ttsMode === 'gemini' && settings.apiKey.trim()) {
        try {
          const { result: blob } = await runWithAutoModelFallback({
            primaryModel: settings.geminiTtsModel,
            availableModels: settings.availableTtsModels,
            kind: 'tts',
            executor: (ttsModel, tuning) =>
              synthesizeGeminiTts({
                apiKey: settings.apiKey,
                model: ttsModel,
                voiceName: settings.geminiVoiceName,
                text,
                tuning,
              }),
            onModelSwitched: (from, to, status) => {
              if (!mountedRef.current) return;
              onUpdateSettings({ geminiTtsModel: to });
              setToastNotice(
                `TTS ${from} bận/hết lượt (${status}) → chuyển nhanh sang ${to}.`
              );
              window.setTimeout(() => {
                if (mountedRef.current) setToastNotice(null);
              }, 3500);
            },
            onModelPermanentlyRemoved: (dead) => {
              if (!mountedRef.current) return;
              onUpdateSettings({
                availableTtsModels: settings.availableTtsModels.filter((m) => m !== dead),
              });
            },
          });
          if (!mountedRef.current || roomStateRef.current !== 'SPEAKING') return;
          const url = URL.createObjectURL(blob);
          ttsBlobUrlRef.current = url;
          const audioEl = audioElementRef.current;
          if (!audioEl) {
            fallbackToBrowser();
            return;
          }
          audioEl.src = url;
          audioEl.onended = () => {
            if (ttsBlobUrlRef.current === url) {
              URL.revokeObjectURL(url);
              ttsBlobUrlRef.current = null;
            }
            handleAfterAiSpeaks();
          };
          audioEl.onerror = () => {
            fallbackToBrowser('Không phát được âm thanh Gemini TTS — đã tự chuyển sang giọng trình duyệt.');
          };
          await audioEl.play();
          return;
        } catch {
          // Seamless non-blocking fallback to Browser TTS on 429/403/400/network
          fallbackToBrowser(
            'Gemini TTS tạm lỗi hoặc hết lượt miễn phí — đã tự chuyển sang Giọng trình duyệt.'
          );
          return;
        }
      }

      fallbackToBrowser();
    },
    [
      audioElementRef,
      effectiveSpeechRate,
      handleAfterAiSpeaks,
      settings.apiKey,
      settings.availableTtsModels,
      settings.browserAccent,
      settings.browserVoiceURI,
      settings.geminiTtsModel,
      settings.geminiVoiceName,
      settings.ttsMode,
      onUpdateSettings,
      stopAiPlayback,
      stopMicHardware,
    ]
  );

  const executeOpening = useCallback(
    async (overrideModel?: string) => {
      if (!settings.apiKey.trim()) {
        setErrorBanner({
          message: 'Bạn chưa nhập Gemini API Key. Hãy mở Cài đặt để dán API Key miễn phí rồi bắt đầu nói.',
          canFallback429: false,
          needsKey: true,
        });
        return;
      }

      const modelToUse = overrideModel ?? settings.chatModel;
      setErrorBanner(null);
      setPendingRetry(null);
      setRoomState('PROCESSING');
      roomStateRef.current = 'PROCESSING';

      try {
        const { result: reply } = await runWithAutoModelFallback({
          primaryModel: modelToUse,
          availableModels: settings.availableChatModels,
          kind: 'chat',
          executor: (candidateModel, tuning) =>
            generateOpeningLine({
              apiKey: settings.apiKey,
              model: candidateModel,
              scenario,
              level,
              reduceThinking: settings.reduceThinking,
              tuning,
            }),
          onModelSwitched: (from, to, status) => {
            if (!mountedRef.current) return;
            onUpdateSettings({ chatModel: to });
            setToastNotice(
              `${from} ${status === 429 ? 'hết lượt' : `bận (${status})`} → tự chuyển nhanh sang ${to}.`
            );
            window.setTimeout(() => {
              if (mountedRef.current) setToastNotice(null);
            }, 3500);
          },
          onModelPermanentlyRemoved: (dead) => {
            if (!mountedRef.current) return;
            onUpdateSettings({
              availableChatModels: settings.availableChatModels.filter((m) => m !== dead),
            });
          },
        });
        if (!mountedRef.current) return;
        const aiTurn: ConversationTurn = {
          id: `ai-${Date.now()}`,
          role: 'ai',
          text: reply,
          timestamp: Date.now(),
        };
        setTurns([aiTurn]);
        await speakAiReply(reply);
      } catch (err) {
        if (!mountedRef.current) return;
        setRoomState('IDLE');
        roomStateRef.current = 'IDLE';
        const isApiErr = err instanceof GeminiApiError;
        setErrorBanner({
          message: isApiErr ? err.userMessageVi : 'Không thể bắt đầu cuộc hội thoại.',
          canFallback429: isApiErr && err.isRetryableWithFallback,
        });
        if (isApiErr && err.isRetryableWithFallback) {
          setPendingRetry({ kind: 'opening' });
        }
      }
    },
    [
      level,
      onUpdateSettings,
      scenario,
      settings.apiKey,
      settings.availableChatModels,
      settings.chatModel,
      settings.reduceThinking,
      speakAiReply,
    ]
  );

  // Trigger AI opening greeting on mount
  const didInitRef = useRef(false);
  useEffect(() => {
    if (didInitRef.current) return;
    didInitRef.current = true;
    void executeOpening();
  }, [executeOpening]);

  const submitTurnPayload = useCallback(
    async (payload: PendingTurnPayload, overrideModel?: string) => {
      if (!settings.apiKey.trim()) {
        setErrorBanner({
          message: 'Thiếu Gemini API Key. Hãy vào Cài đặt để nhập key miễn phí.',
          canFallback429: false,
          needsKey: true,
        });
        return;
      }

      const modelToUse = overrideModel ?? settings.chatModel;
      setErrorBanner(null);
      setPendingRetry(null);
      setRoomState('PROCESSING');
      roomStateRef.current = 'PROCESSING';

      const turnStartedAt = performance.now();
      let earlyReplySpoken = false;
      const streamingAiTurnId = `ai-${Date.now() + 1}`;
      const streamingUserTurnId = `user-${Date.now()}`;

      try {
        const { result } = await runWithAutoModelFallback({
          primaryModel: modelToUse,
          availableModels: settings.availableChatModels,
          kind: 'chat',
          executor: (candidateModel, tuning) =>
            sendConversationTurn({
              apiKey: settings.apiKey,
              model: candidateModel,
              scenario,
              level,
              history: turnsRef.current,
              inputType: payload.inputType ?? 'audio',
              audioBase64: payload.audioBase64,
              audioMimeType: payload.audioMimeType,
              userText: payload.userText,
              reduceThinking: settings.reduceThinking,
              tuning,
              onAiReplyReady: (earlyReply) => {
                if (!mountedRef.current || earlyReplySpoken) return;
                earlyReplySpoken = true;
                setLastReplyLatencyMs(Math.round(performance.now() - turnStartedAt));
                const placeholderUserTurn: ConversationTurn = {
                  id: streamingUserTurnId,
                  role: 'user',
                  text:
                    payload.inputType === 'text'
                      ? (payload.userText ?? '').trim()
                      : '...',
                  timestamp: Date.now(),
                  inputType: payload.inputType ?? 'audio',
                  audioUrl: payload.audioUrl,
                };
                const earlyAiTurn: ConversationTurn = {
                  id: streamingAiTurnId,
                  role: 'ai',
                  text: earlyReply,
                  timestamp: Date.now() + 1,
                };
                setTurns((prev) => [...prev, placeholderUserTurn, earlyAiTurn]);
                void speakAiReply(earlyReply);
              },
            }),
          onModelSwitched: (from, to, status) => {
            if (!mountedRef.current) return;
            onUpdateSettings({ chatModel: to });
            setToastNotice(
              `${from} ${status === 429 ? 'hết lượt' : `bận (${status})`} → tự đổi sang ${to} (giữ nguyên hội thoại).`
            );
            window.setTimeout(() => {
              if (mountedRef.current) setToastNotice(null);
            }, 3500);
          },
          onModelPermanentlyRemoved: (dead) => {
            if (!mountedRef.current) return;
            onUpdateSettings({
              availableChatModels: settings.availableChatModels.filter((m) => m !== dead),
            });
          },
        });

        if (!mountedRef.current) return;

        if (!earlyReplySpoken) {
          setLastReplyLatencyMs(Math.round(performance.now() - turnStartedAt));
        }

        const userTurn: ConversationTurn = {
          id: streamingUserTurnId,
          role: 'user',
          text: result.user_transcript,
          timestamp: Date.now(),
          inputType: payload.inputType ?? 'audio',
          hiddenNote: result.hidden_note,
          audioUrl: payload.audioUrl,
        };

        const aiTurn: ConversationTurn = {
          id: streamingAiTurnId,
          role: 'ai',
          text: result.ai_reply,
          timestamp: Date.now() + 1,
        };

        if (earlyReplySpoken) {
          setTurns((prev) =>
            prev.map((t) =>
              t.id === streamingUserTurnId ? userTurn : t.id === streamingAiTurnId ? aiTurn : t
            )
          );
        } else {
          setTurns((prev) => [...prev, userTurn, aiTurn]);
          await speakAiReply(result.ai_reply);
        }
      } catch (err) {
        if (!mountedRef.current) return;
        if (earlyReplySpoken) {
          // Speech already started successfully; keep the conversation flowing smoothly
          return;
        }
        setRoomState('IDLE');
        roomStateRef.current = 'IDLE';
        const isApiErr = err instanceof GeminiApiError;
        setErrorBanner({
          message: isApiErr ? err.userMessageVi : 'Không thể gửi lượt nói lên Gemini.',
          canFallback429: isApiErr && err.isRetryableWithFallback,
        });
        // Preserve failed turn payload so 1-tap fallback retries WITHOUT losing conversation history
        setPendingRetry(payload);
      }
    },
    [
      level,
      onUpdateSettings,
      scenario,
      settings.apiKey,
      settings.availableChatModels,
      settings.chatModel,
      settings.reduceThinking,
      speakAiReply,
    ]
  );

  const handleFallbackModelAndRetry = () => {
    const nextModel = getNextFallbackChatModel(
      settings.chatModel,
      settings.availableChatModels,
      triedFallbackModelsRef.current
    );
    if (!nextModel) {
      setErrorBanner({
        message:
          'Tất cả các model dự phòng đều đã được thử. Bạn có thể đợi 1 phút hoặc kiểm tra mục Rate Limit tại Google AI Studio.',
        canFallback429: false,
      });
      return;
    }

    triedFallbackModelsRef.current = [...triedFallbackModelsRef.current, settings.chatModel];
    onUpdateSettings({ chatModel: nextModel });
    setToastNotice(`Đã chuyển sang model dự phòng: ${nextModel}`);
    window.setTimeout(() => {
      if (mountedRef.current) setToastNotice(null);
    }, 4500);

    if (pendingRetry?.kind === 'opening') {
      void executeOpening(nextModel);
    } else if (pendingRetry) {
      void submitTurnPayload(pendingRetry, nextModel);
    }
  };

  const finishRecordingAndSend = useCallback(() => {
    discardNextRecordingRef.current = false;
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        stopMicHardware(true);
      }
    }
  }, [stopMicHardware]);

  const startListening = useCallback(async () => {
    if (roomStateRef.current === 'PROCESSING' || roomStateRef.current === 'SPEAKING') return;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') return;

    setErrorBanner(null);

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch {
      setErrorBanner({
        message:
          'Không thể truy cập Micro. Vui lòng cấp quyền Micro cho trình duyệt (hoặc dùng nút Bàn phím để nhập chữ dự phòng).',
        canFallback429: false,
      });
      setSpeakMode('ptt');
      return;
    }

    if (!mountedRef.current) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    mediaStreamRef.current = stream;
    recordedChunksRef.current = [];
    discardNextRecordingRef.current = false;
    recordingStartedAtRef.current = Date.now();

    const chosenMime = pickRecorderMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = chosenMime
        ? new MediaRecorder(stream, {
            mimeType: chosenMime,
            audioBitsPerSecond: 32000,
          })
        : new MediaRecorder(stream, { audioBitsPerSecond: 32000 });
    } catch {
      recorder = new MediaRecorder(stream);
    }

    mediaRecorderRef.current = recorder;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        recordedChunksRef.current.push(ev.data);
      }
    };

    recorder.onstop = async () => {
      const durationMs = Date.now() - recordingStartedAtRef.current;
      const shouldDiscard = discardNextRecordingRef.current;
      const chunks = recordedChunksRef.current;
      const rawMime = recorder.mimeType || chosenMime || 'audio/webm';

      // Clean up mic stream tracks right away
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      if (sourceNodeRef.current) {
        try {
          sourceNodeRef.current.disconnect();
        } catch {}
        sourceNodeRef.current = null;
      }
      analyserRef.current = null;
      stream.getTracks().forEach((t) => t.stop());
      if (mediaStreamRef.current === stream) mediaStreamRef.current = null;
      if (mediaRecorderRef.current === recorder) mediaRecorderRef.current = null;
      setRmsLevel(0);

      if (!mountedRef.current || shouldDiscard) {
        return;
      }

      // Discard clips < 0.6s to avoid background noise and save free API quota
      if (durationMs < 600 || chunks.length === 0) {
        setRoomState('IDLE');
        roomStateRef.current = 'IDLE';
        setToastNotice('Đoạn thu quá ngắn (< 0.6 giây) nên đã bỏ qua để tiết kiệm lượt API.');
        window.setTimeout(() => {
          if (mountedRef.current) setToastNotice(null);
        }, 3000);
        if (speakModeRef.current === 'handsfree' && !rescueOpenRef.current) {
          cooldownTimerRef.current = window.setTimeout(() => {
            if (mountedRef.current && roomStateRef.current === 'IDLE' && speakModeRef.current === 'handsfree') {
              void startListeningRef.current();
            }
          }, 400);
        }
        return;
      }

      const blob = new Blob(chunks, { type: rawMime });
      const audioUrl = URL.createObjectURL(blob);
      const audioBase64 = await blobToCleanBase64(blob);
      const audioMimeType = cleanMimeTypeForGemini(rawMime);

      await submitTurnPayload({
        kind: 'turn',
        inputType: 'audio',
        audioBase64,
        audioMimeType,
        audioUrl,
      });
    };

    recorder.start(250);
    setRoomState('LISTENING');
    roomStateRef.current = 'LISTENING';

    // Real-time AnalyserNode RMS monitoring (visual waveform + Hands-free VAD)
    const audioCtx = getOrCreateAudioContext();
    if (audioCtx) {
      if (audioCtx.state === 'suspended') {
        void audioCtx.resume();
      }
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      sourceNodeRef.current = source;
      analyserRef.current = analyser;

      const dataArray = new Float32Array(analyser.fftSize);
      let hasDetectedSpeech = false;
      let silenceStartedAt: number | null = null;

      const loop = () => {
        if (!mountedRef.current || roomStateRef.current !== 'LISTENING' || !analyserRef.current) {
          return;
        }
        analyserRef.current.getFloatTimeDomainData(dataArray);
        let sumSq = 0;
        for (let i = 0; i < dataArray.length; i++) {
          sumSq += dataArray[i] * dataArray[i];
        }
        const rms = Math.sqrt(sumSq / dataArray.length);
        setRmsLevel(Math.min(1, rms * 6));

        // Hands-free VAD: start silence countdown ONLY AFTER user actually starts speaking
        if (speakModeRef.current === 'handsfree') {
          if (rms >= settings.micThreshold) {
            hasDetectedSpeech = true;
            silenceStartedAt = null;
          } else if (hasDetectedSpeech) {
            if (silenceStartedAt === null) {
              silenceStartedAt = Date.now();
            } else if (Date.now() - silenceStartedAt >= settings.handsFreeSilenceMs) {
              finishRecordingAndSend();
              return;
            }
          }
        }

        rafIdRef.current = requestAnimationFrame(loop);
      };
      rafIdRef.current = requestAnimationFrame(loop);
    }
  }, [finishRecordingAndSend, settings.handsFreeSilenceMs, settings.micThreshold, submitTurnPayload]);

  useEffect(() => {
    startListeningRef.current = startListening;
  }, [startListening]);

  // Toggle hands-free on/off safely
  const handleModeSwitch = (mode: SpeakMode) => {
    setSpeakMode(mode);
    speakModeRef.current = mode;
    if (mode === 'handsfree') {
      if (roomStateRef.current === 'IDLE' && !rescueOpenRef.current) {
        void startListening();
      }
    } else {
      if (roomStateRef.current === 'LISTENING') {
        stopMicHardware(true);
        setRoomState('IDLE');
        roomStateRef.current = 'IDLE';
      }
    }
  };

  // Pause Hands-free mic while Rescue Popup is open
  useEffect(() => {
    if (rescueOpen) {
      if (roomStateRef.current === 'LISTENING') {
        stopMicHardware(true);
        setRoomState('IDLE');
        roomStateRef.current = 'IDLE';
      }
    } else if (speakModeRef.current === 'handsfree' && roomStateRef.current === 'IDLE') {
      cooldownTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current && roomStateRef.current === 'IDLE' && speakModeRef.current === 'handsfree' && !rescueOpenRef.current) {
          void startListeningRef.current();
        }
      }, 300);
    }
  }, [rescueOpen, stopMicHardware]);

  // Interrupt AI ("Ngắt lời / Nói tiếp")
  const handleInterruptAi = () => {
    stopAiPlayback();
    setRoomState('IDLE');
    roomStateRef.current = 'IDLE';
    if (speakModeRef.current === 'handsfree' && !rescueOpenRef.current) {
      void startListening();
    }
  };

  // Push-to-Talk supporting BOTH hold-to-talk AND quick tap toggle
  const handleMicPointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    if (roomState === 'PROCESSING') return;
    if (roomState === 'SPEAKING') {
      handleInterruptAi();
      return;
    }
    if (speakMode === 'handsfree') {
      if (roomState === 'LISTENING') {
        finishRecordingAndSend();
      } else {
        void startListening();
      }
      return;
    }
    // PTT mode
    if (roomState === 'IDLE') {
      pointerHoldStartRef.current = Date.now();
      pttHoldModeRef.current = true;
      void startListening();
    } else if (roomState === 'LISTENING') {
      pttHoldModeRef.current = false;
      finishRecordingAndSend();
    }
  };

  const handleMicPointerUp = () => {
    if (speakMode !== 'ptt' || !pttHoldModeRef.current) return;
    const heldMs = Date.now() - pointerHoldStartRef.current;
    // If held >= 400ms, treat as Push-to-Hold and send on release; if quick tap < 400ms, keep recording until second tap!
    if (heldMs >= 400 && roomStateRef.current === 'LISTENING') {
      pttHoldModeRef.current = false;
      finishRecordingAndSend();
    } else {
      pttHoldModeRef.current = false;
    }
  };

  const handleSendTextFallback = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = textDraft.trim();
    if (!cleaned || roomState === 'PROCESSING') return;
    stopMicHardware(true);
    stopAiPlayback();
    setTextDraft('');
    await submitTurnPayload({
      kind: 'turn',
      inputType: 'text',
      userText: cleaned,
    });
  };

  // Rescue Drawer: Idea Hint & Quick Translate (uses Lite model with auto-failover)
  const handleLoadIdeas = async () => {
    setIdeaLoading(true);
    setIdeaError(null);
    try {
      const { result } = await runWithAutoModelFallback({
        primaryModel: settings.liteModel || settings.chatModel,
        availableModels: settings.availableChatModels,
        kind: 'lite',
        executor: (candidateLite, tuning) =>
          fetchIdeaHint({
            apiKey: settings.apiKey,
            liteModel: candidateLite,
            scenario,
            level,
            recentTurns: turns,
            tuning,
          }),
        onModelSwitched: (from, to, status) => {
          if (!mountedRef.current) return;
          onUpdateSettings({ liteModel: to });
          setToastNotice(
            `Model gợi ý ${from} bận (${status}) → chuyển sang ${to}.`
          );
          window.setTimeout(() => {
            if (mountedRef.current) setToastNotice(null);
          }, 3500);
        },
        onModelPermanentlyRemoved: (dead) => {
          if (!mountedRef.current) return;
          onUpdateSettings({
            availableChatModels: settings.availableChatModels.filter((m) => m !== dead),
          });
        },
      });
      setIdeas(result);
    } catch (err) {
      setIdeaError(
        err instanceof GeminiApiError ? err.userMessageVi : 'Không thể tải gợi ý ý tưởng.'
      );
    } finally {
      setIdeaLoading(false);
    }
  };

  const handleQuickTranslate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vnInput.trim()) return;
    setTransLoading(true);
    setTransError(null);
    try {
      const { result } = await runWithAutoModelFallback({
        primaryModel: settings.liteModel || settings.chatModel,
        availableModels: settings.availableChatModels,
        kind: 'lite',
        executor: (candidateLite, tuning) =>
          fetchQuickTranslate({
            apiKey: settings.apiKey,
            liteModel: candidateLite,
            scenario,
            level,
            recentTurns: turns,
            vietnamesePhrase: vnInput.trim(),
            tuning,
          }),
        onModelSwitched: (from, to, status) => {
          if (!mountedRef.current) return;
          onUpdateSettings({ liteModel: to });
          setToastNotice(
            `Model dịch nhanh ${from} bận (${status}) → chuyển sang ${to}.`
          );
          window.setTimeout(() => {
            if (mountedRef.current) setToastNotice(null);
          }, 3500);
        },
        onModelPermanentlyRemoved: (dead) => {
          if (!mountedRef.current) return;
          onUpdateSettings({
            availableChatModels: settings.availableChatModels.filter((m) => m !== dead),
          });
        },
      });
      setTranslations(result);
    } catch (err) {
      setTransError(
        err instanceof GeminiApiError ? err.userMessageVi : 'Không thể dịch nhanh lúc này.'
      );
    } finally {
      setTransLoading(false);
    }
  };

  const userTurnCount = turns.filter((t) => t.role === 'user').length;
  const formatClock = (sec: number) =>
    `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;

  const waveBars = [0.45, 0.78, 1.0, 0.85, 0.55, 0.9, 0.65];

  return (
    <div className="mx-auto flex h-full max-w-3xl flex-col overflow-hidden">
      {/* Top Room Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            aria-label="Quay lại sảnh"
            onClick={() => {
              stopMicHardware(true);
              stopAiPlayback();
              onExit();
            }}
            className="rounded-xl p-2 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="min-w-0">
            <h1 className="truncate text-sm font-bold text-slate-900 dark:text-white sm:text-base">
              {scenario.title}
            </h1>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">
              {level} • {formatClock(elapsedSec)} • {settings.chatModel}
              {lastReplyLatencyMs !== null
                ? ` • ${(lastReplyLatencyMs / 1000).toFixed(1)}s`
                : ''}
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={userTurnCount < 1 || roomState === 'PROCESSING'}
          onClick={() => {
            stopMicHardware(true);
            stopAiPlayback();
            onFinishSession(turns, Math.max(1, elapsedSec));
          }}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40 sm:px-3.5 sm:text-sm"
        >
          <CheckSquare className="h-4 w-4" />
          <span>Kết thúc &amp; Chấm điểm</span>
        </button>
      </div>

      {/* IELTS Part 2 Cue Card + Optional 1-min Prep Timer */}
      {scenario.ieltsCueCard && (
        <div className="mt-2.5 shrink-0 rounded-xl border border-indigo-200 bg-indigo-50/70 p-3 dark:border-indigo-900/60 dark:bg-indigo-950/40">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowCueCard((v) => !v)}
              className="text-xs font-bold text-indigo-800 dark:text-indigo-300"
            >
              Thẻ gợi ý IELTS Part 2 (Cue Card) {showCueCard ? '▲' : '▼'}
            </button>
            <button
              type="button"
              onClick={() => setPrepSeconds((s) => (s && s > 0 ? null : 60))}
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700"
            >
              <Clock className="h-3.5 w-3.5" />
              {prepSeconds !== null && prepSeconds > 0
                ? `Đang chuẩn bị: ${prepSeconds}s (Dừng)`
                : prepSeconds === 0
                  ? 'Hết 1 phút! Bắt đầu nói'
                  : 'Đồng hồ chuẩn bị 1 phút'}
            </button>
          </div>
          {showCueCard && (
            <div className="mt-2 text-xs text-indigo-950 dark:text-indigo-200">
              <p className="font-semibold">{scenario.ieltsCueCard.topic}</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {scenario.ieltsCueCard.bullets.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* Non-blocking Toast */}
      {toastNotice && (
        <div className="mt-2 shrink-0 rounded-xl bg-amber-100 px-3 py-2 text-xs font-medium text-amber-900 dark:bg-amber-950/70 dark:text-amber-200">
          {toastNotice}
        </div>
      )}

      {/* Error Banner with 1-tap 429 Fallback */}
      {errorBanner && (
        <div className="mt-2 shrink-0 space-y-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-200">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <p className="flex-1">{errorBanner.message}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {errorBanner.canFallback429 && (
              <button
                type="button"
                onClick={handleFallbackModelAndRetry}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Chuyển sang model dự phòng &amp; thử lại
              </button>
            )}
            {pendingRetry && !errorBanner.canFallback429 && (
              <button
                type="button"
                onClick={() =>
                  pendingRetry.kind === 'opening'
                    ? void executeOpening()
                    : void submitTurnPayload(pendingRetry)
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-700"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Thử gửi lại
              </button>
            )}
            {errorBanner.needsKey && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                Mở Cài đặt API Key
              </button>
            )}
          </div>
        </div>
      )}

      {/* Center Stage: Voice State Machine + Subtitles */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 py-3">
        {/* Live Waveform Orb */}
        <div className="flex shrink-0 flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white py-4 px-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="relative flex h-24 w-24 items-center justify-center">
            {(roomState === 'LISTENING' || roomState === 'SPEAKING') && (
              <span
                className={`animate-pulse-ring absolute inset-0 rounded-full ${
                  roomState === 'LISTENING' ? 'bg-rose-500/25' : 'bg-emerald-500/25'
                }`}
              />
            )}
            <div
              className={`relative flex h-20 w-20 items-center justify-center gap-1 rounded-full shadow-md transition-colors ${
                roomState === 'LISTENING'
                  ? 'bg-rose-600 text-white'
                  : roomState === 'SPEAKING'
                    ? 'bg-emerald-600 text-white'
                    : roomState === 'PROCESSING'
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              {roomState === 'PROCESSING' ? (
                <Loader2 className="h-8 w-8 animate-spin" />
              ) : (
                waveBars.map((base, idx) => {
                  const h =
                    roomState === 'LISTENING'
                      ? Math.max(10, Math.round(12 + base * rmsLevel * 34))
                      : roomState === 'SPEAKING'
                        ? Math.round(14 + base * 24)
                        : 10;
                  return (
                    <span
                      key={idx}
                      style={{ height: `${h}px` }}
                      className={`w-1.5 rounded-full bg-current transition-all duration-100 ${
                        roomState === 'SPEAKING' ? 'animate-pulse' : ''
                      }`}
                    />
                  );
                })
              )}
            </div>
          </div>

          <p className={`mt-2 text-sm font-bold ${STATE_META[roomState].color}`}>
            {STATE_META[roomState].label}
          </p>
          <p className="mt-0.5 text-center text-xs text-slate-500 dark:text-slate-400">
            {STATE_META[roomState].hint}
          </p>

          {roomState === 'SPEAKING' && (
            <button
              type="button"
              onClick={handleInterruptAi}
              className="mt-2.5 inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-emerald-50 px-3.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
            >
              <Square className="h-3 w-3 fill-current" />
              Ngắt lời / Nói tiếp
            </button>
          )}
        </div>

        {/* Subtitles Area */}
        {showSubtitles && (
          <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto rounded-2xl border border-slate-200 bg-white/80 p-3.5 dark:border-slate-800 dark:bg-slate-900/70">
            {turns.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-400">
                {roomState === 'PROCESSING'
                  ? 'Đang kết nối với nhân vật...'
                  : 'Cuộc hội thoại sẽ hiển thị tại đây.'}
              </p>
            ) : (
              turns.map((turn) => (
                <div
                  key={turn.id}
                  className={`flex ${turn.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                      turn.role === 'user'
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-100'
                    }`}
                  >
                    <p className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide opacity-75">
                      {turn.role === 'ai'
                        ? scenario.aiRole
                        : turn.inputType === 'text'
                          ? 'Bạn (nhập chữ)'
                          : 'Bạn'}
                    </p>
                    <p>{turn.text}</p>
                    {turn.role === 'ai' && (
                      <button
                        type="button"
                        onClick={() => void speakAiReply(turn.text)}
                        className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium opacity-75 hover:opacity-100"
                      >
                        <Volume2 className="h-3 w-3" />
                        Nghe lại
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
            <div ref={subtitleEndRef} />
          </div>
        )}
      </div>

      {/* Fallback Text Input */}
      {showTextInput && (
        <form
          onSubmit={handleSendTextFallback}
          className="mb-2 flex shrink-0 items-center gap-2 rounded-xl border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900"
        >
          <input
            type="text"
            value={textDraft}
            onChange={(e) => setTextDraft(e.target.value)}
            placeholder="Nhập câu tiếng Anh dự phòng..."
            className="flex-1 bg-transparent px-2 py-1 text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
          />
          <button
            type="submit"
            disabled={!textDraft.trim() || roomState === 'PROCESSING'}
            aria-label="Gửi tin nhắn"
            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>
      )}

      {/* Bottom Controls Dock */}
      <div className="shrink-0 space-y-2.5 border-t border-slate-200 pt-3 pb-safe dark:border-slate-800">
        <div className="flex items-center justify-between gap-2">
          {/* Speak Mode Toggle */}
          <div className="inline-flex rounded-xl bg-slate-200/70 p-1 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => handleModeSwitch('ptt')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                speakMode === 'ptt'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Hand className="h-3.5 w-3.5" />
              Nhấn nói
            </button>
            <button
              type="button"
              onClick={() => handleModeSwitch('handsfree')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                speakMode === 'handsfree'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Radio className="h-3.5 w-3.5" />
              Rảnh tay
            </button>
          </div>

          {/* Utility Buttons */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setRescueOpen(true);
                if (rescueTab === 'idea' && ideas.length === 0) {
                  void handleLoadIdeas();
                }
              }}
              className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200"
            >
              <Lightbulb className="h-3.5 w-3.5" />
              Bí từ
            </button>

            <button
              type="button"
              aria-label={showSubtitles ? 'Ẩn phụ đề' : 'Hiện phụ đề'}
              onClick={() => setShowSubtitles((v) => !v)}
              className="rounded-xl border border-slate-200 bg-white p-2 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              {showSubtitles ? <Captions className="h-4 w-4" /> : <CaptionsOff className="h-4 w-4" />}
            </button>

            <button
              type="button"
              aria-label="Nhập chữ dự phòng"
              onClick={() => setShowTextInput((v) => !v)}
              className={`rounded-xl border p-2 ${
                showTextInput
                  ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300'
                  : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
              }`}
            >
              <Keyboard className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Main Mic Action Button */}
        <div className="flex justify-center">
          <button
            type="button"
            disabled={roomState === 'PROCESSING'}
            onPointerDown={handleMicPointerDown}
            onPointerUp={handleMicPointerUp}
            className={`flex h-14 w-full max-w-sm select-none items-center justify-center gap-2.5 rounded-2xl text-sm font-bold text-white shadow-md transition active:scale-[0.98] disabled:opacity-50 ${
              roomState === 'LISTENING'
                ? 'bg-rose-600 hover:bg-rose-700'
                : roomState === 'SPEAKING'
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-indigo-600 hover:bg-indigo-700'
            }`}
          >
            {roomState === 'LISTENING' ? (
              <>
                <MicOff className="h-5 w-5" />
                {speakMode === 'handsfree' ? 'Gửi ngay (hoặc im lặng để tự gửi)' : 'Thả hoặc Bấm để gửi'}
              </>
            ) : roomState === 'SPEAKING' ? (
              <>
                <Square className="h-4 w-4 fill-current" />
                Ngắt lời AI để nói
              </>
            ) : (
              <>
                <Mic className="h-5 w-5" />
                {speakMode === 'handsfree' ? 'Bật micro Rảnh tay' : 'Nhấn giữ hoặc Bấm để nói'}
              </>
            )}
          </button>
        </div>
      </div>

      {/* Rescue Drawer (Idea Hint & Quick Translate using Lite model) */}
      {rescueOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-3 sm:items-center sm:p-4">
          <div className="max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Cứu nguy khi bí từ
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Micro tự tạm dừng khi mở cửa sổ này • Dùng model {settings.liteModel || settings.chatModel}
                </p>
              </div>
              <button
                type="button"
                aria-label="Đóng cửa sổ cứu nguy"
                onClick={() => setRescueOpen(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setRescueTab('idea')}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold ${
                  rescueTab === 'idea'
                    ? 'bg-white text-indigo-700 shadow-xs dark:bg-slate-700 dark:text-white'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Lightbulb className="h-3.5 w-3.5" />
                Gợi ý ý tưởng
              </button>
              <button
                type="button"
                onClick={() => setRescueTab('translate')}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold ${
                  rescueTab === 'translate'
                    ? 'bg-white text-indigo-700 shadow-xs dark:bg-slate-700 dark:text-white'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Languages className="h-3.5 w-3.5" />
                Dịch theo ngữ cảnh
              </button>
            </div>

            {rescueTab === 'idea' ? (
              <div className="mt-4 space-y-3">
                <button
                  type="button"
                  disabled={ideaLoading}
                  onClick={() => void handleLoadIdeas()}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {ideaLoading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <RefreshCw className="h-4 w-4" />
                  )}
                  {ideaLoading ? 'Đang gợi ý theo 3 lượt gần nhất...' : 'Lấy gợi ý mới cho lượt này'}
                </button>

                {ideaError && <p className="text-xs text-rose-600 dark:text-rose-400">{ideaError}</p>}

                <div className="space-y-2.5">
                  {ideas.map((item, i) => (
                    <div
                      key={i}
                      className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60"
                    >
                      <p className="text-xs font-semibold text-indigo-700 dark:text-indigo-400">
                        {i + 1}. {item.angle_vi}
                      </p>
                      <p className="mt-1 text-sm font-medium text-slate-900 dark:text-white">
                        “{item.sample_en}”
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {item.meaning_vi}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                <form onSubmit={handleQuickTranslate} className="flex gap-2">
                  <input
                    type="text"
                    value={vnInput}
                    onChange={(e) => setVnInput(e.target.value)}
                    placeholder="Gõ ý tiếng Việt bạn muốn nói..."
                    className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={transLoading || !vnInput.trim()}
                    className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {transLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Dịch'}
                  </button>
                </form>

                {transError && (
                  <p className="text-xs text-rose-600 dark:text-rose-400">{transError}</p>
                )}

                <div className="space-y-2.5">
                  {translations.map((item, i) => (
                    <div
                      key={i}
                      className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60"
                    >
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        {item.english}
                      </p>
                      <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                        {item.nuance_vi}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
