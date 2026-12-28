import React, { useEffect, useState } from 'react';
import {
  buildLocalIso,
  formatTimeShort,
  parseQuickInputLocal,
  toDateKey,
  type CalendarDraft,
  type CalendarSource,
} from '@deskalendar/core';
import { extractDraftsWithAi, type AiProviderConfig } from '@deskalendar/ai';
import { Sparkles, Zap, X, Check, Loader2 } from 'lucide-react';

interface QuickAddModalProps {
  open: boolean;
  defaultDateKey: string;
  defaultHour?: number;
  calendars: CalendarSource[];
  aiConfig: AiProviderConfig;
  onClose: () => void;
  onConfirmDrafts: (drafts: CalendarDraft[]) => Promise<void>;
  onOpenAiSettings: () => void;
}

export const QuickAddModal: React.FC<QuickAddModalProps> = ({
  open,
  defaultDateKey,
  defaultHour,
  calendars,
  aiConfig,
  onClose,
  onConfirmDrafts,
  onOpenAiSettings,
}) => {
  const writableCalendars = calendars.filter((c) => !c.readOnly);
  const defaultCalId =
    writableCalendars.find((c) => c.isDefaultWrite)?.id ?? writableCalendars[0]?.id ?? '';

  const [tab, setTab] = useState<'manual' | 'ai'>('manual');
  const [quickText, setQuickText] = useState('');
  const [title, setTitle] = useState('');
  const [displayAlias, setDisplayAlias] = useState('');
  const [dateKey, setDateKey] = useState(defaultDateKey);
  const [isAllDay, setIsAllDay] = useState(defaultHour === undefined);
  const [startTime, setStartTime] = useState(
    defaultHour !== undefined ? `${String(defaultHour).padStart(2, '0')}:00` : '14:00',
  );
  const [endTime, setEndTime] = useState(
    defaultHour !== undefined ? `${String(Math.min(23, defaultHour + 1)).padStart(2, '0')}:00` : '15:00',
  );
  const [calendarId, setCalendarId] = useState(defaultCalId);
  const [location, setLocation] = useState('');

  // AI 状态
  const [aiInput, setAiInput] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiDrafts, setAiDrafts] = useState<CalendarDraft[]>([]);

  useEffect(() => {
    if (!open) return;
    setDateKey(defaultDateKey);
    setIsAllDay(defaultHour === undefined);
    if (defaultHour !== undefined) {
      setStartTime(`${String(defaultHour).padStart(2, '0')}:00`);
      setEndTime(`${String(Math.min(23, defaultHour + 1)).padStart(2, '0')}:00`);
    }
    setCalendarId(defaultCalId);
    setQuickText('');
    setTitle('');
    setDisplayAlias('');
    setLocation('');
    setAiDrafts([]);
    setAiError(null);
  }, [open, defaultDateKey, defaultHour, defaultCalId]);

  if (!open) return null;

  const handleQuickParse = (val: string) => {
    setQuickText(val);
    if (!val.trim()) return;
    const parsed = parseQuickInputLocal(val, new Date(), defaultDateKey);
    setTitle(parsed.title);
    setIsAllDay(parsed.isAllDay);
    if (parsed.isAllDay) {
      setDateKey(parsed.startAt.slice(0, 10));
    } else {
      setDateKey(toDateKey(new Date(parsed.startAt)));
      setStartTime(formatTimeShort(parsed.startAt));
      setEndTime(formatTimeShort(parsed.endAt));
    }
    if (parsed.calendarHint) {
      const matched = writableCalendars.find(
        (c) =>
          c.name.toLowerCase().includes(parsed.calendarHint!.toLowerCase()) ||
          c.providerId.toLowerCase() === parsed.calendarHint!.toLowerCase(),
      );
      if (matched) setCalendarId(matched.id);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalTitle = title.trim() || quickText.trim();
    if (!finalTitle) return;

    const [sh, sm] = startTime.split(':').map(Number);
    const [eh, em] = endTime.split(':').map(Number);

    const draft: CalendarDraft = {
      title: finalTitle,
      displayAlias: displayAlias.trim() || undefined,
      isAllDay,
      startAt: isAllDay ? dateKey : buildLocalIso(dateKey, sh || 9, sm || 0),
      endAt: isAllDay ? dateKey : buildLocalIso(dateKey, eh || 10, em || 0),
      location: location.trim() || undefined,
      calendarId,
      source: quickText.trim() ? 'local-nlp' : 'manual',
    };
    await onConfirmDrafts([draft]);
    onClose();
  };

  const handleAiExtract = async () => {
    if (!aiInput.trim()) return;
    setAiLoading(true);
    setAiError(null);
    try {
      const drafts = await extractDraftsWithAi(aiInput, aiConfig, {
        availableCalendars: writableCalendars.map((c) => ({
          id: c.id,
          name: c.name,
          providerId: c.providerId,
        })),
      });
      setAiDrafts(
        drafts.map((d) => ({
          ...d,
          calendarId: d.calendarId || defaultCalId,
        })),
      );
    } catch (err) {
      setAiError(err instanceof Error ? err.message : String(err));
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl border border-white/15 bg-slate-900/95 text-slate-100 shadow-2xl overflow-hidden">
        {/* 头部切换：手动/本地规则 vs 任意 AI API */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
          <div className="flex items-center gap-1 bg-white/5 p-1 rounded-lg">
            <button
              type="button"
              onClick={() => setTab('manual')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors ${
                tab === 'manual' ? 'bg-sky-500 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Zap className="w-3.5 h-3.5" />
              极速手动 / 本地解析
            </button>
            <button
              type="button"
              onClick={() => setTab('ai')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors ${
                tab === 'ai' ? 'bg-violet-500 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              任意 AI 解析
            </button>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        {tab === 'manual' ? (
          <form onSubmit={handleManualSubmit} className="p-4 flex flex-col gap-3">
            <div>
              <input
                type="text"
                value={quickText}
                onChange={(e) => handleQuickParse(e.target.value)}
                placeholder="零AI快录：如 明天 15:00-16:30 评审 #工作（或直接填下方）"
                className="w-full rounded-lg bg-white/5 border border-white/10 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                autoFocus
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">日程标题 *</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="要做什么？"
                  className="w-full rounded-lg bg-white/5 border border-white/10 px-2.5 py-1.5 text-xs focus:outline-none focus:border-sky-400"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  桌面简洁别名（仅本地）
                </label>
                <input
                  type="text"
                  value={displayAlias}
                  onChange={(e) => setDisplayAlias(e.target.value)}
                  placeholder="可选 2~6 字短名"
                  className="w-full rounded-lg bg-white/5 border border-white/10 px-2.5 py-1.5 text-xs focus:outline-none focus:border-sky-400"
                />
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="flex-1">
                <label className="block text-[11px] text-slate-400 mb-1">日期</label>
                <input
                  type="date"
                  value={dateKey}
                  onChange={(e) => setDateKey(e.target.value)}
                  className="w-full rounded-lg bg-white/5 border border-white/10 px-2.5 py-1.5 text-xs focus:outline-none focus:border-sky-400"
                />
              </div>
              <label className="flex items-center gap-1.5 text-xs text-slate-300 mt-4 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isAllDay}
                  onChange={(e) => setIsAllDay(e.target.checked)}
                  className="accent-sky-500"
                />
                全天（按天颗粒度）
              </label>
            </div>

            {!isAllDay && (
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">开始时间</label>
                  <input
                    type="time"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="w-full rounded-lg bg-white/5 border border-white/10 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">结束时间</label>
                  <input
                    type="time"
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="w-full rounded-lg bg-white/5 border border-white/10 px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">写入并回写到日历</label>
                <select
                  value={calendarId}
                  onChange={(e) => setCalendarId(e.target.value)}
                  className="w-full rounded-lg bg-slate-800 border border-white/10 px-2.5 py-1.5 text-xs"
                >
                  {writableCalendars.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.providerId})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">地点（可选）</label>
                <input
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="会议室 / 链接"
                  className="w-full rounded-lg bg-white/5 border border-white/10 px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded-lg text-xs text-slate-400 hover:bg-white/5"
              >
                取消
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg text-xs font-medium bg-sky-500 hover:bg-sky-400 text-white"
              >
                保存并同步回写
              </button>
            </div>
          </form>
        ) : (
          <div className="p-4 flex flex-col gap-3">
            {!aiConfig.enabled ? (
              <div className="rounded-xl border border-violet-400/25 bg-violet-500/10 p-3 text-xs text-slate-200 flex flex-col gap-2">
                <p>
                  Deskalendar 不绑定任何特定 AI。你可以接入任意 <b>OpenAI 兼容 API（DeepSeek / Kimi / GPT / Ollama 本地模型）</b>或 <b>Gemini</b>，所有解析结果都会先预览再写入。
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAiSettings();
                  }}
                  className="self-start px-3 py-1.5 rounded-lg bg-violet-500 hover:bg-violet-400 text-white font-medium"
                >
                  前往配置任意 AI API →
                </button>
              </div>
            ) : (
              <>
                <textarea
                  rows={3}
                  value={aiInput}
                  onChange={(e) => setAiInput(e.target.value)}
                  placeholder="粘贴一段聊天记录或直接说一句话，例如：下周三下午三点找老王对一下设计稿，顺便周五记得交报销单"
                  className="w-full rounded-lg bg-white/5 border border-white/10 p-2.5 text-xs focus:outline-none focus:border-violet-400"
                />
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>
                    当前模型：{aiConfig.model} ({aiConfig.protocol})
                  </span>
                  <button
                    type="button"
                    disabled={aiLoading || !aiInput.trim()}
                    onClick={handleAiExtract}
                    className="px-3 py-1.5 rounded-lg bg-violet-500 hover:bg-violet-400 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5"
                  >
                    {aiLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                    抽取待确认草稿
                  </button>
                </div>
                {aiError && <p className="text-xs text-rose-400">{aiError}</p>}

                {aiDrafts.length > 0 && (
                  <div className="flex flex-col gap-2 border-t border-white/10 pt-2">
                    <div className="text-[11px] text-slate-400">
                      识别到 {aiDrafts.length} 条草稿（确认后回写至对应线上日历）：
                    </div>
                    {aiDrafts.map((draft, idx) => (
                      <div
                        key={idx}
                        className="rounded-lg bg-white/5 border border-white/10 p-2.5 text-xs flex flex-col gap-1"
                      >
                        <div className="font-medium flex items-center justify-between">
                          <span>{draft.title}</span>
                          {draft.displayAlias && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300">
                              简显：{draft.displayAlias}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {draft.isAllDay ? `全天 · ${draft.startAt}` : `${draft.startAt} → ${draft.endAt}`}
                        </div>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={async () => {
                        await onConfirmDrafts(aiDrafts);
                        onClose();
                      }}
                      className="mt-1 px-4 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5"
                    >
                      <Check className="w-3.5 h-3.5" />
                      确认全部写入并同步
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
