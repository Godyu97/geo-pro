# M0-272 按实际采样地区筛选回答

在工作台的 AI 回答列表填写「实际采样地区」，留空查看任意地区，填写两位地区码或 `unknown` 查看已记录的地区或未知状态。筛选与目标地区、轨道、通道版本、联网要求和时间窗口取交集，刷新和详情返回保留筛选。详情同时返回目标地区和实际地区。 [产品规格](../specs/M0.md#s-m0-06) · [概览与下钻](../specs/M0.md#s-m0-07) · [指标合同](../07-指标与证据合同.md) · [Issue #272](https://github.com/Godyu97/geo-pro/issues/272)

回答页面和 `GET /api/monitoring/answers` 使用同一服务。服务先校验品牌查看权限，并在已获准的范围中按 `answer_observation.observed_region` 批量查询匹配 ID。现有概览缓存提供基础范围及通道选项，各实际地区的匹配结果实时查询。计划槽位分母使用原概览范围。历史迁移已将未记录实际地区的回答归为 `unknown`。

## 验收记录

| 环境 | 入口、动作与实际结果 |
| --- | --- |
| 开发 PostgreSQL、Redis，持久成员账号 | 从登录页进入 `/dashboard/monitoring/answers`，选择官方 API 轨道及目标 CN。品牌摘要 `6263f894577c` 的 6 条原有回答均记录为实际未知。填写 `unknown`、提交并刷新，页面和数据库 ID 一致。详情接口回读目标 CN、实际未知，返回保留筛选和记录锚点。切换中文及清除筛选后的集合保持一致。填写 SG 并刷新，页面显示零匹配。 |
| 开发观察记录摘要 | `e5800487265d`、`6caef914d2d8`、`2958002280a0`、`12d513ad6a3a`、`310dee7d04aa`、`400acc8cbbd4` |
| SQLite3、PostgreSQL 隔离库 | 用固定时间构造 8 条回答。目标 CN 范围中实际 SG、未知各命中唯一记录，清除后返回 3 条。另品牌、另轨、另目标地区及窗口前后记录均被排除。双库迁移后的旧行命中未知。另一个通道用例验证筛至 1 条回答时，概览中的 P/V/E 仍为 7/6/5。 |
| memory、Redis 与 SQL 计划 | 两后端交替查询 SG、未知、CN、空结果和任意地区均返回各自集合。隔离样本的服务层热缓存读取含鉴权及版本校验为 2 条 SQL，选择实际地区后为 3 条。附加查询只返回 ID，两种数据库均使用 `answer_observation_owner_idx`，筛选读取耗时约 1–7 ms。 |
| Chrome、隔离 PostgreSQL | 双语验证目标 CN + 实际 SG、未知、清除返回 3 条、无匹配、刷新、详情返回和语言切换。验证键盘提交、375/768/1440 像素布局，以及回答接口拒绝重复和无效的实际地区参数。 |

## 检查

- 指定的 `answer-list.test.mjs` 与 `sampling-conditions.test.mjs` 通过 13 项，`pnpm test:evidence` 通过 61 项，`pnpm exec playwright test tests/e2e/evidence-scope.spec.ts` 通过 1 项。
- `pnpm env:check` 通过 15 项，`pnpm check:i18n` 核对 4,692 个消息键及参数，`pnpm test:i18n` 通过 7 项。
- `pnpm lint`、`pnpm typecheck`、`pnpm build`、`pnpm db:ddl:check` 和 `python docs/tools/validate_docs.py` 均通过。Lint 记录 11 条既有警告，零错误。

开发验收读取存量回答。新增采样和费用均为零。
