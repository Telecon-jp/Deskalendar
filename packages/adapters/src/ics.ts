import {
  addDaysToKey,
  type CalendarAccount,
  type CalendarSource,
  type ProviderCapabilities,
  type PullChangesResult,
  type PushEventResult,
  type UnifiedEvent,
} from '@deskalendar/core';
import type { CalendarProvider, ProviderMetadata } from './interface';

export interface ParsedIcsEvent {
  uid: string;
  summary: string;
  startAt: string;
  endAt: string;
  isAllDay: boolean;
  location?: string;
  description?: string;
  rrule?: string;
}

function unescapeIcsText(value: string): string {
  return value
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

function parseIcsDateValue(raw: string, isDateOnly: boolean): string {
  const clean = raw.trim();
  if (isDateOnly || /^\d{8}$/.test(clean)) {
    return `${clean.slice(0, 4)}-${clean.slice(4, 6)}-${clean.slice(6, 8)}`;
  }
  const match = clean.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/);
  if (!match) return clean;
  const [, y, m, d, hh, mm, ss, z] = match;
  if (z) {
    return new Date(`${y}-${m}-${d}T${hh}:${mm}:${ss}Z`).toISOString();
  }
  return new Date(
    Number(y),
    Number(m) - 1,
    Number(d),
    Number(hh),
    Number(mm),
    Number(ss),
  ).toISOString();
}

/** 轻量纯 TS RFC 5545 (.ics) 解析器，支持折行展开与全天开区间转闭区间 */
export function parseIcsDocument(icsText: string): ParsedIcsEvent[] {
  const unfolded = icsText.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '');
  const lines = unfolded.split('\n');
  const events: ParsedIcsEvent[] = [];

  let inEvent = false;
  let current: Record<string, { value: string; params: string }> = {};

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      inEvent = true;
      current = {};
      continue;
    }
    if (line === 'END:VEVENT') {
      inEvent = false;
      const dtStart = current['DTSTART'];
      if (dtStart) {
        const isAllDay =
          dtStart.params.includes('VALUE=DATE') || /^\d{8}$/.test(dtStart.value.trim());
        const startAt = parseIcsDateValue(dtStart.value, isAllDay);
        let endAt = startAt;
        const dtEnd = current['DTEND'];
        if (dtEnd) {
          const parsedEnd = parseIcsDateValue(dtEnd.value, isAllDay);
          // RFC 5545 全天 DTEND 是开区间，转成本地闭区间需减 1 天
          endAt = isAllDay ? addDaysToKey(parsedEnd, -1) : parsedEnd;
          if (isAllDay && endAt < startAt) endAt = startAt;
        } else if (!isAllDay) {
          endAt = new Date(new Date(startAt).getTime() + 3600_000).toISOString();
        }

        events.push({
          uid: current['UID']?.value?.trim() || `${startAt}_${current['SUMMARY']?.value || 'evt'}`,
          summary: unescapeIcsText(current['SUMMARY']?.value || '未命名日程'),
          startAt,
          endAt,
          isAllDay,
          location: current['LOCATION'] ? unescapeIcsText(current['LOCATION'].value) : undefined,
          description: current['DESCRIPTION']
            ? unescapeIcsText(current['DESCRIPTION'].value)
            : undefined,
          rrule: current['RRULE']?.value?.trim(),
        });
      }
      continue;
    }
    if (!inEvent) continue;

    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const left = line.slice(0, colonIdx);
    const value = line.slice(colonIdx + 1);
    const [rawName, ...paramParts] = left.split(';');
    current[rawName.toUpperCase()] = {
      value,
      params: paramParts.join(';').toUpperCase(),
    };
  }

  return events;
}

/** 将 UnifiedEvent 序列化为标准 RFC 5545 VCALENDAR（供 CalDAV 回写与导出 .ics 复用） */
export function serializeEventToIcs(event: UnifiedEvent): string {
  const uid = event.externalId || event.id;
  const formatStamp = (iso: string) =>
    new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const escapeText = (t: string) =>
    t.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Deskalendar//Open Source Calendar//EN',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${formatStamp(event.updatedAt || new Date().toISOString())}`,
    `SUMMARY:${escapeText(event.title)}`,
  ];

  if (event.isAllDay) {
    const startCompact = event.startAt.slice(0, 10).replace(/-/g, '');
    const endExclusive = addDaysToKey(event.endAt.slice(0, 10), 1).replace(/-/g, '');
    lines.push(`DTSTART;VALUE=DATE:${startCompact}`);
    lines.push(`DTEND;VALUE=DATE:${endExclusive}`);
  } else {
    lines.push(`DTSTART:${formatStamp(event.startAt)}`);
    lines.push(`DTEND:${formatStamp(event.endAt)}`);
  }

  if (event.location) lines.push(`LOCATION:${escapeText(event.location)}`);
  if (event.description) lines.push(`DESCRIPTION:${escapeText(event.description)}`);
  if (event.rrule) lines.push(`RRULE:${event.rrule}`);

  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.join('\r\n');
}

export class IcsSubscriptionAdapter implements CalendarProvider {
  readonly id = 'ics';
  readonly name = 'ICS 公开订阅源';

  readonly capabilities: ProviderCapabilities = {
    canRead: true,
    canWrite: false,
    canDelete: false,
    supportsIncrementalSync: false,
    supportsPatch: false,
    supportsRecurrence: true,
    supportsColors: false,
    requiresAuth: false,
  };

  readonly meta: ProviderMetadata = {
    id: 'ics',
    name: 'ICS 订阅日历',
    badge: '只读订阅',
    description: '零鉴权订阅法定节假日、高校课表、飞书/钉钉公开链接或赛事日历（.ics URL）。',
    accentColor: '#f59e0b',
    configFields: [
      {
        key: 'icsUrl',
        label: 'ICS 订阅链接',
        placeholder: 'https://example.com/holidays.ics',
        type: 'url',
        required: true,
        helperText: '支持任意标准 RFC 5545 (.ics) 订阅地址',
      },
    ],
  };

  constructor(
    private readonly fetchImpl: typeof fetch = (...args) => globalThis.fetch(...args),
  ) {}

  async listCalendars(account: CalendarAccount): Promise<CalendarSource[]> {
    return [
      {
        id: `cal_ics_${account.id}`,
        accountId: account.id,
        providerId: this.id,
        externalId: account.config.icsUrl || account.id,
        name: account.displayName || 'ICS 订阅',
        color: '#f59e0b',
        visible: true,
        readOnly: true,
      },
    ];
  }

  async pullChanges(
    account: CalendarAccount,
    calendar: CalendarSource,
  ): Promise<PullChangesResult> {
    const url = account.config.icsUrl;
    if (!url) throw new Error('未配置 ICS 订阅链接');
    const res = await this.fetchImpl(url);
    if (!res.ok) throw new Error(`拉取 ICS 失败 (${res.status})`);
    const text = await res.text();
    const parsed = parseIcsDocument(text);
    const nowIso = new Date().toISOString();

    return {
      upserted: parsed.map((evt) => ({
        accountId: account.id,
        calendarId: calendar.id,
        providerId: this.id,
        externalId: evt.uid,
        title: evt.summary,
        startAt: evt.startAt,
        endAt: evt.endAt,
        isAllDay: evt.isAllDay,
        location: evt.location,
        description: evt.description,
        rrule: evt.rrule,
        status: 'confirmed',
        updatedAt: nowIso,
        providerMeta: { sourceUrl: url },
      })),
      deletedExternalIds: [],
    };
  }

  async createEvent(): Promise<PushEventResult> {
    throw new Error('ICS 订阅日历为只读源，不支持回写');
  }

  async patchEvent(): Promise<PushEventResult> {
    throw new Error('ICS 订阅日历为只读源，不支持回写');
  }

  async deleteEvent(): Promise<void> {
    throw new Error('ICS 订阅日历为只读源，不支持删除');
  }
}
