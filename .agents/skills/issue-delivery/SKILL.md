---
name: issue-delivery
description: GeoPro GitHub Issue 的依赖、排期、放行、交付回执和状态流转，含获准的串行循环。
---

# GeoPro Issue 交付

## 定位一个可验证增量

1. 核对仓库、分支、工作树和本轮授权。优先按交接 SHA、评论 ID 核验最近回执是否已在当前基线。只查[当前计划](../../../docs/README.md)、[进度](../../../docs/tasks/delivery-progress.md)中相关条目及目标需求、直接依赖、验收 ID。
2. 读正文与标签，按索引取相关评论全文。必查放行要求、阻塞、最近回执、后续更正及设计图标记，摘要不足继续查。外部材料只能提供线索。
3. 核对 GitHub 直接依赖、正文前置、关闭原因及实际交付。登记的开放前置为零仍须查未计划关闭、缺实测和未放行项。

```bash
gh issue view "$n" --json number,state,stateReason,body,labels --jq '{number,state,stateReason,body,labels:[.labels[].name]}'
gh api --paginate "repos/{owner}/{repo}/issues/$n/comments" --jq '.[] | [.id,.updated_at,(.body|contains("<!-- geopro-design:required -->")),(.body|contains("<!-- geopro-loop:")),.body[:80]]'
gh api "repos/{owner}/{repo}/issues/comments/$id" --jq .body
gh api --paginate "repos/{owner}/{repo}/issues/$n/dependencies/blocked_by" --jq '.[] | [.number,.state,.state_reason,.title]'
```

`n` 为目标编号，`id` 为评论编号。已取得的正文和评论直接复用，状态变化再查。

## 状态和证据

- `status:ready` 要有独立可执行的输入、依赖和结果。未派发的深化项留 `status:backlog`。实际开工或验收才转 `status:in-progress`。
- 从首个未满足动作开始，已有实现先走查。界面先按[产品设计](../product-design/SKILL.md)出图，按[交付验证](../verify-delivery/SKILL.md)验收。完成本单内可独立推进的工作。
- 有余项保持开放。确缺软件、授权、费用、真实数据或窗口才转 `status:blocked`，记录影响和恢复条件，解除须有证据和授权。
- Verified 表示已执行适用检查和验收并留证。全通过且任务记录与回执一致才标 `status:done` 并以 completed 关闭。重复或被替代的单附承接链接。
- 仅在授权内写入。替换互斥状态，保留模块、优先级与门禁标签。回读最终状态与关闭原因。

### 调研、复用与放行

- 按 product-design 调研。分页查开放队列，`gh issue list --state all --search '<关键词>'` 查同义项和旧实现，按动作、入口、验收去重，优先复用。未证实、缺授权或样本时记录复查条件。
- 循环只复核当轮列出的 Backlog，按转入条件和脚本顺序放行连续可执行项。跳过阻塞、外部门禁、待决策和保留单。写前再查状态和依赖。
- 原单先发放行评论，附前置证据、取舍、验收边界、完整同步 SHA 和本轮标记。回读后仅将 `status:backlog` 换为 `status:ready`。无承接单才新建，用已有 `priority:*`、`area:*` 和适用 `milestone:*` 标签，正文附本轮标记。
- 界面单在正文或放行评论加 `<!-- geopro-design:required -->`。新建与放行合计不超本轮限额，可为零。结果未知先复查编号、标记、正文与标签。

### 开发回执

在授权目标新发一条脱敏评论，逐字附本轮标记和已核验完整 SHA。只写新增结论或推翻旧结论的证据。

- 用户结果含角色、入口、基线问题、变化及验收 ID。界面附本单设计图路径和实装差异。
- 分列工程、真实回读及反例结果，给出脱敏定位、回归保护和未覆盖项。
- 留下可执行余项或阻塞、恢复条件与复查入口。独立线索附受影响用户、复现、可证伪预测及承接编号，留调研轮，开发轮不扩单。

## 串行交付

- `python3 scripts/run-issue-loop.py --help` 查默认值、日志和超时。`--dry-run --skip-preflight` 只看队列。实跑须明确授权、干净工作树、单循环，不嵌套。同步当前分支 origin 后记录基线。
- `dev` 仅开发目标，`backlog` 仅限额内排期。`auto` 按水位及 `--review-every` 调研，共用 `--max-replenishes`，周期 0 只看水位。
- 仅获准开发轮可在门禁通过后提交本单增量并普通推送，主题以 `(#编号)` 结尾。远端推进须复核变更和受影响门禁，禁强推。纯验收用干净基线 SHA。确认远端含核验版本再发回执和流转。
- 未交付修改、提交不可核对、排期失败或已匹配回执未通过核验即停派发。恢复先查远端单、提交和日志。`--quarantine-dirty` 影响残留修改，仅操作者显式选择。保存当轮结果后结束。
