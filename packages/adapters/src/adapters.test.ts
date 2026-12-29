import { describe, expect, it } from 'vitest';
import type { UnifiedEvent } from '@deskalendar/core';
import {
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

describe('适配器注册中心', () => {
  it('默认注册中心包含 3 个开箱即用适配器', () => {
    const registry = createDefaultRegistry();
    expect(registry.list().map((p) => p.id).sort()).toEqual(['caldav', 'ics', 'local']);
  });
});
