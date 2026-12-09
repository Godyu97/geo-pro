# 品牌功能与生命周期实现

[模块约定](AGENTS.md) · [代码索引](../../../docs/architecture/code-index.md) · [开发环境联调](../../../docs/tasks/brand-monitoring-next.md#dev-live-data)

## 用户路径

用户从工作台建档、暂存草稿、打开品牌详情或查看旧版本。获准角色维护事实和题集并进入监测。负责人通过独立页面预览删除影响、确认冻结或在期限内恢复。

## 实现链

| 功能 | 入口与关键实现 | 读取、写入和返回 |
| --- | --- | --- |
| 新建与草稿 | `/dashboard/brands/new` → [pages.tsx](pages.tsx)、[service.ts](service.ts) → [commands.ts](commands.ts) | 从会话对应的归属读取草稿，保存步骤并核对预期版本 |
| 品牌和历史版本 | `GET /api/brands` → [api.ts](api.ts) 的 `readBrandResponse` → [dao.ts](dao.ts) | 先验开发或正式入口，再查实际品牌权限及 requested version |
| 保存与修订 | `executeBrandCommand` | 将操作 ID、预期版本、版本记录和草稿变化按事务处理 |
| 品牌冻结与恢复 | `readDeletionPreview`、`readDeletionRecovery` 和 `brandRecoveryError` | 用已有品牌状态、恢复期限和新鲜会话验权，普通读取按冻结状态判断 |
| 事实、题集和清除 | [事实服务](../brand-facts/service.ts)、[题集服务](../prompts/service.ts)、[purge.ts](purge.ts) | 下游独立留版本，引导进入已有题集。到期清除依凭证和剩余步骤续跑 |

### 排查顺序

- 接口拒绝品牌时，区分入口未开放、认证失败、品牌范围和被指定的实体版本。
- 旧草稿无法继续时，检查原步骤、归属和预期修订，回读结果中出现的实际冲突。
- 冻结或清除后先查真正的生命周期状态，再检查详情、事实和旧文件的可见范围。

运行 `pnpm test:live` 回读私有交接注明的真实品牌。写入、恢复和清除另按实际获准范围验收。
