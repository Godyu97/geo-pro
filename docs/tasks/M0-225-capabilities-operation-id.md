# Issue #225 修复通道能力台账登记表单在开发地址下的操作号生成

2026-12-01。[Issue #225](https://github.com/Godyu97/geo-pro/issues/225) · [通道能力台账](B09-channel-capabilities.md)

## 交付

- **非安全 HTTP 开发地址操作号替换**：将 `src/features/capabilities/editor.tsx` 中 `CapabilityEditor` 提交通道登记/核验表单时直接调用的 `crypto.randomUUID()` 替换为 `createOperationId()`（`src/lib/operation-id.ts`），沿用 UUIDv4 契约与既有 `capabilities.manage` 维护授权、版本乐观锁及幂等边界，未修改通道验证规则、未将未核验通道标记为 `verified`、未修改数据库结构。
- **非安全上下文回归校验**：在 `scripts/verify-capabilities.mjs` 中通过 `addInitScript` 禁用 `crypto.randomUUID`，覆盖 Chrome 在 `CapabilityEditor` 提交候选通道（`candidate`）并刷新回读。

## 开发环境验收

使用 `./tmp/dev/accounts.json` 中的持久账号在 `pnpm start` 生产构建（`http://fedora.local:3000`）与本地 PostgreSQL 开发库实测（`tmp/dev/issue-225-live.mjs`）：

| 场景 | 实测结果 |
| --- | --- |
| 局域网地址候选通道保存与回读 | Chrome 打开 `http://fedora.local:3000/dashboard/maintenance/capabilities` 时确认 `typeof crypto.randomUUID === "undefined"`；持久 `admin` 账号（`dev-admin@geopro.test`）填写并保存候选通道记录（`status: "candidate"`，`verifiedAt: null`，`publicVisible: 0`），`POST /api/maintenance/capabilities` 正常发出并返回 HTTP 200（`version: 1`，`operationId` 为有效 UUIDv4），刷新页面后回读同一候选通道与版本；既有已验证通道记录保持不变。 |
| 普通 `user` 越权拒绝 | 持久普通 `user`（`dev-owner@geopro.test`）访问 `/dashboard/maintenance/capabilities` 显示「当前会话无法维护通道能力。」且不渲染登记表单，直接调用 `POST /api/maintenance/capabilities` 返回 HTTP 403（`FORBIDDEN`）。临时候选验收记录已清理。 |

## 工程检查

| 检查 | 实际结果 |
| --- | --- |
| `pnpm lint`、`pnpm typecheck`、`pnpm build` | 通过（ESLint 0 错误、9 条既有 `tests/continued-operations/issue-161.test.mjs` 与 `tmp/` 告警；TypeScript 无报错；Next.js 生产构建成功）。 |
| `pnpm test:capabilities`、`pnpm verify:capabilities` | SQLite3 与 PostgreSQL 双库 DAO 3 项通过、集成与禁用 `crypto.randomUUID` 表单提交双库通过。 |
| `pnpm check:i18n`、`pnpm check:feature-map`、`python3 docs/tools/validate_docs.py` | 全部通过。 |

本轮未改动数据库结构，未触发外部采样或付费调用。
