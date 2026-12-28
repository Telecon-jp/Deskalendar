import {
  SyncConflictError,
  addDaysToKey,
  type CalendarAccount,
  type CalendarSource,
  type EventPatch,
  type ProviderCapabilities,
  type PullChangesResult,
  type PushEventResult,
  type UnifiedEvent,
} from '@deskalendar/core';
import type { CalendarProvider, ProviderMetadata } from './interface';

const GOOGLE_API_BASE = 'https://www.googleapis.com/calendar/v3';

interface GoogleCalendarListItem {
  id: string;
  summary: string;
  backgroundColor?: string;
  accessRole?: 'freeBusyReader' | 'reader' | 'writer' | 'owner';
  primary?: boolean;
}

interface GoogleEventResource {
  id: string;
  etag?: string;
  status?: 'confirmed' | 'tentative' | 'cancelled';
  summary?: string;
  description?: string;
  location?: string;
  updated?: string;
  start?: { date?: string; dateTime?: string; timeZone?: string };
  end?: { date?: string; dateTime?: string; timeZone?: string };
  recurrence?: string[];
  hangoutLink?: string;
  conferenceData?: unknown;
  attendees?: unknown[];
  htmlLink?: string;
}

function mapGoogleEventToUnified(
  item: GoogleEventResource,
  account: CalendarAccount,
  calendar: CalendarSource,
): Omit<UnifiedEvent, 'id' | 'localOverlay' | 'syncState'> {
  const isAllDay = Boolean(item.start?.date && !item.start?.dateTime);
  const startAt = isAllDay
    ? item.start!.date!
    : item.start?.dateTime || new Date().toISOString();

  let endAt = startAt;
  if (isAllDay && item.end?.date) {
    // Google 全天 end.date 为开区间，转为本地闭区间减 1 天
    const inclusiveEnd = addDaysToKey(item.end.date, -1);
    endAt = inclusiveEnd < startAt ? startAt : inclusiveEnd;
  } else if (item.end?.dateTime) {
    endAt = item.end.dateTime;
  }

  return {
    accountId: account.id,
    calendarId: calendar.id,
    providerId: 'google',
    externalId: item.id,
    title: item.summary || '（无标题）',
    startAt,
    endAt,
    isAllDay,
    timezone: item.start?.timeZone,
    rrule: item.recurrence?.[0],
    location: item.location,
    description: item.description,
    etag: item.etag,
    status: item.status || 'confirmed',
    updatedAt: item.updated || new Date().toISOString(),
    providerMeta: {
      hangoutLink: item.hangoutLink,
      conferenceData: item.conferenceData,
      attendees: item.attendees,
      htmlLink: item.htmlLink,
    },
  };
}

function buildGoogleTimePayload(
  startAt: string,
  endAt: string,
  isAllDay: boolean,
): { start: Record<string, string>; end: Record<string, string> } {
  if (isAllDay) {
    const startDate = startAt.slice(0, 10);
    const endExclusive = addDaysToKey(endAt.slice(0, 10), 1);
    return {
      start: { date: startDate },
      end: { date: endExclusive },
    };
  }
  return {
    start: { dateTime: new Date(startAt).toISOString() },
    end: { dateTime: new Date(endAt).toISOString() },
  };
}

/**
 * Google Calendar API v3 双向同步适配器
 * 特性：
 * - 支持 syncToken 增量同步（410 自动降级全量）
 * - 支持 PATCH 无损局部回写 + If-Match ETag 乐观锁冲突检测
 * - 完整保留 hangoutLink / conferenceData / attendees 等原厂元数据
 */
export class GoogleCalendarAdapter implements CalendarProvider {
  readonly id = 'google';
  readonly name = 'Google Calendar';

  readonly capabilities: ProviderCapabilities = {
    canRead: true,
    canWrite: true,
    canDelete: true,
    supportsIncrementalSync: true,
    supportsPatch: true,
    supportsRecurrence: true,
    supportsColors: true,
    requiresAuth: true,
  };

  readonly meta: ProviderMetadata = {
    id: 'google',
    name: 'Google Calendar',
    badge: '双向同步',
    description: '支持 syncToken 增量拉取、PATCH 无损局部回写与 ETag 冲突检测。',
    accentColor: '#4285f4',
    configFields: [
      {
        key: 'clientId',
        label: 'Google OAuth 客户端 ID (Client ID)',
        placeholder: 'xxxx.apps.googleusercontent.com',
        type: 'text',
        helperText: '在 Google Auth Platform → 客户端 中获取',
      },
      {
        key: 'clientSecret',
        label: '客户端密钥 (Client Secret · 填入可永久自动续期免重登)',
        placeholder: 'GOCSPX-...（仅保存在本机，填了就能拿长期 refresh_token）',
        type: 'password',
        required: false,
        helperText: '强烈建议填入：登录一次后自动静默刷新 Token，关机重启也不用再重绑',
      },
      {
        key: 'accessToken',
        label: '手动 Access Token（可选，一键登录会自动填充）',
        placeholder: 'ya29.a0...（一键登录请留空）',
        type: 'password',
        required: false,
      },
    ],
  };

  constructor(
    private readonly fetchImpl: typeof fetch = (...args) => globalThis.fetch(...args),
  ) {}

  private normalizeAccessToken(raw?: string): string {
    if (!raw) throw new Error('Google Calendar 缺少 Access Token，请先完成授权');
    let token = raw.trim().replace(/^["']+|["']+$/g, '').trim();
    token = token.replace(/^Bearer\s+/i, '').trim();
    if (/^4\//.test(token)) {
      throw new Error(
        '检测到你粘贴的是 Authorization Code（4/...），请在 OAuth Playground Step 2 点击 "Exchange authorization code for tokens"，复制下方以 ya29. 开头的 Access token',
      );
    }
    return token;
  }

  private authHeaders(account: CalendarAccount, extra?: Record<string, string>): HeadersInit {
    const token = this.normalizeAccessToken(account.config.accessToken);
    return {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(extra ?? {}),
    };
  }

  private async formatApiError(action: string, res: Response): Promise<Error> {
    let detail = '';
    try {
      const errJson = (await res.json()) as { error?: { message?: string } };
      if (errJson?.error?.message) detail = `：${errJson.error.message}`;
    } catch {
      // 忽略非 JSON 错误体
    }
    if (res.status === 401) {
      return new Error(
        `${action}失败 (401${detail})。请检查 Access Token 是否以 ya29. 开头、未过期，且已勾选 calendar 权限`,
      );
    }
    return new Error(`${action}失败 (${res.status}${detail})`);
  }

  async listCalendars(account: CalendarAccount): Promise<CalendarSource[]> {
    const res = await this.fetchImpl(`${GOOGLE_API_BASE}/users/me/calendarList`, {
      headers: this.authHeaders(account),
    });
    if (!res.ok) throw await this.formatApiError('获取 Google 日历列表', res);
    const data = (await res.json()) as { items?: GoogleCalendarListItem[] };

    return (data.items ?? []).map((item) => ({
      id: `cal_g_${account.id}_${item.id}`,
      accountId: account.id,
      providerId: this.id,
      externalId: item.id,
      name: item.summary,
      color: item.backgroundColor || '#4285f4',
      visible: true,
      readOnly: item.accessRole !== 'writer' && item.accessRole !== 'owner',
      isDefaultWrite: Boolean(item.primary),
    }));
  }

  async pullChanges(
    account: CalendarAccount,
    calendar: CalendarSource,
    cursor?: string,
  ): Promise<PullChangesResult> {
    const upserted: PullChangesResult['upserted'] = [];
    const deletedExternalIds: string[] = [];
    let pageToken: string | undefined;
    let nextSyncToken: string | undefined;
    const maxPages = 10;

    for (let page = 0; page < maxPages; page++) {
      const query = new URLSearchParams({ maxResults: '250' });
      if (cursor) {
        query.set('syncToken', cursor);
      } else {
        // 覆盖前 2 个月到未来 13 个月，既完整支撑本月+下月与全年视图，又避免久远历史占满配额
        const now = new Date();
        const timeMin = new Date(now.getFullYear(), now.getMonth() - 2, 1).toISOString();
        const timeMax = new Date(now.getFullYear() + 1, now.getMonth() + 2, 0, 23, 59, 59).toISOString();
        query.set('timeMin', timeMin);
        query.set('timeMax', timeMax);
        query.set('singleEvents', 'true');
        query.set('orderBy', 'startTime');
      }
      if (pageToken) {
        query.set('pageToken', pageToken);
      }

      const url = `${GOOGLE_API_BASE}/calendars/${encodeURIComponent(calendar.externalId)}/events?${query.toString()}`;
      const res = await this.fetchImpl(url, { headers: this.authHeaders(account) });

      // syncToken 过期（410 Gone）自动降级全量重拉
      if (res.status === 410 && cursor) {
        return this.pullChanges(account, calendar, undefined);
      }
      if (!res.ok) throw await this.formatApiError('拉取 Google 日程', res);

      const data = (await res.json()) as {
        items?: GoogleEventResource[];
        nextPageToken?: string;
        nextSyncToken?: string;
      };

      for (const item of data.items ?? []) {
        if (item.status === 'cancelled') {
          deletedExternalIds.push(item.id);
        } else {
          upserted.push(mapGoogleEventToUnified(item, account, calendar));
        }
      }

      if (data.nextSyncToken) nextSyncToken = data.nextSyncToken;
      if (!data.nextPageToken) break;
      pageToken = data.nextPageToken;
    }

    return {
      upserted,
      deletedExternalIds,
      nextCursor: nextSyncToken ?? cursor,
    };
  }

  async createEvent(
    account: CalendarAccount,
    calendar: CalendarSource,
    event: UnifiedEvent,
  ): Promise<PushEventResult> {
    const body = {
      summary: event.title,
      location: event.location,
      description: event.description,
      ...buildGoogleTimePayload(event.startAt, event.endAt, event.isAllDay),
    };

    const url = `${GOOGLE_API_BASE}/calendars/${encodeURIComponent(calendar.externalId)}/events`;
    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: this.authHeaders(account),
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`写入 Google 日程失败 (${res.status})`);
    const created = (await res.json()) as GoogleEventResource;

    return {
      externalId: created.id,
      etag: created.etag,
      updatedAt: created.updated,
      providerMeta: {
        hangoutLink: created.hangoutLink,
        htmlLink: created.htmlLink,
      },
    };
  }

  async patchEvent(
    account: CalendarAccount,
    calendar: CalendarSource,
    event: UnifiedEvent,
    patch: EventPatch,
    baseEtag?: string,
  ): Promise<PushEventResult> {
    if (!event.externalId) throw new Error('缺少 Google 事件 externalId');

    // 仅提交发生改动的字段，确保参会人/Meet 链接等原厂数据 100% 无损保留
    const payload: Record<string, unknown> = {};
    if (patch.title !== undefined) payload.summary = patch.title;
    if (patch.location !== undefined) payload.location = patch.location;
    if (patch.description !== undefined) payload.description = patch.description;
    if (patch.status !== undefined) payload.status = patch.status;
    if (
      patch.startAt !== undefined ||
      patch.endAt !== undefined ||
      patch.isAllDay !== undefined
    ) {
      const { start, end } = buildGoogleTimePayload(
        patch.startAt ?? event.startAt,
        patch.endAt ?? event.endAt,
        patch.isAllDay ?? event.isAllDay,
      );
      payload.start = start;
      payload.end = end;
    }

    const url = `${GOOGLE_API_BASE}/calendars/${encodeURIComponent(calendar.externalId)}/events/${encodeURIComponent(event.externalId)}`;
    const extraHeaders: Record<string, string> = {};
    if (baseEtag) extraHeaders['If-Match'] = baseEtag;

    const res = await this.fetchImpl(url, {
      method: 'PATCH',
      headers: this.authHeaders(account, extraHeaders),
      body: JSON.stringify(payload),
    });

    if (res.status === 412) {
      // 乐观锁冲突：拉取云端最新快照供用户二选一
      const latestRes = await this.fetchImpl(url, { headers: this.authHeaders(account) });
      const latest = latestRes.ok ? ((await latestRes.json()) as GoogleEventResource) : undefined;
      const mapped = latest ? mapGoogleEventToUnified(latest, account, calendar) : undefined;
      throw new SyncConflictError('云端日程已被其他设备更新，请选择保留版本', {
        title: mapped?.title ?? event.title,
        startAt: mapped?.startAt ?? event.startAt,
        endAt: mapped?.endAt ?? event.endAt,
        isAllDay: mapped?.isAllDay ?? event.isAllDay,
        location: mapped?.location,
        description: mapped?.description,
        etag: mapped?.etag,
        updatedAt: mapped?.updatedAt ?? new Date().toISOString(),
      });
    }

    if (!res.ok) throw new Error(`局部回写 Google 日程失败 (${res.status})`);
    const updated = (await res.json()) as GoogleEventResource;

    return {
      externalId: updated.id,
      etag: updated.etag,
      updatedAt: updated.updated,
    };
  }

  async deleteEvent(
    account: CalendarAccount,
    calendar: CalendarSource,
    externalId: string,
    baseEtag?: string,
  ): Promise<void> {
    const url = `${GOOGLE_API_BASE}/calendars/${encodeURIComponent(calendar.externalId)}/events/${encodeURIComponent(externalId)}`;
    const res = await this.fetchImpl(url, {
      method: 'DELETE',
      headers: this.authHeaders(account, baseEtag ? { 'If-Match': baseEtag } : undefined),
    });
    if (!res.ok && res.status !== 404 && res.status !== 410) {
      throw new Error(`删除 Google 日程失败 (${res.status})`);
    }
  }
}
