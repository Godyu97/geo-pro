# content-drafts Specification

## Purpose
让负责人把优化任务转为有批准事实依据的小批次内容草稿：确认 Brief、隔离生成、批次控制与事实绑定；稿件始终待审。

## Requirements

### Requirement: Brief confirmation gates generation

The system SHALL require an explicit Brief confirmation before any draft generation. A Brief MUST include audience, target gap, applicable boundary, primary page or planned page, conversion action, template kind, up to three editable title candidates, and one or more approved usable `fact_version` IDs. When source, applicable boundary, usable facts, primary page, or conversion action are missing, the system MUST return evidence-request gaps and MUST NOT create marketing body text.

#### Scenario: Missing source or boundary becomes evidence request

- **WHEN** a owner requests generation for a Brief lacking source or applicable boundary
- **THEN** the system rejects generation, returns补证 gaps, and writes no ContentVersion body

#### Scenario: Confirm only when gaps are empty

- **WHEN** a owner confirms a Brief with empty gaps and usable approved facts
- **THEN** the Brief becomes `confirmed` and is eligible for a batch unit

### Requirement: Small-batch drafts with retry isolation

The system SHALL batch 1–5 confirmed Briefs (default 1). Each unit MUST record success, failure, or blocked. Pause, resume, cancel, and retry-failed MUST be supported. Retries MUST preserve successful ContentVersions, ledger history, and unit count. Generated versions MUST start as `draft`. Only later review can transition the same version to `in_review`, `approved`, `rejected`, or `invalidated`, with the same batch retry isolation.

#### Scenario: Retry only failed units

- **WHEN** a batch of three units has two successes and one failure, and the owner retries failed only
- **THEN** the two successful ContentVersion IDs and bodies stay identical, the failed unit gains a new attempt, and the batch keeps its original unit set

#### Scenario: Fact revocation blocks affected units only

- **WHEN** a confirmed Brief's bound fact is revoked while a paused batch resumes
- **THEN** affected units become `blocked` with补证, other units may continue, and no draft becomes approved

#### Scenario: Generated drafts are never auto-approved

- **WHEN** a confirmed Brief is generated into a ContentVersion
- **THEN** the ContentVersion status is `draft` and no Approval row is created by generation alone

### Requirement: Fact binding and generation quota

Draft generation MUST use the owner lock and `withEligibleFacts` at `review` and record `brand_fact_use` for each ContentVersion. A valid `generation` grant uses the quota reservation and attempt ledger. Without a verified provider, template generation MUST use the saved facts with no paid model call. Without an active grant, the template path records `unknown_pending`. Unknown provider costs MUST remain pending reconciliation.

#### Scenario: Template fill without a verified provider

- **WHEN** an authorized user generates a confirmed Brief without a verified generation provider
- **THEN** the system writes a structured draft from the selected template using bound fact claims and does not call an external model

### Requirement: Coverage plan and ownership

The system SHALL group existing content, updates, and gaps by question cluster, favoring existing primary pages. Content reads and writes MUST check the brand and requested permission. Resource requests without access MUST return not-found without exposing body text. UI copy MUST support zh-CN and en and preserve frozen business fields.

#### Scenario: User without brand read access cannot read drafts

- **WHEN** a user without brand read access requests a Brief, batch, or ContentVersion by id
- **THEN** the system returns not-found and does not reveal titles or bodies
