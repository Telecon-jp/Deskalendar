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

/**
 * 第三方日历厂商扩展模板（示例骨架：Microsoft Outlook / 飞书 / 钉钉 / Notion 等）
 *
 * 接入新厂商只需 3 步：
 * 1. 复制本文件并实现下方 5 个方法（listCalendars / pullChanges / createEvent / patchEvent / deleteEvent）
 * 2. 在 meta.configFields 中声明需要的连接凭据（UI 表单会自动渲染，无需修改前端代码）
 * 3. 在 packages/adapters/src/registry.ts 中调用 registry.register(new YourAdapter())
 */
export class CustomVendorAdapterTemplate implements CalendarProvider {
  readonly id = 'custom-vendor-template';
  readonly name = '第三方日历模板';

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
    id: this.id,
    name: this.name,
    badge: '扩展模板',
    description: '供社区贡献者快速接入 Outlook / 飞书 / 钉钉 / 企业微信 / Notion 日历的参考模板。',
    accentColor: '#06b6d4',
    configFields: [
      {
        key: 'accessToken',
        label: 'Access Token',
        placeholder: '输入 OAuth Token',
        type: 'password',
        required: true,
      },
    ],
  };

  async listCalendars(_account: CalendarAccount): Promise<CalendarSource[]> {
    throw new Error('请在具体厂商适配器中实现 listCalendars');
  }

  async pullChanges(
    _account: CalendarAccount,
    _calendar: CalendarSource,
    _cursor?: string,
  ): Promise<PullChangesResult> {
    throw new Error('请在具体厂商适配器中实现 pullChanges');
  }

  async createEvent(
    _account: CalendarAccount,
    _calendar: CalendarSource,
    _event: UnifiedEvent,
  ): Promise<PushEventResult> {
    throw new Error('请在具体厂商适配器中实现 createEvent');
  }

  async patchEvent(
    _account: CalendarAccount,
    _calendar: CalendarSource,
    _event: UnifiedEvent,
    _patch: EventPatch,
    _baseEtag?: string,
  ): Promise<PushEventResult> {
    throw new Error('请在具体厂商适配器中实现 patchEvent（推荐局部 PATCH 保护原厂字段）');
  }

  async deleteEvent(
    _account: CalendarAccount,
    _calendar: CalendarSource,
    _externalId: string,
    _baseEtag?: string,
  ): Promise<void> {
    throw new Error('请在具体厂商适配器中实现 deleteEvent');
  }
}
