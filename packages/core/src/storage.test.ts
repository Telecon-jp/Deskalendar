import { expect, it, vi } from 'vitest';
import { BrowserStorageDriver } from './storage';

it('移除旧日历凭据及回写队列，保留用户日程与其他来源，重复加载不会重复迁移', async () => {
  const old = { providerId: 'google', accountId: 'old', calendarId: 'remote' };
  const other = { providerId: 'caldav', id: 'keep' };
  const data = new Map([
    ['deskalendar_google_client_id', 'id'],
    ['deskalendar_google_client_secret', 'secret'],
    ['deskalendar_state_v1', JSON.stringify({
      accounts: [{ id: 'old', providerId: 'google', config: { refreshToken: 'secret' } }, other],
      calendars: [{ ...old, id: 'remote', isDefaultWrite: true }],
      events: [
        { ...old, id: 'evt_seed_1' },
        { ...old, id: 'draft', title: '保留', syncState: 'pending', externalId: 'remote-id' },
        other,
      ],
      outbox: [old, other],
    })],
  ]);
  vi.stubGlobal('localStorage', {
    getItem: data.get.bind(data), setItem: data.set.bind(data), removeItem: data.delete.bind(data),
  });
  try {
    const driver = new BrowserStorageDriver();
    const state = (await driver.load())!;
    expect(data.size).toBe(1);
    expect(data.get('deskalendar_state_v1')).not.toMatch(/google|secret|remote-id/);
    expect(state.outbox).toEqual([other]);
    expect(state.calendars).toMatchObject([{ providerId: 'local', isDefaultWrite: true }]);
    expect(state.events).toEqual([
      expect.objectContaining({ title: '保留', providerId: 'local', calendarId: state.calendars[0].id, syncState: 'synced' }),
      other,
    ]);
    expect(await driver.load()).toEqual(state);
  } finally {
    vi.unstubAllGlobals();
  }
});
