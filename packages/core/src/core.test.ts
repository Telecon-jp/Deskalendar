import { describe, expect, it } from 'vitest';
import {
  SyncConflictError,
  SyncEngine,
  moveEventToDatePreservingTime,
  parseQuickInputLocal,
  toDateKey,
  type CalendarAccount,
  type CalendarProviderContract,
  type CalendarSource,
  type EventPatch,
} from './index';

describe('parseQuickInputLocal (L0 零依赖本地自然语言解析)', () => {
  const fixedNow = new Date(2026, 11, 28, 10, 0, 0); // 2026-12-28 周一

  it('解析口语日期与小时区间并识别日历标签', () => {
    const draft = parseQuickInputLocal('明天 14:00-15:30 架构评审 #工作', fixedNow);
    expect(draft.title).toBe('架构评审');
    expect(draft.isAllDay).toBe(false);
    expect(draft.calendarHint).toBe('工作');
    expect(toDateKey(new Date(draft.startAt))).toBe('2026-12-29');
    expect(new Date(draft.startAt).getHours()).toBe(14);
    expect(new Date(draft.endAt).getHours()).toBe(15);
    expect(new Date(draft.endAt).getMinutes()).toBe(30);
  });

  it('解析中文下午口语时间', () => {
    const draft = parseQuickInputLocal('后天 下午3点半 看牙医', fixedNow);
    expect(draft.title).toBe('看牙医');
    expect(draft.isAllDay).toBe(false);
    expect(toDateKey(new Date(draft.startAt))).toBe('2026-12-30');
    expect(new Date(draft.startAt).getHours()).toBe(15);
    expect(new Date(draft.startAt).getMinutes()).toBe(30);
  });

  it('未指定时间时默认为全天日程（适配简洁模式）', () => {
    const draft = parseQuickInputLocal('1月5日 提交开源发布说明', fixedNow);
    expect(draft.isAllDay).toBe(true);
    expect(draft.startAt).toBe('2027-01-05');
    expect(draft.endAt).toBe('2027-01-05');
    expect(draft.title).toBe('提交开源发布说明');
  });
});

describe('moveEventToDatePreservingTime (简洁模式跨天拖拽保留小时)', () => {
  it('拖动小时事件到另一天时完整保留原小时和时长', () => {
    const start = new Date(2026, 11, 28, 14, 30, 0).toISOString();
    const end = new Date(2026, 11, 28, 16, 0, 0).toISOString();
    const moved = moveEventToDatePreservingTime({ startAt: start, endAt: end, isAllDay: false }, '2027-01-02');
    const newStart = new Date(moved.startAt);
    const newEnd = new Date(moved.endAt);
    expect(toDateKey(newStart)).toBe('2027-01-02');
    expect(newStart.getHours()).toBe(14);
    expect(newStart.getMinutes()).toBe(30);
    expect(newEnd.getHours()).toBe(16);
    expect(newEnd.getMinutes()).toBe(0);
  });
});

describe('SyncEngine (无损局部 PATCH 回写 + 冲突保护)', () => {
  it('创建、局部修改并成功双向回写，同时保护 localOverlay 不触发远端同步', async () => {
    const account: CalendarAccount = {
      id: 'acc_google',
      providerId: 'google',
      displayName: 'Google 个人',
      enabled: true,
      config: {},
    };
    const calendar: CalendarSource = {
      id: 'cal_g_primary',
      accountId: 'acc_google',
      providerId: 'google',
      externalId: 'primary',
      name: 'Google 主日历',
      color: '#4285F4',
      visible: true,
      readOnly: false,
      isDefaultWrite: true,
    };

    const patchesReceived: EventPatch[] = [];
    const mockProvider: CalendarProviderContract = {
      id: 'google',
      name: 'Google Calendar',
      capabilities: {
        canRead: true,
        canWrite: true,
        canDelete: true,
        supportsIncrementalSync: true,
        supportsPatch: true,
        supportsRecurrence: true,
        supportsColors: true,
        requiresAuth: true,
      },
      async listCalendars() {
        return [calendar];
      },
      async pullChanges() {
        return { upserted: [], deletedExternalIds: [] };
      },
      async createEvent() {
        return { externalId: 'g_evt_1', etag: '"v1"', providerMeta: { hangoutLink: 'https://meet.google.com/abc' } };
      },
      async patchEvent(_acc, _cal, _evt, patch) {
        patchesReceived.push(patch);
        return { externalId: 'g_evt_1', etag: '"v2"' };
      },
      async deleteEvent() {},
    };

    const engine = new SyncEngine(undefined, { accounts: [account], calendars: [calendar] });
    const created = await engine.createEvent({
      title: '季度产品路线对齐会议',
      startAt: new Date(2026, 11, 29, 10, 0).toISOString(),
      endAt: new Date(2026, 11, 29, 11, 0).toISOString(),
      isAllDay: false,
    });
    expect(created.syncState).toBe('pending');
    expect(engine.getState().outbox).toHaveLength(1);

    const flush1 = await engine.flushOutbox(() => mockProvider);
    expect(flush1.succeeded).toBe(1);
    expect(engine.getState().events[0].externalId).toBe('g_evt_1');
    expect(engine.getState().events[0].providerMeta.hangoutLink).toBe('https://meet.google.com/abc');

    // 修改本地精简别名不应触发远端回写
    await engine.updateLocalOverlay(created.id, { displayAlias: '路线对齐' });
    expect(engine.getState().outbox).toHaveLength(0);

    // 简洁模式跨天拖拽仅回写 startAt/endAt，不洗白原 providerMeta
    await engine.moveEventToDate(created.id, '2026-12-31');
    const flush2 = await engine.flushOutbox(() => mockProvider);
    expect(flush2.succeeded).toBe(1);
    expect(patchesReceived).toHaveLength(1);
    expect(Object.keys(patchesReceived[0]).sort()).toEqual(['endAt', 'startAt']);
    expect(engine.getState().events[0].providerMeta.hangoutLink).toBe('https://meet.google.com/abc');
  });

  it('遇到 ETag 冲突时安全暂停并保留云端快照等待用户二选一', async () => {
    const account: CalendarAccount = {
      id: 'acc_g',
      providerId: 'google',
      displayName: 'Google',
      enabled: true,
      config: {},
    };
    const calendar: CalendarSource = {
      id: 'cal_g',
      accountId: 'acc_g',
      providerId: 'google',
      externalId: 'primary',
      name: '主日历',
      color: '#4285F4',
      visible: true,
      readOnly: false,
      isDefaultWrite: true,
    };
    const engine = new SyncEngine(undefined, {
      accounts: [account],
      calendars: [calendar],
      events: [
        {
          id: 'evt_1',
          accountId: 'acc_g',
          calendarId: 'cal_g',
          providerId: 'google',
          externalId: 'g_1',
          title: '原标题',
          startAt: '2026-12-29',
          endAt: '2026-12-29',
          isAllDay: true,
          etag: '"v1"',
          status: 'confirmed',
          updatedAt: new Date().toISOString(),
          localOverlay: {},
          providerMeta: {},
          syncState: 'synced',
        },
      ],
    });

    await engine.patchEvent('evt_1', { title: '桌面修改版' });
    const conflictProvider: CalendarProviderContract = {
      id: 'google',
      name: 'Google',
      capabilities: {
        canRead: true,
        canWrite: true,
        canDelete: true,
        supportsIncrementalSync: true,
        supportsPatch: true,
        supportsRecurrence: true,
        supportsColors: true,
        requiresAuth: true,
      },
      async listCalendars() {
        return [calendar];
      },
      async pullChanges() {
        return { upserted: [], deletedExternalIds: [] };
      },
      async createEvent() {
        return { externalId: 'g_1' };
      },
      async patchEvent() {
        throw new SyncConflictError('远端已被手机修改', {
          title: '手机修改版',
          startAt: '2026-12-29',
          endAt: '2026-12-29',
          isAllDay: true,
          etag: '"v2"',
          updatedAt: new Date().toISOString(),
        });
      },
      async deleteEvent() {},
    };

    const report = await engine.flushOutbox(() => conflictProvider);
    expect(report.conflicts).toBe(1);
    expect(engine.getState().events[0].syncState).toBe('conflict');
    expect(engine.getState().events[0].conflictRemote?.title).toBe('手机修改版');

    await engine.resolveConflict('evt_1', 'use-remote');
    expect(engine.getState().events[0].title).toBe('手机修改版');
    expect(engine.getState().events[0].syncState).toBe('synced');
  });

  it('pullAccount 后返回新的 events 与 calendars 数组引用，确保 React useMemo 立即重渲染', async () => {
    const account: CalendarAccount = {
      id: 'acc_g2',
      providerId: 'google',
      displayName: 'Google',
      enabled: true,
      config: {},
    };
    const calendar: CalendarSource = {
      id: 'cal_g2',
      accountId: 'acc_g2',
      providerId: 'google',
      externalId: 'primary',
      name: '主日历',
      color: '#4285f4',
      visible: true,
      readOnly: false,
    };
    const engine = new SyncEngine(undefined, { accounts: [account] });
    const prevEventsRef = engine.getState().events;
    const prevCalsRef = engine.getState().calendars;

    const provider: CalendarProviderContract = {
      id: 'google',
      name: 'Google',
      capabilities: {
        canRead: true,
        canWrite: true,
        canDelete: true,
        supportsIncrementalSync: true,
        supportsPatch: true,
        supportsRecurrence: true,
        supportsColors: true,
        requiresAuth: true,
      },
      async listCalendars() {
        return [calendar];
      },
      async pullChanges() {
        return {
          upserted: [
            {
              accountId: 'acc_g2',
              calendarId: 'cal_g2',
              providerId: 'google',
              externalId: 'ext_1',
              title: '真实日程 1',
              startAt: '2026-12-28',
              endAt: '2026-12-28',
              isAllDay: true,
              status: 'confirmed',
              updatedAt: new Date().toISOString(),
              providerMeta: {},
            },
          ],
          deletedExternalIds: [],
        };
      },
      async createEvent() {
        return { externalId: 'ext_1' };
      },
      async patchEvent() {
        return { externalId: 'ext_1' };
      },
      async deleteEvent() {},
    };

    const res = await engine.pullAccount('acc_g2', provider);
    expect(res.added).toBe(1);
    expect(engine.getState().events).not.toBe(prevEventsRef);
    expect(engine.getState().calendars).not.toBe(prevCalsRef);
    expect(engine.getState().events).toHaveLength(1);
  });
});
