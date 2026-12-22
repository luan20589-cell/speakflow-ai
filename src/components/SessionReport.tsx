import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  Brain,
  CheckCircle2,
  Loader2,
  MessageCircle,
  Mic,
  Play,
  RefreshCw,
  Sparkles,
  Volume2,
} from 'lucide-react';
import type { CefrLevel, ConversationTurn, ReportData, SessionRecord } from '../types';

interface SessionReportProps {
  loading: boolean;
  error: string | null;
  canRetryFallback: boolean;
  onRetryFallback?: () => void;
  sessionTitle: string;
  level: CefrLevel;
  durationSec: number;
  report: ReportData | null;
  turns: ConversationTurn[];
  hasAudioTurns: boolean;
  isHistorical?: boolean;
  onBack: () => void;
  onPracticeAgain?: () => void;
}

type DetailTab = 'pronunciation' | 'grammar' | 'naturalness' | 'critical';

export const SessionReport: React.FC<SessionReportProps> = ({
  loading,
  error,
  canRetryFallback,
  onRetryFallback,
  sessionTitle,
  level,
  durationSec,
  report,
  turns,
  hasAudioTurns,
  isHistorical = false,
  onBack,
  onPracticeAgain,
}) => {
  const [activeTab, setActiveTab] = useState<DetailTab>('pronunciation');
  const [playingTurnId, setPlayingTurnId] = useState<string | null>(null);
  const replayAudioRef = useRef<HTMLAudioElement | null>(null);

  const playUserAudio = (turn: ConversationTurn) => {
    if (!turn.audioUrl || !replayAudioRef.current) return;
    const el = replayAudioRef.current;
    if (playingTurnId === turn.id && !el.paused) {
      el.pause();
      setPlayingTurnId(null);
      return;
    }
    el.src = turn.audioUrl;
    el.onended = () => setPlayingTurnId(null);
    el.onerror = () => setPlayingTurnId(null);
    setPlayingTurnId(turn.id);
    void el.play().catch(() => setPlayingTurnId(null));
  };

  if (loading) {
    return (
      <div className="mx-auto flex max-w-2xl flex-col items-center justify-center py-20 text-center">
        <Loader2 className="h-10 w-10 animate-spin text-indigo-600" />
        <h2 className="mt-4 text-lg font-bold text-slate-900 dark:text-white">
          Đang chấm điểm &amp; phân tích 4 trụ cột...
        </h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Hệ thống đang tổng hợp transcript và các ghi chú phát âm, ngữ pháp, độ tự nhiên và tư duy phản biện.
        </p>
      </div>
    );
  }

  if (error || !report) {
    return (
      <div className="mx-auto max-w-xl space-y-4 py-10">
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-200">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
            <div className="space-y-2">
              <h2 className="text-base font-bold">Không thể hoàn tất chấm báo cáo</h2>
              <p className="text-sm">{error || 'Đã xảy ra lỗi khi tổng hợp báo cáo.'}</p>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            {canRetryFallback && onRetryFallback && (
              <button
                type="button"
                onClick={onRetryFallback}
                className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-700"
              >
                <RefreshCw className="h-4 w-4" />
                Thử chấm lại bằng model dự phòng / hội thoại chính
              </button>
            )}
            <button
              type="button"
              onClick={onBack}
              className="rounded-xl border border-rose-300 bg-white px-4 py-2.5 text-sm font-semibold text-rose-800 hover:bg-rose-50 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-200"
            >
              Quay lại
            </button>
          </div>
        </div>
      </div>
    );
  }

  const scoreColor = (val: number | null) => {
    if (val === null) return 'text-slate-400';
    if (val >= 8) return 'text-emerald-600 dark:text-emerald-400';
    if (val >= 6.5) return 'text-indigo-600 dark:text-indigo-400';
    return 'text-amber-600 dark:text-amber-400';
  };

  const pillars = [
    {
      key: 'pronunciation',
      label: 'Phát âm',
      sub: 'Pronunciation',
      value: report.scores.pronunciation,
      icon: <Mic className="h-4 w-4" />,
    },
    {
      key: 'grammar',
      label: 'Ngữ pháp',
      sub: 'Grammar',
      value: report.scores.grammar,
      icon: <CheckCircle2 className="h-4 w-4" />,
    },
    {
      key: 'naturalness',
      label: 'Độ tự nhiên',
      sub: 'Naturalness',
      value: report.scores.naturalness,
      icon: <Sparkles className="h-4 w-4" />,
    },
    {
      key: 'critical',
      label: 'Tư duy phản biện',
      sub: 'Critical Thinking',
      value: report.scores.critical_thinking,
      icon: <Brain className="h-4 w-4" />,
    },
  ];

  const mins = Math.max(1, Math.round(durationSec / 60));

  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-10">
      <audio ref={replayAudioRef} className="hidden" />

      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
        >
          <ArrowLeft className="h-4 w-4" />
          Quay lại
        </button>

        {onPracticeAgain && (
          <button
            type="button"
            onClick={onPracticeAgain}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            <Play className="h-4 w-4 fill-current" />
            Luyện lại vai này
          </button>
        )}
      </div>

      {/* Area 1: Overall & 4 Pillars */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
              <Award className="h-3.5 w-3.5" />
              Báo cáo đánh giá • {level} • ~{mins} phút
            </span>
            <h1 className="mt-2 text-xl font-bold text-slate-900 dark:text-white">
              {sessionTitle}
            </h1>
          </div>

          <div className="flex items-baseline gap-1 rounded-2xl bg-indigo-50 px-5 py-3 dark:bg-indigo-950/50">
            <span className="text-3xl font-extrabold text-indigo-600 dark:text-indigo-400">
              {report.overall_score.toFixed(1)}
            </span>
            <span className="text-sm font-semibold text-slate-500">/ 10.0</span>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {pillars.map((p) => (
            <div
              key={p.key}
              className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 dark:border-slate-800 dark:bg-slate-950/50"
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300">
                {p.icon}
                <span>{p.label}</span>
              </div>
              <p className={`mt-2 text-2xl font-extrabold ${scoreColor(p.value)}`}>
                {p.value === null ? 'N/A' : p.value.toFixed(1)}
              </p>
              <p className="text-[11px] text-slate-400">{p.sub}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Area 2: Summary & Top 3 Priorities */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-base font-bold text-slate-900 dark:text-white">
          Nhận xét tổng quan &amp; 3 ưu tiên cải thiện ngay buổi tới
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
          {report.summary_vi}
        </p>

        <ol className="mt-4 space-y-2">
          {report.top_priorities_vi.map((item, idx) => (
            <li
              key={idx}
              className="flex items-start gap-2.5 rounded-xl bg-amber-50/80 p-3 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-200"
            >
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-500 text-xs font-bold text-white">
                {idx + 1}
              </span>
              <span>{item}</span>
            </li>
          ))}
        </ol>
      </section>

      {/* Area 3: 4 Detailed Analysis Tabs */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex gap-2 overflow-x-auto pb-2">
          {(
            [
              { id: 'pronunciation', label: 'Phát âm' },
              { id: 'grammar', label: `Ngữ pháp (${report.grammar_details.length})` },
              { id: 'naturalness', label: `Độ tự nhiên (${report.naturalness_details.length})` },
              { id: 'critical', label: 'Tư duy phản biện' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`shrink-0 rounded-xl px-3.5 py-2 text-xs font-semibold transition sm:text-sm ${
                activeTab === t.id
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="mt-4">
          {activeTab === 'pronunciation' && (
            <div className="space-y-3">
              <p className="text-sm text-slate-700 dark:text-slate-300">
                {report.pronunciation_details.summary_vi}
              </p>
              {report.pronunciation_details.items.length === 0 ? (
                <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-500 dark:bg-slate-950/60 dark:text-slate-400">
                  {hasAudioTurns
                    ? 'Không phát hiện lỗi phát âm rõ rệt nào cần sửa gấp trong các lượt ghi âm.'
                    : 'Không có dữ liệu âm thanh vì buổi này chỉ sử dụng nhập chữ.'}
                </p>
              ) : (
                <div className="space-y-2.5">
                  {report.pronunciation_details.items.map((it, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-800"
                    >
                      <p className="font-bold text-indigo-700 dark:text-indigo-400">
                        {it.word_or_sound}
                      </p>
                      <p className="mt-1 text-xs text-slate-700 dark:text-slate-300">
                        <strong>Lỗi ghi nhận:</strong> {it.issue_vi}
                      </p>
                      <p className="mt-1 text-xs text-emerald-700 dark:text-emerald-400">
                        <strong>Mẹo sửa:</strong> {it.tip_vi}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === 'grammar' && (
            <div className="overflow-x-auto">
              {report.grammar_details.length === 0 ? (
                <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-500 dark:bg-slate-950/60">
                  Không có lỗi ngữ pháp đáng kể trong buổi này.
                </p>
              ) : (
                <table className="w-full min-w-[520px] border-collapse text-left text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                      <th className="py-2 pr-3 font-semibold">Bạn đã nói</th>
                      <th className="py-2 pr-3 font-semibold">Sửa đúng</th>
                      <th className="py-2 font-semibold">Giải thích (Tiếng Việt)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {report.grammar_details.map((g, idx) => (
                      <tr key={idx}>
                        <td className="py-2.5 pr-3 text-rose-700 dark:text-rose-400">{g.said}</td>
                        <td className="py-2.5 pr-3 font-medium text-emerald-700 dark:text-emerald-400">
                          {g.better}
                        </td>
                        <td className="py-2.5 text-slate-600 dark:text-slate-300">{g.reason_vi}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {activeTab === 'naturalness' && (
            <div className="overflow-x-auto">
              {report.naturalness_details.length === 0 ? (
                <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-500 dark:bg-slate-950/60">
                  Cách diễn đạt của bạn đã khá tự nhiên với trình độ hiện tại.
                </p>
              ) : (
                <table className="w-full min-w-[520px] border-collapse text-left text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                      <th className="py-2 pr-3 font-semibold">Câu bạn đã nói</th>
                      <th className="py-2 pr-3 font-semibold">Cách bản xứ diễn đạt</th>
                      <th className="py-2 font-semibold">Ghi chú ngữ cảnh</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {report.naturalness_details.map((n, idx) => (
                      <tr key={idx}>
                        <td className="py-2.5 pr-3 text-slate-700 dark:text-slate-300">{n.said}</td>
                        <td className="py-2.5 pr-3 font-medium text-indigo-700 dark:text-indigo-400">
                          {n.native_way}
                        </td>
                        <td className="py-2.5 text-slate-600 dark:text-slate-300">
                          {n.context_vi}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {activeTab === 'critical' && (
            <div className="space-y-3">
              <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                {report.critical_thinking_details.analysis_vi}
              </p>
              {report.critical_thinking_details.strong_examples_en.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Câu lập luận mẫu sắc bén hơn (Tiếng Anh)
                  </p>
                  {report.critical_thinking_details.strong_examples_en.map((ex, idx) => (
                    <blockquote
                      key={idx}
                      className="rounded-xl border-l-4 border-indigo-500 bg-indigo-50/70 p-3 text-sm italic text-slate-900 dark:bg-indigo-950/40 dark:text-slate-100"
                    >
                      “{ex}”
                    </blockquote>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Area 4: Full Transcript & Temporary Audio Replay */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MessageCircle className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Toàn bộ hội thoại &amp; Nghe lại giọng mình
            </h2>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {isHistorical
              ? 'File ghi âm không lưu lâu dài trong bộ nhớ máy để tiết kiệm dung lượng.'
              : 'File ghi âm chỉ lưu tạm trong RAM phiên hiện tại (không lưu vào bộ nhớ máy).'}
          </p>
        </div>

        <div className="mt-4 space-y-2.5">
          {turns.map((turn) => (
            <div
              key={turn.id}
              className={`rounded-xl p-3 text-sm ${
                turn.role === 'user'
                  ? 'bg-indigo-50/80 dark:bg-indigo-950/40'
                  : 'bg-slate-50 dark:bg-slate-950/60'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
                  {turn.role === 'ai'
                    ? 'AI'
                    : turn.inputType === 'text'
                      ? 'Bạn (nhập chữ)'
                      : 'Bạn'}
                </span>

                {turn.role === 'user' && turn.audioUrl && (
                  <button
                    type="button"
                    onClick={() => playUserAudio(turn)}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700"
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                    {playingTurnId === turn.id ? 'Đang phát...' : 'Nghe lại giọng bạn'}
                  </button>
                )}
              </div>
              <p className="mt-1 text-slate-800 dark:text-slate-200">{turn.text}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};

export function createHistoricalReportProps(record: SessionRecord) {
  return {
    sessionTitle: record.scenarioTitle,
    level: record.level,
    durationSec: record.durationSec,
    report: record.report,
    turns: record.turns,
    hasAudioTurns: record.hasAudioTurns,
  };
}
