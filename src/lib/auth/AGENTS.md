# 认证、会话与账号邮件

`server.ts` 装配 Better Auth，创建及资料更新 hook 调用账号和团队领域。[按入口查实现](README.md#实现链)。
`options.ts` 供官方 Drizzle Schema 生成复用，生成不连运行库。注册幂等建立 user 和个人 group，管理员只经受控提升。

## 会话与回跳

- `session.ts` 的 `getSessionState` 只在同请求复用。区分 authenticated、anonymous、not-configured、unavailable，故障可重试。
- 退出、换号、更新或恢复后用新请求重验身份并清掉前一账号界面。区分主动退出、过期和依赖故障，退出失败按实际会话重试。
- `return-to.ts` 只保留入口允许的路径和筛选，无效值回工作台，禁止重放凭据或待确认动作。敏感恢复另验领域要求的会话新鲜度。
- `origin.ts`、Better Auth 和 [Web 来源与 CORS](../../../docs/references/web-and-service-boundaries.md#auth-boundaries) 分别核验，保留受控回环条件。
  `BETTER_AUTH_URL`、`BETTER_AUTH_SECRET` 仅从私有环境读取，响应只给获准字段。

## 邮件副作用

外部合同归 `src/features/account/email/api.ts`，禁用框架默认发信与重设路径。
先验来源、输入及适用的会话与资源权限。反馈隐藏账号存在性，验证和重设链接响应私有、禁缓存、禁转发来源。

- 开发联调保持 `GEO_AUTH_MAIL_MOCK=true`。合法请求返回 `202 accepted`，跳过传输和邮件限流，只记脱敏元信息。缺真实网关不阻塞开发。
- 开发联调保持 `GEO_AUTH_EMAIL_VERIFIED_MOCK=true`，仅模拟已有或已登录账号的邮箱验证，不能创建账号、会话或品牌授权。
- 关闭对应开关走严格流程。限流返回 Retry-After，受理与送达分验。限时记录按约发放、单次消费、清除。密码重设复用官方能力并复查会话撤销。

## Verification

- 从深链接登录，查筛选、品牌和退出后拒绝。双语实走等待、失败、恢复和状态保留。代理或跨域改动核对预检和 Cookie 实际存取。
- 改共享表、hook 或来源联查注册登录、邮件找回、会话撤销、品牌恢复及跨域调用方。表变更验证两库 provider、生成与迁移。
- 用获准目标分别查邮件受理、回环接收或后续验证、过期与重放，再查新会话和品牌权限。严格重设与撤销须专门授权。
