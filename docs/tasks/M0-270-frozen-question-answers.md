# #270 从逐题指标打开冻结题回答

2026-12-07。 [Issue #270](https://github.com/Godyu97/geo-pro/issues/270) · [S-M0-06](../specs/M0.md#s-m0-06) · [S-M0-07](../specs/M0.md#s-m0-07)

在监测概览的逐题表选择已观测的冻结题集版本，进入该题的回答清单。链接携带品牌、冻结题集版本 ID、题 ID，以及轨道、通道版本、目标地区、请求联网和时间范围。清单按保存的身份精确匹配，支持应用列表筛选、打开原文、按回答定位返回以及刷新。旧记录缺少可核对的题身份时，逐题表提示在当前范围浏览清单。同文记录各按实际身份匹配。

概览沿用已批量读取的品牌题集与运行槽位关系验证题身份。缓存规则升级至 `s-m0-07-v6`。逐题指标和清单分别沿用现有的指标合格条件和可读范围。只读成员可查看清单摘要，原文按证据服务权限控制。

## 开发环境实测

持久 `member` 从品牌 `674a4755` 的官方 API 概览逐题行用键盘打开冻结第 1 版 `b9a70394` 的题 `537d0121`。清单与开发 PostgreSQL 回读一致，仅有 `a9bc8b10`、`9d754607` 两条存量回答。打开原文并核对内容后返回到同一题、版本与回答定位，刷新仍为原集合。

同一链接下，持久 `readonly` 看到同两条摘要，页面无原文入口，直达详情显示拒绝且原文 API 返回 404。持久 `outsider` 打开清单返回 404。中英文界面保留相同题目原文和集合，375、768、1440 像素视口均无页面横向溢出。脱敏截图保留在本机 `tmp/dev/issue-270-*.png`。

## 检查

| 检查 | 实际结果 |
| --- | --- |
| `pnpm env:check` | 15 项通过，开发 PostgreSQL、Redis 和私有对象存储可用 |
| `node --conditions=react-server --test tests/evidence/answer-list.test.mjs tests/evidence/overview.test.mjs` | 27 项通过。SQLite3 和 PostgreSQL 隔离库均验证同簇异题、同 ID 同文异版本、另一轨道、窗口外记录、缺身份旧记录和缓存回读 |
| `pnpm test:evidence` | 57 项通过，含原文权限与 Redis/memory 缓存回归 |
| `pnpm exec playwright test tests/e2e/evidence-per-question.spec.ts` | 隔离 PostgreSQL 中 1 项通过，覆盖中英文、按实际版本下钻、原文往返与刷新、筛选提交、部分题参数拒绝和消费者轨道隔离 |
| `pnpm check:i18n`、`pnpm test:i18n` | 4,689 个消息键及参数一致，7 项通过 |
| `pnpm lint`、`pnpm typecheck`、`pnpm build`、`python docs/tools/validate_docs.py` | 通过 |

业务验收使用存量回答，新增采样与费用均为零。正式阶段验收继续按二期计划跟踪。
