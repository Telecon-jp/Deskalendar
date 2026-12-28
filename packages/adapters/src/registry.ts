import type { CalendarProvider } from './interface';
import { CalDavAdapter } from './caldav';
import { GoogleCalendarAdapter } from './google';
import { IcsSubscriptionAdapter } from './ics';
import { LocalCalendarAdapter } from './local';

/**
 * 多厂商适配器插件注册中心：
 * 未来接入 Outlook / 飞书 / 钉钉 / Notion / 自定义插件只需 register() 即可全端生效
 */
export class AdapterRegistry {
  private readonly providers = new Map<string, CalendarProvider>();

  register(provider: CalendarProvider): this {
    this.providers.set(provider.id, provider);
    return this;
  }

  get(providerId: string): CalendarProvider | undefined {
    return this.providers.get(providerId);
  }

  list(): CalendarProvider[] {
    return Array.from(this.providers.values());
  }
}

export function createDefaultRegistry(customFetch?: typeof fetch): AdapterRegistry {
  return new AdapterRegistry()
    .register(new LocalCalendarAdapter())
    .register(new GoogleCalendarAdapter(customFetch))
    .register(new CalDavAdapter(customFetch))
    .register(new IcsSubscriptionAdapter(customFetch));
}
