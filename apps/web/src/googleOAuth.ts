/**
 * Google OAuth 2.0 授权与静默自动续期模块
 * - 模式 A（推荐，永久免重登）：传入 clientId + clientSecret，走标准 Authorization Code (access_type=offline)
 *   经本机 localhost:5178/api/google/oauth/* 换取并自动刷新长期 refresh_token
 * - 模式 B（降级）：仅传 clientId，走 Google Identity Services 临时 1 小时 Token 弹窗
 */

export interface GoogleTokenBundle {
  accessToken: string;
  refreshToken?: string;
  expiresAt: string;
}

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

interface GoogleGsiWindow extends Window {
  google?: {
    accounts?: {
      oauth2?: {
        initTokenClient: (config: {
          client_id: string;
          scope: string;
          callback: (response: GisTokenResponse) => void;
          error_callback?: (error: { type?: string; message?: string }) => void;
        }) => GisTokenClient;
      };
    };
  };
}

let gsiLoadPromise: Promise<void> | null = null;

function loadGoogleGsiScript(): Promise<void> {
  const win = window as GoogleGsiWindow;
  if (win.google?.accounts?.oauth2?.initTokenClient) {
    return Promise.resolve();
  }
  if (gsiLoadPromise) return gsiLoadPromise;

  gsiLoadPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gsiLoadPromise = null;
      reject(new Error('无法加载 Google 登录脚本（请检查网络是否可访问 accounts.google.com）'));
    };
    document.head.appendChild(script);
  });

  return gsiLoadPromise;
}

/** 模式 A：标准 OAuth 2.0 离线授权码流程（返回长期 refreshToken，从此永久自动续期） */
async function requestOfflineAuthCodeToken(
  clientId: string,
  clientSecret: string,
): Promise<GoogleTokenBundle> {
  const redirectUri = `${window.location.origin}/oauth/callback`;
  const state = `dk_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

  const authParams = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'https://www.googleapis.com/auth/calendar',
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });

  const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?${authParams.toString()}`;
  const popup = window.open(
    authUrl,
    'deskalendar_google_oauth',
    'width=520,height=660,menubar=no,toolbar=no,status=no',
  );
  if (!popup) {
    throw new Error('浏览器拦截了 Google 授权弹窗，请允许弹窗后重试');
  }

  const code = await new Promise<string>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      window.removeEventListener('message', onMessage);
      window.clearInterval(closedCheck);
      window.clearTimeout(timeoutId);
    };

    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as { type?: string; code?: string; state?: string; error?: string };
      if (!data || data.type !== 'deskalendar-oauth-callback') return;
      if (data.state !== state) return;
      settled = true;
      cleanup();
      if (data.error || !data.code) {
        reject(new Error(`Google 授权失败：${data.error || '未返回授权码'}`));
      } else {
        resolve(data.code);
      }
    };

    const closedCheck = window.setInterval(() => {
      if (!settled && popup.closed) {
        settled = true;
        cleanup();
        reject(new Error('已关闭 Google 登录窗口'));
      }
    }, 400);

    const timeoutId = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(new Error('Google 登录超时，请重试'));
      }
    }, 180_000);

    window.addEventListener('message', onMessage);
  });

  const res = await fetch('/api/google/oauth/exchange', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId, clientSecret, code, redirectUri }),
  });
  const payload = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !payload.access_token) {
    throw new Error(
      `换取 Google 长期凭据失败：${payload.error_description || payload.error || res.status}`,
    );
  }

  const expiresInSec = Number(payload.expires_in) || 3600;
  return {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token,
    expiresAt: new Date(Date.now() + expiresInSec * 1000).toISOString(),
  };
}

/** 后台静默用 refresh_token 刷新 access_token（用户完全无感） */
export async function refreshGoogleAccessToken(
  clientId: string,
  clientSecret: string,
  refreshToken: string,
): Promise<GoogleTokenBundle> {
  const res = await fetch('/api/google/oauth/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId, clientSecret, refreshToken }),
  });
  const payload = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !payload.access_token) {
    throw new Error(
      `自动续期 Google Token 失败：${payload.error_description || payload.error || res.status}`,
    );
  }
  const expiresInSec = Number(payload.expires_in) || 3600;
  return {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token || refreshToken,
    expiresAt: new Date(Date.now() + expiresInSec * 1000).toISOString(),
  };
}

export async function requestGoogleCalendarToken(
  rawClientId: string,
  rawClientSecret?: string,
): Promise<GoogleTokenBundle> {
  const clientId = rawClientId.trim();
  const clientSecret = (rawClientSecret ?? '').trim();

  if (!clientId || !clientId.endsWith('.apps.googleusercontent.com')) {
    throw new Error('请先填入有效的 Google OAuth 客户端 ID（以 .apps.googleusercontent.com 结尾）');
  }

  // 若提供了客户端密钥，走标准离线授权码模式，拿到长期 refresh_token 实现永久免重登
  if (clientSecret) {
    return requestOfflineAuthCodeToken(clientId, clientSecret);
  }

  // 降级：仅提供 Client ID 时走 GIS 弹窗（有效期 1 小时）
  await loadGoogleGsiScript();
  const win = window as GoogleGsiWindow;
  const initTokenClient = win.google?.accounts?.oauth2?.initTokenClient;
  if (!initTokenClient) {
    throw new Error('Google OAuth 组件初始化失败，请刷新页面重试');
  }

  return new Promise((resolve, reject) => {
    const client = initTokenClient({
      client_id: clientId,
      scope: 'https://www.googleapis.com/auth/calendar',
      callback: (res) => {
        if (res.error || !res.access_token) {
          reject(
            new Error(
              `Google 授权未完成：${res.error_description || res.error || '未返回 Access Token'}`,
            ),
          );
          return;
        }
        const expiresInSec = Number(res.expires_in) || 3600;
        const expiresAt = new Date(Date.now() + expiresInSec * 1000).toISOString();
        resolve({ accessToken: res.access_token, expiresAt });
      },
      error_callback: (err) => {
        if (err.type === 'popup_closed') {
          reject(new Error('已关闭 Google 登录弹窗'));
        } else if (err.type === 'popup_failed_to_open') {
          reject(new Error('浏览器拦截了授权弹窗，请允许本站弹出窗口后重试'));
        } else {
          reject(new Error(`Google 授权弹窗错误：${err.message || err.type || '未知错误'}`));
        }
      },
    });

    client.requestAccessToken({ prompt: 'consent' });
  });
}
