import { describe, expect, it, vi } from 'vitest';
import {
  SyncConflictError,
  type CalendarAccount,
  type CalendarSource,
  type UnifiedEvent,
} from '@deskalendar/core';
import {
  GoogleCalendarAdapter,
  createDefaultRegistry,
  parseIcsDocument,
  serializeEventToIcs,
} from './index';

describe('RFC 5545 ICS 解析与序列化', () => {
  it('正确解析全天事件（开区间转闭区间）与折行字段', () => {
    const sample = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:holiday-2027-01-01',
      'DTSTART;VALUE=DATE:20270101',
      'DTEND;VALUE=DATE:20270104',
      'SUMMARY:2027元旦',
      ' 假期',
      'LOCATION:中国',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const events = parseIcsDocument(sample);
    expect(events).toHaveLength(1);
    expect(events[0].summary).toBe('2027元旦假期');
    expect(events[0].isAllDay).toBe(true);
    expect(events[0].startAt).toBe('2027-01-01');
    expect(events[0].endAt).toBe('2027-01-03');
  });

  it('序列化后再解析保持全天日期一致', () => {
    const evt: UnifiedEvent = {
      id: 'evt_1',
      accountId: 'acc_1',
      calendarId: 'cal_1',
      providerId: 'caldav',
      externalId: 'uid_test_1',
      title: '团队周会',
      startAt: '2026-12-30',
      endAt: '2026-12-30',
      isAllDay: true,
      status: 'confirmed',
      updatedAt: '2026-12-28T10:00:00.000Z',
      localOverlay: {},
      providerMeta: {},
      syncState: 'synced',
    };
    const ics = serializeEventToIcs(evt);
    const parsed = parseIcsDocument(ics);
    expect(parsed[0].uid).toBe('uid_test_1');
    expect(parsed[0].startAt).toBe('2026-12-30');
    expect(parsed[0].endAt).toBe('2026-12-30');
  });
});

describe('GoogleCalendarAdapter 双向协议测试', () => {
  const account: CalendarAccount = {
    id: 'acc_g',
    providerId: 'google',
    displayName: 'Google',
    enabled: true,
    config: { accessToken: 'test_token' },
  };
  const calendar: CalendarSource = {
    id: 'cal_g',
    accountId: 'acc_g',
    providerId: 'google',
    externalId: 'primary',
    name: '主日历',
    color: '#4285f4',
    visible: true,
    readOnly: false,
  };

  it('局部 PATCH 回写仅携带改动字段并发送 If-Match ETag', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: 'g_1', etag: '"v2"', updated: '2026-12-28T12:00:00Z' }),
    });

    const adapter = new GoogleCalendarAdapter(fetchMock as unknown as typeof fetch);
    const event: UnifiedEvent = {
      id: 'evt_1',
      accountId: 'acc_g',
      calendarId: 'cal_g',
      providerId: 'google',
      externalId: 'g_1',
      title: '新标题',
      startAt: '2026-12-29',
      endAt: '2026-12-29',
      isAllDay: true,
      etag: '"v1"',
      status: 'confirmed',
      updatedAt: '2026-12-28T10:00:00Z',
      localOverlay: {},
      providerMeta: { hangoutLink: 'https://meet.google.com/keep-me' },
      syncState: 'pending',
    };

    const res = await adapter.patchEvent(account, calendar, event, { title: '新标题' }, '"v1"');
    expect(res.etag).toBe('"v2"');

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/calendars/primary/events/g_1');
    expect(init.method).toBe('PATCH');
    expect(init.headers['If-Match']).toBe('"v1"');
    expect(JSON.parse(init.body)).toEqual({ summary: '新标题' });
  });

  it('遇到 412 冲突时拉取云端快照并抛出 SyncConflictError', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 412 })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          id: 'g_1',
          etag: '"v9"',
          summary: '云端最新标题',
          start: { date: '2026-12-30' },
          end: { date: '2026-12-31' },
        }),
      });

    const adapter = new GoogleCalendarAdapter(fetchMock as unknown as typeof fetch);
    const event: UnifiedEvent = {
      id: 'evt_1',
      accountId: 'acc_g',
      calendarId: 'cal_g',
      providerId: 'google',
      externalId: 'g_1',
      title: '本地标题',
      startAt: '2026-12-29',
      endAt: '2026-12-29',
      isAllDay: true,
      etag: '"v1"',
      status: 'confirmed',
      updatedAt: '2026-12-28T10:00:00Z',
      localOverlay: {},
      providerMeta: {},
      syncState: 'pending',
    };

    await expect(
      adapter.patchEvent(account, calendar, event, { title: '本地标题' }, '"v1"'),
    ).rejects.toThrow(SyncConflictError);
  });

  it('默认注册中心包含 4 个开箱即用适配器', () => {
    const registry = createDefaultRegistry();
    expect(registry.list().map((p) => p.id).sort()).toEqual(['caldav', 'google', 'ics', 'local']);
  });
});
