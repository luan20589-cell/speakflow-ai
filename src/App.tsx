import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AudioWaveform,
  BarChart3,
  Compass,
  KeyRound,
  Moon,
  Settings as SettingsIcon,
  Sun,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  CefrLevel,
  ConversationTurn,
  ReportData,
  Scenario,
  SessionRecord,
} from './types';
import {
  deleteCustomScenario,
  deleteSessionRecord,
  getAllCustomScenarios,
  getAllSessions,
  loadSettings,
  saveCustomScenario,
  saveSessionRecord,
  saveSettings,
} from './lib/storage';
import { unlockAudioPlayback } from './lib/audio';
import { GeminiApiError, generateSessionReport, runWithAutoModelFallback } from './lib/gemini';
import { getNextFallbackChatModel } from './lib/models';
import { RoleplayHub } from './components/RoleplayHub';
import { ConversationRoom } from './components/ConversationRoom';
import { createHistoricalReportProps, SessionReport } from './components/SessionReport';
import { ProgressDashboard } from './components/ProgressDashboard';
import { SettingsView } from './components/SettingsView';
import { InstallBanner } from './components/InstallBanner';

type AppView = 'hub' | 'room' | 'report' | 'progress' | 'settings';

interface ActiveReportState {
  loading: boolean;
  error: string | null;
  canRetryFallback: boolean;
  scenario: Scenario;
  level: CefrLevel;
  durationSec: number;
  turns: ConversationTurn[];
  hasAudioTurns: boolean;
  report: ReportData | null;
  triedModels: string[];
  isHistorical: boolean;
  returnView: 'hub' | 'progress';
}

export function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [view, setView] = useState<AppView>('hub');
  const [selectedLevel, setSelectedLevel] = useState<CefrLevel>('B1-B2');
  const [dismissedKeyBanner, setDismissedKeyBanner] = useState(false);

  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [customScenarios, setCustomScenarios] = useState<Scenario[]>([]);

  const [activeSession, setActiveSession] = useState<{
    scenario: Scenario;
    level: CefrLevel;
  } | null>(null);

  const [activeReport, setActiveReport] = useState<ActiveReportState | null>(null);

  // Shared audio element unlocked on user tap for iOS Safari
  const sharedAudioRef = useRef<HTMLAudioElement | null>(null);
  // Track transient RAM blob URLs from turns to revoke cleanly and prevent memory leaks
  const ramAudioUrlsRef = useRef<string[]>([]);

  const revokeAllRamAudioUrls = useCallback(() => {
    for (const url of ramAudioUrlsRef.current) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore
      }
    }
    ramAudioUrlsRef.current = [];
  }, []);

  const refreshLocalDb = useCallback(async () => {
    const [loadedSessions, loadedCustom] = await Promise.all([
      getAllSessions(),
      getAllCustomScenarios(),
    ]);
    setSessions(loadedSessions);
    setCustomScenarios(loadedCustom);
  }, []);

  useEffect(() => {
    void refreshLocalDb();
  }, [refreshLocalDb]);

  // Apply Light/Dark theme class to <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', settings.theme === 'dark');
  }, [settings.theme]);

  useEffect(() => {
    return () => {
      revokeAllRamAudioUrls();
    };
  }, [revokeAllRamAudioUrls]);

  const handleUpdateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);

  const handleStartSession = (scenario: Scenario, level: CefrLevel) => {
    // Release any previous session RAM audio URLs before starting a fresh session
    revokeAllRamAudioUrls();
    // Unlock AudioContext, <audio>, and speechSynthesis directly in user click gesture (iOS Safari)
    unlockAudioPlayback(sharedAudioRef.current);
    setActiveSession({ scenario, level });
    setView('room');
  };

  const runReportGeneration = useCallback(
    async (
      scenario: Scenario,
      level: CefrLevel,
      turns: ConversationTurn[],
      durationSec: number,
      modelOverride?: string,
      priorTried: string[] = []
    ) => {
      const hasAudioTurns = turns.some((t) => t.role === 'user' && t.inputType !== 'text');
      const targetModel =
        modelOverride ??
        (settings.useSameModelForReport ? settings.chatModel : settings.reportModel || settings.chatModel);

      setActiveReport({
        loading: true,
        error: null,
        canRetryFallback: false,
        scenario,
        level,
        durationSec,
        turns,
        hasAudioTurns,
        report: null,
        triedModels: [...priorTried, targetModel],
        isHistorical: false,
        returnView: 'hub',
      });
      setView('report');

      try {
        const { result: reportData } = await runWithAutoModelFallback({
          primaryModel: targetModel,
          availableModels: settings.availableChatModels,
          kind: 'report',
          executor: (candidateModel, tuning) =>
            generateSessionReport({
              apiKey: settings.apiKey,
              model: candidateModel,
              scenario,
              level,
              turns,
              hasAudioTurns,
              tuning,
            }),
          onModelSwitched: (_from, to) => {
            if (settings.useSameModelForReport) {
              handleUpdateSettings({ chatModel: to });
            } else {
              handleUpdateSettings({ reportModel: to });
            }
          },
          onModelPermanentlyRemoved: (dead) => {
            handleUpdateSettings({
              availableChatModels: settings.availableChatModels.filter((m) => m !== dead),
            });
          },
        });

        const record: SessionRecord = {
          session_id: `sf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          createdAt: Date.now(),
          durationSec,
          scenarioId: scenario.id,
          scenarioTitle: scenario.title,
          scenarioCategory: scenario.category,
          level,
          turns: turns.map(({ audioUrl: _drop, ...rest }) => rest),
          report: reportData,
          hasAudioTurns,
        };

        await saveSessionRecord(record);
        await refreshLocalDb();

        setActiveReport((prev) =>
          prev
            ? {
                ...prev,
                loading: false,
                report: reportData,
                error: null,
              }
            : null
        );
      } catch (err) {
        const isApiErr = err instanceof GeminiApiError;
        setActiveReport((prev) =>
          prev
            ? {
                ...prev,
                loading: false,
                error: isApiErr
                  ? err.userMessageVi
                  : 'Không thể tạo báo cáo đánh giá cuối buổi.',
                canRetryFallback: isApiErr && err.isRetryableWithFallback,
              }
            : null
        );
      }
    },
    [
      handleUpdateSettings,
      refreshLocalDb,
      settings.apiKey,
      settings.availableChatModels,
      settings.chatModel,
      settings.reportModel,
      settings.useSameModelForReport,
    ]
  );

  const handleFinishSession = (turns: ConversationTurn[], durationSec: number) => {
    if (!activeSession) return;
    // Register all RAM blob URLs from this session so they are revoked on next session
    ramAudioUrlsRef.current = turns
      .map((t) => t.audioUrl)
      .filter((u): u is string => Boolean(u));

    void runReportGeneration(activeSession.scenario, activeSession.level, turns, durationSec);
  };

  const handleRetryReportFallback = () => {
    if (!activeReport) return;
    const nextModel =
      !activeReport.triedModels.includes(settings.chatModel)
        ? settings.chatModel
        : getNextFallbackChatModel(
            settings.chatModel,
            settings.availableChatModels,
            activeReport.triedModels
          );

    if (!nextModel) {
      setActiveReport((prev) =>
        prev
          ? {
              ...prev,
              error:
                'Đã thử tất cả model dự phòng nhưng đều gặp giới hạn hạn mức. Hãy đợi 1 phút rồi thử lại.',
              canRetryFallback: false,
            }
          : null
      );
      return;
    }

    void runReportGeneration(
      activeReport.scenario,
      activeReport.level,
      activeReport.turns,
      activeReport.durationSec,
      nextModel,
      activeReport.triedModels
    );
  };

  const handleViewHistoricalSession = (record: SessionRecord) => {
    revokeAllRamAudioUrls();
    const props = createHistoricalReportProps(record);
    setActiveReport({
      loading: false,
      error: null,
      canRetryFallback: false,
      scenario: {
        id: record.scenarioId,
        category: record.scenarioCategory,
        title: record.scenarioTitle,
        description: '',
        aiRole: '',
        userRole: '',
        contextGoal: '',
        attitude: 'professional',
      },
      level: props.level,
      durationSec: props.durationSec,
      turns: props.turns,
      hasAudioTurns: props.hasAudioTurns,
      report: props.report,
      triedModels: [],
      isHistorical: true,
      returnView: 'progress',
    });
    setView('report');
  };

  const handleSaveCustomScenario = async (scenario: Scenario) => {
    await saveCustomScenario(scenario);
    await refreshLocalDb();
  };

  const handleDeleteCustomScenario = async (id: string) => {
    await deleteCustomScenario(id);
    await refreshLocalDb();
  };

  const handleDeleteSession = async (sessionId: string) => {
    await deleteSessionRecord(sessionId);
    await refreshLocalDb();
  };

  const navItems: Array<{ id: 'hub' | 'progress' | 'settings'; label: string; icon: React.ReactNode }> = [
    { id: 'hub', label: 'Chọn vai', icon: <Compass className="h-5 w-5" /> },
    { id: 'progress', label: 'Tiến độ', icon: <BarChart3 className="h-5 w-5" /> },
    { id: 'settings', label: 'Cài đặt', icon: <SettingsIcon className="h-5 w-5" /> },
  ];

  const isInRoom = view === 'room';

  return (
    <div className="flex h-[100dvh] flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Persistent audio element unlocked on iOS Safari */}
      <audio ref={sharedAudioRef} playsInline className="hidden" />

      {/* Top Header (hidden on mobile during active room to maximize focus, visible on desktop or non-room views) */}
      {!isInRoom && (
        <header className="shrink-0 border-b border-slate-200 bg-white/90 backdrop-blur dark:border-slate-800 dark:bg-slate-900/90">
          <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-3 px-4">
            <button
              type="button"
              onClick={() => setView('hub')}
              className="flex items-center gap-2 text-left"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-sky-500 text-white shadow-xs">
                <AudioWaveform className="h-5 w-5" />
              </span>
              <span className="text-base font-extrabold tracking-tight text-slate-900 dark:text-white">
                SpeakFlow AI
              </span>
            </button>

            {/* Desktop Navigation */}
            <nav className="hidden items-center gap-1 sm:flex">
              {navItems.map((item) => {
                const active = view === item.id || (view === 'report' && activeReport?.returnView === item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setView(item.id)}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-semibold transition ${
                      active
                        ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                        : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>

            <div className="flex items-center gap-2">
              <InstallBanner />
              <button
                type="button"
                aria-label={settings.theme === 'dark' ? 'Chuyển sang chế độ Sáng' : 'Chuyển sang chế độ Tối'}
                onClick={() =>
                  handleUpdateSettings({
                    theme: settings.theme === 'dark' ? 'light' : 'dark',
                  })
                }
                className="rounded-xl border border-slate-200 bg-white p-2 text-slate-700 transition hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {settings.theme === 'dark' ? (
                  <Sun className="h-4 w-4 text-amber-400" />
                ) : (
                  <Moon className="h-4 w-4 text-indigo-600" />
                )}
              </button>
            </div>
          </div>
        </header>
      )}

      {/* Gentle Non-blocking First-Run Onboarding Banner if API Key missing */}
      {!isInRoom && !settings.apiKey.trim() && !dismissedKeyBanner && view !== 'settings' && (
        <div className="shrink-0 border-b border-indigo-200 bg-indigo-50 px-4 py-2.5 dark:border-indigo-900/60 dark:bg-indigo-950/50">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5 text-xs text-indigo-950 dark:text-indigo-200 sm:text-sm">
              <KeyRound className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
              <p className="truncate">
                <strong>Chưa gắn Gemini API Key miễn phí:</strong> Bạn vẫn có thể xem trước kịch bản, hoặc lấy key 0đ trong 3 bước tại{' '}
                <span className="font-semibold">aistudio.google.com</span>.
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => setView('settings')}
                className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                Nhập Key ngay
              </button>
              <button
                type="button"
                aria-label="Ẩn thanh nhắc"
                onClick={() => setDismissedKeyBanner(true)}
                className="rounded-lg p-1 text-indigo-700 hover:bg-indigo-100 dark:text-indigo-300 dark:hover:bg-indigo-900/50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main
        className={`min-h-0 flex-1 ${
          isInRoom ? 'overflow-hidden px-3 pt-3 sm:px-4' : 'overflow-y-auto px-4 pt-5'
        }`}
      >
        {view === 'hub' && (
          <RoleplayHub
            selectedLevel={selectedLevel}
            onSelectLevel={setSelectedLevel}
            customScenarios={customScenarios}
            onStartSession={handleStartSession}
            onSaveCustomScenario={handleSaveCustomScenario}
            onDeleteCustomScenario={handleDeleteCustomScenario}
          />
        )}

        {view === 'room' && activeSession && (
          <ConversationRoom
            scenario={activeSession.scenario}
            level={activeSession.level}
            settings={settings}
            audioElementRef={sharedAudioRef}
            onUpdateSettings={handleUpdateSettings}
            onExit={() => {
              revokeAllRamAudioUrls();
              setView('hub');
            }}
            onFinishSession={handleFinishSession}
            onOpenSettings={() => setView('settings')}
          />
        )}

        {view === 'report' && activeReport && (
          <SessionReport
            loading={activeReport.loading}
            error={activeReport.error}
            canRetryFallback={activeReport.canRetryFallback}
            onRetryFallback={handleRetryReportFallback}
            sessionTitle={activeReport.scenario.title}
            level={activeReport.level}
            durationSec={activeReport.durationSec}
            report={activeReport.report}
            turns={activeReport.turns}
            hasAudioTurns={activeReport.hasAudioTurns}
            isHistorical={activeReport.isHistorical}
            onBack={() => setView(activeReport.returnView)}
            onPracticeAgain={
              activeReport.isHistorical
                ? undefined
                : () => handleStartSession(activeReport.scenario, activeReport.level)
            }
          />
        )}

        {view === 'progress' && (
          <ProgressDashboard
            sessions={sessions}
            onViewSession={handleViewHistoricalSession}
            onDeleteSession={handleDeleteSession}
            onGoToHub={() => setView('hub')}
          />
        )}

        {view === 'settings' && (
          <SettingsView
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            onBackupImported={refreshLocalDb}
          />
        )}
      </main>

      {/* Mobile Bottom Tab Bar */}
      {!isInRoom && (
        <nav className="shrink-0 border-t border-slate-200 bg-white/95 pb-safe-nav backdrop-blur dark:border-slate-800 dark:bg-slate-900/95 sm:hidden">
          <div className="grid grid-cols-3">
            {navItems.map((item) => {
              const active = view === item.id || (view === 'report' && activeReport?.returnView === item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setView(item.id)}
                  className={`flex flex-col items-center justify-center gap-0.5 py-2.5 text-[11px] font-semibold ${
                    active
                      ? 'text-indigo-600 dark:text-indigo-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}

export default App;
