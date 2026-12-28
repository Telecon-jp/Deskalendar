import type {
  CalendarAccount,
  CalendarSource,
  EventPatch,
  ProviderCapabilities,
  PullChangesResult,
  PushEventResult,
  UnifiedEvent,
} from '@deskalendar/core';
import type { CalendarProvider, ProviderMetadata } from './interface';

export class LocalCalendarAdapter implements CalendarProvider {
  readonly id = 'local';
  readonly name = '本地离线日历';

  readonly capabilities: ProviderCapabilities = {
    canRead: true,
    canWrite: true,
    canDelete: true,
    supportsIncrementalSync: false,
    supportsPatch: true,
    supportsRecurrence: true,
    supportsColors: true,
    requiresAuth: false,
  };

  readonly meta: ProviderMetadata = {
    id: 'local',
    name: '本地离线日历',
    badge: 'Local-First',
    description: '无需任何云端账号，数据 100% 存储在本地，支持导出标准 .ics。',
    accentColor: '#10b981',
    configFields: [],
  };

  async listCalendars(account: CalendarAccount): Promise<CalendarSource[]> {
    return [
      {
        id: `cal_local_${account.id}`,
        accountId: account.id,
        providerId: this.id,
        externalId: 'local_default',
        name: account.displayName || '本地日程',
        color: '#10b981',
        visible: true,
        readOnly: false,
      },
    ];
  }

  async pullChanges(): Promise<PullChangesResult> {
    return { upserted: [], deletedExternalIds: [] };
  }

  async createEvent(
    _account: CalendarAccount,
    _calendar: CalendarSource,
    event: UnifiedEvent,
  ): Promise<PushEventResult> {
    return { externalId: event.externalId || event.id, updatedAt: new Date().toISOString() };
  }

  async patchEvent(
    _account: CalendarAccount,
    _calendar: CalendarSource,
    event: UnifiedEvent,
    _patch: EventPatch,
  ): Promise<PushEventResult> {
    return { externalId: event.externalId || event.id, updatedAt: new Date().toISOString() };
  }

  async deleteEvent(): Promise<void> {}
}
