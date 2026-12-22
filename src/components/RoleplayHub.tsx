import React, { useState } from 'react';
import {
  Briefcase,
  Compass,
  Edit3,
  GraduationCap,
  MessageSquarePlus,
  Play,
  Plus,
  Scale,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { AiAttitude, CefrLevel, Scenario, ScenarioCategory } from '../types';
import {
  ATTITUDE_LABELS,
  BUILTIN_SCENARIOS,
  CATEGORY_LABELS,
  LEVEL_CONFIGS,
} from '../data/scenarios';

interface RoleplayHubProps {
  selectedLevel: CefrLevel;
  onSelectLevel: (level: CefrLevel) => void;
  customScenarios: Scenario[];
  onStartSession: (scenario: Scenario, level: CefrLevel) => void;
  onSaveCustomScenario: (scenario: Scenario) => Promise<void>;
  onDeleteCustomScenario: (id: string) => Promise<void>;
}

const CATEGORY_TABS: Array<{ id: ScenarioCategory; icon: React.ReactNode }> = [
  { id: 'daily', icon: <Compass className="h-4 w-4" /> },
  { id: 'work', icon: <Briefcase className="h-4 w-4" /> },
  { id: 'debate', icon: <Scale className="h-4 w-4" /> },
  { id: 'exam', icon: <GraduationCap className="h-4 w-4" /> },
  { id: 'custom', icon: <MessageSquarePlus className="h-4 w-4" /> },
];

interface CustomFormState {
  id?: string;
  title: string;
  aiRole: string;
  userRole: string;
  contextGoal: string;
  attitude: AiAttitude;
}

const EMPTY_FORM: CustomFormState = {
  title: '',
  aiRole: '',
  userRole: '',
  contextGoal: '',
  attitude: 'professional',
};

export const RoleplayHub: React.FC<RoleplayHubProps> = ({
  selectedLevel,
  onSelectLevel,
  customScenarios,
  onStartSession,
  onSaveCustomScenario,
  onDeleteCustomScenario,
}) => {
  const [activeCategory, setActiveCategory] = useState<ScenarioCategory>('daily');
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<CustomFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const visibleScenarios =
    activeCategory === 'custom'
      ? customScenarios
      : BUILTIN_SCENARIOS.filter((s) => s.category === activeCategory);

  const openCreateModal = () => {
    setForm(EMPTY_FORM);
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (scenario: Scenario) => {
    setForm({
      id: scenario.id,
      title: scenario.title,
      aiRole: scenario.aiRole,
      userRole: scenario.userRole,
      contextGoal: scenario.contextGoal,
      attitude: scenario.attitude,
    });
    setFormError(null);
    setModalOpen(true);
  };

  const handleSubmitCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim() || !form.aiRole.trim() || !form.userRole.trim() || !form.contextGoal.trim()) {
      setFormError('Vui lòng điền đầy đủ Tiêu đề, Vai của AI, Vai của bạn và Bối cảnh.');
      return;
    }

    setSaving(true);
    try {
      const scenario: Scenario = {
        id: form.id ?? `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        category: 'custom',
        title: form.title.trim(),
        description: form.contextGoal.trim(),
        aiRole: form.aiRole.trim(),
        userRole: form.userRole.trim(),
        contextGoal: form.contextGoal.trim(),
        attitude: form.attitude,
        isCustom: true,
        createdAt: Date.now(),
      };
      await onSaveCustomScenario(scenario);
      setModalOpen(false);
      setActiveCategory('custom');
    } catch {
      setFormError('Không thể lưu kịch bản vào bộ nhớ cục bộ.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 pb-8">
      {/* Hero & Level Selector */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white sm:text-2xl">
              Sảnh chọn vai luyện nói
            </h1>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Chọn trình độ mục tiêu và tình huống thực tế để bắt đầu đối thoại tiếng Anh 1-1 với AI.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700"
          >
            <Plus className="h-4 w-4" />
            Tạo kịch bản riêng
          </button>
        </div>

        <div className="mt-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Trình độ mục tiêu cho buổi này
          </p>
          <div className="grid gap-2.5 sm:grid-cols-3">
            {LEVEL_CONFIGS.map((lvl) => {
              const active = selectedLevel === lvl.id;
              return (
                <button
                  key={lvl.id}
                  type="button"
                  onClick={() => onSelectLevel(lvl.id)}
                  className={`rounded-xl border p-3 text-left transition ${
                    active
                      ? 'border-indigo-500 bg-indigo-50/80 ring-1 ring-indigo-500 dark:bg-indigo-950/40'
                      : 'border-slate-200 bg-slate-50/50 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950/40 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-slate-900 dark:text-white">
                      {lvl.label}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        active
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {lvl.badge}
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    {lvl.description}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Category Tabs */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {CATEGORY_TABS.map((tab) => {
          const active = activeCategory === tab.id;
          const count =
            tab.id === 'custom'
              ? customScenarios.length
              : BUILTIN_SCENARIOS.filter((s) => s.category === tab.id).length;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveCategory(tab.id)}
              className={`inline-flex shrink-0 items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold transition ${
                active
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              {tab.icon}
              <span>{CATEGORY_LABELS[tab.id].short}</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[11px] ${
                  active
                    ? 'bg-white/20 text-white'
                    : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Category Title */}
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold text-slate-900 dark:text-white">
          {CATEGORY_LABELS[activeCategory].title}
        </h2>
        {activeCategory === 'custom' && (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
          >
            <Plus className="h-3.5 w-3.5" />
            Thêm mới
          </button>
        )}
      </div>

      {/* Scenario Cards */}
      {visibleScenarios.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center dark:border-slate-700 dark:bg-slate-900">
          <Sparkles className="mx-auto h-8 w-8 text-indigo-500" />
          <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-white">
            Chưa có kịch bản tự tạo nào
          </h3>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Tự thiết kế vai diễn AI, bối cảnh phỏng vấn hoặc tình huống thực tế của riêng bạn.
          </p>
          <button
            type="button"
            onClick={openCreateModal}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            <Plus className="h-4 w-4" />
            Tạo kịch bản đầu tiên
          </button>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {visibleScenarios.map((sc) => (
            <article
              key={sc.id}
              className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-xs transition hover:border-indigo-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-indigo-700"
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                    Thái độ: {ATTITUDE_LABELS[sc.attitude]}
                  </span>
                  {sc.isCustom && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label={`Sửa kịch bản ${sc.title}`}
                        onClick={() => openEditModal(sc)}
                        className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-indigo-600 dark:hover:bg-slate-800"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Xóa kịch bản ${sc.title}`}
                        onClick={() => onDeleteCustomScenario(sc.id)}
                        className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                <h3 className="text-base font-bold leading-snug text-slate-900 dark:text-white">
                  {sc.title}
                </h3>
                <p className="line-clamp-3 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  {sc.description}
                </p>

                <div className="space-y-1 rounded-xl bg-slate-50 p-2.5 text-[11px] text-slate-600 dark:bg-slate-950/60 dark:text-slate-400">
                  <p>
                    <strong className="text-slate-800 dark:text-slate-200">Vai AI:</strong>{' '}
                    {sc.aiRole}
                  </p>
                  <p>
                    <strong className="text-slate-800 dark:text-slate-200">Vai bạn:</strong>{' '}
                    {sc.userRole}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onStartSession(sc, selectedLevel)}
                className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700"
              >
                <Play className="h-4 w-4 fill-current" />
                Bắt đầu buổi nói
              </button>
            </article>
          ))}
        </div>
      )}

      {/* Custom Scenario Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-3 sm:items-center sm:p-4">
          <div className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                {form.id ? 'Chỉnh sửa kịch bản tự tạo' : 'Tạo vai trò & tình huống riêng'}
              </h3>
              <button
                type="button"
                aria-label="Đóng hộp thoại"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitCustom} className="mt-4 space-y-3.5">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Tên tình huống *
                </label>
                <input
                  type="text"
                  value={form.title}
                  onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                  placeholder="Ví dụ: Gọi điện đặt bàn nhà hàng cho 6 người"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Vai của AI *
                  </label>
                  <input
                    type="text"
                    value={form.aiRole}
                    onChange={(e) => setForm((f) => ({ ...f, aiRole: e.target.value }))}
                    placeholder="Ví dụ: Quản lý nhà hàng Ý tại New York"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Vai của bạn *
                  </label>
                  <input
                    type="text"
                    value={form.userRole}
                    onChange={(e) => setForm((f) => ({ ...f, userRole: e.target.value }))}
                    placeholder="Ví dụ: Khách hàng tổ chức tiệc sinh nhật"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Bối cảnh &amp; Mục tiêu *
                </label>
                <textarea
                  rows={3}
                  value={form.contextGoal}
                  onChange={(e) => setForm((f) => ({ ...f, contextGoal: e.target.value }))}
                  placeholder="Mô tả tình huống cụ thể, yêu cầu hoặc xung đột bạn muốn luyện tập..."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Thái độ của AI
                </label>
                <select
                  value={form.attitude}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, attitude: e.target.value as AiAttitude }))
                  }
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="friendly">Thân thiện</option>
                  <option value="professional">Chuyên nghiệp</option>
                  <option value="strict">Khó tính / hay hỏi vặn</option>
                  <option value="humorous">Hài hước</option>
                </select>
              </div>

              {formError && (
                <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{formError}</p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {saving ? 'Đang lưu...' : form.id ? 'Lưu thay đổi' : 'Lưu kịch bản'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
