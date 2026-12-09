# 团队协作功能与授权实现

[模块约定](AGENTS.md) · [代码索引](../../../docs/architecture/code-index.md)

## 用户路径

普通用户管理获准的品牌和团队职责。负责人可给成员分配品牌动作、转交职责或撤销授权。管理员通过独立的跨组入口管理获准对象，留下实际操作者的审计。

## 实现链

| 功能 | 入口与关键实现 | 读取、写入和返回 |
| --- | --- | --- |
| 读取或变更业务对象 | [brand-scope.ts](brand-scope.ts) → [dao.ts](dao.ts) | `authorizeBrandActor` 以会话操作者、品牌和动作返回原归属。读取能力视入口选择 `authorizeBrandViewer` |
| 工作台品牌选择 | `workspaceBrand`、`workspaceBrandViewer` | 带品牌参数时核对该品牌。缺省时先找可访问的自有品牌，再找其他获准项目 |
| 团队发放、邀请和重发 | `/api/settings/team/*`、`/api/team/invitations/*` → [api.ts](api.ts) → [commands.ts](commands.ts) | 写入团队关系或邀请状态，已过期邀请保留可追溯身份 |
| 转交职责与撤销 | `promoteBrandMember`、`revokeBrandGrant` | 在服务器状态更新后重新读取授权，实际操作人与原数据归属分开记录 |
| 管理员和委托 | [platform-role.ts](platform-role.ts) → [管理端 DAO](../admin/dao.ts)，委托动作从品牌 scope 读取 | 管理路径核验平台角色并写审计。委托依当前授予的动作集合限定业务访问 |

### 排查顺序

- 看到同组品牌但只能读取时，查该品牌有效 grant、动作、期限和状态，随后定位究竟是详情还是下载权限。
- 切换品牌后出现原品牌数据时，沿页面参数、实际服务端作用域和 DAO 的归属过滤逐层定位。
- 审批拒绝时核对作者、提交人和独立审批职责。对跨组管理员另查平台入口和审计记录。

运行 `pnpm test:live`，用登记的只读及组外账号对同一品牌回读正向和拒绝结果。
