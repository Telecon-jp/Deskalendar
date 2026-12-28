import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BrowserStorageDriver,
  SyncEngine,
  createId,
  toDateKey,
  type CalendarDraft,
  type DeskalendarState,
  type DisplayMode,
  type EventPatch,
  type LocalEventOverlay,
  type UnifiedEvent,
  type ViewRange,
} from '@deskalendar/core';
import { createDefaultRegistry } from '@deskalendar/adapters';
import { DEFAULT_AI_CONFIG, type AiProviderConfig } from '@deskalendar/ai';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  Layers,
  Lock,
  Minimize2,
  Minus,
  Pin,
  Plus,
  RefreshCw,
  Settings,
  Unlock,
} from 'lucide-react';
import { CalendarViews } from './components/CalendarViews';
import { EventInspectorModal } from './components/EventInspectorModal';
import { QuickAddModal } from './components/QuickAddModal';
import { SettingsDrawer } from './components/SettingsDrawer';
import {
  collapseToNativeOrb,
  isTauriRuntime,
  isWinDesktopShell,
  minimizeNativeWidget,
  setDesktopPinMode,
  startNativeWindowDrag,
} from './nativeBridge';
import { refreshGoogleAccessToken, requestGoogleCalendarToken } from './googleOAuth';
import { createInitialSeedState } from './seed';

const AI_CONFIG_KEY = 'deskalendar_ai_config_v1';

function loadAiConfig(): AiProviderConfig {
  try {
    const raw = localStorage.getItem(AI_CONFIG_KEY);
    if (!raw) return DEFAULT_AI_CONFIG;
    return { ...DEFAULT_AI_CONFIG, ...(JSON.parse(raw) as Partial<AiProviderConfig>) };
  } catch {
    return DEFAULT_AI_CONFIG;
  }
}

export function App() {
  const engineRef = useRef<SyncEngine | null>(null);
  const registryRef = useRef(createDefaultRegistry());
  if (!engineRef.current) {
    engineRef.current = new SyncEngine(new BrowserStorageDriver());
  }

  const [state, setState] = useState<DeskalendarState>(() => engineRef.current!.getState());
  const [hydrated, setHydrated] = useState(false);
  const [anchorDate, setAnchorDate] = useState(() => new Date());
  const [selectedDateKey, setSelectedDateKey] = useState(() => toDateKey(new Date()));
  const [syncing, setSyncing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // 弹窗与抽屉状态
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddDate, setQuickAddDate] = useState(() => toDateKey(new Date()));
  const [quickAddHour, setQuickAddHour] = useState<number | undefined>(undefined);
  const [inspectEvent, setInspectEvent] = useState<UnifiedEvent | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'providers' | 'ai' | 'appearance'>('providers');
  const [aiConfig, setAiConfig] = useState<AiProviderConfig>(loadAiConfig);

  // 浏览器模拟桌面模式下的浮窗拖拽与缩放（Tauri / Windows 原生贴附壳里直接铺满原生窗口）
  const nativeTauri = isTauriRuntime();
  const winDesktopShell = isWinDesktopShell();
  const isDesktopShell = nativeTauri || winDesktopShell;
  const [webOrbCollapsed, setWebOrbCollapsed] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(
    typeof window !== 'undefined' ? window.innerWidth < 768 : false,
  );
  const dragStateRef = useRef<{
    type: 'move' | 'resize';
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
  } | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 2800);
  };

  useEffect(() => {
    const engine = engineRef.current!;
    const unsub = engine.subscribe((next) => setState({ ...next }));
    void engine.hydrate(() => createInitialSeedState()).then((loaded) => {
      setHydrated(true);
      // 启动时若已绑定真实线上账户，自动静默续期并同步最新日程
      const hasReal = loaded.accounts.some(
        (a) => a.enabled && a.providerId !== 'local' && a.config.mode !== 'demo',
      );
      if (hasReal) {
        void runSync(true);
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (isDesktopShell) {
      document.title = 'Deskalendar Desktop Widget';
    }
  }, [isDesktopShell]);

  useEffect(() => {
    const onResize = () => setIsMobileViewport(window.innerWidth < 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // 全局快捷热键：Alt+N 快速录入 / Alt+M 简洁详细切换
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setQuickAddDate(selectedDateKey);
        setQuickAddHour(undefined);
        setQuickAddOpen(true);
      } else if (e.altKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        const nextMode: DisplayMode =
          state.preferences.displayMode === 'compact' ? 'detailed' : 'compact';
        void engineRef.current?.updatePreferences({ displayMode: nextMode });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedDateKey, state.preferences.displayMode]);

  // 模拟桌面浮窗拖动与缩放监听
  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      const ds = dragStateRef.current;
      if (!ds) return;
      const dx = e.clientX - ds.startX;
      const dy = e.clientY - ds.startY;
      if (ds.type === 'move') {
        void engineRef.current?.updatePreferences({
          posX: Math.max(8, ds.origX + dx),
          posY: Math.max(8, ds.origY + dy),
        });
      } else {
        void engineRef.current?.updatePreferences({
          width: Math.max(460, Math.min(window.innerWidth - 24, ds.origW + dx)),
          height: Math.max(380, Math.min(window.innerHeight - 24, ds.origH + dy)),
        });
      }
    };
    const onMouseUp = () => {
      dragStateRef.current = null;
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, []);

  const calendarsById = useMemo(
    () => new Map(state.calendars.map((c) => [c.id, c])),
    [state.calendars],
  );

  const prefs = state.preferences;
  const isLightTheme = prefs.theme === 'frosted-light';

  /** 检查并静默刷新所有临期/过期的 Google Token（有 refreshToken 时永久免重登） */
  const ensureFreshGoogleTokens = async () => {
    const engine = engineRef.current!;
    const nowMs = Date.now();
    for (const acc of engine.getState().accounts) {
      if (acc.providerId !== 'google' || acc.config.mode === 'demo') continue;
      const { clientId, clientSecret, refreshToken, tokenExpiresAt } = acc.config;
      if (!clientId || !clientSecret || !refreshToken) continue;

      const expMs = tokenExpiresAt ? Date.parse(tokenExpiresAt) : 0;
      // 距离过期不足 5 分钟或已过期时自动静默刷新
      if (!expMs || nowMs >= expMs - 5 * 60_000) {
        const refreshed = await refreshGoogleAccessToken(clientId, clientSecret, refreshToken);
        await engine.updateAccountConfig(acc.id, {
          accessToken: refreshed.accessToken,
          refreshToken: refreshed.refreshToken ?? refreshToken,
          tokenExpiresAt: refreshed.expiresAt,
        });
      }
    }
  };

  /** 执行双向回写队列与远端拉取（演示账户自动模拟回写成功，真实账户走真实 HTTP API） */
  const runSync = async (silent = false) => {
    const engine = engineRef.current!;
    const registry = registryRef.current;
    setSyncing(true);
    try {
      await ensureFreshGoogleTokens();

      const report = await engine.flushOutbox((providerId) => {
        const real = registry.get(providerId);
        if (!real) return undefined;
        // 若账户处于 demo 模式，提供即刻回写成功反馈，方便开箱体验双向队列状态
        return {
          ...real,
          createEvent: async (acc, cal, evt) =>
            acc.config.mode === 'demo'
              ? { externalId: createId(`${providerId}_ext`), etag: `"demo-${Date.now()}"` }
              : real.createEvent(acc, cal, evt),
          patchEvent: async (acc, cal, evt, patch, baseEtag) =>
            acc.config.mode === 'demo'
              ? { externalId: evt.externalId || evt.id, etag: `"demo-${Date.now()}"` }
              : real.patchEvent(acc, cal, evt, patch, baseEtag),
          deleteEvent: async (acc, cal, extId, baseEtag) =>
            acc.config.mode === 'demo' ? undefined : real.deleteEvent(acc, cal, extId, baseEtag),
        };
      });

      // 拉取所有已配置真实凭据的线上账户（读取引擎最新状态，避免闭包陈旧）
      let pulledAdded = 0;
      let pulledUpdated = 0;
      let realAccountCount = 0;
      for (const acc of engine.getState().accounts) {
        if (!acc.enabled || acc.providerId === 'local' || acc.config.mode === 'demo') continue;
        const provider = registry.get(acc.providerId);
        if (!provider) continue;
        realAccountCount += 1;
        const res = await engine.pullAccount(acc.id, provider);
        pulledAdded += res.added;
        pulledUpdated += res.updated;
      }

      const pulledTotal = pulledAdded + pulledUpdated;
      if (!silent) {
        if (report.conflicts > 0) {
          showToast(`同步完成：${report.conflicts} 条存在云端冲突，请点击日程选择保留版本`);
        } else if (report.failed > 0) {
          showToast(`回写失败 ${report.failed} 条，已保留在离线队列中等待重试`);
        } else if (report.succeeded > 0 || pulledTotal > 0) {
          showToast(
            `双向同步完成：回写 ${report.succeeded} 条，新增 ${pulledAdded} 条、更新 ${pulledUpdated} 条`,
          );
        } else if (realAccountCount === 0) {
          showToast('当前仅含演示/本地账户，请在右上角设置 → 日历生态中绑定真实 Google 日历');
        } else {
          showToast(`已检查 ${realAccountCount} 个线上账户，所有日程均已最新`);
        }
      }
    } catch (err) {
      if (!silent) {
        showToast(`同步异常：${err instanceof Error ? err.message : String(err)}`);
      }
    } finally {
      setSyncing(false);
    }
  };

  const handleConfirmDrafts = async (drafts: CalendarDraft[]) => {
    const engine = engineRef.current!;
    for (const d of drafts) {
      await engine.createEvent(d);
    }
    showToast(`已新建 ${drafts.length} 条日程，正在同步回写对应线上日历...`);
    void runSync();
  };

  const handleDropEventToDate = async (eventId: string, targetDateKey: string) => {
    try {
      const moved = await engineRef.current!.moveEventToDate(eventId, targetDateKey);
      showToast(
        `已移动至 ${targetDateKey}${moved.isAllDay ? '' : '（保留原小时段）'}，正在回写 ${moved.providerId}`,
      );
      void runSync();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveInspector = async (
    eventId: string,
    patch: EventPatch,
    overlay: Partial<LocalEventOverlay>,
  ) => {
    const engine = engineRef.current!;
    await engine.updateLocalOverlay(eventId, overlay);
    if (Object.keys(patch).length > 0) {
      await engine.patchEvent(eventId, patch);
      showToast('已执行无损局部 PATCH，正在回写线上日历...');
      void runSync();
    } else {
      showToast('已更新本地桌面简洁别名（未改动线上日历）');
    }
  };

  const handleAddAccount = async (
    providerId: string,
    displayName: string,
    config: Record<string, string>,
  ) => {
    const engine = engineRef.current!;
    const provider = registryRef.current.get(providerId);
    if (!provider) throw new Error('未知日历适配器');

    const account = {
      id: createId(`acc_${providerId}`),
      providerId,
      displayName,
      enabled: true,
      config,
    };

    const calendars = await provider.listCalendars(account);
    // 接入首个真实线上账户时自动清理演示数据，让桌面立刻只呈现真实日程
    if (providerId !== 'local' && config.mode !== 'demo') {
      await engine.clearDemoData();
    }
    await engine.upsertAccount(account, calendars);
    const primaryCal = calendars.find((c) => c.isDefaultWrite && !c.readOnly) ?? calendars.find((c) => !c.readOnly);
    if (primaryCal) {
      await engine.setDefaultWriteCalendar(primaryCal.id);
    }
    let pulledCount = 0;
    if (providerId !== 'local') {
      const pullRes = await engine.pullAccount(account.id, provider);
      pulledCount = pullRes.added + pullRes.updated;
    }
    showToast(`已接入 ${displayName}：${calendars.length} 个日历本，拉取 ${pulledCount} 条真实日程`);
  };

  const handleClearDemo = async () => {
    const removed = await engineRef.current!.clearDemoData();
    showToast(`已清理演示账户与 ${removed} 条演示日程`);
  };

  const handleRemoveAccount = async (accountId: string) => {
    await engineRef.current!.removeAccount(accountId);
    showToast('已移除该账户及其日历');
  };

  const handleReauthGoogleAccount = async (account: DeskalendarState['accounts'][number]) => {
    try {
      const { clientId, clientSecret, refreshToken } = account.config;
      if (!clientId) {
        showToast('该账户未保存 Client ID，请重新绑定');
        return;
      }
      // 若已有 refreshToken + clientSecret，优先零弹窗静默续期
      const bundle =
        clientSecret && refreshToken
          ? await refreshGoogleAccessToken(clientId, clientSecret, refreshToken)
          : await requestGoogleCalendarToken(clientId, clientSecret);

      const patch: Record<string, string> = {
        accessToken: bundle.accessToken,
        tokenExpiresAt: bundle.expiresAt,
      };
      if (bundle.refreshToken) patch.refreshToken = bundle.refreshToken;

      await engineRef.current!.updateAccountConfig(account.id, patch);
      showToast(
        bundle.refreshToken
          ? 'Google 长期授权已自动续期，正在同步最新日程...'
          : 'Google 授权已续期，正在同步最新日程...',
      );
      void runSync();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  };

  const handleUpdateAiConfig = (next: AiProviderConfig) => {
    setAiConfig(next);
    try {
      localStorage.setItem(AI_CONFIG_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const shiftAnchor = (dir: -1 | 1) => {
    const next = new Date(anchorDate);
    if (prefs.viewRange === 'year') {
      next.setFullYear(next.getFullYear() + dir);
    } else {
      next.setMonth(next.getMonth() + dir);
    }
    setAnchorDate(next);
  };

  const handleCollapseToOrb = async () => {
    if (winDesktopShell) {
      const ok = await collapseToNativeOrb();
      if (!ok) showToast('无法切换原生小浮标，请确认通过最新版启动桌面组件.bat运行');
      return;
    }
    setWebOrbCollapsed(true);
  };

  const handleMinimizeWidget = async () => {
    if (winDesktopShell) {
      const ok = await minimizeNativeWidget();
      if (!ok) showToast('无法最小化，请通过最新版启动桌面组件.bat运行');
      return;
    }
    setWebOrbCollapsed(true);
  };

  if (!hydrated) return null;

  if (!winDesktopShell && webOrbCollapsed) {
    return (
      <div className="h-full w-full desktop-wallpaper-preview relative overflow-hidden">
        <button
          type="button"
          onClick={() => setWebOrbCollapsed(false)}
          title="点击展开 Deskalendar 桌面日历"
          className="fixed right-7 bottom-7 w-14 h-14 rounded-full bg-gradient-to-br from-sky-300 to-sky-400 border-2 border-white/75 shadow-xl text-white flex items-center justify-center hover:scale-105 transition-transform"
        >
          <span className="text-2xl font-bold leading-none select-none">D</span>
        </button>
      </div>
    );
  }

  const surfaceClass =
    prefs.theme === 'frosted-light'
      ? 'bg-white/85 text-slate-900 border-slate-900/15'
      : prefs.theme === 'obsidian'
        ? 'bg-zinc-950/92 text-zinc-100 border-zinc-800'
        : 'bg-slate-900/80 text-slate-100 border-white/15';

  const widgetStyle: React.CSSProperties =
    isDesktopShell || isMobileViewport
      ? { opacity: prefs.opacity }
      : {
          position: 'fixed',
          left: `${prefs.posX}px`,
          top: `${prefs.posY}px`,
          width: `${prefs.width}px`,
          height: `${prefs.height}px`,
          opacity: prefs.opacity,
        };

  return (
    <div
      className={`h-full w-full overflow-hidden ${
        isDesktopShell ? 'bg-slate-950' : 'desktop-wallpaper-preview'
      }`}
    >
      {/* 浏览器预览模式下的轻量桌面环境提示 */}
      {!isDesktopShell && !isMobileViewport && (
        <div className="fixed bottom-4 left-5 text-[11px] text-slate-400/70 select-none pointer-events-none flex items-center gap-3">
          <span>Deskalendar 桌面浮层预览</span>
          <span>·</span>
          <span>拖拽顶栏移动位置 / 右下角缩放大小</span>
          <span>·</span>
          <span>Alt+N 快速录入 · Alt+M 简洁/详细切换</span>
        </div>
      )}

      {/* 核心悬浮日历画布 */}
      <div
        style={widgetStyle}
        className={`flex flex-col backdrop-blur-2xl shadow-2xl border transition-colors ${surfaceClass} ${
          isDesktopShell || isMobileViewport ? 'h-full w-full rounded-none' : 'rounded-2xl'
        }`}
      >
        {/* 顶部极简控制栏（支持拖动窗口） */}
        <header
          onMouseDown={(e) => {
            if (prefs.locked || isMobileViewport) return;
            if ((e.target as HTMLElement).closest('button, select, input')) return;
            if (nativeTauri) {
              void startNativeWindowDrag();
              return;
            }
            if (isDesktopShell) return;
            dragStateRef.current = {
              type: 'move',
              startX: e.clientX,
              startY: e.clientY,
              origX: prefs.posX,
              origY: prefs.posY,
              origW: prefs.width,
              origH: prefs.height,
            };
          }}
          className={`flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 border-b ${
            isLightTheme ? 'border-slate-900/10' : 'border-white/10'
          } ${prefs.locked || isDesktopShell ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'} select-none shrink-0`}
        >
          {/* 左侧品牌 + 日期翻页 */}
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-xs tracking-wide">
              <CalendarIcon className="w-4 h-4 text-sky-400" />
              <span>Deskalendar</span>
            </div>

            <div className="flex items-center gap-0.5 ml-1">
              <button
                type="button"
                onClick={() => shiftAnchor(-1)}
                className="p-1 rounded hover:bg-white/10"
                title="上一段"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  const now = new Date();
                  setAnchorDate(now);
                  setSelectedDateKey(toDateKey(now));
                }}
                className="px-2 py-0.5 rounded text-[11px] hover:bg-white/10"
              >
                今天
              </button>
              <button
                type="button"
                onClick={() => shiftAnchor(1)}
                className="p-1 rounded hover:bg-white/10"
                title="下一段"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* 中间：显示范围切换 + 简洁/详细双模式切换 */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <div className="flex items-center bg-black/20 rounded-lg p-0.5 text-[11px]">
              {(
                [
                  ['two-months', '本月+下月'],
                  ['month', '本月'],
                  ['rolling-days', `近${prefs.rollingDays}天`],
                  ['year', '全年'],
                ] as Array<[ViewRange, string]>
              ).map(([range, label]) => (
                <button
                  key={range}
                  type="button"
                  onClick={() => void engineRef.current!.updatePreferences({ viewRange: range })}
                  className={`px-2 py-1 rounded-md transition-colors ${
                    prefs.viewRange === range
                      ? 'bg-sky-500 text-white font-medium'
                      : 'opacity-70 hover:opacity-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {prefs.viewRange === 'rolling-days' && (
              <select
                value={prefs.rollingDays}
                onChange={(e) =>
                  void engineRef.current!.updatePreferences({ rollingDays: Number(e.target.value) })
                }
                className="rounded-lg bg-black/20 border border-white/10 px-1.5 py-1 text-[11px]"
              >
                <option value={3}>3 天</option>
                <option value={7}>7 天</option>
                <option value={14}>14 天</option>
                <option value={30}>30 天</option>
              </select>
            )}

            {/* 简洁(按天) ↔ 详细(按小时) 切换 */}
            <button
              type="button"
              onClick={() =>
                void engineRef.current!.updatePreferences({
                  displayMode: prefs.displayMode === 'compact' ? 'detailed' : 'compact',
                })
              }
              title="切换 简洁(按天颗粒度) / 详细(按小时颗粒度)"
              className={`px-2 py-1 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 border transition-colors ${
                prefs.displayMode === 'detailed'
                  ? 'bg-violet-500/25 border-violet-400/40 text-violet-200'
                  : 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
              }`}
            >
              {prefs.displayMode === 'compact' ? (
                <>
                  <Layers className="w-3 h-3" /> 简洁·按天
                </>
              ) : (
                <>
                  <Clock className="w-3 h-3" /> 详细·按小时
                </>
              )}
            </button>
          </div>

          {/* 右侧操作：快建 / 同步 / 隐私 / 桌面贴附 / 锁定 / 设置 */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setQuickAddDate(selectedDateKey);
                setQuickAddHour(undefined);
                setQuickAddOpen(true);
              }}
              className="px-2.5 py-1 rounded-lg bg-sky-500 hover:bg-sky-400 text-white text-[11px] font-medium inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> 新建
            </button>

            <button
              type="button"
              onClick={() => void runSync()}
              title={`双向同步（待回写队列：${state.outbox.length}）`}
              className="p-1.5 rounded-lg hover:bg-white/10 relative"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin text-sky-400' : ''}`} />
              {state.outbox.length > 0 && (
                <span className="absolute -top-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-sky-500 text-[9px] text-white flex items-center justify-center">
                  {state.outbox.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() =>
                void engineRef.current!.updatePreferences({ privacyBlur: !prefs.privacyBlur })
              }
              title="老板键：隐私模糊"
              className={`p-1.5 rounded-lg hover:bg-white/10 ${prefs.privacyBlur ? 'text-amber-400' : ''}`}
            >
              {prefs.privacyBlur ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>

            {nativeTauri && (
              <button
                type="button"
                onClick={async () => {
                  const next = !prefs.pinnedToDesktop;
                  await engineRef.current!.updatePreferences({ pinnedToDesktop: next });
                  await setDesktopPinMode(next);
                  showToast(next ? '已贴附至桌面壁纸层（不遮挡其他窗口）' : '已切换为普通悬浮窗');
                }}
                title="贴附桌面底层 / 普通悬浮切换"
                className={`p-1.5 rounded-lg hover:bg-white/10 ${
                  prefs.pinnedToDesktop ? 'text-sky-400' : ''
                }`}
              >
                <Pin className="w-3.5 h-3.5" />
              </button>
            )}

            {!isMobileViewport && (
              <button
                type="button"
                onClick={() => void engineRef.current!.updatePreferences({ locked: !prefs.locked })}
                title={prefs.locked ? '解锁窗口位置与大小' : '锁定窗口防误触'}
                className={`p-1.5 rounded-lg hover:bg-white/10 ${prefs.locked ? 'text-amber-400' : ''}`}
              >
                {prefs.locked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setSettingsTab('providers');
                setSettingsOpen(true);
              }}
              title="多厂商日历接入 / AI 配置 / 桌面样式"
              className="p-1.5 rounded-lg hover:bg-white/10"
            >
              <Settings className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => void handleCollapseToOrb()}
              title="收起为桌面小浮标（点击小浮标随时展开）"
              className="p-1.5 rounded-lg hover:bg-sky-500/20 hover:text-sky-300"
            >
              <Minimize2 className="w-3.5 h-3.5" />
            </button>

            {!isMobileViewport && (
              <button
                type="button"
                onClick={() => void handleMinimizeWidget()}
                title="最小化到系统托盘"
                className="p-1.5 rounded-lg hover:bg-white/10"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </header>

        {/* 主视图区域 */}
        <main className="flex-1 min-h-0 p-3 overflow-hidden">
          <CalendarViews
            viewRange={prefs.viewRange}
            rollingDays={prefs.rollingDays}
            displayMode={prefs.displayMode}
            anchorDate={anchorDate}
            selectedDateKey={selectedDateKey}
            events={state.events}
            calendarsById={calendarsById}
            privacyBlur={prefs.privacyBlur}
            isLightTheme={isLightTheme}
            workdayStartHour={prefs.workdayStartHour}
            workdayEndHour={prefs.workdayEndHour}
            onSelectDate={setSelectedDateKey}
            onOpenDateQuickAdd={(dk, hr) => {
              setQuickAddDate(dk);
              setQuickAddHour(hr);
              setQuickAddOpen(true);
            }}
            onSelectEvent={setInspectEvent}
            onDropEventToDate={(id, dk) => void handleDropEventToDate(id, dk)}
            onDrillDownMonth={(year, monthIndex) => {
              setAnchorDate(new Date(year, monthIndex, 1));
              void engineRef.current!.updatePreferences({ viewRange: 'month' });
            }}
          />
        </main>

        {/* 底部极简日历生态图例条 */}
        <footer
          className={`flex items-center justify-between gap-2 px-3.5 py-1.5 border-t text-[10px] shrink-0 ${
            isLightTheme ? 'border-slate-900/10 text-slate-500' : 'border-white/10 text-slate-400'
          }`}
        >
          <div className="flex items-center gap-2.5 overflow-x-auto">
            {state.calendars.map((cal) => (
              <button
                key={cal.id}
                type="button"
                onClick={() => void engineRef.current!.toggleCalendarVisibility(cal.id)}
                className={`inline-flex items-center gap-1 shrink-0 transition-opacity ${
                  cal.visible ? 'opacity-100' : 'opacity-35 line-through'
                }`}
              >
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: cal.color }} />
                <span>{cal.name}</span>
              </button>
            ))}
          </div>
          <span className="shrink-0 hidden sm:inline">
            {prefs.displayMode === 'compact' ? '简洁按天模式' : '详细小时模式'} · 双向回写就绪
          </span>
        </footer>

        {/* 浏览器预览模式下的右下角尺寸缩放手柄 */}
        {!isDesktopShell && !isMobileViewport && !prefs.locked && (
          <div
            onMouseDown={(e) => {
              e.stopPropagation();
              dragStateRef.current = {
                type: 'resize',
                startX: e.clientX,
                startY: e.clientY,
                origX: prefs.posX,
                origY: prefs.posY,
                origW: prefs.width,
                origH: prefs.height,
              };
            }}
            title="拖拽调节日历窗口大小"
            className="absolute right-0 bottom-0 w-4 h-4 cursor-nwse-resize flex items-end justify-end p-1 opacity-40 hover:opacity-100"
          >
            <span className="w-2 h-2 border-r-2 border-b-2 border-current rounded-br-[2px]" />
          </div>
        )}
      </div>

      {/* 轻量 Toast 同步反馈 */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-3.5 py-2 rounded-xl bg-slate-900/95 border border-sky-400/30 text-xs text-slate-100 shadow-xl">
          {toast}
        </div>
      )}

      {/* 极速录入 / 任意 AI 模态框 */}
      <QuickAddModal
        open={quickAddOpen}
        defaultDateKey={quickAddDate}
        defaultHour={quickAddHour}
        calendars={state.calendars}
        aiConfig={aiConfig}
        onClose={() => setQuickAddOpen(false)}
        onConfirmDrafts={handleConfirmDrafts}
        onOpenAiSettings={() => {
          setSettingsTab('ai');
          setSettingsOpen(true);
        }}
      />

      {/* 日程详情与无损局部回写弹窗 */}
      <EventInspectorModal
        event={inspectEvent}
        calendar={inspectEvent ? calendarsById.get(inspectEvent.calendarId) : undefined}
        onClose={() => setInspectEvent(null)}
        onSavePatch={handleSaveInspector}
        onDelete={async (id) => {
          await engineRef.current!.deleteEvent(id);
          showToast('已删除日程并加入远端同步队列');
          void runSync();
        }}
        onResolveConflict={async (id, strategy) => {
          await engineRef.current!.resolveConflict(id, strategy);
          showToast(strategy === 'keep-local' ? '已选择保留桌面版本并重新回写' : '已采纳云端版本');
          if (strategy === 'keep-local') void runSync();
        }}
      />

      {/* 生态接入 / AI / 桌面样式设置抽屉 */}
      <SettingsDrawer
        open={settingsOpen}
        initialTab={settingsTab}
        providers={registryRef.current.list()}
        accounts={state.accounts}
        calendars={state.calendars}
        preferences={prefs}
        aiConfig={aiConfig}
        syncing={syncing}
        onClose={() => setSettingsOpen(false)}
        onAddAccount={handleAddAccount}
        onRemoveAccount={handleRemoveAccount}
        onReauthGoogleAccount={handleReauthGoogleAccount}
        onClearDemo={handleClearDemo}
        onToggleCalendar={(id) => engineRef.current!.toggleCalendarVisibility(id)}
        onSetDefaultCalendar={(id) => engineRef.current!.setDefaultWriteCalendar(id)}
        onTriggerSync={runSync}
        onUpdatePreferences={(patch) => engineRef.current!.updatePreferences(patch)}
        onUpdateAiConfig={handleUpdateAiConfig}
      />
    </div>
  );
}
export default App;
