# Issue #210 组内成员品牌授权查看与发布渠道画像

2026-11-30。[Issue #210](https://github.com/Godyu97/geo-pro/issues/210) · [多渠道变体与内容维护](../specs/M1.md#s-m1-05) · [团队品牌权限与职责分离](../specs/M1.md#s-m1-08)

## 交付

- **渠道画像品牌授权与事务加锁重验**：在 `src/features/channel-variants/contracts.ts` 新增 `FORBIDDEN: 403` 错误码，并将 `src/features/channel-variants/commands.ts` 中的 `listChannelProfiles` 与 `publishChannelProfile` 接入 `authorizeBrandActor`。发布新版本先检查写权限，再锁定品牌负责人行（`BrandDao.lockOwner`）并重验写权限（若发生并发负责人转移则锁定新负责人后再次重验）；写入 `channel_profile` 与 `channel_profile_version` 保持品牌原 `ownerId` 归属，已发布版本的字数上限保持不可变，既有导出字数阻断逻辑未改动。`read_only` 读取返回 `readOnly: true` 且发布返回 `FORBIDDEN`，`outsider`、撤权/到期或未激活组成员返回 `NOT_FOUND`。
- **页面品牌解析与只读界面隐藏**：将 `src/features/channel-variants/profiles-page.tsx` 的品牌上下文解析从 `BrandDao.active` 切换为 `workspaceBrand(..., "read")`，使组内 `member` 与 `read_only` 成员从 `/dashboard/content?brandId=...` 的「渠道画像」入口或默认工作台入口进入 `/dashboard/content/channel-profiles` 后均按获准品牌读取版本；`read_only` 隐藏发布表单和「填写画像」锚点并展示只读权限提示，`outsider` 指定未授权品牌显示无权提示且不泄露版本。同步补齐 `src/lib/i18n/messages/zh-CN.json` 与 `src/lib/i18n/messages/en.json` 的 `channelProfiles.readOnlyGrant` 与 `channelProfiles.FORBIDDEN` 文案，并更新 `scripts/serve-i18n-fixture.mjs` 对 `listChannelProfiles` 的夹具匹配签名。

## 开发环境验收

| 场景 | 实测结果 |
| --- | --- |
| `member` 入口、发布与刷新回读 | 使用 `./tmp/dev/accounts.json` 中持久 `member` 登录 `http://fedora.local:3000`，从 `/dashboard/content?brandId=674a4755-73c4-4784-94d6-1d2f129bbfcd` 点击「渠道画像」进入 `/dashboard/content/channel-profiles?brandId=674a4755-73c4-4784-94d6-1d2f129bbfcd`，发布 `issue210_1796046434400` v1（上限 `1200`，版本 ID `826dc8bf-b668-4e01-8f72-f62060521fc3`）与 v2（不限字数，版本 ID `ebee5b0b-9ca7-433e-a107-1f3e5ea3936f`），刷新后两个版本均完整展示且 v1 上限保持不变；PostgreSQL 回读 `channel_profile` 与 `channel_profile_version` 的 `owner_id` 均为品牌原负责人 `sDYB1n6v3WgZzROMny6utUNvO3E5drqV`。 |
| `owner` 共享回读 | 使用持久 `owner` 登录打开 `/dashboard/content/channel-profiles?brandId=674a4755-73c4-4784-94d6-1d2f129bbfcd`，回读到 `member` 发布的 `issue210_1796046434400` v1 与 v2。 |
| `read_only` 只读查看与发布拒绝 | 使用持久 `readonly` 从 `/dashboard/content?brandId=674a4755-73c4-4784-94d6-1d2f129bbfcd` 进入 `/dashboard/content/channel-profiles?brandId=...`（及不带 `brandId` 默认页），可见既有版本与只读权限提示，页面发布按钮数为 `0`；复用登录会话重放 `publishChannelProfileAction` Server Action POST 返回 `FORBIDDEN` 且数据库无新增版本。 |
| `outsider` 越权隔离与多语言布局 | 使用持久 `outsider` 访问 `/dashboard/content/channel-profiles?brandId=674a4755-73c4-4784-94d6-1d2f129bbfcd` 仅见无权告警、无发布按钮且不泄露目标品牌版本，重放 Server Action POST 返回 `NOT_FOUND`；访问不带 `brandId` 的默认页仅解析其本人品牌而未泄露品牌 A。`zh-CN` / `en` 在 `375px`、`768px`、`1440px` 视口下无横向溢出。 |

## 工程检查

| 检查 | 实际结果 |
| --- | --- |
| `pnpm env:check` | 15 项通过（开发 PostgreSQL、Redis、私有 S3 均正常）。 |
| `pnpm lint`、`pnpm typecheck`、`pnpm build` | 通过（ESLint 0 错误、9 条既有无关告警）。 |
| `node --conditions=react-server --test tests/content/channel-profiles.test.mjs` | 7 项通过（SQLite3 与 PostgreSQL 双库覆盖升级兼容、固定上限导出阻断、`member` 发布归属原负责人、`read_only` `FORBIDDEN`、`outsider` `NOT_FOUND`、锁内降级重验与撤权/到期/停用组员/归档拦截）。 |
| `pnpm test:content` | 69 项通过，零跳过。 |
| `pnpm test:e2e tests/e2e/channel-profiles.spec.ts` | 1 项通过（隔离 PostgreSQL 与本机 Chrome，覆盖双语发布、只读归档视图、越权隔离与读取失败恢复）。 |
| `pnpm check:i18n`、`pnpm test:i18n`、`pnpm check:feature-map`、`python3 docs/tools/validate_docs.py` | 4247 键匹配、7 项语言单测、71/71 页面功能地图与文档一致性检查全部通过。 |

## 说明

本轮未改动数据库表结构或全量 DDL；不勾选 `T-M1-05` 或 `T-M1-08`，后续多渠道变体审批及全链路闭环继续由 `#178`、`#179` 与 `#190` 跟踪。
