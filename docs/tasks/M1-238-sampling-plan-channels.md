# Issue #238 新建采样计划时按名称选择可用通道

2026-12-01。 [Issue #238](https://github.com/Godyu97/geo-pro/issues/238) · [S-M1-01](../specs/M1.md#s-m1-01)

在基线 `3d6b1214` 用持久开发 `member` 从品牌监测概览进入采样计划。新建表单只有空白通道输入框，同品牌运行确认页的「官方 Responses 开发通道」显示可用于正式运行。

新建表单复用运行确认的能力台账，按「官方 API」和「消费者人工」分组显示通过资格检查的通道名称。提交时先验证品牌写权限，再批量读取所选通道的最新能力，按同一口径检查可用性并保存通道 ID 和对应轨道。列表回读通道名称和已保存的轨道，旧通道缺少台账名称时回退显示其 ID。已有显式槽位调用沿用原合同。

## 开发环境实测

- 持久 `member` 从 `/dashboard/monitoring/overview?brandId=…` 的采样计划链接进入品牌 `674a4755`，按名称选择「官方 Responses 开发通道」`c199cd39`，保存草稿 `9acf7043` v1。刷新计划页和读取计划接口后均核对同一品牌、通道与官方轨道。槽位 `e1ba8ae8` 时段为 `2026-12-02T03:58:38.238Z`，`manual=false`。
- Chrome 在 `zh-CN` 和 `en` 检查 375、768、1440 像素视口。键盘可选通道，切换界面语言保留选项、时段和品牌，刷新后维持英语偏好。代表性截图保存在本机 `tmp/dev/evidence-238/`。
- 持久 `readonly` 能回读同一草稿且没有新建表单。持久 `outsider` 打开同一深链接时无品牌内容，计划读取接口返回 404。
- 保存动作结束于草稿。开发库在该草稿保存时间及之后新增监测运行 0 次、尝试 0 次，供应商费用为 0。消费者人工轨道在隔离浏览器验证选取和回读；真实采样与自然观察窗口由各自验收继续跟踪。

## 工程检查

| 检查 | 结果 |
| --- | --- |
| `pnpm env:check` | 开发 PostgreSQL、Redis、私有 S3 等 15 项通过。 |
| `pnpm lint`、`pnpm typecheck`、`pnpm build` | 通过，lint 有 9 条既有告警。 |
| `pnpm check:i18n`、`pnpm test:i18n` | 4295 个消息键及参数一致，7 项通过。 |
| 采样计划和质量提醒隔离测试、`pnpm test:capabilities`、`pnpm test:monitoring` | SQLite3/PostgreSQL 分别在相关套件中覆盖，三组共 18、3、43 项通过。 |
| `pnpm verify:capabilities` | SQLite3/PostgreSQL 的 HTTP 与双语 Chrome 各通过。 |
| `pnpm test:e2e`（人工题单、运行确认、质量提醒） | 隔离 PostgreSQL 的 Chrome 4 项通过。 |
| `pnpm check:feature-map`、`python3 docs/tools/validate_docs.py`、`git diff --check` | 通过。 |
