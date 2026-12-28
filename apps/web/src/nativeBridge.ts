/**
 * 桌面原生桥接层：
 * - 在 Tauri 2 原生壳中运行时，调用 Rust Win32 命令
 * - 在 Windows 轻量原生桌面壳 (?desktop=1) 中运行时，通过 localhost 控制端点操控原生窗口/小浮标
 * - 在普通浏览器 / 移动端 PWA 中运行时，优雅降级为前端状态
 */

interface TauriCoreLike {
  invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: {
      invoke?: TauriCoreLike['invoke'];
    };
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && typeof window.__TAURI_INTERNALS__?.invoke === 'function';
}

export function isWinDesktopShell(): boolean {
  return (
    typeof window !== 'undefined' &&
    !isTauriRuntime() &&
    new URLSearchParams(window.location.search).get('desktop') === '1'
  );
}

export async function setDesktopPinMode(pinned: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await window.__TAURI_INTERNALS__!.invoke!('set_desktop_pin_mode', { pinned });
  } catch (err) {
    console.warn('[Deskalendar] 桌面贴附切换失败:', err);
  }
}

export async function startNativeWindowDrag(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await window.__TAURI_INTERNALS__!.invoke!('start_window_drag');
  } catch {
    // 忽略非桌面环境
  }
}

export async function minimizeNativeWidget(): Promise<boolean> {
  if (!isWinDesktopShell()) return false;
  try {
    const res = await fetch('/api/widget/minimize', { method: 'POST' });
    return res.ok;
  } catch {
    return false;
  }
}

export async function collapseToNativeOrb(): Promise<boolean> {
  if (!isWinDesktopShell()) return false;
  try {
    const res = await fetch('/api/widget/orb', { method: 'POST' });
    return res.ok;
  } catch {
    return false;
  }
}
