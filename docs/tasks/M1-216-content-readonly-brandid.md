# Issue #216 补齐内容列表、Brief 与批次详情的只读权限门禁及 brandId 返回上下文

2026-12-01。[Issue #216](https://github.com/Godyu97/geo-pro/issues/216) · [品牌授权访问](M1-155-brand-access.md) · [brandId 上下文透传](M1-214-brandid-context-propagation.md)

## 交付

- **服务端只读状态派生与写校验**：
  - `src/features/content/commands.ts`：`listBriefs`、`readBriefDetail` 与 `readBatch` 统一通过 `authorizeBrandActor(..., "read")` 与品牌归属状态返回 `readOnly` 与 `readOnlyReason`（`"grant" | "archived" | null`）；`saveBriefDraft`、`confirmBrief`、`generateBatch`、`pauseBatch`、`resumeBatch`、`cancelBatch`、`retryFailed`、`exportPreflight`、`exportConfirm` 与 `draftContentFromBrief` 继续在服务端拒绝 `read_only` 写与下载操作（`NOT_FOUND`）。
- **页面只读视图与写表单/按钮门禁**：
  - `src/features/content/list-page.tsx`：区分 `read_only`（与归档只读）与读写角色，展示只读提示并隐藏 Mock 操作按钮、`新建 Brief` 表单、Cluster Plan 新建链接、批量导出预检/确认表单与复选框、以及`小批次生成`表单，保留 Brief 列表、Cluster Plan 与稿件版本只读列表。
  - `src/features/content/brief-page.tsx`：对 `read_only` 展示只读说明、`brief.status` 与只读详情字段（受众、目标缺口、适用边界、主页面、转化动作、模板类型、标题、绑定事实与竞品来源），隐藏缺口跳转按钮、确认 Brief、生成草稿（`FactDraftButton`）与保存草稿表单。
  - `src/features/content/batch-page.tsx`：对 `read_only` 展示只读说明、批次状态、单元列表与费用台账提示，隐藏暂停/继续/终止/重试控制表单与按钮。
- **返回内容列表 `brandId` 透传**：
  - `src/features/content/brief-page.tsx` 与 `src/features/content/batch-page.tsx` 的「返回内容列表」（含批次页空回退主按钮）链接均透传 `?brandId=${encodeURIComponent(brandId)}`。

## 开发环境验收

| 场景 | 实测结果 |
| --- | --- |
| `read_only` 只读查看与写入拒绝 | 使用 `./tmp/dev/accounts.json` 中的持久 `readonly` 账号（`dev-readonly@geopro.test`）登录本地开发库（`gpro`），在 `zh-CN` / `en` 与 `375px` / `1440px` 视口访问品牌 `GeoPro 智搜监测`（`674a4755-73c4-4784-94d6-1d2f129bbfcd`）的 `/dashboard/content?brandId=...`、Brief 详情 `cc1ae15c-72cb-4510-a4e8-a1dde0c4add3` 与批次详情 `94ee35c1-7ad8-41d6-b708-84295e4fd098`：三页均显示只读提示（`你有该品牌的只读权限。` / `You have read-only access to this brand.`）与对应内容/状态，页面内无写表单、复选框或控制按钮且无横向溢出；直接调用 `POST /api/content` 的 `save-brief-draft`、`confirm-brief`、`draft-from-facts`、`generate-batch` 与 `pause-batch` 均返回 `404`。 |
| 多品牌 `member` `brandId` 返回上下文 | 使用持久多品牌 `member` 账号（`dev-member@geopro.test`，默认品牌为 `16234aa9-4a5b-4c8e-9887-d1c9b5f854ae`，非默认协作品牌为 `674a4755-73c4-4784-94d6-1d2f129bbfcd`）打开非默认品牌 `/dashboard/content?brandId=674a4755-...`，确认写表单与按钮正常显示；分别进入 Brief 详情 `cc1ae15c-...`（可见「保存草稿」与「生成草稿」）与批次详情 `94ee35c1-...` 后点击「返回内容列表」，均返回 `/dashboard/content?brandId=674a4755-...` 并保留同一品牌上下文。 |
| 组外 `outsider` 隔离 | 使用持久 `outsider` 账号（`dev-outsider@geopro.test`）访问品牌 `674a4755-...` 内容列表、Brief `cc1ae15c-...` 与批次 `94ee35c1-...` 页面及对应接口均返回拒绝/404，不泄露品牌数据。 |

## 工程检查

| 检查 | 实际结果 |
| --- | --- |
| `pnpm lint`、`pnpm typecheck`、`pnpm build` | 通过（ESLint 0 错误、9 条既有 `tmp/` 与旧测试告警；TypeScript 无报错；Next.js 生产构建成功）。 |
| `pnpm test:content`、`node --conditions=react-server --test tests/continued-operations/issue-155-brand-access.test.mjs` | SQLite3 与 PostgreSQL 双库 `71` 项内容单测与 `3` 项品牌授权访问单测全部通过，零跳过。 |
| `pnpm test:e2e tests/e2e/content-brief.spec.ts tests/e2e/content-batch.spec.ts tests/e2e/content-batch-export.spec.ts` | `4` 项浏览器 E2E 回归全部通过。 |
| `pnpm check:i18n`、`pnpm check:feature-map`、`python3 docs/tools/validate_docs.py` | `4263` 条消息键、71/71 页面功能地图（468 路径）与文档包一致性检查全部通过。 |
