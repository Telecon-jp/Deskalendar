import React, { useState } from 'react';
import {
  buildLocalIso,
  formatTimeShort,
  getEventStartDateKey,
  type CalendarSource,
  type EventPatch,
  type LocalEventOverlay,
  type UnifiedEvent,
} from '@deskalendar/core';
import { Trash2, X, AlertTriangle, ExternalLink, Lock } from 'lucide-react';

interface EventInspectorModalProps {
  event: UnifiedEvent | null;
  calendar?: CalendarSource;
  onClose: () => void;
  onSavePatch: (eventId: string, patch: EventPatch, overlay: Partial<LocalEventOverlay>) => Promise<void>;
  onDelete: (eventId: string) => Promise<void>;
  onResolveConflict: (eventId: string, strategy: 'keep-local' | 'use-remote') => Promise<void>;
}

export const EventInspectorModal: React.FC<EventInspectorModalProps> = ({
  event,
  calendar,
  onClose,
  onSavePatch,
  onDelete,
  onResolveConflict,
}) => {
  if (!event) return null;

  const readOnly = Boolean(calendar?.readOnly);
  const [title, setTitle] = useState(event.title);
  const [displayAlias, setDisplayAlias] = useState(event.localOverlay.displayAlias ?? '');
  const [dateKey, setDateKey] = useState(getEventStartDateKey(event));
  const [isAllDay, setIsAllDay] = useState(event.isAllDay);
  const [startTime, setStartTime] = useState(event.isAllDay ? '09:00' : formatTimeShort(event.startAt));
  const [endTime, setEndTime] = useState(event.isAllDay ? '10:00' : formatTimeShort(event.endAt));
  const [location, setLocation] = useState(event.location ?? '');
  const [description, setDescription] = useState(event.description ?? '');

  const meetLink =
    typeof event.providerMeta?.hangoutLink === 'string' ? event.providerMeta.hangoutLink : undefined;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const patch: EventPatch = {};
    if (!readOnly) {
      if (title.trim() !== event.title) patch.title = title.trim();
      if (location.trim() !== (event.location ?? '')) patch.location = location.trim();
      if (description.trim() !== (event.description ?? '')) patch.description = description.trim();
      if (isAllDay !== event.isAllDay) patch.isAllDay = isAllDay;

      if (isAllDay) {
        if (dateKey !== event.startAt.slice(0, 10) || !event.isAllDay) {
          patch.startAt = dateKey;
          patch.endAt = dateKey;
        }
      } else {
        const [sh, sm] = startTime.split(':').map(Number);
        const [eh, em] = endTime.split(':').map(Number);
        const nextStart = buildLocalIso(dateKey, sh || 9, sm || 0);
        const nextEnd = buildLocalIso(dateKey, eh || 10, em || 0);
        if (nextStart !== event.startAt || nextEnd !== event.endAt) {
          patch.startAt = nextStart;
          patch.endAt = nextEnd;
        }
      }
    }

    await onSavePatch(event.id, patch, { displayAlias: displayAlias.trim() || undefined });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl border border-white/15 bg-slate-900/95 text-slate-100 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
          <div className="flex items-center gap-2 text-xs">
            <span
              className="w-2.5 h-2.5 rounded-full"
              style={{ backgroundColor: calendar?.color ?? '#38bdf8' }}
            />
            <span className="font-medium">{calendar?.name ?? event.providerId}</span>
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-slate-300">
              {event.providerId}
            </span>
            {readOnly && (
              <span className="text-[10px] text-amber-300 inline-flex items-center gap-0.5">
                <Lock className="w-3 h-3" /> 只读源
              </span>
            )}
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 冲突解决提示 */}
        {event.syncState === 'conflict' && event.conflictRemote && (
          <div className="mx-4 mt-3 p-3 rounded-xl bg-amber-500/15 border border-amber-400/30 text-xs flex flex-col gap-2">
            <div className="flex items-center gap-1.5 text-amber-300 font-medium">
              <AlertTriangle className="w-4 h-4" />
              检测到云端版本冲突（ETag 不匹配）
            </div>
            <p className="text-slate-300">云端最新标题：{event.conflictRemote.title}</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={async () => {
                  await onResolveConflict(event.id, 'keep-local');
                  onClose();
                }}
                className="px-2.5 py-1 rounded bg-sky-500 text-white"
              >
                保留桌面修改并覆盖云端
              </button>
              <button
                type="button"
                onClick={async () => {
                  await onResolveConflict(event.id, 'use-remote');
                  onClose();
                }}
                className="px-2.5 py-1 rounded bg-white/10 text-slate-200"
              >
                采用云端版本
              </button>
            </div>
          </div>
        )}

        <form onSubmit={handleSave} className="p-4 flex flex-col gap-3">
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">原日历标题（双向同步）</label>
            <input
              type="text"
              disabled={readOnly}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-lg bg-white/5 border border-white/10 px-2.5 py-1.5 text-xs disabled:opacity-60"
            />
          </div>

          <div>
            <label className="block text-[11px] text-sky-300 mb-1">
              桌面简洁短别名（仅本软件显示，绝不修改线上原日历）
            </label>
            <input
              type="text"
              value={displayAlias}
              onChange={(e) => setDisplayAlias(e.target.value)}
              placeholder="例如：架构评审"
              className="w-full rounded-lg bg-sky-500/10 border border-sky-400/30 px-2.5 py-1.5 text-xs"
            />
          </div>

          <div className="flex items-center gap-3">
            <div className="flex-1">
              <label className="block text-[11px] text-slate-400 mb-1">日期</label>
              <input
                type="date"
                disabled={readOnly}
                value={dateKey}
                onChange={(e) => setDateKey(e.target.value)}
                className="w-full rounded-lg bg-white/5 border border-white/10 px-2.5 py-1.5 text-xs disabled:opacity-60"
              />
            </div>
            <label className="flex items-center gap-1.5 text-xs mt-4 cursor-pointer">
              <input
                type="checkbox"
                disabled={readOnly}
                checked={isAllDay}
                onChange={(e) => setIsAllDay(e.target.checked)}
                className="accent-sky-500"
              />
              全天
            </label>
          </div>

          {!isAllDay && (
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">开始时间</label>
                <input
                  type="time"
                  disabled={readOnly}
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="w-full rounded-lg bg-white/5 border border-white/10 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">结束时间</label>
                <input
                  type="time"
                  disabled={readOnly}
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className="w-full rounded-lg bg-white/5 border border-white/10 px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">地点 / 备注</label>
            <input
              type="text"
              disabled={readOnly}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="地点"
              className="w-full rounded-lg bg-white/5 border border-white/10 px-2.5 py-1.5 text-xs mb-2"
            />
            <textarea
              rows={2}
              disabled={readOnly}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="备注详情..."
              className="w-full rounded-lg bg-white/5 border border-white/10 px-2.5 py-1.5 text-xs"
            />
          </div>

          {meetLink && (
            <a
              href={meetLink}
              target="_blank"
              rel="noreferrer"
              className="text-xs text-sky-400 hover:underline inline-flex items-center gap-1"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              保留的原厂会议链接：{meetLink}
            </a>
          )}

          <div className="flex items-center justify-between pt-2 border-t border-white/10">
            {!readOnly ? (
              <button
                type="button"
                onClick={async () => {
                  await onDelete(event.id);
                  onClose();
                }}
                className="px-2.5 py-1.5 rounded-lg text-xs text-rose-400 hover:bg-rose-500/15 inline-flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" />
                删除并同步
              </button>
            ) : (
              <span className="text-[11px] text-slate-500">只读日历仅支持编辑本地短别名</span>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded-lg text-xs text-slate-400 hover:bg-white/5"
              >
                关闭
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg text-xs font-medium bg-sky-500 hover:bg-sky-400 text-white"
              >
                {readOnly ? '保存本地别名' : '无损 PATCH 回写'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
