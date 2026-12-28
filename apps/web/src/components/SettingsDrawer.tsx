import React, { useEffect, useState } from 'react';
import type { CalendarAccount, CalendarSource, DesktopWidgetPreferences } from '@deskalendar/core';
import type { CalendarProvider } from '@deskalendar/adapters';
import { AI_PRESETS, type AiProviderConfig } from '@deskalendar/ai';
import { X, Plus, RefreshCw, Check, Plug, Sparkles, Sliders, LogIn, Trash2, KeyRound } from 'lucide-react';
import { requestGoogleCalendarToken } from '../googleOAuth';

const SAVED_GOOGLE_CLIENT_ID_KEY = 'deskalendar_google_client_id';
const SAVED_GOOGLE_CLIENT_SECRET_KEY = 'deskalendar_google_client_secret';

interface SettingsDrawerProps {
  open: boolean;
  initialTab?: 'providers' | 'ai' | 'appearance';
  providers: CalendarProvider[];
  accounts: CalendarAccount[];
  calendars: CalendarSource[];
  preferences: DesktopWidgetPreferences;
  aiConfig: AiProviderConfig;
  syncing: boolean;
  onClose: () => void;
  onAddAccount: (providerId: string, displayName: string, config: Record<string, string>) => Promise<void>;
  onRemoveAccount: (accountId: string) => Promise<void>;
  onReauthGoogleAccount: (account: CalendarAccount) => Promise<void>;
  onClearDemo: () => Promise<void>;
  onToggleCalendar: (calendarId: string) => Promise<void>;
  onSetDefaultCalendar: (calendarId: string) => Promise<void>;
  onTriggerSync: () => Promise<void>;
  onUpdatePreferences: (patch: Partial<DesktopWidgetPreferences>) => Promise<void>;
  onUpdateAiConfig: (next: AiProviderConfig) => void;
}

export const SettingsDrawer: React.FC<SettingsDrawerProps> = ({
  open,
  initialTab = 'providers',
  providers,
  accounts,
  calendars,
  preferences,
  aiConfig,
  syncing,
  onClose,
  onAddAccount,
  onRemoveAccount,
  onReauthGoogleAccount,
  onClearDemo,
  onToggleCalendar,
  onSetDefaultCalendar,
  onTriggerSync,
  onUpdatePreferences,
  onUpdateAiConfig,
}) => {
  const [tab, setTab] = useState<'providers' | 'ai' | 'appearance'>(initialTab);
  const [selectedProviderId, setSelectedProviderId] = useState<string>('google');
  const [displayName, setDisplayName] = useState('');
  const [fieldValues, setFieldValues] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    try {
      const savedId = localStorage.getItem(SAVED_GOOGLE_CLIENT_ID_KEY);
      const savedSecret = localStorage.getItem(SAVED_GOOGLE_CLIENT_SECRET_KEY);
      if (savedId) initial.clientId = savedId;
      if (savedSecret) initial.clientSecret = savedSecret;
    } catch {
      // ignore
    }
    return initial;
  });
  const [connectError, setConnectError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  if (!open) return null;

  const activeProvider = providers.find((p) => p.id === selectedProviderId) ?? providers[0];

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProvider) return;
    setConnecting(true);
    setConnectError(null);
    try {
      if (activeProvider.id === 'google') {
        try {
          if (fieldValues.clientId) {
            localStorage.setItem(SAVED_GOOGLE_CLIENT_ID_KEY, fieldValues.clientId.trim());
          }
          if (fieldValues.clientSecret) {
            localStorage.setItem(SAVED_GOOGLE_CLIENT_SECRET_KEY, fieldValues.clientSecret.trim());
          }
        } catch {
          // ignore
        }
      }
      await onAddAccount(
        activeProvider.id,
        displayName.trim() || activeProvider.meta.name,
        fieldValues,
      );
      setDisplayName('');
      setFieldValues((prev): Record<string, string> => {
        const next: Record<string, string> = {};
        if (prev.clientId) next.clientId = prev.clientId;
        if (prev.clientSecret) next.clientSecret = prev.clientSecret;
        return next;
      });
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : String(err));
    } finally {
      setConnecting(false);
    }
  };

  const handleGoogleOneClickOAuth = async () => {
    const clientId = (fieldValues.clientId ?? '').trim();
    const clientSecret = (fieldValues.clientSecret ?? '').trim();
    setConnecting(true);
    setConnectError(null);
    try {
      const bundle = await requestGoogleCalendarToken(clientId, clientSecret);
      try {
        localStorage.setItem(SAVED_GOOGLE_CLIENT_ID_KEY, clientId);
        if (clientSecret) {
          localStorage.setItem(SAVED_GOOGLE_CLIENT_SECRET_KEY, clientSecret);
        }
      } catch {
        // ignore
      }
      const nextConfig: Record<string, string> = {
        clientId,
        accessToken: bundle.accessToken,
        tokenExpiresAt: bundle.expiresAt,
      };
      if (clientSecret) nextConfig.clientSecret = clientSecret;
      if (bundle.refreshToken) nextConfig.refreshToken = bundle.refreshToken;

      await onAddAccount('google', displayName.trim() || '我的 Google 日历', nextConfig);
      setDisplayName('');
      setFieldValues(() => {
        const next: Record<string, string> = { clientId };
        if (clientSecret) next.clientSecret = clientSecret;
        return next;
      });
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : String(err));
    } finally {
      setConnecting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-sm">
      <div className="w-full max-w-md h-full bg-slate-900/95 border-l border-white/15 text-slate-100 flex flex-col shadow-2xl">
        <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
          <div className="flex gap-1 bg-white/5 p-1 rounded-lg">
            <button
              type="button"
              onClick={() => setTab('providers')}
              className={`px-2.5 py-1 rounded text-xs flex items-center gap-1 ${
                tab === 'providers' ? 'bg-sky-500 text-white' : 'text-slate-400'
              }`}
            >
              <Plug className="w-3.5 h-3.5" /> 日历生态
            </button>
            <button
              type="button"
              onClick={() => setTab('ai')}
              className={`px-2.5 py-1 rounded text-xs flex items-center gap-1 ${
                tab === 'ai' ? 'bg-violet-500 text-white' : 'text-slate-400'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" /> 任意 AI
            </button>
            <button
              type="button"
              onClick={() => setTab('appearance')}
              className={`px-2.5 py-1 rounded text-xs flex items-center gap-1 ${
                tab === 'appearance' ? 'bg-emerald-500 text-white' : 'text-slate-400'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" /> 桌面样式
            </button>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
          {tab === 'providers' && (
            <>
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-300">
                  已聚合日历本 ({calendars.length})
                </span>
                <button
                  type="button"
                  disabled={syncing}
                  onClick={onTriggerSync}
                  className="text-xs px-2.5 py-1 rounded-lg bg-sky-500/20 text-sky-300 hover:bg-sky-500/30 inline-flex items-center gap-1"
                >
                  <RefreshCw className={`w-3 h-3 ${syncing ? 'animate-spin' : ''}`} />
                  立即双向同步
                </button>
              </div>

              <div className="flex flex-col gap-1.5">
                {calendars.map((cal) => (
                  <div
                    key={cal.id}
                    className="flex items-center justify-between rounded-lg bg-white/5 border border-white/10 px-3 py-2 text-xs"
                  >
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cal.visible}
                        onChange={() => onToggleCalendar(cal.id)}
                        className="accent-sky-500"
                      />
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: cal.color }}
                      />
                      <span>{cal.name}</span>
                      <span className="text-[10px] text-slate-400">({cal.providerId})</span>
                    </label>
                    {!cal.readOnly ? (
                      <button
                        type="button"
                        onClick={() => onSetDefaultCalendar(cal.id)}
                        className={`text-[10px] px-2 py-0.5 rounded ${
                          cal.isDefaultWrite
                            ? 'bg-emerald-500/25 text-emerald-300'
                            : 'bg-white/5 text-slate-400 hover:text-white'
                        }`}
                      >
                        {cal.isDefaultWrite ? '默认写入' : '设为默认'}
                      </button>
                    ) : (
                      <span className="text-[10px] text-amber-400/80">只读</span>
                    )}
                  </div>
                ))}
              </div>

              {/* 已绑定账户管理（支持一键续期 / 移除演示账户） */}
              <div className="border-t border-white/10 pt-3">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-semibold text-slate-300">
                    已绑定账户 ({accounts.length})
                  </span>
                  {accounts.some((a) => a.config.mode === 'demo') && (
                    <button
                      type="button"
                      onClick={() => void onClearDemo()}
                      className="text-[10px] px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 hover:bg-amber-500/30"
                    >
                      一键清空演示数据
                    </button>
                  )}
                </div>
                <div className="flex flex-col gap-1.5">
                  {accounts.map((acc) => (
                    <div
                      key={acc.id}
                      className="flex items-center justify-between rounded-lg bg-white/[0.04] border border-white/10 px-2.5 py-1.5 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium">
                          {acc.displayName}
                          <span className="ml-1.5 text-[10px] text-slate-400">({acc.providerId})</span>
                        </div>
                        {acc.lastError && (
                          <div className="text-[10px] text-amber-400 truncate">{acc.lastError}</div>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0 ml-2">
                        {acc.providerId === 'google' && acc.config.clientId && (
                          <button
                            type="button"
                            onClick={() => void onReauthGoogleAccount(acc)}
                            title="一键重新弹窗授权刷新 Token"
                            className="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 hover:bg-sky-500/30 text-[10px] inline-flex items-center gap-1"
                          >
                            <KeyRound className="w-3 h-3" /> 续期
                          </button>
                        )}
                        {acc.providerId !== 'local' && (
                          <button
                            type="button"
                            onClick={() => void onRemoveAccount(acc.id)}
                            title="移除该账户及其日历"
                            className="p-1 rounded text-slate-400 hover:text-rose-400 hover:bg-rose-500/15"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* 动态插件接入区 */}
              <div className="border-t border-white/10 pt-3">
                <div className="text-xs font-semibold text-slate-200 mb-2">
                  接入新日历源（插件化注册中心）
                </div>
                <div className="grid grid-cols-2 gap-1.5 mb-3">
                  {providers.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setSelectedProviderId(p.id);
                        setFieldValues((prev): Record<string, string> => {
                          if (p.id !== 'google') return {};
                          const next: Record<string, string> = {};
                          if (prev.clientId) next.clientId = prev.clientId;
                          if (prev.clientSecret) next.clientSecret = prev.clientSecret;
                          return next;
                        });
                        setConnectError(null);
                      }}
                      className={`text-left p-2 rounded-lg border text-xs transition-all ${
                        selectedProviderId === p.id
                          ? 'border-sky-400 bg-sky-500/15'
                          : 'border-white/10 bg-white/5 hover:bg-white/10'
                      }`}
                    >
                      <div className="font-medium flex items-center justify-between">
                        <span>{p.meta.name}</span>
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5">{p.meta.badge}</div>
                    </button>
                  ))}
                </div>

                {activeProvider && (
                  <form
                    onSubmit={handleConnect}
                    className="rounded-xl bg-white/5 border border-white/10 p-3 flex flex-col gap-2.5"
                  >
                    <p className="text-[11px] text-slate-300">{activeProvider.meta.description}</p>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">账户备注名</label>
                      <input
                        type="text"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder={`例如：我的 ${activeProvider.meta.name}`}
                        className="w-full rounded-lg bg-slate-950/60 border border-white/10 px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    {activeProvider.meta.configFields.map((field) => (
                      <div key={field.key}>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          {field.label} {field.required ? '*' : ''}
                        </label>
                        <input
                          type={field.type}
                          required={field.required}
                          value={fieldValues[field.key] ?? ''}
                          onChange={(e) =>
                            setFieldValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                          }
                          placeholder={field.placeholder}
                          className="w-full rounded-lg bg-slate-950/60 border border-white/10 px-2.5 py-1.5 text-xs"
                        />
                        {field.helperText && (
                          <p className="text-[10px] text-slate-500 mt-0.5">{field.helperText}</p>
                        )}
                      </div>
                    ))}
                    {connectError && <p className="text-xs text-rose-400 leading-relaxed">{connectError}</p>}

                    {activeProvider.id === 'google' && (
                      <button
                        type="button"
                        disabled={connecting}
                        onClick={() => void handleGoogleOneClickOAuth()}
                        className="mt-1 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 shadow-sm"
                      >
                        <LogIn className="w-3.5 h-3.5" />
                        {connecting ? '正在等待 Google 弹窗授权...' : '一键通过 Google 账号登录并同步'}
                      </button>
                    )}

                    <button
                      type="submit"
                      disabled={connecting}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1 ${
                        activeProvider.id === 'google'
                          ? 'bg-white/10 hover:bg-white/15 text-slate-200'
                          : 'mt-1 bg-sky-500 hover:bg-sky-400 text-white'
                      }`}
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {connecting
                        ? '连接并拉取中...'
                        : activeProvider.id === 'google'
                          ? '使用上方手动 Access Token 绑定'
                          : `绑定 ${activeProvider.meta.name}`}
                    </button>
                  </form>
                )}
              </div>
            </>
          )}

          {tab === 'ai' && (
            <div className="flex flex-col gap-3">
              <label className="flex items-center justify-between rounded-xl bg-white/5 border border-white/10 p-3 cursor-pointer">
                <div>
                  <div className="text-xs font-medium">启用任意 AI 语音/段落建日程</div>
                  <div className="text-[11px] text-slate-400">
                    可选插件，关闭时仍可离线使用手动与本地自然语言快录
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={aiConfig.enabled}
                  onChange={(e) => onUpdateAiConfig({ ...aiConfig, enabled: e.target.checked })}
                  className="accent-violet-500 w-4 h-4"
                />
              </label>

              <div className="text-[11px] text-slate-400">一键填充常用预设：</div>
              <div className="grid grid-cols-2 gap-1.5">
                {AI_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() =>
                      onUpdateAiConfig({
                        ...aiConfig,
                        enabled: true,
                        protocol: preset.protocol,
                        baseUrl: preset.baseUrl,
                        model: preset.defaultModel,
                      })
                    }
                    className="text-left p-2 rounded-lg bg-white/5 border border-white/10 hover:border-violet-400/50 text-xs"
                  >
                    <div className="font-medium">{preset.label}</div>
                    <div className="text-[10px] text-slate-400 truncate">{preset.defaultModel}</div>
                  </button>
                ))}
              </div>

              <div className="flex flex-col gap-2.5 pt-2 border-t border-white/10">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">接口协议</label>
                  <select
                    value={aiConfig.protocol}
                    onChange={(e) =>
                      onUpdateAiConfig({
                        ...aiConfig,
                        protocol: e.target.value as AiProviderConfig['protocol'],
                      })
                    }
                    className="w-full rounded-lg bg-slate-800 border border-white/10 px-2.5 py-1.5 text-xs"
                  >
                    <option value="openai-compatible">OpenAI-Compatible (GPT / DeepSeek / Kimi / Ollama)</option>
                    <option value="gemini">Google Gemini 原生协议</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Base URL</label>
                  <input
                    type="url"
                    value={aiConfig.baseUrl}
                    onChange={(e) => onUpdateAiConfig({ ...aiConfig, baseUrl: e.target.value })}
                    className="w-full rounded-lg bg-white/5 border border-white/10 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">模型名 (Model)</label>
                  <input
                    type="text"
                    value={aiConfig.model}
                    onChange={(e) => onUpdateAiConfig({ ...aiConfig, model: e.target.value })}
                    className="w-full rounded-lg bg-white/5 border border-white/10 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    API Key（Ollama 本地模型可留空）
                  </label>
                  <input
                    type="password"
                    value={aiConfig.apiKey}
                    onChange={(e) => onUpdateAiConfig({ ...aiConfig, apiKey: e.target.value })}
                    placeholder="sk-..."
                    className="w-full rounded-lg bg-white/5 border border-white/10 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div className="text-[11px] text-emerald-400 inline-flex items-center gap-1">
                  <Check className="w-3.5 h-3.5" /> 凭据仅保存在本机，直连你配置的模型接口
                </div>
              </div>
            </div>
          )}

          {tab === 'appearance' && (
            <div className="flex flex-col gap-3 text-xs">
              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-slate-300">桌面浮层不透明度</span>
                  <span className="tabular-nums text-sky-400">{Math.round(preferences.opacity * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.45}
                  max={1}
                  step={0.05}
                  value={preferences.opacity}
                  onChange={(e) => onUpdatePreferences({ opacity: Number(e.target.value) })}
                  className="w-full accent-sky-500"
                />
              </div>

              <div>
                <div className="text-slate-300 mb-1.5">玻璃画布主题</div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ['aurora-dark', '极光深邃'],
                      ['frosted-light', '雾面浅白'],
                      ['obsidian', '曜石极简'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => onUpdatePreferences({ theme: val })}
                      className={`py-2 rounded-lg border ${
                        preferences.theme === val
                          ? 'border-sky-400 bg-sky-500/20 text-white'
                          : 'border-white/10 bg-white/5 text-slate-400'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-white/10">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">详细模式起始小时</label>
                  <input
                    type="number"
                    min={0}
                    max={12}
                    value={preferences.workdayStartHour}
                    onChange={(e) =>
                      onUpdatePreferences({ workdayStartHour: Math.max(0, Math.min(12, Number(e.target.value))) })
                    }
                    className="w-full rounded-lg bg-white/5 border border-white/10 px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">详细模式结束小时</label>
                  <input
                    type="number"
                    min={16}
                    max={23}
                    value={preferences.workdayEndHour}
                    onChange={(e) =>
                      onUpdatePreferences({ workdayEndHour: Math.max(16, Math.min(23, Number(e.target.value))) })
                    }
                    className="w-full rounded-lg bg-white/5 border border-white/10 px-2.5 py-1.5"
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
