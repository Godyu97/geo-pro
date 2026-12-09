# #280 从已核验发布记录预填基线和 D+7 复测日期

2026-12-09。范围为 [T-M1-06](M1.md#t-m1-06) 的报告入口体验改进（复用 [T-M0-11](M0.md#t-m0-11) / [T-M0-12](M0.md#t-m0-12)）。[Issue #280](https://github.com/Godyu97/geo-pro/issues/280)

- 在 `/dashboard/reports` 的同口径对比表单中，按当前品牌统计时区与已核验发布的 `effectiveAt` 计算 14 天基线 `[D0-14, D0)` 与 D+7 后窗 `[D0+1, D0+8)`，提供「采用 14 天基线和 D+7 窗口」按钮及后窗截至提示与 `#todos-heading` 待办锚点。
- 下拉选项按 `人工核验` / `公开核验`（`Manually verified` / `Publicly verified`）区分核验等级；无生效点发布不预填并保留已有自定义输入，重选其他已核验发布或点击按钮重算才替换日期，提交继续沿用 #258 窗口与生效点校验。

## 验收证据

- 单元测试与报告集成（`node --conditions=react-server --test tests/reports/report-retest.test.mjs tests/reports/brand-authorization.test.mjs` 13/13，`pnpm test:reports` 49/49）在隔离 SQLite3 与 PostgreSQL 通过：验证 `Asia/Shanghai` 下 `2026-11-16T16:15:00Z` 得基线 `[2026-11-03, 2026-11-17)`、后窗 `[2026-11-18, 2026-11-25)`，`America/Los_Angeles` 得 `[2026-11-02, 2026-11-16)` 与 `[2026-11-17, 2026-11-24)`，无 `effectiveAt` 或非核验状态返回 `null`。
- 隔离浏览器回归（`pnpm exec playwright test tests/e2e/report-snapshot.spec.ts` 4/4）在隔离 PostgreSQL + Chrome 通过：在中英文及 375/768/1440 像素视口下以固定时钟验证首次打开空白、键盘填入建议日期、跳转 `#todos-heading`、自定义改填在切换未核验发布时保留、切换另一已核验发布或点击重算恢复建议日期、刷新复位、`AFTER_WINDOW_BEFORE_EFFECTIVE` 提交校验，且建议操作期间 `monitoring_run` / `answer_observation` / `report_retest` / `report_todo` 写入增量为 0。
- 开发环境实测：以持久 `member` 账号在 `http://fedora.local:3000` 从人工核验发布 `a3430050`（`2026-12-01T18:10:33.999Z`）进入品牌 `674a4755` 的报告页，点击「采用 14 天基线和 D+7 窗口」回读 `2026-11-18`、`2026-12-02`、`2026-12-03`、`2026-12-10`（`Asia/Shanghai`）及 `#todos-heading` 链接，核对切换至无生效点发布 `0a5759b8` 保留自定义日期、切换至已核验发布 `56b3e6bf` 与按钮重算恢复、刷新归空，期间 POST 写入请求为 0。
- `pnpm env:check`（15/15）、`pnpm check:i18n`（4,799 键匹配）、`pnpm test:i18n`（7/7）、`pnpm lint`（0 错误，11 条既有告警）、`pnpm typecheck`、`pnpm build`、`pnpm check:feature-map`（74/74）均通过。
