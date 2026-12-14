import { useEffect, useState } from "react";
import { Copy, Lock, Plus, Save, Sliders, Trash2, X } from "lucide-react";
import {
  deleteCustomTyrePreset,
  upsertCustomTyrePreset,
} from "../api/tauri";
import type { TyrePreset } from "../types/telemetry";

export interface PresetManagerModalProps {
  isOpen: boolean;
  presets: TyrePreset[];
  activePresetId: string;
  onClose: () => void;
  onPresetsUpdated: (presets: TyrePreset[], selectPresetId?: string) => void;
  onNotify: (type: "success" | "error" | "info", message: string) => void;
}

const PRESET_CATEGORIES = [
  "Slick",
  "Track Day",
  "Semi-Slick",
  "Endurance",
  "Time Attack",
  "Karting",
  "Wet",
];

function createBlankDraft(): TyrePreset {
  return {
    id: "",
    name: "",
    category: "Track Day",
    hotTargetBar: 2.05,
    hotMinBar: 1.98,
    hotMaxBar: 2.12,
    coldRefBar: 1.68,
    tempMinC: 70,
    tempMaxC: 90,
    kFactor: 0.0075,
    isBuiltin: false,
    notes: "",
  };
}

export function PresetManagerModal({
  isOpen,
  presets,
  activePresetId,
  onClose,
  onPresetsUpdated,
  onNotify,
}: PresetManagerModalProps) {
  const [selectedId, setSelectedId] = useState<string>(activePresetId);
  const [draft, setDraft] = useState<TyrePreset>(createBlankDraft);
  const [isCreatingNew, setIsCreatingNew] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setConfirmDeleteId(null);
    setIsCreatingNew(false);
    const initial =
      presets.find((p) => p.id === activePresetId) ?? presets[0] ?? null;
    if (initial) {
      setSelectedId(initial.id);
      setDraft({ ...initial });
    } else {
      setSelectedId("");
      setDraft(createBlankDraft());
      setIsCreatingNew(true);
    }
  }, [isOpen, activePresetId, presets]);

  if (!isOpen) return null;

  const builtinPresets = presets.filter((p) => p.isBuiltin);
  const customPresets = presets.filter((p) => !p.isBuiltin);

  const handleSelectPreset = (preset: TyrePreset) => {
    setIsCreatingNew(false);
    setConfirmDeleteId(null);
    setSelectedId(preset.id);
    setDraft({ ...preset });
  };

  const handleClonePreset = (source: TyrePreset) => {
    setIsCreatingNew(true);
    setConfirmDeleteId(null);
    setSelectedId("");
    setDraft({
      ...source,
      id: "",
      name: `${source.name} (自定义)`,
      isBuiltin: false,
    });
  };

  const handleStartBlank = () => {
    setIsCreatingNew(true);
    setConfirmDeleteId(null);
    setSelectedId("");
    setDraft(createBlankDraft());
  };

  const isReadOnly = !isCreatingNew && draft.isBuiltin;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnly) return;

    const cleanName = draft.name.trim();
    if (!cleanName) {
      onNotify("error", "请输入预设名称");
      return;
    }
    if (draft.hotMinBar > draft.hotTargetBar || draft.hotTargetBar > draft.hotMaxBar) {
      onNotify("error", "请保证：热态下限 ≤ 热态目标 ≤ 热态上限 (bar)");
      return;
    }
    if (draft.tempMinC >= draft.tempMaxC) {
      onNotify("error", "请保证：工作温度下限 < 工作温度上限 (°C)");
      return;
    }
    if (draft.kFactor <= 0 || draft.kFactor > 0.05) {
      onNotify("error", "气温补偿系数 k 需在 0.0001 ~ 0.0500 bar/°C 之间");
      return;
    }

    const finalId =
      draft.id && draft.id.trim() !== ""
        ? draft.id.trim()
        : `custom_${Date.now()}`;

    const payload: TyrePreset = {
      ...draft,
      id: finalId,
      name: cleanName,
      isBuiltin: false,
      notes: draft.notes.trim(),
    };

    setSaving(true);
    try {
      const updated = await upsertCustomTyrePreset(payload);
      setIsCreatingNew(false);
      setSelectedId(payload.id);
      setDraft(payload);
      onPresetsUpdated(updated, payload.id);
      onNotify("success", `已保存自定义轮胎预设「${payload.name}」`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify("error", `保存轮胎预设失败: ${msg}`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      const updated = await deleteCustomTyrePreset(id);
      setConfirmDeleteId(null);
      onNotify("success", "已删除自定义轮胎预设");
      const fallback = updated.find((p) => p.id === activePresetId) ?? updated[0];
      onPresetsUpdated(updated, fallback?.id);
      if (fallback) {
        setSelectedId(fallback.id);
        setDraft({ ...fallback });
        setIsCreatingNew(false);
      } else {
        handleStartBlank();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify("error", `删除预设失败: ${msg}`);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-[#121721] border border-[#1F2937] rounded-xl w-full max-w-5xl h-[86vh] flex flex-col shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#1F2937] shrink-0">
          <div className="flex items-center gap-2.5">
            <Sliders className="w-5 h-5 text-cyan-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                轮胎规格预设库管理 / TYRE PRESET MANAGER
              </h2>
              <p className="text-[11px] text-slate-400">
                内置赛用标准预设只读保护，可一键克隆并定制专属热胎压窗口 (bar) 与温度区间 (°C)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-carbon-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body: Left List + Right Form */}
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12">
          {/* Left Preset List */}
          <aside className="md:col-span-5 border-b md:border-b-0 md:border-r border-[#1F2937] flex flex-col min-h-0 bg-carbon-900/50">
            <div className="p-3 border-b border-[#1F2937] flex items-center justify-between">
              <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                预设列表 ({presets.length})
              </span>
              <button
                type="button"
                onClick={handleStartBlank}
                className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded bg-amber-500/15 border border-amber-500/40 text-amber-300 hover:bg-amber-500/25 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                新建自定义预设
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-4">
              {/* Custom Presets Group */}
              <div>
                <div className="text-[10px] font-mono uppercase tracking-wider text-amber-400 mb-1.5 px-1">
                  自定义预设 ({customPresets.length})
                </div>
                {customPresets.length === 0 ? (
                  <div className="text-[11px] text-slate-500 px-2 py-2 border border-dashed border-[#1F2937] rounded">
                    暂无自定义预设，可点击上方新建或从内置预设克隆。
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {customPresets.map((p) => {
                      const selected = !isCreatingNew && selectedId === p.id;
                      const isCurrent = activePresetId === p.id;
                      return (
                        <div
                          key={p.id}
                          onClick={() => handleSelectPreset(p)}
                          className={`cursor-pointer rounded-lg p-2.5 border transition-colors ${
                            selected
                              ? "bg-amber-500/10 border-amber-500"
                              : "bg-[#121721] border-[#1F2937] hover:border-slate-600"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="text-xs font-semibold text-slate-100 truncate">
                                  {p.name}
                                </span>
                                {isCurrent && (
                                  <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" title="当前使用" />
                                )}
                              </div>
                              <div className="flex items-center gap-2 mt-1 text-[11px] font-mono tabular-nums text-slate-400">
                                <span className="text-amber-300 bg-amber-500/10 border border-amber-500/25 px-1.5 py-0.2 rounded text-[10px]">
                                  自定义
                                </span>
                                <span>{p.category}</span>
                                <span>目标 {p.hotTargetBar.toFixed(2)} bar</span>
                              </div>
                            </div>

                            <div
                              className="flex items-center gap-1 shrink-0"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {confirmDeleteId === p.id ? (
                                <div className="inline-flex items-center gap-1 bg-red-500/15 border border-red-500/40 rounded px-1.5 py-0.5">
                                  <button
                                    type="button"
                                    disabled={deletingId === p.id}
                                    onClick={() => void handleDelete(p.id)}
                                    className="text-[11px] font-semibold text-red-400 hover:text-red-300"
                                  >
                                    删
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="text-[11px] text-slate-400 hover:text-white"
                                  >
                                    取消
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  title="删除自定义预设"
                                  onClick={() => setConfirmDeleteId(p.id)}
                                  className="p-1 rounded text-slate-400 hover:text-red-400 hover:bg-carbon-900"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Builtin Presets Group */}
              <div>
                <div className="text-[10px] font-mono uppercase tracking-wider text-cyan-400 mb-1.5 px-1">
                  内置标准预设 ({builtinPresets.length})
                </div>
                <div className="space-y-1.5">
                  {builtinPresets.map((p) => {
                    const selected = !isCreatingNew && selectedId === p.id;
                    const isCurrent = activePresetId === p.id;
                    return (
                      <div
                        key={p.id}
                        onClick={() => handleSelectPreset(p)}
                        className={`cursor-pointer rounded-lg p-2.5 border transition-colors ${
                          selected
                            ? "bg-cyan-500/10 border-cyan-500"
                            : "bg-[#121721] border-[#1F2937] hover:border-slate-600"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-semibold text-slate-100 truncate">
                                {p.name}
                              </span>
                              {isCurrent && (
                                <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" title="当前使用" />
                              )}
                            </div>
                            <div className="flex items-center gap-2 mt-1 text-[11px] font-mono tabular-nums text-slate-400">
                              <span className="text-cyan-300 bg-cyan-500/10 border border-cyan-500/25 px-1.5 py-0.2 rounded text-[10px]">
                                内置
                              </span>
                              <span>{p.category}</span>
                              <span>目标 {p.hotTargetBar.toFixed(2)} bar</span>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleClonePreset(p);
                            }}
                            title="基于此克隆新建"
                            className="shrink-0 inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded bg-carbon-900 border border-[#1F2937] text-slate-300 hover:text-amber-300 hover:border-amber-500/40 transition-colors"
                          >
                            <Copy className="w-3 h-3" />
                            克隆
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </aside>

          {/* Right Detail / Edit Form */}
          <form
            onSubmit={handleSave}
            className="md:col-span-7 overflow-y-auto p-5 flex flex-col justify-between gap-4"
          >
            <div className="space-y-4">
              {isReadOnly ? (
                <div className="flex flex-wrap items-center justify-between gap-2 bg-cyan-500/10 border border-cyan-500/30 rounded-lg px-3.5 py-2.5">
                  <div className="flex items-center gap-2 text-xs text-cyan-300">
                    <Lock className="w-4 h-4 shrink-0" />
                    <span>当前查看内置预设（只读）。如需调整参数，请点击右侧克隆为自定义预设。</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleClonePreset(draft)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded bg-amber-500 hover:bg-amber-400 text-carbon-950 transition-colors"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    基于此克隆新建
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-between bg-amber-500/10 border border-amber-500/30 rounded-lg px-3.5 py-2">
                  <span className="text-xs font-medium text-amber-300">
                    {isCreatingNew
                      ? "正在创建新自定义轮胎预设"
                      : `正在编辑自定义预设 (${draft.id})`}
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] text-slate-400 mb-1">
                    轮胎配方名称 (Name)
                  </label>
                  <input
                    type="text"
                    disabled={isReadOnly}
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    placeholder="如 Pirelli DH-F Wet / Custom"
                    className="w-full bg-carbon-900 border border-[#1F2937] focus:border-amber-500 rounded px-3 py-2 text-xs text-slate-100 outline-none disabled:opacity-70"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    规格分类 (Category)
                  </label>
                  <select
                    disabled={isReadOnly}
                    value={draft.category}
                    onChange={(e) =>
                      setDraft({ ...draft, category: e.target.value })
                    }
                    className="w-full bg-carbon-900 border border-[#1F2937] focus:border-amber-500 rounded px-2.5 py-2 text-xs text-slate-100 outline-none disabled:opacity-70"
                  >
                    {PRESET_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Pressure Params */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-carbon-900/60 border border-[#1F2937] rounded-lg p-3.5">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    目标热胎压 (bar)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    disabled={isReadOnly}
                    value={draft.hotTargetBar}
                    onChange={(e) =>
                      setDraft({ ...draft, hotTargetBar: Number(e.target.value) })
                    }
                    className="w-full bg-carbon-950 border border-[#1F2937] focus:border-emerald-500 rounded px-2.5 py-1.5 text-xs font-mono tabular-nums text-emerald-300 outline-none disabled:opacity-70"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    热态窗口下限 (bar)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    disabled={isReadOnly}
                    value={draft.hotMinBar}
                    onChange={(e) =>
                      setDraft({ ...draft, hotMinBar: Number(e.target.value) })
                    }
                    className="w-full bg-carbon-950 border border-[#1F2937] focus:border-cyan-500 rounded px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-100 outline-none disabled:opacity-70"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    热态窗口上限 (bar)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    disabled={isReadOnly}
                    value={draft.hotMaxBar}
                    onChange={(e) =>
                      setDraft({ ...draft, hotMaxBar: Number(e.target.value) })
                    }
                    className="w-full bg-carbon-950 border border-[#1F2937] focus:border-cyan-500 rounded px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-100 outline-none disabled:opacity-70"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    冷态参考胎压 (bar)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    disabled={isReadOnly}
                    value={draft.coldRefBar}
                    onChange={(e) =>
                      setDraft({ ...draft, coldRefBar: Number(e.target.value) })
                    }
                    className="w-full bg-carbon-950 border border-[#1F2937] focus:border-cyan-500 rounded px-2.5 py-1.5 text-xs font-mono tabular-nums text-cyan-300 outline-none disabled:opacity-70"
                  />
                </div>
              </div>

              {/* Temp & K-factor Params */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-carbon-900/60 border border-[#1F2937] rounded-lg p-3.5">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    工作温度下限 (°C)
                  </label>
                  <input
                    type="number"
                    step="1"
                    disabled={isReadOnly}
                    value={draft.tempMinC}
                    onChange={(e) =>
                      setDraft({ ...draft, tempMinC: Number(e.target.value) })
                    }
                    className="w-full bg-carbon-950 border border-[#1F2937] focus:border-amber-500 rounded px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-100 outline-none disabled:opacity-70"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    工作温度上限 (°C)
                  </label>
                  <input
                    type="number"
                    step="1"
                    disabled={isReadOnly}
                    value={draft.tempMaxC}
                    onChange={(e) =>
                      setDraft({ ...draft, tempMaxC: Number(e.target.value) })
                    }
                    className="w-full bg-carbon-950 border border-[#1F2937] focus:border-amber-500 rounded px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-100 outline-none disabled:opacity-70"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    气温补偿系数 k (bar/°C)
                  </label>
                  <input
                    type="number"
                    step="0.0005"
                    disabled={isReadOnly}
                    value={draft.kFactor}
                    onChange={(e) =>
                      setDraft({ ...draft, kFactor: Number(e.target.value) })
                    }
                    className="w-full bg-carbon-950 border border-[#1F2937] focus:border-amber-500 rounded px-2.5 py-1.5 text-xs font-mono tabular-nums text-amber-300 outline-none disabled:opacity-70"
                  />
                </div>
              </div>

              {/* Notes */}
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  工程特性备注 (Notes)
                </label>
                <textarea
                  rows={3}
                  disabled={isReadOnly}
                  value={draft.notes}
                  onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                  placeholder="记录胎壁刚性、推荐倾角窗口、热衰减特性等..."
                  className="w-full bg-carbon-900 border border-[#1F2937] focus:border-amber-500 rounded px-3 py-2 text-xs text-slate-100 outline-none resize-none disabled:opacity-70"
                />
              </div>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#1F2937]">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded text-xs font-medium bg-carbon-900 border border-[#1F2937] text-slate-300 hover:text-white transition-colors"
              >
                关闭
              </button>
              {!isReadOnly && (
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-carbon-950 disabled:opacity-50 transition-colors"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saving ? "保存中..." : "保存自定义预设"}
                </button>
              )}
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

export default PresetManagerModal;
