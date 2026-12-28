# 贡献指南（如何为 Deskalendar 接入新日历厂商）

欢迎为 **Deskalendar** 贡献代码、主题或新的线上日历适配器（如 Microsoft Outlook、飞书、钉钉、企业微信、Notion Calendar、Todoist 等）！

## 3 步接入一个新日历厂商

1. **复制模板**：复制 `packages/adapters/src/template.ts` 为 `packages/adapters/src/<vendor>.ts`。
2. **实现 `CalendarProvider` 契约**：
   - 在 `capabilities` 中如实声明支持的能力（读 / 写 / 删除 / 增量同步 / PATCH）；
   - 在 `meta.configFields` 中声明鉴权字段，前端设置抽屉会自动渲染绑定表单，无需修改 UI；
   - 在 `patchEvent` 中优先调用厂商的 **PATCH 局部更新**，并将原厂特有数据透传存入 `providerMeta`，避免覆盖会议链接或参会人；
   - 若远端返回 ETag 冲突（如 HTTP 412），抛出 `@deskalendar/core` 的 `SyncConflictError`。
3. **注册插件**：在 `packages/adapters/src/registry.ts` 的 `createDefaultRegistry()` 中注册新适配器，并补充单元测试后提交 PR。

## 本地验证命令

```bash
pnpm typecheck
pnpm test
pnpm build
```
