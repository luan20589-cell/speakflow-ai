import React, { useMemo, useState } from 'react';
import {
  Award,
  Calendar,
  Clock,
  Flame,
  Search,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { CefrLevel, ScenarioCategory, SessionRecord } from '../types';
import { CATEGORY_LABELS } from '../data/scenarios';

interface ProgressDashboardProps {
  sessions: SessionRecord[];
  onViewSession: (session: SessionRecord) => void;
  onDeleteSession: (sessionId: string) => Promise<void>;
  onGoToHub: () => void;
}

type TimeRange = 'last7' | '30days' | 'all';

function localDayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function computeStreak(sessions: SessionRecord[]): number {
  if (sessions.length === 0) return 0;
  const days = new Set(sessions.map((s) => localDayKey(s.createdAt)));
  const cursor = new Date();
  cursor.setHours(0, 0, 0, 0);

  // Allow streak to stay active if practiced today OR yesterday
  if (!days.has(localDayKey(cursor.getTime()))) {
    cursor.setDate(cursor.getDate() - 1);
    if (!days.has(localDayKey(cursor.getTime()))) return 0;
  }

  let streak = 0;
  while (days.has(localDayKey(cursor.getTime()))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export const ProgressDashboard: React.FC<ProgressDashboardProps> = ({
  sessions,
  onViewSession,
  onDeleteSession,
  onGoToHub,
}) => {
  const [range, setRange] = useState<TimeRange>('last7');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | ScenarioCategory>('all');
  const [levelFilter, setLevelFilter] = useState<'all' | CefrLevel>('all');

  const stats = useMemo(() => {
    const totalSessions = sessions.length;
    const totalMinutes = Math.round(
      sessions.reduce((acc, s) => acc + Math.max(0, s.durationSec), 0) / 60
    );
    const streak = computeStreak(sessions);
    const recent = sessions.slice(0, 5);
    const recentAvg =
      recent.length > 0
        ? recent.reduce((acc, s) => acc + s.report.overall_score, 0) / recent.length
        : 0;
    return { totalSessions, totalMinutes, streak, recentAvg };
  }, [sessions]);

  const chartSessions = useMemo(() => {
    const sortedAsc = [...sessions].sort((a, b) => a.createdAt - b.createdAt);
    if (range === 'last7') return sortedAsc.slice(-7);
    if (range === '30days') {
      const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
      return sortedAsc.filter((s) => s.createdAt >= cutoff);
    }
    return sortedAsc;
  }, [sessions, range]);

  const lineData = useMemo(
    () =>
      chartSessions.map((s, idx) => {
        const d = new Date(s.createdAt);
        return {
          name: `#${idx + 1} (${d.getDate()}/${d.getMonth() + 1})`,
          pronunciation: s.report.scores.pronunciation,
          grammar: s.report.scores.grammar,
          naturalness: s.report.scores.naturalness,
          critical_thinking: s.report.scores.critical_thinking,
        };
      }),
    [chartSessions]
  );

  const radarData = useMemo(() => {
    const recent = sessions.slice(0, 5);
    if (recent.length === 0) {
      return [
        { skill: 'Phát âm', score: 0 },
        { skill: 'Ngữ pháp', score: 0 },
        { skill: 'Độ tự nhiên', score: 0 },
        { skill: 'Phản biện', score: 0 },
      ];
    }
    const pronVals = recent
      .map((s) => s.report.scores.pronunciation)
      .filter((v): v is number => typeof v === 'number');
    const avg = (nums: number[]) =>
      nums.length > 0
        ? Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10
        : 0;

    return [
      { skill: 'Phát âm', score: avg(pronVals) },
      { skill: 'Ngữ pháp', score: avg(recent.map((s) => s.report.scores.grammar)) },
      { skill: 'Độ tự nhiên', score: avg(recent.map((s) => s.report.scores.naturalness)) },
      { skill: 'Phản biện', score: avg(recent.map((s) => s.report.scores.critical_thinking)) },
    ];
  }, [sessions]);

  const filteredHistory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sessions.filter((s) => {
      if (categoryFilter !== 'all' && s.scenarioCategory !== categoryFilter) return false;
      if (levelFilter !== 'all' && s.level !== levelFilter) return false;
      if (q && !s.scenarioTitle.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [sessions, searchQuery, categoryFilter, levelFilter]);

  return (
    <div className="mx-auto max-w-5xl space-y-6 pb-8">
      <div>
        <h1 className="text-xl font-bold text-slate-900 dark:text-white sm:text-2xl">
          Bảng theo dõi tiến độ
        </h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Dữ liệu lưu cục bộ bằng IndexedDB trên thiết bị của bạn.
        </p>
      </div>

      {/* 4 KPI Cards */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
            <Calendar className="h-4 w-4 text-indigo-500" />
            Tổng số buổi
          </div>
          <p className="mt-2 text-2xl font-extrabold text-slate-900 dark:text-white">
            {stats.totalSessions}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
            <Clock className="h-4 w-4 text-sky-500" />
            Phút luyện nói
          </div>
          <p className="mt-2 text-2xl font-extrabold text-slate-900 dark:text-white">
            {stats.totalMinutes}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
            <Flame className="h-4 w-4 text-amber-500" />
            Chuỗi ngày (Streak)
          </div>
          <p className="mt-2 text-2xl font-extrabold text-slate-900 dark:text-white">
            {stats.streak} ngày
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
            <Award className="h-4 w-4 text-emerald-500" />
            Điểm TB gần nhất
          </div>
          <p className="mt-2 text-2xl font-extrabold text-slate-900 dark:text-white">
            {stats.totalSessions > 0 ? stats.recentAvg.toFixed(1) : '—'}
          </p>
        </div>
      </section>

      {/* Charts */}
      {sessions.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center dark:border-slate-700 dark:bg-slate-900">
          <TrendingUp className="mx-auto h-8 w-8 text-indigo-500" />
          <h2 className="mt-3 text-base font-bold text-slate-900 dark:text-white">
            Chưa có dữ liệu buổi luyện nói nào
          </h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Hoàn thành buổi hội thoại đầu tiên và bấm “Kết thúc &amp; Chấm điểm” để biểu đồ tự động cập nhật.
          </p>
          <button
            type="button"
            onClick={onGoToHub}
            className="mt-4 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            Đi tới Sảnh chọn vai
          </button>
        </section>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          {/* LineChart */}
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900 lg:col-span-2">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Tiến bộ 4 kỹ năng qua thời gian
              </h2>
              <div className="inline-flex rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
                {(
                  [
                    { id: 'last7', label: '7 buổi' },
                    { id: '30days', label: '30 ngày' },
                    { id: 'all', label: 'Tất cả' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setRange(item.id)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                      range === item.id
                        ? 'bg-white text-indigo-700 shadow-xs dark:bg-slate-700 dark:text-white'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={lineData} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.25} />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis domain={[0, 10]} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Line
                    type="monotone"
                    dataKey="pronunciation"
                    name="Phát âm"
                    stroke="#ec4899"
                    strokeWidth={2}
                    connectNulls
                    dot={{ r: 3 }}
                  />
                  <Line
                    type="monotone"
                    dataKey="grammar"
                    name="Ngữ pháp"
                    stroke="#10b981"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                  />
                  <Line
                    type="monotone"
                    dataKey="naturalness"
                    name="Độ tự nhiên"
                    stroke="#6366f1"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                  />
                  <Line
                    type="monotone"
                    dataKey="critical_thinking"
                    name="Phản biện"
                    stroke="#f59e0b"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </section>

          {/* RadarChart */}
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
            <h2 className="mb-3 text-sm font-bold text-slate-900 dark:text-white">
              Độ cân bằng 4 kỹ năng hiện tại
            </h2>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <RadarChart data={radarData}>
                  <PolarGrid stroke="#94a3b8" opacity={0.35} />
                  <PolarAngleAxis dataKey="skill" tick={{ fontSize: 11 }} />
                  <PolarRadiusAxis angle={30} domain={[0, 10]} tick={{ fontSize: 10 }} />
                  <Radar
                    name="Điểm TB"
                    dataKey="score"
                    stroke="#4f46e5"
                    fill="#6366f1"
                    fillOpacity={0.35}
                  />
                  <Tooltip />
                </RadarChart>
              </ResponsiveContainer>
            </div>
          </section>
        </div>
      )}

      {/* Session History */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Lịch sử buổi học ({filteredHistory.length})
          </h2>

          <div className="flex flex-wrap gap-2">
            <div className="relative flex-1 sm:w-52 sm:flex-none">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm theo chủ đề..."
                className="w-full rounded-xl border border-slate-300 bg-white py-2 pl-9 pr-3 text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <select
              aria-label="Lọc nhóm chủ đề"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as 'all' | ScenarioCategory)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="all">Tất cả chủ đề</option>
              {(Object.keys(CATEGORY_LABELS) as ScenarioCategory[]).map((cat) => (
                <option key={cat} value={cat}>
                  {CATEGORY_LABELS[cat].short}
                </option>
              ))}
            </select>

            <select
              aria-label="Lọc trình độ"
              value={levelFilter}
              onChange={(e) => setLevelFilter(e.target.value as 'all' | CefrLevel)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="all">Mọi trình độ</option>
              <option value="A2-B1">A2-B1</option>
              <option value="B1-B2">B1-B2</option>
              <option value="C1+">C1+</option>
            </select>
          </div>
        </div>

        {filteredHistory.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">
            Không có buổi học nào khớp bộ lọc hiện tại.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredHistory.map((s) => (
              <div
                key={s.session_id}
                className="flex items-center justify-between gap-3 py-3"
              >
                <button
                  type="button"
                  onClick={() => onViewSession(s)}
                  className="min-w-0 flex-1 text-left hover:opacity-80"
                >
                  <p className="truncate text-sm font-bold text-slate-900 dark:text-white">
                    {s.scenarioTitle}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {new Date(s.createdAt).toLocaleString('vi-VN')} • {s.level} •{' '}
                    {CATEGORY_LABELS[s.scenarioCategory]?.short ?? s.scenarioCategory} • ~
                    {Math.max(1, Math.round(s.durationSec / 60))} phút
                  </p>
                </button>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onViewSession(s)}
                    className="rounded-xl bg-indigo-50 px-3 py-1.5 text-sm font-extrabold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300"
                  >
                    {s.report.overall_score.toFixed(1)}
                  </button>
                  <button
                    type="button"
                    aria-label={`Xóa buổi học ${s.scenarioTitle}`}
                    onClick={() => void onDeleteSession(s.session_id)}
                    className="rounded-lg p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
