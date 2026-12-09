# 账号功能与认证实现

[模块约定](AGENTS.md) · [代码索引](../../../docs/architecture/code-index.md)

## 用户路径

登录用户进入工作台，已有草稿和获准的返回位置可继续操作。账号设置保存显示称呼。账户访问页处理邮箱验证和找回密码，状态和失败提示按请求语言展示。

## 实现链

| 功能 | 入口与关键实现 | 读取、写入和返回 |
| --- | --- | --- |
| 登录、退出与会话 | `/api/auth/[...all]` → [server.ts](server.ts) → 官方 Better Auth Handler | Drizzle Adapter 处理凭据与会话，Next.js 请求从 [session.ts](session.ts) 取当前会话 |
| 首次注册 | [server.ts](server.ts) 的用户创建 hook → [platform-role.ts](../../features/team-access/platform-role.ts) | 建立默认平台角色和个人 group。登录身份与各业务动作的授权分别取值 |
| 受保护页面与回跳 | `getSessionState`、`requireSession` → [return-to.ts](return-to.ts) | 区分匿名、未配置、不可用和已认证状态，保留通过白名单核验的位置 |
| 邮箱操作 | `/api/account-email` → [api.ts](../../features/account/email/api.ts) → [service.ts](../../features/account/email/service.ts) | 来源与输入检查先于邮件动作。实际开发邮件可走脱敏接受分支，密码和验证令牌由账户服务管理 |
| 资料更新 | [server.ts](server.ts) 的 before hook → [profile-update.ts](../../features/account/profile-update.ts) | 资料变更与团队显示依已登录账户处理，响应只出用例允许的信息 |

### 排查顺序

- 登录成功但页面跳回登录时，先比较入口 Origin、实际 Cookie 和服务端会话状态，然后核对访问目标的品牌权限。
- 替换账号后，用新的服务端请求核对身份。返回位置和上次表单提交分别检查。
- 查邮箱受理时先确认部署配置，再跟到收到的状态。实际会话、恢复期限和账号资格由相应用例继续判断。

用登记的现有账号运行 `pnpm test:live`，检查正常会话与组外访问。其他动作的回读条件见 [模块 Verification](AGENTS.md#verification)。
