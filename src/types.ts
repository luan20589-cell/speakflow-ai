export type CefrLevel = 'A2-B1' | 'B1-B2' | 'C1+';

export type ScenarioCategory = 'daily' | 'work' | 'debate' | 'exam' | 'custom';

export type AiAttitude = 'friendly' | 'professional' | 'strict' | 'humorous';

export interface Scenario {
  id: string;
  category: ScenarioCategory;
  title: string;
  description: string;
  aiRole: string;
  userRole: string;
  contextGoal: string;
  attitude: AiAttitude;
  examType?: 'ielts' | 'toeic';
  ieltsCueCard?: {
    topic: string;
    bullets: string[];
  };
  isCustom?: boolean;
  createdAt?: number;
}

export interface GrammarIssue {
  said: string;
  better: string;
  reason_vi: string;
}

export interface NaturalnessUpgrade {
  said: string;
  native_way: string;
  context_vi: string;
}

export interface HiddenNote {
  pronunciation_issues: string[];
  grammar_issues: GrammarIssue[];
  naturalness_upgrades: NaturalnessUpgrade[];
  critical_thinking_note: string;
}

export interface ConversationTurn {
  id: string;
  role: 'user' | 'ai';
  text: string;
  timestamp: number;
  inputType?: 'audio' | 'text';
  hiddenNote?: HiddenNote;
  /** Transient blob URL kept in RAM only during current session; never persisted to IndexedDB. */
  audioUrl?: string;
}

export interface PronunciationDetailItem {
  word_or_sound: string;
  issue_vi: string;
  tip_vi: string;
}

export interface ReportData {
  overall_score: number;
  scores: {
    pronunciation: number | null;
    grammar: number;
    naturalness: number;
    critical_thinking: number;
  };
  summary_vi: string;
  top_priorities_vi: string[];
  pronunciation_details: {
    summary_vi: string;
    items: PronunciationDetailItem[];
  };
  grammar_details: GrammarIssue[];
  naturalness_details: NaturalnessUpgrade[];
  critical_thinking_details: {
    analysis_vi: string;
    strong_examples_en: string[];
  };
}

export interface SessionRecord {
  session_id: string;
  createdAt: number;
  durationSec: number;
  scenarioId: string;
  scenarioTitle: string;
  scenarioCategory: ScenarioCategory;
  level: CefrLevel;
  turns: Array<Omit<ConversationTurn, 'audioUrl'>>;
  report: ReportData;
  hasAudioTurns: boolean;
}

export type TtsMode = 'browser' | 'gemini';
export type BrowserAccent = 'all' | 'en-US' | 'en-GB' | 'en-AU';

export interface AppSettings {
  apiKey: string;
  availableChatModels: string[];
  availableTtsModels: string[];
  chatModel: string;
  liteModel: string;
  useSameModelForReport: boolean;
  reportModel: string;
  reduceThinking: boolean;
  ttsMode: TtsMode;
  browserAccent: BrowserAccent;
  browserVoiceURI: string;
  speechRate: number;
  geminiTtsModel: string;
  geminiVoiceName: string;
  handsFreeSilenceMs: number;
  micThreshold: number;
  theme: 'light' | 'dark';
  dismissedIosNotice: boolean;
  speedOptV2?: boolean;
}

export interface BackupPayload {
  version: 1;
  exportedAt: string;
  sessions: SessionRecord[];
  customScenarios: Scenario[];
}

export interface IdeaHintItem {
  angle_vi: string;
  sample_en: string;
  meaning_vi: string;
}

export interface QuickTranslateItem {
  english: string;
  nuance_vi: string;
}
