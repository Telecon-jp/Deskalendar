using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

namespace DeskalendarDesktop
{
    /// <summary>
    /// 桌面正圆小浮标（Win32 Per-Pixel Alpha UpdateLayeredWindow 渲染）：
    /// - 淡蓝柔光正圆背景 + 居中纯白大号 "D"，抗锯齿零毛边、无高 DPI 裁切畸变
    /// - 按住左键随意拖动并持久化位置，轻点立即展开完整日历，右键快捷菜单
    /// </summary>
    internal sealed class FloatingOrbForm : Form
    {
        private const int WS_EX_LAYERED = 0x00080000;
        private const int WS_EX_TOOLWINDOW = 0x00000080;
        private const byte AC_SRC_OVER = 0x00;
        private const byte AC_SRC_ALPHA = 0x01;
        private const int ULW_ALPHA = 0x02;

        [StructLayout(LayoutKind.Sequential)]
        private struct POINT { public int x; public int y; }

        [StructLayout(LayoutKind.Sequential)]
        private struct SIZE { public int cx; public int cy; }

        [StructLayout(LayoutKind.Sequential, Pack = 1)]
        private struct BLENDFUNCTION
        {
            public byte BlendOp;
            public byte BlendFlags;
            public byte SourceConstantAlpha;
            public byte AlphaFormat;
        }

        [DllImport("user32.dll", ExactSpelling = true, SetLastError = true)]
        private static extern bool UpdateLayeredWindow(
            IntPtr hwnd, IntPtr hdcDst, ref POINT pptDst, ref SIZE psize,
            IntPtr hdcSrc, ref POINT pptSrc, int crKey, ref BLENDFUNCTION pblend, int dwFlags);

        [DllImport("user32.dll", ExactSpelling = true, SetLastError = true)]
        private static extern IntPtr GetDC(IntPtr hWnd);

        [DllImport("user32.dll", ExactSpelling = true)]
        private static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);

        [DllImport("gdi32.dll", ExactSpelling = true, SetLastError = true)]
        private static extern IntPtr CreateCompatibleDC(IntPtr hDC);

        [DllImport("gdi32.dll", ExactSpelling = true, SetLastError = true)]
        private static extern bool DeleteDC(IntPtr hdc);

        [DllImport("gdi32.dll", ExactSpelling = true)]
        private static extern IntPtr SelectObject(IntPtr hDC, IntPtr hObject);

        [DllImport("gdi32.dll", ExactSpelling = true, SetLastError = true)]
        private static extern bool DeleteObject(IntPtr hObject);

        private readonly Action _onExpand;
        private readonly Action _onExit;
        private readonly string _orbPosPath;
        private Point _mouseDownScreen;
        private Point _formStartPos;
        private bool _dragging;
        private bool _moved;
        private bool _hovered;

        private const int OrbSize = 62;

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= WS_EX_LAYERED | WS_EX_TOOLWINDOW;
                return cp;
            }
        }

        public FloatingOrbForm(string orbPosPath, Action onExpand, Action onExit)
        {
            _orbPosPath = orbPosPath;
            _onExpand = onExpand;
            _onExit = onExit;

            AutoScaleMode = AutoScaleMode.None;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            Size = new Size(OrbSize, OrbSize);
            StartPosition = FormStartPosition.Manual;
            Cursor = Cursors.Hand;

            LoadPosition();

            var menu = new ContextMenuStrip();
            menu.Items.Add("展开 Deskalendar 日历", null, (s, e) => _onExpand());
            var topMostItem = new ToolStripMenuItem("浮标保持置顶（随时可点）", null, (s, e) =>
            {
                TopMost = !TopMost;
                ((ToolStripMenuItem)s).Checked = TopMost;
            }) { Checked = true };
            menu.Items.Add(topMostItem);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("退出 Deskalendar", null, (s, e) => _onExit());
            ContextMenuStrip = menu;

            var tip = new ToolTip();
            tip.SetToolTip(this, "轻点展开 Deskalendar 日历 · 按住拖拽移动 · 右键菜单");

            MouseEnter += (s, e) => { _hovered = true; RenderLayeredOrb(); };
            MouseLeave += (s, e) => { _hovered = false; RenderLayeredOrb(); };
            MouseDown += OnOrbMouseDown;
            MouseMove += OnOrbMouseMove;
            MouseUp += OnOrbMouseUp;
            Shown += (s, e) => RenderLayeredOrb();
        }

        public void RenderLayeredOrb()
        {
            if (!IsHandleCreated) return;

            using (var bmp = new Bitmap(OrbSize, OrbSize, PixelFormat.Format32bppPArgb))
            {
                using (Graphics g = Graphics.FromImage(bmp))
                {
                    g.SmoothingMode = SmoothingMode.HighQuality;
                    g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                    g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                    g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
                    g.Clear(Color.Transparent);

                    // 柔和外阴影
                    Rectangle shadowRect = new Rectangle(5, 6, OrbSize - 10, OrbSize - 10);
                    using (var shadowBrush = new SolidBrush(Color.FromArgb(45, 14, 116, 144)))
                    {
                        g.FillEllipse(shadowBrush, shadowRect);
                    }

                    // 淡蓝色柔光渐变正圆背景
                    Rectangle circleRect = new Rectangle(4, 3, OrbSize - 9, OrbSize - 9);
                    Color topColor = _hovered
                        ? Color.FromArgb(245, 165, 226, 255)
                        : Color.FromArgb(238, 147, 217, 252);
                    Color bottomColor = _hovered
                        ? Color.FromArgb(250, 86, 194, 248)
                        : Color.FromArgb(245, 76, 185, 242);

                    using (var bgBrush = new LinearGradientBrush(circleRect, topColor, bottomColor, 135f))
                    {
                        g.FillEllipse(bgBrush, circleRect);
                    }

                    // 极细半透明白光描边，质感通透干净
                    using (var borderPen = new Pen(Color.FromArgb(_hovered ? 235 : 190, 255, 255, 255), 1.6f))
                    {
                        g.DrawEllipse(borderPen, circleRect);
                    }

                    // 居中纯白色粗体 "D"
                    using (var font = new Font("Segoe UI", 24f, FontStyle.Bold, GraphicsUnit.Pixel))
                    using (var textBrush = new SolidBrush(Color.White))
                    using (var sf = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
                    {
                        RectangleF textRect = new RectangleF(circleRect.X + 0.5f, circleRect.Y + 1f, circleRect.Width, circleRect.Height);
                        g.DrawString("D", font, textBrush, textRect, sf);
                    }
                }

                IntPtr screenDc = GetDC(IntPtr.Zero);
                IntPtr memDc = CreateCompatibleDC(screenDc);
                IntPtr hBitmap = IntPtr.Zero;
                IntPtr oldBitmap = IntPtr.Zero;
                try
                {
                    hBitmap = bmp.GetHbitmap(Color.FromArgb(0));
                    oldBitmap = SelectObject(memDc, hBitmap);
                    SIZE size = new SIZE { cx = bmp.Width, cy = bmp.Height };
                    POINT pointSource = new POINT { x = 0, y = 0 };
                    POINT topPos = new POINT { x = Left, y = Top };
                    BLENDFUNCTION blend = new BLENDFUNCTION
                    {
                        BlendOp = AC_SRC_OVER,
                        BlendFlags = 0,
                        SourceConstantAlpha = 255,
                        AlphaFormat = AC_SRC_ALPHA
                    };
                    UpdateLayeredWindow(Handle, screenDc, ref topPos, ref size, memDc, ref pointSource, 0, ref blend, ULW_ALPHA);
                }
                finally
                {
                    ReleaseDC(IntPtr.Zero, screenDc);
                    if (hBitmap != IntPtr.Zero)
                    {
                        SelectObject(memDc, oldBitmap);
                        DeleteObject(hBitmap);
                    }
                    DeleteDC(memDc);
                }
            }
        }

        private void OnOrbMouseDown(object sender, MouseEventArgs e)
        {
            if (e.Button != MouseButtons.Left) return;
            _dragging = true;
            _moved = false;
            _mouseDownScreen = Control.MousePosition;
            _formStartPos = Location;
        }

        private void OnOrbMouseMove(object sender, MouseEventArgs e)
        {
            if (!_dragging) return;
            Point current = Control.MousePosition;
            int dx = current.X - _mouseDownScreen.X;
            int dy = current.Y - _mouseDownScreen.Y;
            if (Math.Abs(dx) > 4 || Math.Abs(dy) > 4)
            {
                _moved = true;
            }
            if (_moved)
            {
                Location = new Point(_formStartPos.X + dx, _formStartPos.Y + dy);
            }
        }

        private void OnOrbMouseUp(object sender, MouseEventArgs e)
        {
            if (e.Button != MouseButtons.Left || !_dragging) return;
            _dragging = false;
            if (_moved)
            {
                SavePosition();
            }
            else
            {
                _onExpand();
            }
        }

        private void LoadPosition()
        {
            Rectangle wa = Screen.PrimaryScreen.WorkingArea;
            int x = wa.Right - OrbSize - 28;
            int y = wa.Bottom - OrbSize - 36;
            try
            {
                if (File.Exists(_orbPosPath))
                {
                    string[] parts = File.ReadAllText(_orbPosPath).Trim().Split(',');
                    if (parts.Length == 2)
                    {
                        int px = int.Parse(parts[0]);
                        int py = int.Parse(parts[1]);
                        if (px >= wa.Left - 20 && px <= wa.Right - 20 && py >= wa.Top - 20 && py <= wa.Bottom - 20)
                        {
                            x = px;
                            y = py;
                        }
                    }
                }
            }
            catch { }
            Location = new Point(x, y);
        }

        private void SavePosition()
        {
            try
            {
                File.WriteAllText(_orbPosPath, string.Format("{0},{1}", Location.X, Location.Y));
            }
            catch { }
        }
    }

    internal sealed class EmbeddedStaticServer : IDisposable
    {
        private readonly string _distRoot;
        private readonly int _port;
        private readonly Action<string> _onWidgetCommand;
        private readonly List<TcpListener> _listeners = new List<TcpListener>();
        private volatile bool _running;

        private static readonly Dictionary<string, string> MimeTypes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            { ".html", "text/html; charset=utf-8" },
            { ".js", "application/javascript; charset=utf-8" },
            { ".mjs", "application/javascript; charset=utf-8" },
            { ".css", "text/css; charset=utf-8" },
            { ".json", "application/json; charset=utf-8" },
            { ".svg", "image/svg+xml" },
            { ".png", "image/png" },
            { ".jpg", "image/jpeg" },
            { ".ico", "image/x-icon" },
            { ".woff2", "font/woff2" },
            { ".woff", "font/woff" }
        };

        public EmbeddedStaticServer(string distRoot, int port, Action<string> onWidgetCommand)
        {
            _distRoot = Path.GetFullPath(distRoot);
            _port = port;
            _onWidgetCommand = onWidgetCommand;
        }

        public bool Start()
        {
            if (!File.Exists(Path.Combine(_distRoot, "index.html")))
                return false;

            _running = true;
            bool startedAny = false;

            try
            {
                var v4 = new TcpListener(IPAddress.Loopback, _port);
                v4.Start();
                _listeners.Add(v4);
                startedAny = true;
                StartAcceptThread(v4);
            }
            catch { }

            try
            {
                if (Socket.OSSupportsIPv6)
                {
                    var v6 = new TcpListener(IPAddress.IPv6Loopback, _port);
                    v6.Start();
                    _listeners.Add(v6);
                    startedAny = true;
                    StartAcceptThread(v6);
                }
            }
            catch { }

            return startedAny;
        }

        private void StartAcceptThread(TcpListener listener)
        {
            var thread = new Thread(() =>
            {
                while (_running)
                {
                    try
                    {
                        TcpClient client = listener.AcceptTcpClient();
                        ThreadPool.QueueUserWorkItem(_ => HandleClient(client));
                    }
                    catch
                    {
                        if (!_running) break;
                    }
                }
            });
            thread.IsBackground = true;
            thread.Start();
        }

        private void HandleClient(TcpClient client)
        {
            using (client)
            {
                try
                {
                    client.ReceiveTimeout = 5000;
                    client.SendTimeout = 10000;
                    using (NetworkStream stream = client.GetStream())
                    {
                        byte[] headerBuf = ReadHeaderBytes(stream);
                        if (headerBuf == null || headerBuf.Length == 0) return;

                        int sepIdx = FindHeaderBodySeparator(headerBuf);
                        if (sepIdx < 0) return;

                        string headerText = Encoding.ASCII.GetString(headerBuf, 0, sepIdx);
                        string[] lines = headerText.Split(new[] { "\r\n" }, StringSplitOptions.None);
                        if (lines.Length == 0) return;

                        string[] reqParts = lines[0].Split(' ');
                        if (reqParts.Length < 2) return;

                        string method = reqParts[0].ToUpperInvariant();
                        string rawTarget = reqParts[1];
                        int contentLength = 0;
                        for (int i = 1; i < lines.Length; i++)
                        {
                            if (lines[i].StartsWith("Content-Length:", StringComparison.OrdinalIgnoreCase))
                            {
                                int.TryParse(lines[i].Substring(15).Trim(), out contentLength);
                            }
                        }

                        int bodyStart = sepIdx + 4;
                        byte[] bodyBytes = new byte[0];
                        if (contentLength > 0 && contentLength < 1024 * 1024)
                        {
                            bodyBytes = new byte[contentLength];
                            int already = Math.Min(contentLength, headerBuf.Length - bodyStart);
                            if (already > 0) Buffer.BlockCopy(headerBuf, bodyStart, bodyBytes, 0, already);
                            int offset = already;
                            while (offset < contentLength)
                            {
                                int read = stream.Read(bodyBytes, offset, contentLength - offset);
                                if (read <= 0) break;
                                offset += read;
                            }
                        }

                        int qIdx = rawTarget.IndexOf('?');
                        string urlPath = qIdx >= 0 ? rawTarget.Substring(0, qIdx) : rawTarget;

                        if (method == "POST" && urlPath.StartsWith("/api/widget/"))
                        {
                            string cmd = urlPath.Substring("/api/widget/".Length);
                            if (_onWidgetCommand != null) _onWidgetCommand(cmd);
                            WriteResponse(stream, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":true}"));
                            return;
                        }

                        if (urlPath == "/oauth/callback")
                        {
                            const string callbackHtml =
                                "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\"><title>Deskalendar Google 授权</title></head>" +
                                "<body style=\"font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0;display:flex;align-items:center;justify-content:center;height:100vh;margin:0\">" +
                                "<div style=\"text-align:center\"><h3 style=\"margin:0 0 8px\">正在完成 Deskalendar Google 授权...</h3>" +
                                "<p style=\"font-size:13px;color:#94a3b8;margin:0\">此窗口将自动关闭</p></div>" +
                                "<script>const p=new URLSearchParams(location.search);if(window.opener){window.opener.postMessage({type:'deskalendar-oauth-callback',code:p.get('code'),state:p.get('state'),error:p.get('error')},location.origin);}setTimeout(()=>window.close(),350);</script></body></html>";
                            WriteResponse(stream, 200, "OK", "text/html; charset=utf-8", Encoding.UTF8.GetBytes(callbackHtml));
                            return;
                        }

                        if (method == "POST" && (urlPath == "/api/google/oauth/exchange" || urlPath == "/api/google/oauth/refresh"))
                        {
                            string reqJson = Encoding.UTF8.GetString(bodyBytes);
                            string clientId = ExtractJsonString(reqJson, "clientId");
                            string clientSecret = ExtractJsonString(reqJson, "clientSecret");
                            string formBody;
                            if (urlPath == "/api/google/oauth/exchange")
                            {
                                string code = ExtractJsonString(reqJson, "code");
                                string redirectUri = ExtractJsonString(reqJson, "redirectUri");
                                formBody = string.Format(
                                    "client_id={0}&client_secret={1}&code={2}&redirect_uri={3}&grant_type=authorization_code",
                                    Uri.EscapeDataString(clientId),
                                    Uri.EscapeDataString(clientSecret),
                                    Uri.EscapeDataString(code),
                                    Uri.EscapeDataString(redirectUri)
                                );
                            }
                            else
                            {
                                string refreshToken = ExtractJsonString(reqJson, "refreshToken");
                                formBody = string.Format(
                                    "client_id={0}&client_secret={1}&refresh_token={2}&grant_type=refresh_token",
                                    Uri.EscapeDataString(clientId),
                                    Uri.EscapeDataString(clientSecret),
                                    Uri.EscapeDataString(refreshToken)
                                );
                            }

                            int statusCode;
                            string respJson = PostGoogleTokenEndpoint(formBody, out statusCode);
                            WriteResponse(stream, statusCode, statusCode == 200 ? "OK" : "Error", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(respJson));
                            return;
                        }

                        urlPath = Uri.UnescapeDataString(urlPath);
                        if (string.IsNullOrEmpty(urlPath) || urlPath == "/")
                        {
                            urlPath = "/index.html";
                        }

                        string relative = urlPath.TrimStart('/').Replace('/', Path.DirectorySeparatorChar);
                        string candidate = Path.GetFullPath(Path.Combine(_distRoot, relative));

                        if (!candidate.StartsWith(_distRoot, StringComparison.OrdinalIgnoreCase) || !File.Exists(candidate))
                        {
                            candidate = Path.Combine(_distRoot, "index.html");
                        }

                        byte[] body = File.ReadAllBytes(candidate);
                        string ext = Path.GetExtension(candidate);
                        string mime;
                        if (!MimeTypes.TryGetValue(ext, out mime))
                        {
                            mime = "application/octet-stream";
                        }

                        WriteResponse(stream, 200, "OK", mime, body);
                    }
                }
                catch { }
            }
        }

        private static byte[] ReadHeaderBytes(NetworkStream stream)
        {
            using (var ms = new MemoryStream())
            {
                byte[] buf = new byte[4096];
                while (ms.Length < 65536)
                {
                    int read = stream.Read(buf, 0, buf.Length);
                    if (read <= 0) break;
                    ms.Write(buf, 0, read);
                    byte[] current = ms.ToArray();
                    if (FindHeaderBodySeparator(current) >= 0) return current;
                }
                return ms.ToArray();
            }
        }

        private static int FindHeaderBodySeparator(byte[] data)
        {
            for (int i = 0; i <= data.Length - 4; i++)
            {
                if (data[i] == 13 && data[i + 1] == 10 && data[i + 2] == 13 && data[i + 3] == 10)
                    return i;
            }
            return -1;
        }

        private static string ExtractJsonString(string json, string key)
        {
            var match = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\"");
            if (!match.Success) return string.Empty;
            return Regex.Unescape(match.Groups[1].Value);
        }

        private static string PostGoogleTokenEndpoint(string formBody, out int statusCode)
        {
            ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | SecurityProtocolType.Tls12;
            byte[] data = Encoding.UTF8.GetBytes(formBody);
            var req = (HttpWebRequest)WebRequest.Create("https://oauth2.googleapis.com/token");
            req.Method = "POST";
            req.ContentType = "application/x-www-form-urlencoded";
            req.ContentLength = data.Length;
            req.Timeout = 15000;
            using (var reqStream = req.GetRequestStream())
            {
                reqStream.Write(data, 0, data.Length);
            }
            try
            {
                using (var resp = (HttpWebResponse)req.GetResponse())
                using (var reader = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                {
                    statusCode = (int)resp.StatusCode;
                    return reader.ReadToEnd();
                }
            }
            catch (WebException wex)
            {
                var errResp = wex.Response as HttpWebResponse;
                if (errResp != null)
                {
                    using (errResp)
                    using (var reader = new StreamReader(errResp.GetResponseStream(), Encoding.UTF8))
                    {
                        statusCode = (int)errResp.StatusCode;
                        return reader.ReadToEnd();
                    }
                }
                statusCode = 502;
                return "{\"error\":\"network_error\",\"error_description\":\"" + wex.Message.Replace("\"", "'") + "\"}";
            }
        }

        private static void WriteResponse(NetworkStream stream, int code, string reason, string contentType, byte[] body)
        {
            string headers = string.Format(
                "HTTP/1.1 {0} {1}\r\nContent-Type: {2}\r\nContent-Length: {3}\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n",
                code, reason, contentType, body.Length
            );
            byte[] headerBytes = Encoding.ASCII.GetBytes(headers);
            stream.Write(headerBytes, 0, headerBytes.Length);
            stream.Write(body, 0, body.Length);
            stream.Flush();
        }

        public void Dispose()
        {
            _running = false;
            foreach (var listener in _listeners)
            {
                try { listener.Stop(); } catch { }
            }
            _listeners.Clear();
        }
    }

    public class WidgetController : ApplicationContext
    {
        private const int GWL_STYLE = -16;
        private const int GWL_EXSTYLE = -20;

        private const long WS_CAPTION = 0x00C00000L;
        private const long WS_THICKFRAME = 0x00040000L;
        private const long WS_MINIMIZEBOX = 0x00020000L;
        private const long WS_MAXIMIZEBOX = 0x00010000L;
        private const long WS_SYSMENU = 0x00080000L;

        private const long WS_EX_TOOLWINDOW = 0x00000080L;
        private const long WS_EX_APPWINDOW = 0x00040000L;
        private const long WS_EX_LAYERED = 0x00080000L;

        private const uint LWA_ALPHA = 0x00000002;
        private const uint SWP_NOSIZE = 0x0001;
        private const uint SWP_NOMOVE = 0x0002;
        private const uint SWP_NOACTIVATE = 0x0010;
        private const uint SWP_FRAMECHANGED = 0x0020;

        private static readonly IntPtr HWND_BOTTOM = new IntPtr(1);
        private static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);

        private const int SW_HIDE = 0;
        private const int SW_SHOW = 5;
        private const int SW_MINIMIZE = 6;
        private const int SW_RESTORE = 9;
        private const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
        private const int DWMWCP_ROUND = 2;
        private const uint WM_CLOSE = 0x0010;

        [StructLayout(LayoutKind.Sequential)]
        private struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll", EntryPoint = "GetWindowLongPtr")]
        private static extern IntPtr GetWindowLongPtr(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll", EntryPoint = "SetWindowLongPtr")]
        private static extern IntPtr SetWindowLongPtr(IntPtr hWnd, int nIndex, IntPtr dwNewLong);

        [DllImport("user32.dll")]
        private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        [DllImport("user32.dll")]
        private static extern bool SetLayeredWindowAttributes(IntPtr hwnd, uint crKey, byte bAlpha, uint dwFlags);

        [DllImport("user32.dll")]
        private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll")]
        private static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

        [DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

        private readonly string _projectRoot;
        private readonly string _url;
        private readonly int _port;
        private readonly string _boundsPath;
        private readonly string _orbPosPath;
        private readonly string _profileDir;
        private readonly string _logPath;

        // 专用于跨线程 BeginInvoke 的已建句柄隐藏宿主，100% 保证 HTTP 线程回调送达 UI 线程
        private readonly Control _uiDispatcher;
        private EmbeddedStaticServer _embeddedServer;
        private Process _fallbackDevServer;
        private FloatingOrbForm _orbForm;
        private IntPtr _widgetHwnd = IntPtr.Zero;
        private bool _attachedOnce = false;
        private int _startupMissingTicks = 0;
        private long _origStyle;
        private long _origExStyle;

        private bool _pinnedToDesktop = true;
        private bool _editFrameUnlocked = false;
        private bool _userMinimized = false;
        private bool _orbMode = false;
        private byte _alpha = 235;

        private readonly NotifyIcon _trayIcon;
        private readonly System.Windows.Forms.Timer _watchTimer;
        private readonly System.Windows.Forms.Timer _initTimer;
        private ToolStripMenuItem _toggleOrbItem;
        private ToolStripMenuItem _toggleMinimizeItem;
        private ToolStripMenuItem _toggleEditItem;
        private ToolStripMenuItem _togglePinItem;

        public WidgetController(string projectRoot, string url, int port)
        {
            _projectRoot = projectRoot;
            _url = url;
            _port = port;

            _uiDispatcher = new Control();
            var unusedHandle = _uiDispatcher.Handle;

            string dataDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Deskalendar"
            );
            Directory.CreateDirectory(dataDir);
            _boundsPath = Path.Combine(dataDir, "widget-bounds.txt");
            _orbPosPath = Path.Combine(dataDir, "orb-pos.txt");
            _profileDir = Path.Combine(dataDir, "edge-widget-profile");
            _logPath = Path.Combine(dataDir, "widget.log");
            Log("Starting DeskalendarWidget. Root=" + _projectRoot + ", Url=" + _url);

            _orbForm = new FloatingOrbForm(_orbPosPath, () => RestoreWidget(true), ExitAll);
            _trayIcon = BuildTrayIcon();
            _watchTimer = new System.Windows.Forms.Timer { Interval = 600 };
            _watchTimer.Tick += WatchTick;

            _initTimer = new System.Windows.Forms.Timer { Interval = 50 };
            _initTimer.Tick += (s, e) =>
            {
                _initTimer.Stop();
                LaunchSequence();
            };
            _initTimer.Start();
        }

        private NotifyIcon BuildTrayIcon()
        {
            var menu = new ContextMenuStrip();

            _toggleOrbItem = new ToolStripMenuItem("收起为桌面小浮标", null, (s, e) =>
            {
                if (_orbMode) RestoreWidget(true);
                else CollapseToOrb();
            });

            _toggleMinimizeItem = new ToolStripMenuItem("最小化到托盘", null, (s, e) =>
            {
                if (_userMinimized) RestoreWidget(true);
                else MinimizeToTray();
            });

            _toggleEditItem = new ToolStripMenuItem("解锁拖动与调大小（显示边框）", null, (s, e) =>
            {
                if (_orbMode || _userMinimized) RestoreWidget(true);
                _editFrameUnlocked = !_editFrameUnlocked;
                ApplyWindowAppearance();
                UpdateMenuLabels();
            });

            _togglePinItem = new ToolStripMenuItem("贴附桌面底层（不遮挡其他窗口）", null, (s, e) =>
            {
                _pinnedToDesktop = !_pinnedToDesktop;
                ApplyWindowAppearance();
                UpdateMenuLabels();
            });

            var opacityMenu = new ToolStripMenuItem("桌面透明度");
            AddOpacityItem(opacityMenu, "100%（完全不透明）", 255);
            AddOpacityItem(opacityMenu, "92%（推荐）", 235);
            AddOpacityItem(opacityMenu, "82%（轻透融合壁纸）", 210);
            AddOpacityItem(opacityMenu, "70%（极简薄雾）", 178);

            var resetPosItem = new ToolStripMenuItem("重置默认位置与大小", null, (s, e) =>
            {
                RestoreWidget(false);
                if (_widgetHwnd != IntPtr.Zero && IsWindow(_widgetHwnd))
                {
                    Rectangle wa = Screen.PrimaryScreen.WorkingArea;
                    int w = Math.Min(860, wa.Width - 80);
                    int h = Math.Min(560, wa.Height - 80);
                    int x = wa.Right - w - 36;
                    int y = wa.Top + 36;
                    SetWindowPos(_widgetHwnd, _pinnedToDesktop ? HWND_BOTTOM : HWND_NOTOPMOST, x, y, w, h, SWP_NOACTIVATE);
                    SaveBounds();
                }
            });

            var exitItem = new ToolStripMenuItem("退出 Deskalendar 桌面组件", null, (s, e) => ExitAll());

            menu.Items.Add(_toggleOrbItem);
            menu.Items.Add(_toggleMinimizeItem);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(_toggleEditItem);
            menu.Items.Add(_togglePinItem);
            menu.Items.Add(opacityMenu);
            menu.Items.Add(resetPosItem);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(exitItem);

            var icon = new NotifyIcon
            {
                Icon = CreateTrayIcon(),
                Text = "Deskalendar 桌面日历（左键显隐 / 右键菜单）",
                ContextMenuStrip = menu,
                Visible = true
            };
            icon.MouseClick += (s, e) =>
            {
                if (e.Button == MouseButtons.Left)
                {
                    if (_userMinimized || _orbMode) RestoreWidget(true);
                    else CollapseToOrb();
                }
            };
            UpdateMenuLabels();
            return icon;
        }

        private void HandleWidgetCommandFromHttp(string cmd)
        {
            Log("Received HTTP widget command: " + cmd);
            if (_uiDispatcher.IsHandleCreated)
            {
                _uiDispatcher.BeginInvoke(new Action(() =>
                {
                    if (cmd == "minimize") MinimizeToTray();
                    else if (cmd == "orb") CollapseToOrb();
                    else if (cmd == "restore") RestoreWidget(true);
                }));
            }
        }

        private void EnsureWidgetHandle()
        {
            if (_widgetHwnd == IntPtr.Zero || !IsWindow(_widgetHwnd))
            {
                IntPtr found = FindWidgetWindow();
                if (found != IntPtr.Zero)
                {
                    _widgetHwnd = found;
                    _attachedOnce = true;
                    _origStyle = GetWindowLongPtr(_widgetHwnd, GWL_STYLE).ToInt64();
                    _origExStyle = GetWindowLongPtr(_widgetHwnd, GWL_EXSTYLE).ToInt64();
                }
            }
        }

        private void MinimizeToTray()
        {
            EnsureWidgetHandle();
            _userMinimized = true;
            _orbMode = false;
            if (_orbForm.Visible) _orbForm.Hide();
            if (_widgetHwnd != IntPtr.Zero && IsWindow(_widgetHwnd))
            {
                SaveBounds();
                ShowWindow(_widgetHwnd, SW_MINIMIZE);
                ShowWindow(_widgetHwnd, SW_HIDE);
            }
            UpdateMenuLabels();
        }

        private void CollapseToOrb()
        {
            EnsureWidgetHandle();
            _orbMode = true;
            _userMinimized = false;
            if (_widgetHwnd != IntPtr.Zero && IsWindow(_widgetHwnd))
            {
                SaveBounds();
                ShowWindow(_widgetHwnd, SW_HIDE);
            }
            if (!_orbForm.Visible)
            {
                _orbForm.Show();
            }
            _orbForm.RenderLayeredOrb();
            UpdateMenuLabels();
        }

        private void RestoreWidget(bool bringToFrontBriefly)
        {
            EnsureWidgetHandle();
            _userMinimized = false;
            _orbMode = false;
            if (_orbForm.Visible) _orbForm.Hide();
            if (_widgetHwnd != IntPtr.Zero && IsWindow(_widgetHwnd))
            {
                ShowWindow(_widgetHwnd, SW_SHOW);
                if (IsIconic(_widgetHwnd)) ShowWindow(_widgetHwnd, SW_RESTORE);
                ApplyWindowAppearance();
                if (bringToFrontBriefly && !_pinnedToDesktop)
                {
                    SetForegroundWindow(_widgetHwnd);
                }
            }
            UpdateMenuLabels();
        }

        private void AddOpacityItem(ToolStripMenuItem parent, string label, byte alpha)
        {
            parent.DropDownItems.Add(new ToolStripMenuItem(label, null, (s, e) =>
            {
                _alpha = alpha;
                ApplyWindowAppearance();
            }));
        }

        private Icon CreateTrayIcon()
        {
            using (var bmp = new Bitmap(32, 32))
            using (var g = Graphics.FromImage(bmp))
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
                g.Clear(Color.Transparent);
                using (var bg = new LinearGradientBrush(
                    new Rectangle(2, 2, 28, 28),
                    Color.FromArgb(255, 147, 217, 252),
                    Color.FromArgb(255, 76, 185, 242),
                    135f))
                {
                    g.FillEllipse(bg, 2, 2, 28, 28);
                }
                using (var font = new Font("Segoe UI", 14f, FontStyle.Bold, GraphicsUnit.Pixel))
                using (var fg = new SolidBrush(Color.White))
                using (var sf = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
                {
                    g.DrawString("D", font, fg, new RectangleF(2, 2, 28, 28), sf);
                }
                return Icon.FromHandle(bmp.GetHicon());
            }
        }

        private void UpdateMenuLabels()
        {
            _toggleOrbItem.Checked = _orbMode;
            _toggleOrbItem.Text = _orbMode ? "从桌面小浮标展开日历" : "收起为桌面小浮标";
            _toggleMinimizeItem.Checked = _userMinimized;
            _toggleMinimizeItem.Text = _userMinimized ? "恢复显示日历" : "最小化到系统托盘";
            _toggleEditItem.Checked = _editFrameUnlocked;
            _toggleEditItem.Text = _editFrameUnlocked
                ? "锁定无边框（完成位置/大小调整）"
                : "解锁移动与调整大小（显示窗口边框）";
            _togglePinItem.Checked = _pinnedToDesktop;
            _togglePinItem.Text = _pinnedToDesktop
                ? "已贴附桌面底层（点击切为普通悬浮）"
                : "贴附回桌面底层（不遮挡其他窗口）";
        }

        private void Log(string message)
        {
            try
            {
                File.AppendAllText(_logPath, string.Format("[{0:yyyy-MM-dd HH:mm:ss}] {1}\r\n", DateTime.Now, message));
            }
            catch { }
        }

        private void EnsureLocalServiceReady()
        {
            if (IsPortOpen("127.0.0.1", _port))
            {
                Log("Port " + _port + " already listening, reusing existing service.");
                return;
            }

            string distDir = Path.Combine(_projectRoot, "apps", "web", "dist");
            Log("Starting embedded static server for distDir=" + distDir);
            var server = new EmbeddedStaticServer(distDir, _port, HandleWidgetCommandFromHttp);
            if (server.Start())
            {
                _embeddedServer = server;
                Log("Embedded static server started on port " + _port);
                return;
            }
            Log("Embedded static server failed to start, falling back to pnpm dev.");

            try
            {
                var psi = new ProcessStartInfo
                {
                    FileName = "cmd.exe",
                    Arguments = "/c pnpm.cmd dev",
                    WorkingDirectory = _projectRoot,
                    CreateNoWindow = true,
                    UseShellExecute = false,
                    WindowStyle = ProcessWindowStyle.Hidden
                };
                _fallbackDevServer = Process.Start(psi);
                for (int i = 0; i < 40; i++)
                {
                    if (IsPortOpen("127.0.0.1", _port)) break;
                    Thread.Sleep(250);
                }
            }
            catch { }
        }

        private void LaunchSequence()
        {
            EnsureLocalServiceReady();

            string edgePath = FindEdgeExecutable();
            if (edgePath == null)
            {
                MessageBox.Show("未找到 Microsoft Edge，无法启动桌面组件。", "Deskalendar", MessageBoxButtons.OK, MessageBoxIcon.Error);
                ExitAll();
                return;
            }

            int x, y, w, h;
            LoadBounds(out x, out y, out w, out h);

            var psi = new ProcessStartInfo
            {
                FileName = edgePath,
                Arguments = string.Format(
                    "--app=\"{0}\" --user-data-dir=\"{1}\" --window-position={2},{3} --window-size={4},{5} --no-first-run --no-default-browser-check",
                    _url, _profileDir, x, y, w, h
                ),
                UseShellExecute = false
            };
            Process.Start(psi);
            Log("Launched Edge app process, watching for widget window...");
            _watchTimer.Start();
        }

        private IntPtr FindWidgetWindow()
        {
            IntPtr found = IntPtr.Zero;
            EnumWindows((hWnd, lParam) =>
            {
                if (!IsWindowVisible(hWnd)) return true;
                var sb = new StringBuilder(256);
                GetWindowText(hWnd, sb, sb.Capacity);
                string title = sb.ToString();
                if (title.Contains("Deskalendar Desktop Widget"))
                {
                    found = hWnd;
                    return false;
                }
                if (title.StartsWith("Deskalendar —") && !title.Contains("Edge") && !title.Contains("Chrome"))
                {
                    found = hWnd;
                    return false;
                }
                return true;
            }, IntPtr.Zero);
            return found;
        }

        private void ApplyWindowAppearance()
        {
            if (_widgetHwnd == IntPtr.Zero || !IsWindow(_widgetHwnd)) return;

            long style = _origStyle;
            if (_editFrameUnlocked)
            {
                style |= (WS_CAPTION | WS_THICKFRAME | WS_MINIMIZEBOX | WS_SYSMENU);
            }
            else
            {
                style &= ~(WS_CAPTION | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU);
                style |= WS_THICKFRAME;
            }
            SetWindowLongPtr(_widgetHwnd, GWL_STYLE, new IntPtr(style));

            long exStyle = _origExStyle | WS_EX_LAYERED;
            if (_pinnedToDesktop && !_editFrameUnlocked)
            {
                exStyle |= WS_EX_TOOLWINDOW;
                exStyle &= ~WS_EX_APPWINDOW;
            }
            else
            {
                exStyle &= ~WS_EX_TOOLWINDOW;
            }
            SetWindowLongPtr(_widgetHwnd, GWL_EXSTYLE, new IntPtr(exStyle));

            int corner = DWMWCP_ROUND;
            DwmSetWindowAttribute(_widgetHwnd, DWMWA_WINDOW_CORNER_PREFERENCE, ref corner, sizeof(int));
            SetLayeredWindowAttributes(_widgetHwnd, 0, _alpha, LWA_ALPHA);

            IntPtr zOrder = (_pinnedToDesktop && !_editFrameUnlocked) ? HWND_BOTTOM : HWND_NOTOPMOST;
            SetWindowPos(_widgetHwnd, zOrder, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED);
            SaveBounds();
        }

        private void WatchTick(object sender, EventArgs e)
        {
            if (_widgetHwnd == IntPtr.Zero || !IsWindow(_widgetHwnd))
            {
                IntPtr retry = FindWidgetWindow();
                if (retry != IntPtr.Zero)
                {
                    _widgetHwnd = retry;
                    bool firstAttach = !_attachedOnce;
                    _attachedOnce = true;
                    _startupMissingTicks = 0;
                    _origStyle = GetWindowLongPtr(_widgetHwnd, GWL_STYLE).ToInt64();
                    _origExStyle = GetWindowLongPtr(_widgetHwnd, GWL_EXSTYLE).ToInt64();
                    int bx, by, bw, bh;
                    LoadBounds(out bx, out by, out bw, out bh);
                    SetWindowPos(_widgetHwnd, HWND_BOTTOM, bx, by, bw, bh, SWP_NOACTIVATE);
                    ApplyWindowAppearance();
                    if (firstAttach)
                    {
                        Log("Attached desktop widget window hwnd=" + retry);
                    }
                }
                else if (_attachedOnce)
                {
                    Log("Widget window closed by user, exiting tray controller.");
                    ExitAll();
                }
                else
                {
                    _startupMissingTicks++;
                    if (_startupMissingTicks > 30)
                    {
                        Log("Timed out waiting for widget window.");
                        ExitAll();
                    }
                }
                return;
            }

            if (_userMinimized || _orbMode) return;

            if (_pinnedToDesktop && !_editFrameUnlocked)
            {
                if (IsIconic(_widgetHwnd))
                {
                    ShowWindow(_widgetHwnd, SW_RESTORE);
                }
                SetWindowPos(_widgetHwnd, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            }
            SaveBounds();
        }

        private void LoadBounds(out int x, out int y, out int w, out int h)
        {
            Rectangle wa = Screen.PrimaryScreen.WorkingArea;
            w = Math.Min(860, wa.Width - 80);
            h = Math.Min(560, wa.Height - 80);
            x = wa.Right - w - 36;
            y = wa.Top + 36;

            try
            {
                if (File.Exists(_boundsPath))
                {
                    string[] parts = File.ReadAllText(_boundsPath).Trim().Split(',');
                    if (parts.Length == 4)
                    {
                        int px = int.Parse(parts[0]);
                        int py = int.Parse(parts[1]);
                        int pw = int.Parse(parts[2]);
                        int ph = int.Parse(parts[3]);
                        if (pw >= 360 && ph >= 280 && px >= -200 && py >= -100)
                        {
                            x = px; y = py; w = pw; h = ph;
                        }
                    }
                }
            }
            catch { }
        }

        private void SaveBounds()
        {
            if (_widgetHwnd == IntPtr.Zero || !IsWindow(_widgetHwnd) || IsIconic(_widgetHwnd) || _userMinimized || _orbMode)
                return;
            try
            {
                RECT rect;
                if (GetWindowRect(_widgetHwnd, out rect))
                {
                    int w = rect.Right - rect.Left;
                    int h = rect.Bottom - rect.Top;
                    if (w >= 360 && h >= 280)
                    {
                        File.WriteAllText(_boundsPath, string.Format("{0},{1},{2},{3}", rect.Left, rect.Top, w, h));
                    }
                }
            }
            catch { }
        }

        private static bool IsPortOpen(string host, int port)
        {
            try
            {
                using (var client = new TcpClient())
                {
                    var result = client.BeginConnect(host, port, null, null);
                    bool ok = result.AsyncWaitHandle.WaitOne(TimeSpan.FromMilliseconds(250));
                    if (!ok) return false;
                    client.EndConnect(result);
                    return true;
                }
            }
            catch
            {
                return false;
            }
        }

        private static string FindEdgeExecutable()
        {
            string[] candidates =
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Microsoft\Edge\Application\msedge.exe")
            };
            foreach (var c in candidates)
            {
                if (File.Exists(c)) return c;
            }
            return null;
        }

        private void ExitAll()
        {
            _watchTimer.Stop();
            SaveBounds();
            if (_orbForm != null && !_orbForm.IsDisposed)
            {
                _orbForm.Hide();
                _orbForm.Dispose();
            }
            if (_widgetHwnd != IntPtr.Zero && IsWindow(_widgetHwnd))
            {
                PostMessage(_widgetHwnd, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
            }
            if (_embeddedServer != null)
            {
                _embeddedServer.Dispose();
                _embeddedServer = null;
            }
            if (_fallbackDevServer != null && !_fallbackDevServer.HasExited)
            {
                try { _fallbackDevServer.Kill(); } catch { }
            }
            _trayIcon.Visible = false;
            _trayIcon.Dispose();
            _uiDispatcher.Dispose();
            ExitThread();
        }

        [STAThread]
        public static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            try
            {
                string rawRoot = args.Length > 0
                    ? args[0]
                    : Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", ".."));
                string root = rawRoot.Trim().Trim('"').TrimEnd('\\', '/');
                string url = args.Length > 1 ? args[1].Trim().Trim('"') : "http://localhost:5178/?desktop=1";
                int port = 5178;
                try
                {
                    var uri = new Uri(url);
                    if (uri.Port > 0) port = uri.Port;
                }
                catch { }

                Application.Run(new WidgetController(root, url, port));
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "Deskalendar 桌面组件启动失败：\r\n" + ex.Message + "\r\n\r\n" + ex.StackTrace,
                    "Deskalendar 错误",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
            }
        }
    }
}
