import { moveEventToDatePreservingTime } from './date';
import {
  DEFAULT_PREFERENCES,
  createId,
  type CalendarAccount,
  type CalendarDraft,
  type CalendarSource,
  type DeskalendarState,
  type DesktopWidgetPreferences,
  type EventPatch,
  type LocalEventOverlay,
  type ProviderCapabilities,
  type RemoteEventSnapshot,
  type SyncOutboxItem,
  type UnifiedEvent,
} from './models';
import { MemoryStorageDriver, type StorageDriver } from './storage';

export class SyncConflictError extends Error {
  constructor(
    message: string,
    public readonly remoteSnapshot: RemoteEventSnapshot,
  ) {
    super(message);
    this.name = 'SyncConflictError';
  }
}

export interface PullChangesResult {
  upserted: Array<Omit<UnifiedEvent, 'id' | 'localOverlay' | 'syncState'>>;
  deletedExternalIds: string[];
  nextCursor?: string;
}

export interface PushEventResult {
  externalId: string;
  etag?: string;
  updatedAt?: string;
  providerMeta?: Record<string, unknown>;
}

/** 核心层依赖的最小适配器契约（避免循环依赖） */
export interface CalendarProviderContract {
  readonly id: string;
  readonly name: string;
  readonly capabilities: ProviderCapabilities;
  listCalendars(account: CalendarAccount): Promise<CalendarSource[]>;
  pullChanges(
    account: CalendarAccount,
    calendar: CalendarSource,
    cursor?: string,
  ): Promise<PullChangesResult>;
  createEvent(
    account: CalendarAccount,
    calendar: CalendarSource,
    event: UnifiedEvent,
  ): Promise<PushEventResult>;
  patchEvent(
    account: CalendarAccount,
    calendar: CalendarSource,
    event: UnifiedEvent,
    patch: EventPatch,
    baseEtag?: string,
  ): Promise<PushEventResult>;
  deleteEvent(
    account: CalendarAccount,
    calendar: CalendarSource,
    externalId: string,
    baseEtag?: string,
  ): Promise<void>;
}

export interface SyncFlushReport {
  succeeded: number;
  conflicts: number;
  failed: number;
}

/**
 * Local-First 双向同步核心引擎：
 * - 所有写入先落本地（0ms 响应）并压入 Outbox
 * - 按日历归属自动路由到对应厂商适配器无损 PATCH 回写
 * - 完整保护 localOverlay 不被远端拉取覆盖
 */
export class SyncEngine {
  private state: DeskalendarState;
  private listeners = new Set<(state: DeskalendarState) => void>();

  constructor(
    private readonly storage: StorageDriver = new MemoryStorageDriver(),
    initialState?: Partial<DeskalendarState>,
  ) {
    this.state = {
      version: 1,
      accounts: initialState?.accounts ?? [],
      calendars: initialState?.calendars ?? [],
      events: initialState?.events ?? [],
      outbox: initialState?.outbox ?? [],
      preferences: { ...DEFAULT_PREFERENCES, ...(initialState?.preferences ?? {}) },
    };
  }

  async hydrate(seedFactory?: () => DeskalendarState): Promise<DeskalendarState> {
    const saved = await this.storage.load();
    if (saved) {
      this.state = saved;
    } else if (seedFactory) {
      this.state = seedFactory();
      await this.persist();
    }
    this.emit();
    return this.getState();
  }

  getState(): DeskalendarState {
    return this.state;
  }

  subscribe(listener: (state: DeskalendarState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  private async persist(): Promise<void> {
    this.state = {
      ...this.state,
      accounts: [...this.state.accounts],
      calendars: [...this.state.calendars],
      events: [...this.state.events],
      outbox: [...this.state.outbox],
    };
    await this.storage.save(this.state);
    this.emit();
  }

  async updatePreferences(patch: Partial<DesktopWidgetPreferences>): Promise<void> {
    this.state.preferences = { ...this.state.preferences, ...patch };
    await this.persist();
  }

  async upsertAccount(account: CalendarAccount, calendars?: CalendarSource[]): Promise<void> {
    const idx = this.state.accounts.findIndex((a) => a.id === account.id);
    if (idx >= 0) {
      this.state.accounts[idx] = account;
    } else {
      this.state.accounts.push(account);
    }
    if (calendars) {
      for (const cal of calendars) {
        const cIdx = this.state.calendars.findIndex((c) => c.id === cal.id);
        if (cIdx >= 0) {
          this.state.calendars[cIdx] = { ...this.state.calendars[cIdx], ...cal };
        } else {
          this.state.calendars.push(cal);
        }
      }
    }
    await this.persist();
  }

  async updateAccountConfig(
    accountId: string,
    configPatch: Record<string, string>,
  ): Promise<void> {
    const account = this.state.accounts.find((a) => a.id === accountId);
    if (!account) return;
    account.config = { ...account.config, ...configPatch };
    account.lastError = undefined;
    await this.persist();
  }

  async removeAccount(accountId: string): Promise<void> {
    this.state.accounts = this.state.accounts.filter((a) => a.id !== accountId);
    this.state.calendars = this.state.calendars.filter((c) => c.accountId !== accountId);
    this.state.events = this.state.events.filter((e) => e.accountId !== accountId);
    this.state.outbox = this.state.outbox.filter((o) => o.accountId !== accountId);
    await this.persist();
  }

  /** 一键清理所有演示账户及演示种子日程 */
  async clearDemoData(): Promise<number> {
    const demoAccountIds = new Set(
      this.state.accounts.filter((a) => a.config.mode === 'demo').map((a) => a.id),
    );
    const beforeEvents = this.state.events.length;
    this.state.accounts = this.state.accounts.filter((a) => !demoAccountIds.has(a.id));
    this.state.calendars = this.state.calendars.filter((c) => !demoAccountIds.has(c.accountId));
    this.state.events = this.state.events.filter(
      (e) => !demoAccountIds.has(e.accountId) && !e.id.startsWith('evt_seed_'),
    );
    this.state.outbox = this.state.outbox.filter((o) => !demoAccountIds.has(o.accountId));
    await this.persist();
    return beforeEvents - this.state.events.length;
  }

  async toggleCalendarVisibility(calendarId: string): Promise<void> {
    const cal = this.state.calendars.find((c) => c.id === calendarId);
    if (!cal) return;
    cal.visible = !cal.visible;
    await this.persist();
  }

  async setDefaultWriteCalendar(calendarId: string): Promise<void> {
    const target = this.state.calendars.find((c) => c.id === calendarId && !c.readOnly);
    if (!target) return;
    for (const cal of this.state.calendars) {
      cal.isDefaultWrite = cal.id === calendarId;
    }
    await this.persist();
  }

  getDefaultWriteCalendar(): CalendarSource | undefined {
    return (
      this.state.calendars.find((c) => c.isDefaultWrite && !c.readOnly) ??
      this.state.calendars.find((c) => !c.readOnly)
    );
  }

  resolveCalendarByHint(hint?: string): CalendarSource | undefined {
    if (!hint) return this.getDefaultWriteCalendar();
    const q = hint.toLowerCase();
    return (
      this.state.calendars.find(
        (c) => !c.readOnly && (c.name.toLowerCase().includes(q) || c.providerId.toLowerCase() === q),
      ) ?? this.getDefaultWriteCalendar()
    );
  }

  /** 乐观创建事件并按归属日历入队回写 */
  async createEvent(draft: CalendarDraft): Promise<UnifiedEvent> {
    const calendar =
      (draft.calendarId
        ? this.state.calendars.find((c) => c.id === draft.calendarId)
        : this.resolveCalendarByHint(draft.calendarHint)) ?? this.getDefaultWriteCalendar();

    if (!calendar) {
      throw new Error('没有可用的可写日历本');
    }
    if (calendar.readOnly) {
      throw new Error(`日历“${calendar.name}”为只读订阅源，无法写入新日程`);
    }

    const nowIso = new Date().toISOString();
    const isLocalOnly = calendar.providerId === 'local';

    const event: UnifiedEvent = {
      id: createId('evt'),
      accountId: calendar.accountId,
      calendarId: calendar.id,
      providerId: calendar.providerId,
      externalId: isLocalOnly ? createId('local_ext') : undefined,
      title: draft.title.trim() || '未命名日程',
      startAt: draft.startAt,
      endAt: draft.endAt,
      isAllDay: draft.isAllDay,
      location: draft.location,
      description: draft.description,
      status: 'confirmed',
      updatedAt: nowIso,
      localOverlay: draft.displayAlias ? { displayAlias: draft.displayAlias } : {},
      providerMeta: {},
      syncState: isLocalOnly ? 'synced' : 'pending',
    };

    this.state.events.push(event);

    if (!isLocalOnly) {
      this.state.outbox.push({
        id: createId('obx'),
        eventId: event.id,
        accountId: event.accountId,
        calendarId: event.calendarId,
        providerId: event.providerId,
        operation: 'create',
        createdAt: nowIso,
        retryCount: 0,
      });
    }

    await this.persist();
    return event;
  }

  /** 无损局部修改（自动合并同事件未发送的 PATCH） */
  async patchEvent(eventId: string, patch: EventPatch): Promise<UnifiedEvent> {
    const event = this.state.events.find((e) => e.id === eventId);
    if (!event) throw new Error('日程不存在');

    const cal = this.state.calendars.find((c) => c.id === event.calendarId);
    if (cal?.readOnly) {
      throw new Error(`日历“${cal.name}”为只读源，不支持直接修改`);
    }

    const nowIso = new Date().toISOString();
    const baseEtag = event.etag;
    Object.assign(event, patch);
    event.updatedAt = nowIso;

    if (event.providerId !== 'local') {
      event.syncState = 'pending';
      event.lastSyncError = undefined;
      this.enqueuePatch(event, patch, baseEtag);
    }

    await this.persist();
    return event;
  }

  /** 简洁模式跨天拖拽：保留原小时数并触发无损双向回写 */
  async moveEventToDate(eventId: string, targetDateKey: string): Promise<UnifiedEvent> {
    const event = this.state.events.find((e) => e.id === eventId);
    if (!event) throw new Error('日程不存在');
    const moved = moveEventToDatePreservingTime(event, targetDateKey);
    return this.patchEvent(eventId, moved);
  }

  /** 修改本软件私有增强层（精简短标题、隐藏等），绝不污染远端日历 */
  async updateLocalOverlay(eventId: string, overlay: Partial<LocalEventOverlay>): Promise<UnifiedEvent> {
    const event = this.state.events.find((e) => e.id === eventId);
    if (!event) throw new Error('日程不存在');
    event.localOverlay = { ...event.localOverlay, ...overlay };
    await this.persist();
    return event;
  }

  async deleteEvent(eventId: string): Promise<void> {
    const idx = this.state.events.findIndex((e) => e.id === eventId);
    if (idx < 0) return;
    const event = this.state.events[idx];
    const cal = this.state.calendars.find((c) => c.id === event.calendarId);
    if (cal?.readOnly) {
      throw new Error(`日历“${cal.name}”为只读源，不支持删除`);
    }

    this.state.events.splice(idx, 1);

    // 若该事件尚未同步到远端，直接移除其 create 队列项即可
    const pendingCreateIdx = this.state.outbox.findIndex(
      (item) => item.eventId === eventId && item.operation === 'create',
    );
    if (pendingCreateIdx >= 0) {
      this.state.outbox = this.state.outbox.filter((item) => item.eventId !== eventId);
    } else if (event.providerId !== 'local' && event.externalId) {
      this.state.outbox = this.state.outbox.filter((item) => item.eventId !== eventId);
      this.state.outbox.push({
        id: createId('obx'),
        eventId: event.id,
        accountId: event.accountId,
        calendarId: event.calendarId,
        providerId: event.providerId,
        operation: 'delete',
        baseEtag: event.etag,
        patch: { title: event.externalId }, // 暂存 externalId 供删除时使用
        createdAt: new Date().toISOString(),
        retryCount: 0,
      });
    }

    await this.persist();
  }

  private enqueuePatch(event: UnifiedEvent, patch: EventPatch, baseEtag?: string): void {
    const existingCreate = this.state.outbox.find(
      (i) => i.eventId === event.id && i.operation === 'create',
    );
    if (existingCreate) {
      // 尚未在远端创建，create 时会自动取 event 最新状态
      return;
    }
    const existingPatch = this.state.outbox.find(
      (i) => i.eventId === event.id && i.operation === 'patch',
    );
    if (existingPatch) {
      existingPatch.patch = { ...(existingPatch.patch ?? {}), ...patch };
      return;
    }
    this.state.outbox.push({
      id: createId('obx'),
      eventId: event.id,
      accountId: event.accountId,
      calendarId: event.calendarId,
      providerId: event.providerId,
      operation: 'patch',
      patch,
      baseEtag,
      createdAt: new Date().toISOString(),
      retryCount: 0,
    });
  }

  /** 将 Outbox 中的离线/待回写队列可靠推送至各对应厂商 */
  async flushOutbox(
    resolveProvider: (providerId: string) => CalendarProviderContract | undefined,
  ): Promise<SyncFlushReport> {
    const report: SyncFlushReport = { succeeded: 0, conflicts: 0, failed: 0 };
    const remaining: SyncOutboxItem[] = [];

    for (const item of this.state.outbox) {
      const provider = resolveProvider(item.providerId);
      const account = this.state.accounts.find((a) => a.id === item.accountId);
      const calendar = this.state.calendars.find((c) => c.id === item.calendarId);

      if (!provider || !account || !calendar || !provider.capabilities.canWrite) {
        report.failed += 1;
        item.retryCount += 1;
        item.lastError = '未找到可写厂商适配器或账户配置';
        remaining.push(item);
        continue;
      }

      try {
        if (item.operation === 'create') {
          const event = this.state.events.find((e) => e.id === item.eventId);
          if (!event) continue;
          const res = await provider.createEvent(account, calendar, event);
          event.externalId = res.externalId;
          event.etag = res.etag ?? event.etag;
          event.updatedAt = res.updatedAt ?? new Date().toISOString();
          if (res.providerMeta) {
            event.providerMeta = { ...event.providerMeta, ...res.providerMeta };
          }
          event.syncState = 'synced';
          event.lastSyncError = undefined;
          report.succeeded += 1;
        } else if (item.operation === 'patch') {
          const event = this.state.events.find((e) => e.id === item.eventId);
          if (!event || !event.externalId) continue;
          const res = await provider.patchEvent(
            account,
            calendar,
            event,
            item.patch ?? {},
            item.baseEtag,
          );
          event.etag = res.etag ?? event.etag;
          event.updatedAt = res.updatedAt ?? new Date().toISOString();
          if (res.providerMeta) {
            event.providerMeta = { ...event.providerMeta, ...res.providerMeta };
          }
          event.syncState = 'synced';
          event.lastSyncError = undefined;
          event.conflictRemote = undefined;
          report.succeeded += 1;
        } else if (item.operation === 'delete') {
          const extId = item.patch?.title;
          if (extId) {
            await provider.deleteEvent(account, calendar, extId, item.baseEtag);
          }
          report.succeeded += 1;
        }
      } catch (err) {
        if (err instanceof SyncConflictError) {
          const event = this.state.events.find((e) => e.id === item.eventId);
          if (event) {
            event.syncState = 'conflict';
            event.lastSyncError = err.message;
            event.conflictRemote = err.remoteSnapshot;
          }
          report.conflicts += 1;
          // 冲突项暂停自动重试，等待用户决策
        } else {
          const message = err instanceof Error ? err.message : String(err);
          const event = this.state.events.find((e) => e.id === item.eventId);
          if (event) {
            event.syncState = 'error';
            event.lastSyncError = message;
          }
          item.retryCount += 1;
          item.lastError = message;
          remaining.push(item);
          report.failed += 1;
        }
      }
    }

    this.state.outbox = remaining;
    await this.persist();
    return report;
  }

  /** 拉取指定账户所有日历增量变更，同时完整保留本地 localOverlay */
  async pullAccount(
    accountId: string,
    provider: CalendarProviderContract,
  ): Promise<{ added: number; updated: number; deleted: number }> {
    const account = this.state.accounts.find((a) => a.id === accountId);
    if (!account) throw new Error('账户不存在');

    const remoteCalendars = await provider.listCalendars(account);
    for (const remoteCal of remoteCalendars) {
      const existing = this.state.calendars.find((c) => c.id === remoteCal.id);
      if (existing) {
        existing.name = remoteCal.name;
        existing.readOnly = remoteCal.readOnly;
      } else {
        this.state.calendars.push(remoteCal);
      }
    }

    let added = 0;
    let updated = 0;
    let deleted = 0;

    const targetCalendars = this.state.calendars.filter((c) => c.accountId === accountId);
    const errors: string[] = [];

    for (const cal of targetCalendars) {
      let result: PullChangesResult;
      try {
        result = await provider.pullChanges(account, cal, cal.syncCursor);
      } catch (err) {
        errors.push(`${cal.name}: ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }
      cal.syncCursor = result.nextCursor ?? cal.syncCursor;

      for (const extId of result.deletedExternalIds) {
        const before = this.state.events.length;
        this.state.events = this.state.events.filter(
          (e) => !(e.calendarId === cal.id && e.externalId === extId),
        );
        if (this.state.events.length < before) deleted += 1;
      }

      for (const incoming of result.upserted) {
        const existing = this.state.events.find(
          (e) => e.calendarId === cal.id && e.externalId === incoming.externalId,
        );
        if (existing) {
          // 若本地仍有待回写更改，检测 ETag 差异并标记冲突
          if (existing.syncState === 'pending' && incoming.etag && incoming.etag !== existing.etag) {
            existing.syncState = 'conflict';
            existing.conflictRemote = {
              title: incoming.title,
              startAt: incoming.startAt,
              endAt: incoming.endAt,
              isAllDay: incoming.isAllDay,
              location: incoming.location,
              description: incoming.description,
              etag: incoming.etag,
              updatedAt: incoming.updatedAt,
            };
            continue;
          }
          // 无损保留本软件私有 localOverlay
          const preservedOverlay = existing.localOverlay;
          Object.assign(existing, incoming, {
            id: existing.id,
            localOverlay: preservedOverlay,
            syncState: 'synced' as const,
            lastSyncError: undefined,
          });
          updated += 1;
        } else {
          this.state.events.push({
            ...incoming,
            id: createId('evt'),
            localOverlay: {},
            syncState: 'synced',
          });
          added += 1;
        }
      }
    }

    account.lastSyncedAt = new Date().toISOString();
    account.lastError = errors.length > 0 ? errors.join('；') : undefined;
    await this.persist();
    if (errors.length === targetCalendars.length && targetCalendars.length > 0) {
      throw new Error(errors[0]);
    }
    return { added, updated, deleted };
  }

  /** 冲突解决：保留本地修改（强制覆盖）或采纳云端最新 */
  async resolveConflict(eventId: string, strategy: 'keep-local' | 'use-remote'): Promise<void> {
    const event = this.state.events.find((e) => e.id === eventId);
    if (!event || !event.conflictRemote) return;

    if (strategy === 'use-remote') {
      Object.assign(event, {
        title: event.conflictRemote.title,
        startAt: event.conflictRemote.startAt,
        endAt: event.conflictRemote.endAt,
        isAllDay: event.conflictRemote.isAllDay,
        location: event.conflictRemote.location,
        description: event.conflictRemote.description,
        etag: event.conflictRemote.etag,
        updatedAt: event.conflictRemote.updatedAt,
        syncState: 'synced',
        lastSyncError: undefined,
        conflictRemote: undefined,
      });
    } else {
      event.etag = event.conflictRemote.etag;
      event.syncState = 'pending';
      event.lastSyncError = undefined;
      event.conflictRemote = undefined;
      this.enqueuePatch(
        event,
        {
          title: event.title,
          startAt: event.startAt,
          endAt: event.endAt,
          isAllDay: event.isAllDay,
          location: event.location,
          description: event.description,
        },
        event.etag,
      );
    }
    await this.persist();
  }
}
