import type { CalendarProviderContract, ProviderId } from '@deskalendar/core';

export interface ProviderConfigField {
  key: string;
  label: string;
  placeholder: string;
  type: 'text' | 'password' | 'url';
  required?: boolean;
  helperText?: string;
}

export interface ProviderMetadata {
  id: ProviderId;
  name: string;
  badge: string;
  description: string;
  accentColor: string;
  /** 动态账户连接表单字段：新增厂商插件后 UI 自动渲染，无需改前端代码 */
  configFields: ProviderConfigField[];
}

export interface CalendarProvider extends CalendarProviderContract {
  readonly meta: ProviderMetadata;
}
