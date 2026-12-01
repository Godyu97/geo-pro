# Issue #218 账户设置的组内品牌额度

2026-12-01。[Issue #218](https://github.com/Godyu97/geo-pro/issues/218) · [监测运行与预算](../specs/M0.md#s-m0-05) · [团队品牌权限](../specs/M1.md#s-m1-08)

## 交付

- 账户设置的 `#pilot-quotas` 使用当前会话调用 `workspaceBrand`。有 `brandId` 时复用 `authorizeBrandActor` 校验品牌读取权限，省略时选工作区默认活跃品牌。非法、重复和无权参数显示通用不可用提示。
- 面板按选中品牌读取并显示采样、生成额度和品牌名称。与用量明细往返时保留同一 `brandId`。采样、生成、费用及维护写权限沿用现行合同。

## 验收

| 场景 | 实测结果 |
| --- | --- |
| 基线断点 | 持久 `read_only` 账号没有自建品牌。设置页在无参数和显式选中授权品牌时均提示无活跃品牌，且明细链接缺少 `brandId`。同一会话可直接打开已授权品牌的用量明细。 |
| 开发环境正常入口 | 复用 `tmp/dev/accounts.json`。无自建品牌的 `read_only` 默认读到 `16234aa9`，采样与生成各剩 10 次。通过明细切换至 `674a4755` 并返回设置，回读采样剩 14 次（预留 0、结算 6）和生成剩 18 次（预留 0、结算 2）。同品牌明细采样数字一致。持久 `member` 显式打开 `674a4755` 后也可进入同品牌明细。Chrome 核验双语、375/768/1440px、键盘跳转、语言切换和刷新回读。 |
| 开发环境权限 | `outsider` 指定组外品牌、未知、非法或重复 ID 时，额度面板仅显示不可用提示。直达组外用量明细渲染找不到页面，流式 HTTP 响应为 200，未显示该品牌或额度。 |
| 隔离回归 | `pnpm verify:quotas` 在 SQLite3 / PostgreSQL 通过，覆盖只读成员、组外隔离、撤权、提升负责人、禁止修改额度及双语展示。双库 `pnpm test:quotas` 3/3、`pnpm test:monitoring` 39/39，通过隔离 PostgreSQL 的 `pnpm test:e2e tests/e2e/settings-usage.spec.ts` 1/1。 |
| 数据访问 | 有品牌时固定 3 次读取，核权后并行读取单品牌额度和名称。现有 SQL 在开发 PostgreSQL 小表计划使用顺序扫描，SQLite 计划使用品牌、授权、版本及额度表的既有索引。 |
| 工程门禁 | `pnpm env:check` 15/15、`pnpm lint`（0 错误，9 条既有警告）、`pnpm typecheck`、`pnpm build`、`pnpm check:i18n`、`pnpm test:i18n` 7/7、`python docs/tools/validate_docs.py` 和 `git diff --check` 通过。 |

本轮只读核验，未触发采样、生成或付费调用。提升负责人使用隔离回归覆盖。
