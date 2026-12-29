import { DEFAULT_PREFERENCES, type DeskalendarState } from './models';

export interface StorageDriver {
  load(): Promise<DeskalendarState | null>;
  save(state: DeskalendarState): Promise<void>;
}

export class MemoryStorageDriver implements StorageDriver {
  private snapshot: DeskalendarState | null = null;

  async load(): Promise<DeskalendarState | null> {
    return this.snapshot ? structuredClone(this.snapshot) : null;
  }

  async save(state: DeskalendarState): Promise<void> {
    this.snapshot = structuredClone(state);
  }
}

export class BrowserStorageDriver implements StorageDriver {
  constructor(private readonly key = 'deskalendar_state_v1') {}

  async load(): Promise<DeskalendarState | null> {
    if (typeof localStorage === 'undefined') return null;
    localStorage.removeItem('deskalendar_google_client_id');
    localStorage.removeItem('deskalendar_google_client_secret');
    const raw = localStorage.getItem(this.key);
    if (!raw) return null;
    let state: DeskalendarState;
    try {
      const parsed = JSON.parse(raw) as Partial<DeskalendarState>;
      state = {
        version: parsed.version ?? 1,
        accounts: parsed.accounts ?? [],
        calendars: parsed.calendars ?? [],
        events: parsed.events ?? [],
        outbox: parsed.outbox ?? [],
        preferences: { ...DEFAULT_PREFERENCES, ...(parsed.preferences ?? {}) },
      };
    } catch {
      return null;
    }

    // 旧版账户下可能有尚未上传的编辑。只丢弃演示种子，其余日程转为本地副本。
    const retired = ({ providerId }: { providerId: string }) => providerId === 'google';
    if ([state.accounts, state.calendars, state.events, state.outbox].some((rows) => rows.some(retired))) {
      state.accounts = state.accounts.filter((a) => !retired(a));
      state.calendars = state.calendars.filter((c) => !retired(c));
      state.outbox = state.outbox.filter((item) => !retired(item));
      state.events = state.events.filter((e) => !retired(e) || !e.id.startsWith('evt_seed_'));
      let local = state.calendars.find((c) => c.providerId === 'local' && !c.readOnly);
      if (!local) {
        const account = state.accounts.find((a) => a.providerId === 'local') ?? {
          id: 'acc_local', providerId: 'local', displayName: '本机离线日历', enabled: true, config: {},
        };
        if (!state.accounts.includes(account)) state.accounts.push(account);
        local = {
          id: 'cal_local_main', accountId: account.id, providerId: 'local', externalId: 'local_main',
          name: '本地随手记', color: '#10b981', visible: true, readOnly: false,
        };
        state.calendars.push(local);
      }
      if (!state.calendars.some((c) => c.isDefaultWrite && !c.readOnly)) local.isDefaultWrite = true;
      for (const event of state.events) {
        if (!retired(event)) continue;
        event.accountId = local.accountId;
        event.calendarId = local.id;
        event.providerId = 'local';
        event.providerMeta = {};
        event.syncState = 'synced';
        delete event.externalId;
        delete event.etag;
        delete event.lastSyncError;
        delete event.conflictRemote;
      }
      await this.save(state);
    }
    return state;
  }

  async save(state: DeskalendarState): Promise<void> {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(this.key, JSON.stringify(state));
  }
}
