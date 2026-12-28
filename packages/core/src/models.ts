export type ViewRange = 'two-months' | 'month' | 'rolling-days' | 'year';

export type DisplayMode = 'compact' | 'detailed';

/** 开放字符串，确保任意第三方厂商适配器均可注册 */
export type ProviderId = 'local' | 'google' | 'caldav' | 'ics' | (string & {});

export type SyncState = 'synced' | 'pending' | 'error' | 'conflict';

export interface ProviderCapabilities {
  canRead: boolean;
  canWrite: boolean;
  canDelete: boolean;
  supportsIncrementalSync: boolean;
  supportsPatch: boolean;
  supportsRecurrence: boolean;
  supportsColors: boolean;
  requiresAuth: boolean;
}

export interface CalendarAccount {
  id: string;
  providerId: ProviderId;
  displayName: string;
  email?: string;
  enabled: boolean;
  /** 鉴权配置与连接参数（敏感凭据建议在原生端迁移至系统钥匙串） */
  config: Record<string, string>;
  /** 厂商不透明增量同步游标，如 Google syncToken / Outlook deltaLink */
  syncCursor?: string;
  lastSyncedAt?: string;
  lastError?: string;
}

export interface CalendarSource {
  id: string;
  accountId: string;
  providerId: ProviderId;
  externalId: string;
  name: string;
  color: string;
  visible: boolean;
  readOnly: boolean;
  isDefaultWrite?: boolean;
  syncCursor?: string;
}

/** 本软件专属增强层：仅本地保存，永不污染原厂线上日历 */
export interface LocalEventOverlay {
  /** 桌面简洁模式显示的精简短标题 */
  displayAlias?: string;
  /** 在桌面降噪隐藏，但仍保留在源日历 */
  desktopHidden?: boolean;
  /** 本地自定义强调色 */
  localColorOverride?: string;
  /** 绑定的本地文件或快捷链接 */
  pinnedLinks?: Array<{ label: string; uri: string }>;
}

export interface RemoteEventSnapshot {
  title: string;
  startAt: string;
  endAt: string;
  isAllDay: boolean;
  location?: string;
  description?: string;
  etag?: string;
  updatedAt: string;
}

/**
 * 三层无损统一事件模型（RFC 5545 兼容）
 * 1. 标准通用层（双向同步）
 * 2. 本软件增强层 localOverlay（本地私有，不污染远端）
 * 3. 厂商透传层 providerMeta（无损保留原厂会议链接/参会人/扩展字段）
 */
export interface UnifiedEvent {
  id: string;
  accountId: string;
  calendarId: string;
  providerId: ProviderId;
  externalId?: string;

  // --- 1. 标准通用层 ---
  title: string;
  /**
   * 全天事件存 YYYY-MM-DD；小时事件存带时区偏移或 ISO 字符串（YYYY-MM-DDTHH:mm:ss.sssZ）
   */
  startAt: string;
  /**
   * 全天事件存结束日期（闭区间 YYYY-MM-DD，展示与本地处理更直观；适配器层负责转换为 RFC 5545 开区间）
   * 小时事件存 ISO 字符串
   */
  endAt: string;
  isAllDay: boolean;
  timezone?: string;
  rrule?: string;
  location?: string;
  description?: string;
  etag?: string;
  status: 'confirmed' | 'tentative' | 'cancelled';
  updatedAt: string;

  // --- 2. 本软件增强层 ---
  localOverlay: LocalEventOverlay;

  // --- 3. 厂商私有透传袋 ---
  providerMeta: Record<string, unknown>;

  // --- 同步元信息 ---
  syncState: SyncState;
  lastSyncError?: string;
  conflictRemote?: RemoteEventSnapshot;
}

/** 局部无损回写载荷（PATCH 语义） */
export interface EventPatch {
  title?: string;
  startAt?: string;
  endAt?: string;
  isAllDay?: boolean;
  location?: string;
  description?: string;
  rrule?: string;
  status?: 'confirmed' | 'tentative' | 'cancelled';
}

export type OutboxOperation = 'create' | 'patch' | 'delete';

export interface SyncOutboxItem {
  id: string;
  eventId: string;
  accountId: string;
  calendarId: string;
  providerId: ProviderId;
  operation: OutboxOperation;
  /** 仅记录实际修改过的字段，确保无损 PATCH 回写 */
  patch?: EventPatch;
  baseEtag?: string;
  createdAt: string;
  retryCount: number;
  lastError?: string;
}

/** 手动录入 / 本地自然语言 / 任意 AI 统一输出的待确认草稿 */
export interface CalendarDraft {
  title: string;
  displayAlias?: string;
  startAt: string;
  endAt: string;
  isAllDay: boolean;
  location?: string;
  description?: string;
  calendarHint?: string;
  calendarId?: string;
  confidence?: number;
  source?: 'manual' | 'local-nlp' | 'ai';
}

export interface DesktopWidgetPreferences {
  viewRange: ViewRange;
  rollingDays: number;
  displayMode: DisplayMode;
  opacity: number;
  locked: boolean;
  privacyBlur: boolean;
  pinnedToDesktop: boolean;
  theme: 'aurora-dark' | 'frosted-light' | 'obsidian';
  width: number;
  height: number;
  posX: number;
  posY: number;
  workdayStartHour: number;
  workdayEndHour: number;
}

export interface DeskalendarState {
  version: number;
  accounts: CalendarAccount[];
  calendars: CalendarSource[];
  events: UnifiedEvent[];
  outbox: SyncOutboxItem[];
  preferences: DesktopWidgetPreferences;
}

export const DEFAULT_PREFERENCES: DesktopWidgetPreferences = {
  viewRange: 'two-months',
  rollingDays: 7,
  displayMode: 'compact',
  opacity: 0.9,
  locked: false,
  privacyBlur: false,
  pinnedToDesktop: true,
  theme: 'aurora-dark',
  width: 780,
  height: 540,
  posX: 60,
  posY: 48,
  workdayStartHour: 8,
  workdayEndHour: 22,
};

export function createId(prefix: string): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${random}`;
}

/** 获取桌面简洁模式展示用标题（优先精简别名） */
export function getEventDisplayTitle(event: UnifiedEvent): string {
  const alias = event.localOverlay.displayAlias?.trim();
  return alias && alias.length > 0 ? alias : event.title;
}
