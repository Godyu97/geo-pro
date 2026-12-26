"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  approveChannelVariantAction,
  blockChannelVariantAction,
  exportChannelVariantAction,
  saveChannelVariantAction,
  submitPublicationAction,
} from "./actions";
import { PublicationTargetFields } from "./publication-target-fields";
import type { DiffLine } from "./version-review";

export type ChannelVariantNext = {
  kind: "empty" | "diverged" | "unapproved" | "export" | "master" | "blocked" | "readonly" | "waiting";
  channel: string;
};

export type ChannelVariantMasterDiff = {
  changed: boolean;
  addedCount: number;
  removedCount: number;
  lines: DiffLine[];
};

export type ChannelVariantPublicationView = {
  id: string;
  pageUrl: string;
  targetAccount: string;
  status: string;
  claimedPublishedAt: string;
  claimedPublishedAtLabel: string;
  effectiveAt: string | null;
  effectiveAtLabel: string;
  evidenceGrade: string | null;
  approvalId: string;
  channelDeclaration: string;
};

export type ChannelVariantPublicationPredecessor = {
  id: string;
  targetAccount: string;
  pageUrl: string;
  effectiveAt: string | null;
};

export type ChannelVariantView = {
  id: string;
  channel: string;
  bodyMarkdown: string;
  approvalStatus: "draft" | "approved";
  canApprove: boolean;
  reviewFingerprint: string;
  needsOwnApproval: boolean;
  blocked: boolean;
  rejection: "master_unapproved" | "body_diverged" | "variant_unapproved" | "channel_blocked" | null;
  channelProfileVersionId: string | null;
  pinLabel: string;
  masterDiff: ChannelVariantMasterDiff;
  publications: ChannelVariantPublicationView[];
  backfillOperationId: string;
  backfillBoundChannelLabel: string;
};

type ProfileOption = {
  id: string;
  channelKey: string;
  label: string;
};

type Copy = {
  channel: string;
  body: string;
  status: string;
  draft: string;
  approved: string;
  approvedDiverged: string;
  blocked: string;
  reason: string;
  none: string;
  master_unapproved: string;
  body_diverged: string;
  variant_unapproved: string;
  channel_blocked: string;
  save: string;
  approve: string;
  block: string;
  export: string;
  saved: string;
  exported: string;
  empty: string;
  unsaved: string;
  saveBeforeReview: string;
  hint: string;
  pin: string;
  pinRequired: string;
  diffHeading: string;
  diffHeadingMasterDraft: string;
  diffMatchesMaster: string;
  diffAdded: string;
  diffRemoved: string;
  diffCollapsedLines: string;
  publicationsHeading: string;
  publicationsEmpty: string;
  publicationApproval: string;
  claimedPublishedAt: string;
  effectiveAt: string;
  backfillToggle: string;
  backfillSubmit: string;
  backfillRequiresApproval: string;
  backfillRequiresMaster: string;
  backfillBlocked: string;
  pageUrl: string;
  targetAccount: string;
  predecessor: string;
  predecessorHint: string;
  predecessorEmpty: string;
  claimedPublishedAtWithZone: string;
  localDateTimeZoneHint: string;
  claimedPublishedAtError: string;
  channelDeclaration: string;
  errors: Record<string, string>;
};

const inputClass = "h-10 w-full min-w-0 max-w-full rounded-md border bg-background px-3";
const areaClass = "w-full min-w-0 max-w-full overflow-x-auto rounded-md border bg-background px-3 py-2";
const buttonClass = "h-auto max-w-full whitespace-normal";
const summaryClass = "flex min-h-10 cursor-pointer list-none flex-wrap items-center justify-between gap-2 rounded-md py-1 text-sm font-medium outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

type RenderChunk =
  | { kind: "line"; line: DiffLine; key: string }
  | { kind: "collapsed"; count: number; key: string };

function collapseEqualRuns(lines: ReadonlyArray<DiffLine>, threshold = 8, context = 2): RenderChunk[] {
  const chunks: RenderChunk[] = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].type !== "equal") {
      chunks.push({ kind: "line", line: lines[i], key: `l-${i}` });
      i += 1;
      continue;
    }
    let j = i;
    while (j < lines.length && lines[j].type === "equal") j += 1;
    const runLength = j - i;
    if (runLength <= threshold) {
      for (let k = i; k < j; k += 1) {
        chunks.push({ kind: "line", line: lines[k], key: `l-${k}` });
      }
    } else {
      const keepStart = i === 0 ? 0 : context;
      const keepEnd = j === lines.length ? 0 : context;
      for (let k = i; k < i + keepStart; k += 1) {
        chunks.push({ kind: "line", line: lines[k], key: `l-${k}` });
      }
      const hidden = runLength - keepStart - keepEnd;
      if (hidden > 0) {
        chunks.push({ kind: "collapsed", count: hidden, key: `c-${i}-${j}` });
      }
      for (let k = j - keepEnd; k < j; k += 1) {
        chunks.push({ kind: "line", line: lines[k], key: `l-${k}` });
      }
    }
    i = j;
  }
  return chunks;
}

function formatText(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ""));
}

function VariantMasterDiff({
  diff,
  masterApproved,
  copy,
}: {
  diff: ChannelVariantMasterDiff;
  masterApproved: boolean;
  copy: Pick<Copy, "diffHeading" | "diffHeadingMasterDraft" | "diffMatchesMaster" | "diffAdded" | "diffRemoved" | "diffCollapsedLines">;
}) {
  const chunks = diff.changed ? collapseEqualRuns(diff.lines) : [];
  return (
    <details className="mt-3 min-w-0 border-t pt-2">
      <summary className={summaryClass}>
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <span>{masterApproved ? copy.diffHeading : copy.diffHeadingMasterDraft}</span>
          {diff.changed ? (
            <Badge variant="outline" className="tabular-nums text-destructive">
              +{diff.addedCount} / -{diff.removedCount}
            </Badge>
          ) : (
            <Badge variant="secondary">{copy.diffMatchesMaster}</Badge>
          )}
        </span>
      </summary>
      <div className="mt-2 min-w-0 space-y-2">
        {diff.changed ? (
          <div className="min-w-0 space-y-2 rounded-xl border bg-background px-3 py-3">
            <div className="flex flex-wrap items-center gap-2 px-1">
              <Badge variant="outline" className="tabular-nums text-emerald-800 dark:text-emerald-300">
                +{diff.addedCount} {copy.diffAdded}
              </Badge>
              <Badge variant="outline" className="tabular-nums text-destructive">
                -{diff.removedCount} {copy.diffRemoved}
              </Badge>
            </div>
            <ol className="min-w-0 divide-y divide-border/40 font-mono text-xs leading-5">
              {chunks.map((chunk) => {
                if (chunk.kind === "collapsed") {
                  return (
                    <li key={chunk.key} className="px-2 py-1.5 text-center font-sans text-xs text-muted-foreground">
                      {formatText(copy.diffCollapsedLines, { count: chunk.count })}
                    </li>
                  );
                }
                const { line } = chunk;
                const rowClass = line.type === "added"
                  ? "bg-emerald-500/10 text-emerald-950 dark:text-emerald-100"
                  : line.type === "removed"
                    ? "bg-destructive/10 text-destructive"
                    : "text-muted-foreground";
                const sign = line.type === "added" ? "+" : line.type === "removed" ? "-" : " ";
                return (
                  <li key={chunk.key} className={`grid min-w-0 grid-cols-[2.25rem_2.25rem_1rem_minmax(0,1fr)] gap-1 px-1.5 py-0.5 ${rowClass}`}>
                    <span className="select-none text-right tabular-nums opacity-70">{line.oldLine ?? ""}</span>
                    <span className="select-none text-right tabular-nums opacity-70">{line.newLine ?? ""}</span>
                    <span className="select-none text-center font-semibold">{sign}</span>
                    <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{line.text || " "}</span>
                  </li>
                );
              })}
            </ol>
          </div>
        ) : (
          <p className="text-xs leading-5 text-muted-foreground">{copy.diffMatchesMaster}</p>
        )}
      </div>
    </details>
  );
}

function VariantPublicationBackfill({
  brandId,
  versionId,
  variant,
  predecessors,
  publicationError,
  publicationField,
  copy,
}: {
  brandId: string;
  versionId: string;
  variant: ChannelVariantView;
  predecessors: ChannelVariantPublicationPredecessor[];
  publicationError: string | null;
  publicationField: string | null;
  copy: Copy;
}) {
  const [open, setOpen] = useState(Boolean(publicationError));
  const idPrefix = `variant-pub-${variant.id}`;
  const claimedAtId = `${idPrefix}-claimed-at`;
  const claimedAtHintId = `${idPrefix}-claimed-at-hint`;
  const claimedAtErrorId = `${idPrefix}-claimed-at-error`;
  const declarationId = `${idPrefix}-declaration`;
  const hasClaimedAtError = publicationField === "claimedPublishedAt";

  return (
    <details
      id={`variant-publication-backfill-${variant.id}`}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="mt-3 min-w-0 scroll-mt-24 border-t pt-2"
    >
      <summary className={summaryClass}>{copy.backfillToggle}</summary>
      <form action={submitPublicationAction} className="mt-3 grid min-w-0 gap-3 sm:grid-cols-2">
        <input type="hidden" name="brandId" value={brandId} />
        <input type="hidden" name="versionId" value={versionId} />
        <input type="hidden" name="channelVariantId" value={variant.id} />
        <input type="hidden" name="channel" value={variant.channel} />
        <input type="hidden" name="source" value="variants" />
        <input type="hidden" name="operationId" value={variant.backfillOperationId} />
        {publicationError ? (
          <p role="alert" className="break-words text-sm text-destructive sm:col-span-2">
            {publicationError}
          </p>
        ) : null}
        <p className="break-words text-xs text-muted-foreground sm:col-span-2">
          {variant.backfillBoundChannelLabel}
        </p>
        <PublicationTargetFields
          idPrefix={idPrefix}
          candidates={predecessors}
          inputClass={inputClass}
          labels={{
            pageUrl: copy.pageUrl,
            targetAccount: copy.targetAccount,
            predecessor: copy.predecessor,
            hint: copy.predecessorHint,
            empty: copy.predecessorEmpty,
          }}
        >
          <label className="block min-w-0 text-sm">
            <span className="mb-1 block text-muted-foreground">{copy.claimedPublishedAtWithZone}</span>
            <input
              id={claimedAtId}
              name="claimedPublishedAt"
              type="datetime-local"
              required
              aria-invalid={hasClaimedAtError || undefined}
              aria-describedby={hasClaimedAtError ? `${claimedAtHintId} ${claimedAtErrorId}` : claimedAtHintId}
              className={inputClass}
            />
            <span id={claimedAtHintId} className="mt-1 block break-words text-xs text-muted-foreground">
              {copy.localDateTimeZoneHint}
            </span>
            {hasClaimedAtError ? (
              <span id={claimedAtErrorId} className="mt-1 block break-words text-xs text-destructive">
                {copy.claimedPublishedAtError}
              </span>
            ) : null}
          </label>
        </PublicationTargetFields>
        <label htmlFor={declarationId} className="block min-w-0 text-sm sm:col-span-2">
          <span className="mb-1 block text-muted-foreground">{copy.channelDeclaration}</span>
          <input id={declarationId} name="channelDeclaration" required defaultValue={variant.channel} className={inputClass} />
        </label>
        <div className="sm:col-span-2">
          <Button type="submit" className={buttonClass}>{copy.backfillSubmit}</Button>
        </div>
      </form>
    </details>
  );
}

// Locale refresh replaces server copy but must not remount this editor.
// The map keeps unsubmitted bodies if the client tree is reconciled again.
const draftMemory = new Map<string, { channel: string; drafts: Record<string, string>; pins: Record<string, string> }>();

export function ChannelVariantPrimary({
  next,
  versionHref,
  className,
  copy,
}: {
  next: ChannelVariantNext;
  versionHref: string;
  className: string;
  copy: { save: string; approve: string; export: string; back: string };
}) {
  if (next.kind === "empty" || next.kind === "diverged") {
    return <Button type="submit" form="channel-variant-form" className={className}>{copy.save}</Button>;
  }
  if (next.kind === "unapproved" || next.kind === "export") {
    const approve = next.kind === "unapproved";
    return (
      <Button type="submit" form="channel-variant-form" formNoValidate value={approve ? "approve" : "export"} className={className}>
        {approve ? copy.approve : copy.export}
      </Button>
    );
  }
  return (
    <Button asChild className={className}>
      <Link href={versionHref} prefetch={false}>{copy.back}</Link>
    </Button>
  );
}

export function ChannelVariantEditor({
  versionId,
  brandId,
  masterApproved,
  next,
  variants,
  profiles,
  publicationPredecessors,
  publicationError,
  publicationField,
  publicationVariantId,
  canEdit,
  canExport,
  copy,
}: {
  versionId: string;
  brandId: string;
  masterApproved: boolean;
  next: ChannelVariantNext;
  variants: ChannelVariantView[];
  profiles: ProfileOption[];
  publicationPredecessors: ChannelVariantPublicationPredecessor[];
  publicationError: string | null;
  publicationField: string | null;
  publicationVariantId: string | null;
  canEdit: boolean;
  canExport: boolean;
  copy: Copy;
}) {
  const router = useRouter();
  const serverDrafts = Object.fromEntries(variants.map((item) => [item.channel, item.bodyMarkdown]));
  const serverPins = Object.fromEntries(variants.flatMap((item) => item.channelProfileVersionId ? [[item.channel, item.channelProfileVersionId]] : []));
  const remembered = canEdit ? draftMemory.get(versionId) : undefined;
  const initialChannel = remembered?.channel ?? (next.channel || variants[0]?.channel || "");
  const [channel, setChannel] = useState(initialChannel);
  const [drafts, setDrafts] = useState<Record<string, string>>(remembered?.drafts ?? serverDrafts);
  const [pins, setPins] = useState<Record<string, string>>(remembered?.pins ?? serverPins);
  const [profileVersionId, setProfileVersionId] = useState(remembered?.pins?.[initialChannel] ?? serverPins[initialChannel] ?? "");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  function persist(nextChannel: string, nextDrafts: Record<string, string>, nextPins: Record<string, string>) {
    draftMemory.set(versionId, { channel: nextChannel, drafts: nextDrafts, pins: nextPins });
  }

  function updateBody(value: string) {
    const next = { ...drafts, [channel]: value };
    setDrafts(next);
    persist(channel, next, pins);
    setFeedback(null);
  }

  function updateChannel(value: string) {
    const savedPin = variants.find((item) => item.channel === value);
    const nextPin = savedPin ? (savedPin.channelProfileVersionId ?? "") : (pins[value] ?? "");
    setChannel(value);
    setProfileVersionId(nextPin);
    persist(value, drafts, pins);
    setFeedback(null);
    setError(null);
  }

  function updatePin(value: string) {
    const nextPins = { ...pins, [channel]: value };
    setPins(nextPins);
    setProfileVersionId(value);
    persist(channel, drafts, nextPins);
    setFeedback(null);
  }

  function reasonLabel(item: ChannelVariantView | null) {
    if (!item) return copy.empty;
    if (item.approvalStatus === "approved" && item.rejection === "body_diverged") return copy.approvedDiverged;
    return item.rejection ? copy[item.rejection] : copy.none;
  }

  const saved = variants.find((item) => item.channel === channel) ?? null;
  const body = canEdit ? drafts[channel] ?? "" : saved?.bodyMarkdown ?? "";
  const unsaved = saved ? saved.bodyMarkdown !== body : body.length > 0;
  const reason = reasonLabel(saved);
  const canApprove = saved?.canApprove
    && (saved.rejection === "variant_unapproved" || (saved.rejection === "body_diverged" && saved.approvalStatus === "draft"));
  const canExportSelection = canExport
    && (saved?.rejection === null || (saved?.rejection === "body_diverged" && saved.approvalStatus === "approved"));

  async function run(
    action: (formData: FormData) => Promise<{ ok: true } | { ok: false; error: string }>,
    kind: "save" | "approve" | "block" | "export",
  ) {
    if (pending) return;
    if (kind === "approve" && (!canApprove || unsaved)) {
      setError(unsaved ? copy.saveBeforeReview : copy.errors.APPROVAL_REQUIRED);
      return;
    }
    if (kind === "export" && (!canExportSelection || unsaved)) {
      setError(unsaved ? copy.saveBeforeReview : copy.errors.VARIANT_REAPPROVAL_REQUIRED);
      return;
    }
    setPending(true);
    setError(null);
    setFeedback(null);
    const formData = new FormData();
    formData.set("brandId", brandId);
    formData.set("versionId", versionId);
    formData.set("channel", channel);
    formData.set("bodyMarkdown", body);
    if (profileVersionId) formData.set("profileVersionId", profileVersionId);
    if (kind === "approve" && saved) formData.set("expectedFingerprint", saved.reviewFingerprint);
    try {
      const result = await action(formData);
      if (!result.ok) {
        setError(copy.errors[result.error] ?? copy.errors.INVALID_INPUT ?? result.error);
        if (result.error === "IMAGE_RIGHTS_INVALID") router.refresh();
        return;
      }
      if (kind === "save") setFeedback(copy.saved);
      else if (kind === "export") setFeedback(copy.exported);
      router.refresh();
    } catch {
      setError(copy.errors.SERVICE_UNAVAILABLE ?? copy.errors.INVALID_INPUT ?? "");
    } finally {
      setPending(false);
    }
  }

  const primarySaves = next.kind === "empty" || next.kind === "diverged";
  const showSecondaryApprove = canApprove && next.kind !== "unapproved";
  const showSecondaryExport = canExportSelection && next.kind !== "export";
  const showSave = canEdit && !primarySaves;
  const showBlock = canEdit && saved && !saved.blocked;

  return (
    <div className="min-w-0 max-w-full space-y-6">
      <p className="max-w-2xl break-words text-sm leading-6 text-muted-foreground">{copy.hint}</p>
      {variants.length === 0 ? <p className="rounded-xl border border-dashed px-4 py-5 text-sm leading-6 text-muted-foreground">{copy.empty}</p> : (
        <ul className="min-w-0 space-y-3">
          {variants.map((item) => {
            const canBackfill = canEdit && masterApproved && item.approvalStatus === "approved" && !item.blocked;
            const variantPublicationError = publicationVariantId === item.id ? publicationError : null;
            const variantPublicationField = publicationVariantId === item.id ? publicationField : null;
            return (
              <li key={item.id} className="min-w-0 rounded-2xl border bg-card p-4 text-sm">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <button type="button" className="max-w-full break-all text-left font-medium underline-offset-4 hover:underline" onClick={() => updateChannel(item.channel)}>
                    {item.channel}
                  </button>
                  <span>{item.approvalStatus === "approved" ? copy.approved : copy.draft}</span>
                </div>
                <p className="mt-2 text-muted-foreground">
                  {copy.pin}: {item.pinLabel}
                </p>
                <p className="mt-2 text-muted-foreground">
                  {copy.reason}: {reasonLabel(item)}
                  {item.blocked ? ` · ${copy.blocked}` : ""}
                </p>

                <VariantMasterDiff diff={item.masterDiff} masterApproved={masterApproved} copy={copy} />

                <div className="mt-3 min-w-0 space-y-2 border-t pt-2">
                  <h3 className="text-xs font-medium text-muted-foreground">{copy.publicationsHeading}</h3>
                  {item.publications.length === 0 ? (
                    <p className="text-xs text-muted-foreground">{copy.publicationsEmpty}</p>
                  ) : (
                    <ul className="space-y-2 text-xs">
                      {item.publications.map((pub) => (
                        <li key={pub.id} className="min-w-0 rounded-md border px-3 py-2">
                          <Link
                            href={`/dashboard/content/publications/${pub.id}`}
                            prefetch={false}
                            className="[overflow-wrap:anywhere] font-medium underline-offset-4 hover:underline"
                          >
                            {pub.status} · {pub.pageUrl}
                          </Link>
                          <p className="text-muted-foreground">
                            {copy.claimedPublishedAt}: <time dateTime={pub.claimedPublishedAt}>{pub.claimedPublishedAtLabel}</time>
                          </p>
                          <p className="text-muted-foreground">
                            {copy.effectiveAt}: {pub.effectiveAt ? <time dateTime={pub.effectiveAt}>{pub.effectiveAtLabel}</time> : pub.effectiveAtLabel}
                          </p>
                          <p className="[overflow-wrap:anywhere] text-muted-foreground">
                            {copy.publicationApproval}: {pub.approvalId}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {canBackfill ? (
                  <VariantPublicationBackfill
                    key={variantPublicationError ?? "ok"}
                    brandId={brandId}
                    versionId={versionId}
                    variant={item}
                    predecessors={publicationPredecessors}
                    publicationError={variantPublicationError}
                    publicationField={variantPublicationField}
                    copy={copy}
                  />
                ) : canEdit ? (
                  <p className="mt-2 break-words text-xs text-muted-foreground">
                    {item.blocked
                      ? copy.backfillBlocked
                      : !masterApproved
                        ? copy.backfillRequiresMaster
                        : copy.backfillRequiresApproval}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <form
        id="channel-variant-form"
        className="grid min-w-0 max-w-full gap-3 rounded-2xl border bg-card p-5"
        onSubmit={(event) => {
          event.preventDefault();
          const submitter = (event.nativeEvent as SubmitEvent).submitter;
          if (submitter instanceof HTMLButtonElement && submitter.value === "approve") {
            void run(approveChannelVariantAction, "approve");
          } else if (submitter instanceof HTMLButtonElement && submitter.value === "export") {
            void run(exportChannelVariantAction, "export");
          } else if (canEdit) {
            void run(saveChannelVariantAction, "save");
          }
        }}
      >
        {error ? <p ref={errorRef} tabIndex={-1} role="alert" className="text-sm text-destructive">{error}</p> : null}
        <label className="block text-sm">
          <span className="mb-1 block text-muted-foreground">{copy.channel}</span>
          <input
            name="channel"
            required
            pattern={"[a-z0-9][a-z0-9_\\-]*"}
            maxLength={64}
            readOnly={!canEdit}
            value={channel}
            onChange={(event) => updateChannel(event.target.value)}
            className={inputClass}
          />
        </label>
        {saved ? (
          <p className="text-sm">{copy.pin}: {saved.pinLabel}</p>
        ) : canEdit ? (
          <label className="block text-sm">
            <span className="mb-1 block text-muted-foreground">{copy.pin}</span>
            <select
              name="profileVersionId"
              required
              value={profileVersionId}
              onChange={(event) => updatePin(event.target.value)}
              className={inputClass}
            >
              <option value="">{copy.pinRequired}</option>
              {profiles.filter((item) => item.channelKey === channel).map((item) => (
                <option key={item.id} value={item.id}>{item.label}</option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="block text-sm">
          <span className="mb-1 block text-muted-foreground">{copy.body}</span>
          <textarea
            name="bodyMarkdown"
            required
            rows={12}
            readOnly={!canEdit}
            value={body}
            onChange={(event) => updateBody(event.target.value)}
            className={areaClass}
          />
        </label>
        {saved ? (
          <p className="text-sm">
            {copy.status}: {saved.approvalStatus === "approved" ? copy.approved : copy.draft}
            {saved.blocked ? ` · ${copy.blocked}` : ""}
          </p>
        ) : null}
        <p className="text-sm text-muted-foreground" role="status">
          {copy.reason}: {reason}
          {unsaved ? ` · ${copy.unsaved}` : ""}
        </p>
        {feedback ? <p role="status" className="text-sm">{feedback}</p> : null}
        {showSave || showSecondaryApprove || showSecondaryExport || showBlock ? (
          <div className="flex min-w-0 flex-wrap gap-2">
            {showSave ? (
              <Button type="submit" disabled={pending} className={buttonClass}>{copy.save}</Button>
            ) : null}
            {showSecondaryApprove ? (
              <Button type="button" variant="outline" disabled={pending || unsaved} className={buttonClass} onClick={() => void run(approveChannelVariantAction, "approve")}>
                {copy.approve}
              </Button>
            ) : null}
            {showSecondaryExport ? (
              <Button type="button" variant="outline" disabled={pending || unsaved} className={buttonClass} onClick={() => void run(exportChannelVariantAction, "export")}>
                {copy.export}
              </Button>
            ) : null}
            {showBlock ? (
              <Button type="button" variant="outline" disabled={pending} className={buttonClass} onClick={() => void run(blockChannelVariantAction, "block")}>
                {copy.block}
              </Button>
            ) : null}
          </div>
        ) : null}
      </form>
    </div>
  );
}
