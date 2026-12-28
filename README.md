# Deskalendar
<<<<<<< HEAD

> **开源 · Local-First · 跨端多生态聚合与双向回写桌面日历**

Deskalendar 是一款轻量化桌面与移动端日历工具：它悬浮贴附在系统桌面上层（不覆盖原有桌面与工作流），将杂乱的多平台日历降噪为清爽的视觉画布，同时支持**简洁（按天）/ 详细（按小时）**双模式编辑，并将你的修改**无损双向回写**到对应的线上日历。

## 核心特性

- **桌面贴附悬浮形态**：可自由调节大小、位置、透明度与锁定状态；Tauri 2 原生壳内置 Windows 桌面底层贴附（支持防 `Win+D` 最小化）。
- **四种时间范围视图**：默认 **本月 + 下月**，随时切换 **本月 / 最近 X 天 / 全年 12 个月热力图**。
- **双颗粒度模式**：
  - **简洁模式（按天）**：只看“今天要干什么”，极低视觉噪音；跨天拖拽改期自动保留原始小时数。
  - **详细模式（按小时）**：精准小时时间轴，掌控时间块、冲突与空档。
- **多生态聚合 & 无损双向回写**：
  - 内置 `Local`（纯离线底座）、`ICS`（节假日/课表订阅）、`Google Calendar`（双向读写 + `syncToken` 增量 + PATCH 无损更新）、`CalDAV`（Apple iCloud / Nextcloud / 私有云）适配器。
  - 标准 `CalendarProvider` 插件契约，轻松扩展 Outlook、飞书、钉钉等厂商。
- **零依赖极速录入 + 模型中立 AI（可选）**：
  - 无需任何 AI Key 即可通过手动表单或本地自然语言规则（如 `明天 15:00 看牙`）秒建日程；
  - 可选接入 **任意 OpenAI 兼容 API（DeepSeek / GPT / Kimi / Ollama 本地模型）或 Gemini 原生 API**，解析后先预览再确认写入。

## 快速开始

```bash
# 安装依赖
pnpm install

# 启动开发环境（Web / 桌面预览 + 移动端响应式）
pnpm dev

# 运行核心引擎与多厂商适配器单元测试
pnpm test

# 构建全部包
pnpm build
```

### 构建 Windows 原生桌面贴附版（需本机安装 Rust & MSVC Build Tools）

```bash
pnpm tauri:dev
pnpm tauri:build
```

详见架构与生态扩展文档：[docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)。
=======
连接你的所有日程！全生态，极轻量的日程专家，可连接Google calendar，飞书等各大厂商的日程管理服务进行本地汇总，实时更新并同步修改，持续更新中~
>>>>>>> 33498e1cc8d039a8368a5af630d4e4c8674db6c6
