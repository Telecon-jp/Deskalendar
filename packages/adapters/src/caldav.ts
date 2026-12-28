import {
  SyncConflictError,
  type CalendarAccount,
  type CalendarSource,
  type EventPatch,
  type ProviderCapabilities,
  type PullChangesResult,
  type PushEventResult,
  type UnifiedEvent,
} from '@deskalendar/core';
import { parseIcsDocument, serializeEventToIcs } from './ics';
import type { CalendarProvider, ProviderMetadata } from './interface';

function encodeBasicAuth(username: string, password: string): string {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return `Basic ${btoa(binary)}`;
}

/**
 * 标准 CalDAV 双向同步适配器
 * 一次实现同时兼容：Apple iCloud 日历 / Nextcloud / Fastmail / 群晖 NAS / Radicale 自建私有日历
 */
export class CalDavAdapter implements CalendarProvider {
  readonly id = 'caldav';
  readonly name = 'CalDAV (iCloud / Nextcloud)';

  readonly capabilities: ProviderCapabilities = {
    canRead: true,
    canWrite: true,
    canDelete: true,
    supportsIncrementalSync: true,
    supportsPatch: false,
    supportsRecurrence: true,
    supportsColors: false,
    requiresAuth: true,
  };

  readonly meta: ProviderMetadata = {
    id: 'caldav',
    name: 'CalDAV 标准协议',
    badge: '双向同步',
    description: '一套协议通吃 Apple iCloud、Nextcloud、Fastmail 与自建 Radicale 私有日历。',
    accentColor: '#8b5cf6',
    configFields: [
      {
        key: 'calendarUrl',
        label: 'CalDAV 日历集合 URL',
        placeholder: 'https://caldav.icloud.com/... 或 https://cloud.example.com/remote.php/dav/calendars/...',
        type: 'url',
        required: true,
      },
      {
        key: 'username',
        label: '用户名 / Apple ID',
        placeholder: 'you@example.com',
        type: 'text',
        required: true,
      },
      {
        key: 'password',
        label: '应用专用密码 (App-Specific Password)',
        placeholder: 'xxxx-xxxx-xxxx-xxxx',
        type: 'password',
        required: true,
      },
    ],
  };

  constructor(
    private readonly fetchImpl: typeof fetch = (...args) => globalThis.fetch(...args),
  ) {}

  private buildHeaders(account: CalendarAccount, extra?: Record<string, string>): HeadersInit {
    const { username, password } = account.config;
    if (!username || !password) throw new Error('CalDAV 缺少用户名或应用专用密码');
    return {
      Authorization: encodeBasicAuth(username, password),
      ...(extra ?? {}),
    };
  }

  private getBaseUrl(account: CalendarAccount): string {
    const url = account.config.calendarUrl?.replace(/\/+$/, '');
    if (!url) throw new Error('CalDAV 缺少日历集合 URL');
    return url;
  }

  async listCalendars(account: CalendarAccount): Promise<CalendarSource[]> {
    const baseUrl = this.getBaseUrl(account);
    return [
      {
        id: `cal_dav_${account.id}`,
        accountId: account.id,
        providerId: this.id,
        externalId: baseUrl,
        name: account.displayName || 'CalDAV 日历',
        color: '#8b5cf6',
        visible: true,
        readOnly: false,
      },
    ];
  }

  async pullChanges(
    account: CalendarAccount,
    calendar: CalendarSource,
  ): Promise<PullChangesResult> {
    const baseUrl = this.getBaseUrl(account);
    const reportBody = `<?xml version="1.0" encoding="utf-8" ?>
<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:prop>
    <d:getetag />
    <c:calendar-data />
  </d:prop>
  <c:filter>
    <c:comp-filter name="VCALENDAR">
      <c:comp-filter name="VEVENT" />
    </c:comp-filter>
  </c:filter>
</c:calendar-query>`;

    const res = await this.fetchImpl(baseUrl, {
      method: 'REPORT',
      headers: this.buildHeaders(account, {
        Depth: '1',
        'Content-Type': 'application/xml; charset=utf-8',
      }),
      body: reportBody,
    });

    if (!res.ok) throw new Error(`CalDAV REPORT 拉取失败 (${res.status})`);
    const xml = await res.text();
    const nowIso = new Date().toISOString();
    const upserted: PullChangesResult['upserted'] = [];

    // 轻量提取每个 <calendar-data> 块和 <getetag>
    const responseBlocks = xml.match(/<[^:>]*:?response[\s\S]*?<\/[^:>]*:?response>/gi) ?? [];
    for (const block of responseBlocks) {
      const calDataMatch = block.match(
        /<[^:>]*:?calendar-data[^>]*>([\s\S]*?)<\/[^:>]*:?calendar-data>/i,
      );
      if (!calDataMatch) continue;
      const etagMatch = block.match(/<[^:>]*:?getetag[^>]*>([^<]+)<\/[^:>]*:?getetag>/i);
      const hrefMatch = block.match(/<[^:>]*:?href[^>]*>([^<]+)<\/[^:>]*:?href>/i);
      const decodedIcs = calDataMatch[1]
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&');

      for (const evt of parseIcsDocument(decodedIcs)) {
        upserted.push({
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
          etag: etagMatch?.[1]?.trim(),
          status: 'confirmed',
          updatedAt: nowIso,
          providerMeta: { href: hrefMatch?.[1]?.trim() },
        });
      }
    }

    return { upserted, deletedExternalIds: [] };
  }

  async createEvent(
    account: CalendarAccount,
    _calendar: CalendarSource,
    event: UnifiedEvent,
  ): Promise<PushEventResult> {
    const uid = event.externalId || `${event.id}@deskalendar`;
    const targetUrl = `${this.getBaseUrl(account)}/${encodeURIComponent(uid)}.ics`;
    const ics = serializeEventToIcs({ ...event, externalId: uid });

    const res = await this.fetchImpl(targetUrl, {
      method: 'PUT',
      headers: this.buildHeaders(account, {
        'Content-Type': 'text/calendar; charset=utf-8',
        'If-None-Match': '*',
      }),
      body: ics,
    });
    if (!res.ok) throw new Error(`CalDAV 创建日程失败 (${res.status})`);

    return {
      externalId: uid,
      etag: res.headers.get('ETag') ?? undefined,
      updatedAt: new Date().toISOString(),
    };
  }

  async patchEvent(
    account: CalendarAccount,
    _calendar: CalendarSource,
    event: UnifiedEvent,
    _patch: EventPatch,
    baseEtag?: string,
  ): Promise<PushEventResult> {
    if (!event.externalId) throw new Error('CalDAV 缺少事件 UID');
    const targetUrl = `${this.getBaseUrl(account)}/${encodeURIComponent(event.externalId)}.ics`;
    const ics = serializeEventToIcs(event);

    const res = await this.fetchImpl(targetUrl, {
      method: 'PUT',
      headers: this.buildHeaders(account, {
        'Content-Type': 'text/calendar; charset=utf-8',
        ...(baseEtag ? { 'If-Match': baseEtag } : {}),
      }),
      body: ics,
    });

    if (res.status === 412) {
      throw new SyncConflictError('CalDAV 云端事件已被其他客户端修改', {
        title: event.title,
        startAt: event.startAt,
        endAt: event.endAt,
        isAllDay: event.isAllDay,
        updatedAt: new Date().toISOString(),
      });
    }
    if (!res.ok) throw new Error(`CalDAV 回写日程失败 (${res.status})`);

    return {
      externalId: event.externalId,
      etag: res.headers.get('ETag') ?? undefined,
      updatedAt: new Date().toISOString(),
    };
  }

  async deleteEvent(
    account: CalendarAccount,
    _calendar: CalendarSource,
    externalId: string,
    baseEtag?: string,
  ): Promise<void> {
    const targetUrl = `${this.getBaseUrl(account)}/${encodeURIComponent(externalId)}.ics`;
    const res = await this.fetchImpl(targetUrl, {
      method: 'DELETE',
      headers: this.buildHeaders(account, baseEtag ? { 'If-Match': baseEtag } : undefined),
    });
    if (!res.ok && res.status !== 404) {
      throw new Error(`CalDAV 删除日程失败 (${res.status})`);
    }
  }
}
