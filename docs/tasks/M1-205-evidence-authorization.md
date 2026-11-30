# Issue #205 回答入证、判定修订与 AI 判定草案品牌授权

2026-11-30。[Issue #205](https://github.com/Godyu97/geo-pro/issues/205) · [回答证据与判定](../specs/M0.md#s-m0-06) · [团队品牌权限](../specs/M1.md#s-m1-08)

## 交付

- **证据写入与原归属缓存失效**：`src/features/evidence/commands.ts` 新增 `authorizeEvidenceWrite`，将 `ingestAdoptedObservation`、`submitManualEvidence`、`completeManualEvidence`、`appendReferenceLink`、`appendAnalysisRevision` 与 `reviseAnalysis` 接入品牌写授权，写入与幂等操作键记录按操作人隔离而观察归属保持品牌原 `ownerId`；写入后调用 `releaseOverview` 按 `observation.ownerId` 失效概览缓存。`read_only` 返回 `403 FORBIDDEN`（含文案更新 `src/lib/i18n/messages/zh-CN.json`、`src/lib/i18n/messages/en.json`），`outsider` 与跨品牌/撤权账号返回 `404 NOT_FOUND`，冻结品牌对获准成员返回 `409 NOT_ENTITLED`。`readManualEvidenceContext` 收紧为 `write` 权限。
- **AI 判定草案与详情/列表权限边界**：`src/features/evidence/analysis-drafts.ts`（`generate`、`dismiss`、`apply`）通过 `observationIdentity` 与 `authorizeEvidenceWrite` 校验品牌写权限并按原 `ownerId` 保存草案与释放概览缓存；`src/features/evidence/api.ts` 放行合法同源/无 Origin 的 `GET /api/monitoring/answers/[observationId]` 读取；`src/features/evidence/answers-page.tsx` 与 `src/features/evidence/detail-page.tsx` 对 `read_only` 隐藏人工存证、mock 入证、详情链接、参考链接、AI 判定草案及修订表单，`readObservation` 与 `readObservationBySlot` 继续阻止 `read_only` 读取原文详情；`src/features/functional-mock/apply-evidence.ts` 同步接入 `authorizeBrandActor`。

## 验证

| 场景 | 实测结果 |
| --- | --- |
| 开发环境 Chrome 与 HTTP | 使用 `./tmp/dev/accounts.json` 在本地开发库与服务（`http://fedora.local:3000`）实测：`member` 打开品牌 `674a4755-73c4-4784-94d6-1d2f129bbfcd` 的 `/dashboard/monitoring/runs/7f74ee06-fa2f-4ae8-8b1c-dbe1b3980f43` 看到已入证证据链接（幂等调用 `ingest-adopted` 返回 HTTP `200 replayed: true`），打开 `/dashboard/monitoring/answers?brandId=674a4755-...` 与 `/dashboard/monitoring/evidence/26e0063d-8221-450e-8a04-cf41fa8e21ef` 回读原文与 `GET`（`200`），提交一条分析修订（版本 `1` → `2`，`reviewerId` 为 `member`）并刷新回读，生成并放弃一条 AI 判定草案后原文文本与指纹保持不变；切换 `en` 与 `375px` 视口无横向溢出。 |
| 开发环境权限边界 | `read_only` 访问 `/dashboard/monitoring/runs/7f74ee06...` 仅见 `已入证` 状态，访问 `/dashboard/monitoring/answers?brandId=674a4755-...` 隐藏人工存证表单与详情链接，访问 `/dashboard/monitoring/evidence/26e0063d...` 渲染未找到页且不展示原文，`GET /api/monitoring/answers/26e0063d...` 返回 `404`，写接口 `ingest-adopted`、`submit-manual`、`append-reference`、`revise-analysis` 与 `analysis-drafts`（`generate`）全部返回 HTTP `403 FORBIDDEN`。`outsider` 访问 `/dashboard/monitoring/answers?brandId=...` 提示无权且不泄露品牌名称，详情页不展示原文，上述全部读写接口返回 `404 NOT_FOUND`。 |
| 双库隔离回归 | `pnpm test:evidence`（50/50，含新增 `tests/evidence/brand-authorization.test.mjs` 覆盖 SQLite3 与 PostgreSQL 的 `member`、`read_only`、`outsider`、冻结品牌、AI 判定草案与撤权后立即失权及缓存失效）通过。 |
| 隔离浏览器 E2E | `tests/e2e/evidence-scope.spec.ts`、`tests/e2e/manual-evidence.spec.ts`、`tests/e2e/reference-links.spec.ts`、`tests/e2e/citation-ownership.spec.ts` 与 `tests/e2e/brand-member-access.spec.ts` 通过（5/5）；`tests/e2e/answer-list-filter.spec.ts` 因 `#150` 引入的 `ManualEvidenceForm` `<option>` 文本与全局 `getByText` 冲突而既有失败（与本单无关）。 |
| 静态与工程门禁 | `pnpm env:check`（15/15）、`pnpm lint`（0 错误、8 条既有无关告警）、`pnpm typecheck`、`pnpm check:i18n`（4241 键）、`pnpm test:i18n`（7/7）、`pnpm check:feature-map`（71/71 页、465 路径）、`pnpm build` 与 `python3 docs/tools/validate_docs.py` 通过。 |

## 未验证与说明

本轮未改动数据库表结构或全量 DDL；开发库 3 个运行槽位在 `#190` 走查时已入证，本次通过幂等 `ingest-adopted` 核对授权与回放并新追加了 `26e0063d` 的人工分析修订与 AI 草案生成/放弃验证，未额外发起付费官方采样（累计运行/尝试费用保持 `2` 次运行 / `6` 次尝试 / `6` 分）。
