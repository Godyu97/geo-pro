# report-retest Specification

## Purpose

让负责人按冻结口径发起探索复测或 D+7 站内待办，仅对共同题重算前后指标，并导出不可变、可复算的 HTML/JSON 报告快照；无发布核验时只允许诊断复跑且不得声称经营闭环完成。

## Requirements

### Requirement: 可回读的历史快照与冻结分母

系统 MUST 使用历史快照保存的分母、观察 ID 和分析版本下钻原回答，逐项重验品牌和原文权限。来源撤除或历史版本未知时显示缺项且保留快照计算和字节。旧链接 SHOULD 持续打开指定快照。

#### Scenario: 新分析与源内容撤除
- **WHEN** 快照生成后修订某回答的标签或撤除来源
- **THEN** 原快照回读原版本或缺项，原分母和 HTML、JSON 保持稳定，新版本另有可访问定位

### Requirement: Common-question exploratory comparison

When comparing before/after windows, the system MUST recompute rates only on common judgable non-brand questions that share query version, track, channel, protocol, analysis semantics, region and entity version. Modified questions MUST be listed as excluded. Exploratory percentage-point deltas MUST require at least three common judgable questions; otherwise the comparison is incomparable.

#### Scenario: Three common and one modified question

- **GIVEN** before/after windows share three identical query versions with judgable samples and one modified query version
- **WHEN** the owner requests a comparison
- **THEN** only the three common questions are recomputed, the modified question is excluded with a reason, grade is exploratory, and coverage lists included and excluded queries

### Requirement: Diagnostic rerun without publication verification

If content edits exist but no verified publication `effective_at` is present, the system MUST allow a diagnostic retest/report and MUST NOT mark business-loop completion or claim a public intervention took effect.

#### Scenario: Draft done without verified publication

- **GIVEN** the owner completed content edits without a verified publication effective time
- **WHEN** they request a business-loop report
- **THEN** the system returns a diagnostic-only report, refuses business-loop completion, and still allows diagnostic comparison output

### Requirement: Immutable snapshots with successors

Generated report snapshots MUST persist identical HTML and JSON bytes. Label corrections MUST create a successor snapshot that references the previous id; the original snapshot bytes and computed denominators MUST remain unchanged.

#### Scenario: Revise labels after report generation

- **GIVEN** a completed report snapshot
- **WHEN** the owner revises analysis labels and regenerates
- **THEN** a new snapshot is created with `predecessor_id` set, the prior snapshot status becomes `superseded`, and reading the prior JSON/HTML returns the original bytes

### Requirement: 从发布沿用冻结采样范围

系统 SHALL 允许有权用户从已有生效点的同品牌发布选择既有官方基线运行并预览复测。显示原冻结题、实体、通道、联网、地区、重复数和当前费用资格；旧协议缺失或范围变化必须给出原因。预览 MUST 不登记运行或发生新采样。

#### Scenario: 从发布打开同品牌可比基线
- **WHEN** 获准用户从已核验发布选择保存了冻结协议的旧运行
- **THEN** 保持品牌、发布和运行上下文，并预览可重试范围或明确的可比性阻塞
