import React, { useMemo, useState } from 'react';
import {
  formatHourRange,
  formatRelativeDayLabel,
  formatTimeShort,
  getEventDisplayTitle,
  getMonthGrid,
  getRollingDateKeys,
  eventOccursOnDate,
  parseDateKey,
  toDateKey,
  type CalendarSource,
  type DisplayMode,
  type UnifiedEvent,
  type ViewRange,
} from '@deskalendar/core';
import { Cloud, CloudOff, AlertTriangle, Clock, Lock } from 'lucide-react';

interface CalendarViewsProps {
  viewRange: ViewRange;
  rollingDays: number;
  displayMode: DisplayMode;
  anchorDate: Date;
  selectedDateKey: string;
  events: UnifiedEvent[];
  calendarsById: Map<string, CalendarSource>;
  privacyBlur: boolean;
  isLightTheme: boolean;
  workdayStartHour: number;
  workdayEndHour: number;
  onSelectDate: (dateKey: string) => void;
  onOpenDateQuickAdd: (dateKey: string, hour?: number) => void;
  onSelectEvent: (event: UnifiedEvent) => void;
  onDropEventToDate: (eventId: string, targetDateKey: string) => void;
  onDrillDownMonth: (year: number, monthIndex: number) => void;
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

function SyncBadge({ state }: { state: UnifiedEvent['syncState'] }) {
  if (state === 'pending') {
    return <Cloud className="w-2.5 h-2.5 text-sky-400 animate-pulse shrink-0" aria-label="待回写" />;
  }
  if (state === 'conflict') {
    return <AlertTriangle className="w-2.5 h-2.5 text-amber-400 shrink-0" aria-label="同步冲突" />;
  }
  if (state === 'error') {
    return <CloudOff className="w-2.5 h-2.5 text-rose-400 shrink-0" aria-label="同步失败" />;
  }
  return null;
}

export const CalendarViews: React.FC<CalendarViewsProps> = ({
  viewRange,
  rollingDays,
  displayMode,
  anchorDate,
  selectedDateKey,
  events,
  calendarsById,
  privacyBlur,
  isLightTheme,
  workdayStartHour,
  workdayEndHour,
  onSelectDate,
  onOpenDateQuickAdd,
  onSelectEvent,
  onDropEventToDate,
  onDrillDownMonth,
}) => {
  const [dragOverDateKey, setDragOverDateKey] = useState<string | null>(null);

  const visibleEvents = useMemo(() => {
    return events.filter((evt) => {
      if (evt.localOverlay.desktopHidden || evt.status === 'cancelled') return false;
      const cal = calendarsById.get(evt.calendarId);
      return cal ? cal.visible : true;
    });
  }, [events, calendarsById]);

  const getEventColor = (evt: UnifiedEvent): string => {
    return (
      evt.localOverlay.localColorOverride ||
      calendarsById.get(evt.calendarId)?.color ||
      '#38bdf8'
    );
  };

  const getEventsForDate = (dateKey: string): UnifiedEvent[] => {
    return visibleEvents
      .filter((e) => eventOccursOnDate(e, dateKey))
      .sort((a, b) => {
        if (a.isAllDay !== b.isAllDay) return a.isAllDay ? -1 : 1;
        return a.startAt.localeCompare(b.startAt);
      });
  };

  const borderMuted = isLightTheme ? 'border-slate-900/10' : 'border-white/10';
  const textSubtle = isLightTheme ? 'text-slate-500' : 'text-slate-400';
  const cellBg = isLightTheme ? 'bg-white/40 hover:bg-white/70' : 'bg-white/[0.03] hover:bg-white/[0.07]';

  // ---------------- 详细模式：按小时颗粒度时间轴 ----------------
  if (displayMode === 'detailed' && viewRange !== 'year') {
    const dayKeys =
      viewRange === 'rolling-days'
        ? getRollingDateKeys(Math.min(rollingDays, 7), parseDateKey(selectedDateKey))
        : getRollingDateKeys(3, parseDateKey(selectedDateKey));
    const hours = Array.from(
      { length: Math.max(6, workdayEndHour - workdayStartHour + 1) },
      (_, idx) => workdayStartHour + idx,
    );

    return (
      <div className="flex flex-col h-full min-h-0">
        {/* 顶部日期列头 + 全天事件带 */}
        <div
          className={`grid border-b ${borderMuted} shrink-0`}
          style={{ gridTemplateColumns: `54px repeat(${dayKeys.length}, minmax(0, 1fr))` }}
        >
          <div className={`text-[11px] flex items-end justify-center pb-2 ${textSubtle}`}>全天</div>
          {dayKeys.map((dk) => {
            const d = parseDateKey(dk);
            const allDayEvts = getEventsForDate(dk).filter((e) => e.isAllDay);
            const isToday = dk === toDateKey(new Date());
            return (
              <div
                key={dk}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverDateKey(dk);
                }}
                onDragLeave={() => setDragOverDateKey(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverDateKey(null);
                  const id = e.dataTransfer.getData('text/deskalendar-event');
                  if (id) onDropEventToDate(id, dk);
                }}
                className={`border-l ${borderMuted} px-2 py-1.5 transition-colors ${
                  dragOverDateKey === dk ? 'bg-sky-500/20' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-1 mb-1">
                  <button
                    type="button"
                    onClick={() => onSelectDate(dk)}
                    className={`text-xs font-medium flex items-center gap-1.5 ${
                      isToday ? 'text-sky-400' : ''
                    }`}
                  >
                    <span>
                      {d.getMonth() + 1}/{d.getDate()}
                    </span>
                    <span className={`text-[10px] ${textSubtle}`}>{formatRelativeDayLabel(dk)}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenDateQuickAdd(dk)}
                    className={`text-[10px] px-1 rounded opacity-60 hover:opacity-100 ${textSubtle}`}
                    title="在此日新建全天日程"
                  >
                    +
                  </button>
                </div>
                <div className="flex flex-col gap-1 min-h-[22px]">
                  {allDayEvts.map((evt) => {
                    const color = getEventColor(evt);
                    const isReadOnly = calendarsById.get(evt.calendarId)?.readOnly;
                    return (
                      <div
                        key={evt.id}
                        draggable={!isReadOnly}
                        onDragStart={(e) => e.dataTransfer.setData('text/deskalendar-event', evt.id)}
                        onClick={() => onSelectEvent(evt)}
                        className="text-[11px] px-1.5 py-0.5 rounded flex items-center gap-1 cursor-pointer truncate"
                        style={{
                          backgroundColor: `${color}26`,
                          borderLeft: `2.5px solid ${color}`,
                        }}
                      >
                        <span className={`truncate ${privacyBlur ? 'blur-[4px]' : ''}`}>
                          {evt.title}
                        </span>
                        <SyncBadge state={evt.syncState} />
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {/* 纵向小时网格 */}
        <div className="flex-1 overflow-y-auto">
          <div
            className="grid relative"
            style={{ gridTemplateColumns: `54px repeat(${dayKeys.length}, minmax(0, 1fr))` }}
          >
            {/* 左侧小时刻度 */}
            <div className="flex flex-col">
              {hours.map((h) => (
                <div
                  key={h}
                  className={`h-12 pr-2 text-right text-[10px] tabular-nums -mt-1.5 ${textSubtle}`}
                >
                  {String(h).padStart(2, '0')}:00
                </div>
              ))}
            </div>

            {/* 每日小时列 */}
            {dayKeys.map((dk) => {
              const timedEvents = getEventsForDate(dk).filter((e) => !e.isAllDay);
              const totalMinutes = hours.length * 60;
              return (
                <div key={dk} className={`relative border-l ${borderMuted}`}>
                  {hours.map((h) => (
                    <div
                      key={h}
                      onDoubleClick={() => onOpenDateQuickAdd(dk, h)}
                      title={`双击在 ${dk} ${String(h).padStart(2, '0')}:00 新建精确日程`}
                      className={`h-12 border-b ${borderMuted} hover:bg-sky-500/10 transition-colors cursor-cell`}
                    />
                  ))}

                  {/* 绝对定位小时日程块 */}
                  {timedEvents.map((evt) => {
                    const startD = new Date(evt.startAt);
                    const endD = new Date(evt.endAt);
                    const startMin =
                      (startD.getHours() - workdayStartHour) * 60 + startD.getMinutes();
                    const endMin = (endD.getHours() - workdayStartHour) * 60 + endD.getMinutes();
                    const clampedStart = Math.max(0, Math.min(totalMinutes - 20, startMin));
                    const durationMin = Math.max(25, Math.min(totalMinutes - clampedStart, endMin - startMin));
                    const topPx = (clampedStart / 60) * 48;
                    const heightPx = Math.max(24, (durationMin / 60) * 48);
                    const color = getEventColor(evt);
                    const cal = calendarsById.get(evt.calendarId);

                    return (
                      <button
                        key={evt.id}
                        type="button"
                        draggable={!cal?.readOnly}
                        onDragStart={(e) => e.dataTransfer.setData('text/deskalendar-event', evt.id)}
                        onClick={() => onSelectEvent(evt)}
                        style={{
                          top: `${topPx}px`,
                          height: `${heightPx}px`,
                          backgroundColor: `${color}2b`,
                          borderLeft: `3px solid ${color}`,
                        }}
                        className="absolute left-1 right-1 rounded-md px-2 py-1 text-left overflow-hidden backdrop-blur-sm hover:brightness-110 transition-all shadow-sm"
                      >
                        <div className="flex items-center justify-between gap-1 text-[11px] font-medium leading-tight">
                          <span className={`truncate ${privacyBlur ? 'blur-[4px]' : ''}`}>
                            {evt.title}
                          </span>
                          <SyncBadge state={evt.syncState} />
                        </div>
                        <div className={`text-[10px] mt-0.5 flex items-center gap-1 ${textSubtle}`}>
                          <Clock className="w-2.5 h-2.5 shrink-0" />
                          <span>
                            {formatTimeShort(evt.startAt)} - {formatTimeShort(evt.endAt)}
                          </span>
                          {cal && <span className="truncate opacity-75">· {cal.name}</span>}
                        </div>
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // ---------------- 范围 4：全年 12 个月迷你鸟瞰热力视图 ----------------
  if (viewRange === 'year') {
    const year = anchorDate.getFullYear();
    const months = Array.from({ length: 12 }, (_, idx) => idx);

    return (
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 h-full overflow-y-auto pr-1">
        {months.map((monthIdx) => {
          const cells = getMonthGrid(year, monthIdx);
          return (
            <div
              key={monthIdx}
              className={`rounded-xl border ${borderMuted} p-2.5 ${cellBg} transition-all flex flex-col`}
            >
              <button
                type="button"
                onClick={() => onDrillDownMonth(year, monthIdx)}
                className="flex items-center justify-between mb-1.5 group text-left"
              >
                <span className="text-xs font-semibold group-hover:text-sky-400 transition-colors">
                  {monthIdx + 1} 月
                </span>
                <span className={`text-[10px] ${textSubtle}`}>钻取 →</span>
              </button>
              <div className="grid grid-cols-7 gap-0.5 text-center mb-1">
                {WEEKDAYS.map((w) => (
                  <span key={w} className={`text-[9px] ${textSubtle}`}>
                    {w}
                  </span>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-0.5 flex-1">
                {cells.map((cell) => {
                  const dayEvents = cell.inCurrentMonth ? getEventsForDate(cell.dateKey) : [];
                  const count = dayEvents.length;
                  const topColor = count > 0 ? getEventColor(dayEvents[0]) : undefined;
                  const tooltip =
                    count > 0
                      ? `${cell.dateKey}\n${dayEvents
                          .map((e) => `• ${privacyBlur ? '已安排' : getEventDisplayTitle(e)}`)
                          .join('\n')}`
                      : cell.dateKey;

                  return (
                    <button
                      key={cell.dateKey}
                      type="button"
                      disabled={!cell.inCurrentMonth}
                      title={cell.inCurrentMonth ? tooltip : undefined}
                      onClick={() => {
                        onSelectDate(cell.dateKey);
                        onDrillDownMonth(year, monthIdx);
                      }}
                      className={`h-5 rounded text-[10px] relative flex items-center justify-center transition-all ${
                        !cell.inCurrentMonth
                          ? 'opacity-0 pointer-events-none'
                          : cell.isToday
                            ? 'ring-1 ring-sky-400 font-bold text-sky-400 bg-sky-500/20'
                            : count > 0
                              ? 'font-medium hover:scale-110'
                              : `${textSubtle} hover:bg-white/10`
                      }`}
                      style={
                        count > 0 && !cell.isToday && topColor
                          ? {
                              backgroundColor: `${topColor}${count >= 3 ? '55' : count === 2 ? '3a' : '24'}`,
                            }
                          : undefined
                      }
                    >
                      {cell.dayOfMonth}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  // ---------------- 范围 3：最近 X 天（简洁按天卡片清单） ----------------
  if (viewRange === 'rolling-days') {
    const keys = getRollingDateKeys(rollingDays);
    return (
      <div className="flex flex-col gap-2 h-full overflow-y-auto pr-1">
        {keys.map((dk) => {
          const dayEvents = getEventsForDate(dk);
          const d = parseDateKey(dk);
          const isToday = dk === toDateKey(new Date());
          return (
            <div
              key={dk}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOverDateKey(dk);
              }}
              onDragLeave={() => setDragOverDateKey(null)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOverDateKey(null);
                const id = e.dataTransfer.getData('text/deskalendar-event');
                if (id) onDropEventToDate(id, dk);
              }}
              onDoubleClick={() => onOpenDateQuickAdd(dk)}
              className={`rounded-xl border ${borderMuted} px-3.5 py-2.5 transition-all flex flex-col sm:flex-row sm:items-center gap-2 ${
                dragOverDateKey === dk
                  ? 'ring-1 ring-sky-400 bg-sky-500/15'
                  : isToday
                    ? 'bg-sky-500/10 border-sky-400/30'
                    : cellBg
              }`}
            >
              <div className="w-28 shrink-0 flex items-baseline gap-2">
                <span className={`text-sm font-semibold tabular-nums ${isToday ? 'text-sky-400' : ''}`}>
                  {d.getMonth() + 1}月{d.getDate()}日
                </span>
                <span className={`text-xs ${textSubtle}`}>{formatRelativeDayLabel(dk)}</span>
              </div>
              <div className="flex-1 flex flex-wrap gap-1.5">
                {dayEvents.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => onOpenDateQuickAdd(dk)}
                    className={`text-xs opacity-50 hover:opacity-100 transition-opacity ${textSubtle}`}
                  >
                    暂无安排 · 点击或双击添加
                  </button>
                ) : (
                  dayEvents.map((evt) => {
                    const color = getEventColor(evt);
                    const cal = calendarsById.get(evt.calendarId);
                    return (
                      <button
                        key={evt.id}
                        type="button"
                        draggable={!cal?.readOnly}
                        onDragStart={(e) => e.dataTransfer.setData('text/deskalendar-event', evt.id)}
                        onClick={() => onSelectEvent(evt)}
                        title={`${evt.title} (${formatHourRange(evt)}) · ${cal?.name ?? ''}`}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs transition-all hover:brightness-110"
                        style={{
                          backgroundColor: `${color}22`,
                          borderLeft: `3px solid ${color}`,
                        }}
                      >
                        <span className={privacyBlur ? 'blur-[4px]' : ''}>
                          {getEventDisplayTitle(evt)}
                        </span>
                        {cal?.readOnly && <Lock className="w-2.5 h-2.5 opacity-50" />}
                        <SyncBadge state={evt.syncState} />
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  // ---------------- 范围 1 & 2：本月 + 下月（默认）/ 本月（简洁按天网格） ----------------
  const monthPanels =
    viewRange === 'two-months'
      ? [
          { year: anchorDate.getFullYear(), month: anchorDate.getMonth() },
          {
            year: anchorDate.getMonth() === 11 ? anchorDate.getFullYear() + 1 : anchorDate.getFullYear(),
            month: (anchorDate.getMonth() + 1) % 12,
          },
        ]
      : [{ year: anchorDate.getFullYear(), month: anchorDate.getMonth() }];

  return (
    <div
      className={`grid gap-3 h-full min-h-0 overflow-y-auto pr-0.5 ${
        monthPanels.length === 2 ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'
      }`}
    >
      {monthPanels.map(({ year, month }) => {
        const cells = getMonthGrid(year, month);
        return (
          <div key={`${year}-${month}`} className="flex flex-col min-h-[280px]">
            <div className="flex items-center justify-between mb-1.5 px-1">
              <span className="text-xs font-semibold tracking-wide">
                {year} 年 {month + 1} 月
              </span>
              <span className={`text-[10px] ${textSubtle}`}>双击日期快建 · 拖拽卡片跨天改期</span>
            </div>
            <div className="grid grid-cols-7 gap-1 mb-1">
              {WEEKDAYS.map((w, i) => (
                <div
                  key={w}
                  className={`text-center text-[10px] font-medium ${
                    i >= 5 ? 'text-sky-400/70' : textSubtle
                  }`}
                >
                  {w}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 grid-rows-6 gap-1 flex-1">
              {cells.map((cell) => {
                const dayEvents = getEventsForDate(cell.dateKey);
                const isSelected = cell.dateKey === selectedDateKey;
                const isDragOver = dragOverDateKey === cell.dateKey;
                const maxShow = viewRange === 'month' ? 4 : 2;
                const hiddenCount = Math.max(0, dayEvents.length - maxShow);

                return (
                  <div
                    key={cell.dateKey}
                    onClick={() => onSelectDate(cell.dateKey)}
                    onDoubleClick={() => onOpenDateQuickAdd(cell.dateKey)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOverDateKey(cell.dateKey);
                    }}
                    onDragLeave={() => setDragOverDateKey(null)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragOverDateKey(null);
                      const id = e.dataTransfer.getData('text/deskalendar-event');
                      if (id) onDropEventToDate(id, cell.dateKey);
                    }}
                    className={`rounded-lg border p-1 flex flex-col gap-0.5 transition-all cursor-pointer overflow-hidden ${
                      isDragOver
                        ? 'border-sky-400 bg-sky-500/20 scale-[1.01]'
                        : isSelected
                          ? 'border-sky-400/60 bg-sky-500/10'
                          : `${borderMuted} ${cellBg}`
                    } ${!cell.inCurrentMonth ? 'opacity-35' : ''}`}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className={`text-[11px] leading-none px-1 py-0.5 rounded tabular-nums ${
                          cell.isToday
                            ? 'bg-sky-500 text-white font-semibold'
                            : cell.isWeekend
                              ? 'text-sky-400/80'
                              : ''
                        }`}
                      >
                        {cell.dayOfMonth}
                      </span>
                      {hiddenCount > 0 && (
                        <span className={`text-[9px] ${textSubtle}`}>+{hiddenCount}</span>
                      )}
                    </div>

                    <div className="flex flex-col gap-0.5 min-h-0 overflow-hidden">
                      {dayEvents.slice(0, maxShow).map((evt) => {
                        const color = getEventColor(evt);
                        const cal = calendarsById.get(evt.calendarId);
                        return (
                          <div
                            key={evt.id}
                            draggable={!cal?.readOnly}
                            onDragStart={(e) => {
                              e.stopPropagation();
                              e.dataTransfer.setData('text/deskalendar-event', evt.id);
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectEvent(evt);
                            }}
                            title={`${evt.title}\n${formatHourRange(evt)}${cal ? ` · ${cal.name}` : ''}`}
                            className="text-[10px] leading-tight px-1 py-0.5 rounded flex items-center gap-1 truncate hover:brightness-125 transition-all"
                            style={{
                              backgroundColor: `${color}24`,
                              borderLeft: `2px solid ${color}`,
                            }}
                          >
                            <span className={`truncate ${privacyBlur ? 'blur-[3.5px]' : ''}`}>
                              {getEventDisplayTitle(evt)}
                            </span>
                            <SyncBadge state={evt.syncState} />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
};
