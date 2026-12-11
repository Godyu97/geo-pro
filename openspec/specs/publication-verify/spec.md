# publication-verify Specification

## Purpose
让有相应权限的内容成员回填自行发布的 URL，区分草稿、访问受限、公开核验及人工核验，保留首次生效点、证据等级和以后每次核验的历史。

## Requirements

### Requirement: 已核验公开页的原生引用与历史替代

系统 SHALL 从当前发布取得规范化 URL 和首次生效时刻，按同品牌匹配已保存原生引用并对回答去重。窗口结束于实际核验的同目标替代版本生效时刻。页面区分样本缺失、不完整和无匹配，原文按证据权限获取。核验记录保留批准主张和历史版本。

#### Scenario: 参数归一和替代窗口
- **WHEN** 原生引用重复出现且仅跟踪参数、锚点不同，另有业务参数不同的 URL，且替代版已生效
- **THEN** 同答同目标计一次，业务参数不同不匹配，替代生效边界的样本归新版，不能据此断定引擎读过该稿件

### Requirement: Draft and restricted pages never set effective_at

Backfilling a draft-box or login-wall page MUST record `draft_only` or `access_limited` without writing `effective_at`, and MUST NOT count as public verification success.

#### Scenario: Draft URL backfill

- **WHEN** an authorized user submits a publication whose page is verified to be a draft
- **THEN** the publication status is `draft_only`, `effective_at` remains null, and claimed publish time is stored separately

### Requirement: Public match sets first effective_at

A publicly reachable page whose body matches approved claims MUST become `verified_public`, bind the approval fingerprint, and set `effective_at` to the first successful check time. Later rechecks MUST append history without rewriting the original `effective_at`.

#### Scenario: Public page matches claims

- **WHEN** a publicly readable page contains every approved claim and the publication has no prior effective time
- **THEN** the system records `verified_public`, sets `effective_at` to the check timestamp, and keeps `claimed_published_at` unchanged

### Requirement: Manual evidence yields verified_manual

Restricted pages with complete manual evidence (screenshot reference, page marker, observed time, body excerpt) that match claims MUST record `verified_manual` with evidence grade `manual`, distinct from anonymous public success.

#### Scenario: Complete manual evidence on restricted page

- **WHEN** the owner submits complete manual evidence whose excerpt matches approved claims
- **THEN** the publication becomes `verified_manual` with evidence grade `manual`, and may set `effective_at` only if it was previously null

### Requirement: 发布核验的受控只读抓取

实际公开核验 SHALL 只抓取该发布记录已保存的 URL。抓取未开启、地址被阻断、超时或正文超限时 MUST 记录 pending_check，不得写入 effective_at，也不得把已核验通过的记录降级为未验证。HTTP 200 本身 MUST NOT 成为 verified_public。草稿、登录墙、撤下和主张不一致仍分别记为 draft_only、access_limited、removed 和 mismatch。

#### Scenario: 关闭时不访问网络

- **GIVEN** 发布记录没有有效生效时间，且公开抓取未开启
- **WHEN** 获准用户发起公开核验
- **THEN** 结果为 pending_check，effective_at 仍为空，且不发出网络请求

#### Scenario: 公开匹配只写入一次生效时间

- **GIVEN** 抓取结果是公开页且正文包含全部已批准主张
- **WHEN** 首次核验成功后再次核验
- **THEN** 状态为 verified_public，effective_at 保持首次核验时间
