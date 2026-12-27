---
name: verify-delivery
description: GeoPro 工程门禁、持久化开发数据回读、正常入口与双语走查、获准发布取证。
---

# 交付验证

按目标验收条目和上次回执确定缺口。先记基线版本、实际与期望、能推翻判断的反例。已有实现直接补验。
前后保持角色、品牌、入口、版本、轨道和时间窗可比。无基线不推断改善，复发问题优先补回归。

## 工程门禁

在[根约定](../../../AGENTS.md#验证与交付)基础上叠加下表命中项。纯文档、脚本或设计只做适用检查，代码或配置仍执行基础三项。
脚本以 [package.json](../../../package.json) 为准。

| 触发 | 必查 |
| --- | --- |
| 产品文档、链接、追溯、公式 | `python docs/tools/validate_docs.py` |
| 页面、路由、模块目录、重要 Dialog / Sheet / API | 同步[功能地图](../../../docs/feature-map/README.md)对应行，`pnpm check:feature-map` |
| 文案、参数、校验、Metadata、SSR、多语言缓存 | `pnpm check:i18n` 和下述双语实走 |
| Schema / migration | [数据库变更](../database-change/SKILL.md)的双方言产物、审核与验证 |
| DAO / 缓存 | [数据平台](../../../docs/references/data-platform.md)对应的双方言 SQL、索引、事务、失效及回源 |
| 业务模块变更、会话、授权、读写或可比性 | 下述真实回读及模块 Verification，按受影响动作补正常入口验证 |
| Issue 循环与派发提示词 | `python3 scripts/test-run-issue-loop.py`，再 `python3 scripts/run-issue-loop.py --dry-run --skip-preflight` |
| 已采用 OpenSpec | `openspec validate --specs`，按所选工作流关联变更与证据，归档前复核 |

## 环境与真实数据

1. 核对根约定的私有清单、实际账号、品牌、记录与[服务配置](../../../docs/references/data-platform.md#development-services)。`pnpm env:check` 通过后复用开发实例，未启动才 `pnpm dev`。仅需模型实测且核准通道与费用才加 `--probe-ai`。
2. `pnpm test:live` 检查负责人、只读拒绝导出、组外拒绝读取。回读品牌、协议、回答、优化任务、Brief、快照及正式观察。只退出本轮会话。单文件定位可用 `pnpm exec node --test tests/live/workspace-readback.test.mjs`。
3. 从正常入口操作、刷新并回读版本与范围，检查相邻失败、重试或撤销后的数据、费用和权限。写前确认角色、目标及动作授权。空列表只证空态。历史夹具只供追溯。开发邮件依[认证约定](../../../src/lib/auth/AGENTS.md)。

## 按功能补验

- 双语用登记账号按[兼容矩阵](../../../docs/08-验收场景与样例.md#i18n-checks)查 SSR、切换和恢复。界面改动对照[设计图](../product-design/SKILL.md#从方案到设计图)，视觉改版加[视觉验收](../../../docs/08-验收场景与样例.md#ui-visual-checks)。两语言各测 375、768、1440 像素下层级、主操作、状态、长文本、键盘焦点，记实际组合，修正后复走。
- 采样、发布、复测按[指标合同](../../../docs/07-指标与证据合同.md)核对同一记录链、冻结分母和缺失原因。实付、外部发布、清除与恢复限相应授权目标。按[运行手册](../../../docs/operations/m0-runbook.md)及[里程碑](../../../docs/05-里程碑与验收计划.md)核实发布证据和通道资格。

分列工程、真实功能、公开核验、正式复测和效果。记录脱敏定位、角色、实际范围和条数。失败留最短复现、偏差与复验条件。
缺真实数据、授权、环境或观察窗口时标明未覆盖项和下次取证条件。仅工单交付追加[回执](../issue-delivery/SKILL.md#开发回执)。
