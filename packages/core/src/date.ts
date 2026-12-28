import type { UnifiedEvent } from './models';

export interface CalendarGridCell {
  dateKey: string;
  date: Date;
  dayOfMonth: number;
  inCurrentMonth: boolean;
  isToday: boolean;
  isWeekend: boolean;
}

export function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

/** 本地时区安全的 YYYY-MM-DD 格式化，避免 UTC 偏移导致跨天错位 */
export function toDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function parseDateKey(dateKey: string): Date {
  const [y, m, d] = dateKey.slice(0, 10).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setDate(next.getDate() + days);
  return next;
}

export function addDaysToKey(dateKey: string, days: number): string {
  return toDateKey(addDays(parseDateKey(dateKey), days));
}

export function diffDaysKeys(startKey: string, endKey: string): number {
  const a = parseDateKey(startKey);
  const b = parseDateKey(endKey);
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

export function buildLocalIso(dateKey: string, hour: number, minute = 0): string {
  const base = parseDateKey(dateKey);
  base.setHours(hour, minute, 0, 0);
  return base.toISOString();
}

export function getEventStartDateKey(event: Pick<UnifiedEvent, 'startAt' | 'isAllDay'>): string {
  if (event.isAllDay) {
    return event.startAt.slice(0, 10);
  }
  return toDateKey(new Date(event.startAt));
}

export function getEventEndDateKey(event: Pick<UnifiedEvent, 'endAt' | 'isAllDay'>): string {
  if (event.isAllDay) {
    return event.endAt.slice(0, 10);
  }
  const endDate = new Date(event.endAt);
  // 若恰好结束于次日 00:00，视作前一天结尾避免多占一天
  if (endDate.getHours() === 0 && endDate.getMinutes() === 0 && endDate.getSeconds() === 0) {
    return toDateKey(addDays(endDate, -1));
  }
  return toDateKey(endDate);
}

export function eventOccursOnDate(
  event: Pick<UnifiedEvent, 'startAt' | 'endAt' | 'isAllDay'>,
  dateKey: string,
): boolean {
  const startKey = getEventStartDateKey(event);
  const endKey = getEventEndDateKey(event);
  return dateKey >= startKey && dateKey <= (endKey < startKey ? startKey : endKey);
}

/**
 * 简洁模式跨天拖拽核心算法：
 * - 若为小时事件：仅变更日期，完整保留原有的开始小时、分钟与持续时长
 * - 若为全天事件：平移起止日期，完整保留跨越天数
 */
export function moveEventToDatePreservingTime(
  event: Pick<UnifiedEvent, 'startAt' | 'endAt' | 'isAllDay'>,
  targetDateKey: string,
): { startAt: string; endAt: string } {
  if (event.isAllDay) {
    const startKey = event.startAt.slice(0, 10);
    const endKey = event.endAt.slice(0, 10);
    const span = Math.max(0, diffDaysKeys(startKey, endKey));
    return {
      startAt: targetDateKey,
      endAt: addDaysToKey(targetDateKey, span),
    };
  }

  const origStart = new Date(event.startAt);
  const origEnd = new Date(event.endAt);
  const durationMs = Math.max(15 * 60_000, origEnd.getTime() - origStart.getTime());

  const target = parseDateKey(targetDateKey);
  target.setHours(origStart.getHours(), origStart.getMinutes(), origStart.getSeconds(), 0);
  const nextEnd = new Date(target.getTime() + durationMs);

  return {
    startAt: target.toISOString(),
    endAt: nextEnd.toISOString(),
  };
}

/** 生成 6x7=42 格标准月历（周一作为每周第一天） */
export function getMonthGrid(year: number, monthIndex: number, today = new Date()): CalendarGridCell[] {
  const todayKey = toDateKey(today);
  const firstDay = new Date(year, monthIndex, 1);
  // 周一=0 ... 周日=6
  const startWeekday = (firstDay.getDay() + 6) % 7;
  const gridStart = addDays(firstDay, -startWeekday);

  const cells: CalendarGridCell[] = [];
  for (let i = 0; i < 42; i++) {
    const date = addDays(gridStart, i);
    const dateKey = toDateKey(date);
    const dayOfWeek = date.getDay();
    cells.push({
      dateKey,
      date,
      dayOfMonth: date.getDate(),
      inCurrentMonth: date.getMonth() === monthIndex && date.getFullYear() === year,
      isToday: dateKey === todayKey,
      isWeekend: dayOfWeek === 0 || dayOfWeek === 6,
    });
  }
  return cells;
}

export function getRollingDateKeys(count: number, startDate = new Date()): string[] {
  const safeCount = Math.max(1, Math.min(90, Math.round(count)));
  const keys: string[] = [];
  for (let i = 0; i < safeCount; i++) {
    keys.push(toDateKey(addDays(startDate, i)));
  }
  return keys;
}

export function formatTimeShort(iso: string): string {
  const d = new Date(iso);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function formatHourRange(event: Pick<UnifiedEvent, 'startAt' | 'endAt' | 'isAllDay'>): string {
  if (event.isAllDay) return '全天';
  return `${formatTimeShort(event.startAt)} - ${formatTimeShort(event.endAt)}`;
}

export function getWeekdayLabelZh(dateKey: string): string {
  const labels = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  return labels[parseDateKey(dateKey).getDay()];
}

export function formatRelativeDayLabel(dateKey: string, today = new Date()): string {
  const diff = diffDaysKeys(toDateKey(today), dateKey);
  if (diff === 0) return '今天';
  if (diff === 1) return '明天';
  if (diff === 2) return '后天';
  if (diff === -1) return '昨天';
  return getWeekdayLabelZh(dateKey);
}
