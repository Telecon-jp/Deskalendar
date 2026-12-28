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
    const raw = localStorage.getItem(this.key);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as Partial<DeskalendarState>;
      return {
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
  }

  async save(state: DeskalendarState): Promise<void> {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(this.key, JSON.stringify(state));
  }
}
