# Deskalendar 架构与核心协议设计文档

> **核心理念**：Local-First（本地优先） · 桌面沉浸降噪（简洁/详细双态） · 多厂商日历聚合与无损双向回写 · AI 模型完全中立

---

## 1. 整体分层架构

```text
deskalendar/
├── packages/
│   ├── core/          # 纯 TypeScript 领域内核（零 UI 依赖，跨桌面/Web/移动端 100% 复用）
│   │   ├── models     # RFC 5545 兼容三层 UnifiedEvent 模型、账户与日历本定义
│   │   ├── parser     # L0 本地自然语言解析器（无 AI 离线秒建日程）
│   │   ├── sync       # SyncEngine + Outbox 离线写入队列 + ETag 冲突检测
│   │   ├── storage    # StorageDriver 抽象接口（LocalStorage / IndexedDB / SQLite 可插拔）
│   │   └── date       # 轻量日期网格与双月/全年/近X天/小时轴引擎
│   ├── adapters/      # 多厂商日历插件层（核心扩展护城河）
│   │   ├── interface  # CalendarProvider 统一契约 + ProviderCapabilities 能力声明
│   │   ├── registry   # AdapterRegistry 插件注册中心
│   │   ├── local      # LocalAdapter（纯离线底座）
│   │   ├── ics        # IcsAdapter（标准 RFC 5545 .ics 订阅源只读解析）
│   │   ├── google     # GoogleCalendarAdapter（Google API v3 双向同步 + syncToken + PATCH）
│   │   ├── caldav     # CalDavAdapter（标准 CalDAV 协议：Apple iCloud / Nextcloud / 私有云）
│   │   └── template   # 第三方厂商适配器开发脚手架（Outlook / 飞书 / 钉钉等）
│   └── ai/            # 可选、模型中立的 AI 录入引擎（BYOK）
│       ├── providers  # OpenAI-Compatible（DeepSeek/GPT/Kimi/Ollama）+ Gemini 原生协议
│       └── extractor  # 统一结构化日程抽取（输出 CalendarDraft 预览，永不盲写）
└── apps/
    ├── web/           # 跨端共享 UI（React 19 + Tailwind CSS + Vite，支持桌面浮层与移动端 PWA）
    └── desktop-tauri/ # Tauri 2 原生壳（Win32 贴附桌面壁纸层、防 Win+D 隐藏、全局快捷键、移动端扩展入口）
```

---

## 2. 三层无损事件数据模型（UnifiedEvent）

为了兼容全球主流日历厂商（Google / Apple / Outlook / 飞书 / 钉钉 / Nextcloud）且回写时不丢失任何原厂扩展字段，每个事件严格分为三层：

| 层级 | 字段示例 | 职责与同步边界 |
| :--- | :--- | :--- |
| **1. 标准通用层（RFC 5545）** | `title`, `startAt`, `endAt`, `isAllDay`, `timezone`, `rrule`, `location`, `description`, `etag`, `status` | 跨所有厂商与 UI 视图的统一字段，参与双向同步 |
| **2. 本软件增强层（Local Overlay）** | `displayAlias`（精简短标题）, `desktopHidden`, `localColorOverride`, `pinnedAttachments` | 仅存于本地（或个人 WebDAV 同步），**永不污染公司/团队原日历** |
| **3. 厂商透传层（Provider Meta）** | `providerMeta`（如 Google `conferenceData`、Outlook `changeKey`、飞书会议室信息） | 同步拉取时原样保存，回写更新时仅执行 **PATCH 局部更新**，防止洗白原厂元数据 |

---

## 3. 双向同步与无损回写协议（Outbox + ETag）

1. **乐观更新（0ms 桌面响应）**：用户在桌面拖拽改期或编辑日程时，立刻更新本地状态并写入 `SyncOutboxItem`（操作类型：`create` / `patch` / `delete`，附带 `patchFields` 精确改动字段集合与基准 `baseEtag`）。
2. **归属路由**：每个事件绑定 `(accountId, calendarId, externalId)`。引擎按 `accountId` 找到对应的 `CalendarProvider`，检查 `capabilities.canWrite` 后路由回写。
3. **无损 PATCH 回写**：只向厂商提交 `patchFields` 中实际发生改动的字段（例如简洁模式跨天拖拽只提交新的 `startAt`/`endAt`），保留原事件的小时数、参会人、会议链接。
4. **冲突检测与离线重试**：
   - 若断网或遇到 429/5xx，条目留在 Outbox 等待指数退避重试；
   - 若远端返回 `412 Precondition Failed` / ETag 不匹配，事件标记为 `syncState = 'conflict'` 并保留远端快照，交由用户一键二选一（保留本地 / 采用云端）。

---

## 4. 双模式视图与显示范围规范

- **显示范围**：
  - `two-months`（默认）：本月 + 下月双月视图，消除月底盲区
  - `month`：当月聚焦视图
  - `rolling-days`：最近 X 天（支持 3 / 7 / 14 / 30 天自由调节）
  - `year`：全年 12 个月迷你鸟瞰热力图，一键钻取任意月份
- **两种颗粒度模式**：
  - **简洁模式（Compact · 按天颗粒度）**：隐藏具体起止时间，仅展示彩色指示条 + 精简短标题（优先 `displayAlias`）；跨天拖拽自动保留原小时数。
  - **详细模式（Detailed · 按小时颗粒度）**：纵向 24 小时时间轴（可聚焦工作时段），精确呈现时间块、冲突与空档，支持按小时创建/调整日程，并可一键双击日期从简洁态钻取当日小时轴。

---

## 5. 如何接入新厂商（生态扩展指南）

在 `packages/adapters/src/` 中新建文件并实现 `CalendarProvider` 接口，最后在 `createDefaultRegistry()` 注册即可自动获得：
- 账户绑定与日历本筛选 UI；
- 简洁/详细双模式渲染与跨天拖拽；
- 离线队列、局部 PATCH 回写与冲突保护；
- 任意 AI 快速录入的目标日历路由。
