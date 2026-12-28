import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/** 本地 OAuth 2.0 离线授权与自动续期中间件（仅限 localhost 开发态，与 DeskalendarWidget.exe 保持同协议） */
function localGoogleOAuthPlugin(): Plugin {
  const oauthCallbackHtml = `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>Deskalendar Google 授权</title></head>
<body style="font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0;display:flex;align-items:center;justify-content:center;height:100vh;margin:0">
  <div style="text-align:center">
    <h3 style="margin:0 0 8px">正在完成 Deskalendar Google 授权...</h3>
    <p style="font-size:13px;color:#94a3b8;margin:0">此窗口将自动关闭</p>
  </div>
  <script>
    const params = new URLSearchParams(window.location.search);
    if (window.opener) {
      window.opener.postMessage({
        type: 'deskalendar-oauth-callback',
        code: params.get('code'),
        state: params.get('state'),
        error: params.get('error')
      }, window.location.origin);
    }
    setTimeout(() => window.close(), 350);
  </script>
</body>
</html>`;

  return {
    name: 'deskalendar-local-google-oauth',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = req.url || '';
        if (url.startsWith('/oauth/callback')) {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(oauthCallbackHtml);
          return;
        }

        if (
          req.method === 'POST' &&
          (url === '/api/google/oauth/exchange' || url === '/api/google/oauth/refresh')
        ) {
          try {
            const chunks: Buffer[] = [];
            for await (const chunk of req) {
              chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            }
            const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, string>;
            const form = new URLSearchParams();
            form.set('client_id', body.clientId || '');
            form.set('client_secret', body.clientSecret || '');
            if (url === '/api/google/oauth/exchange') {
              form.set('code', body.code || '');
              form.set('redirect_uri', body.redirectUri || '');
              form.set('grant_type', 'authorization_code');
            } else {
              form.set('refresh_token', body.refreshToken || '');
              form.set('grant_type', 'refresh_token');
            }

            const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: form.toString(),
            });
            const text = await tokenRes.text();
            res.statusCode = tokenRes.status;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(text);
          } catch (err) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
          }
          return;
        }

        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), localGoogleOAuthPlugin()],
  server: {
    port: 5178,
    strictPort: false,
  },
});
