import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import type { getTranslator } from "@/lib/i18n/server";
import type { BoundFactDetail, UnboundClaimFinding } from "./version-review";

type Translate = Awaited<ReturnType<typeof getTranslator<"content">>>;

function factStatusVariant(status: BoundFactDetail["status"]): "secondary" | "destructive" | "outline" {
  if (status === "valid") return "secondary";
  if (status === "revoked" || status === "expired" || status === "missing") return "destructive";
  return "outline";
}

function sourceTypeLabel(t: Translate, sourceType: BoundFactDetail["sourceType"]) {
  if (sourceType === "url") return t("factSourceUrl");
  if (sourceType === "material") return t("factSourceMaterial");
  if (sourceType === "internal") return t("factSourceInternal");
  return null;
}

export function VersionComplianceSection({
  brandId,
  boundFacts,
  unboundClaims,
  canEdit,
  t,
}: {
  brandId: string;
  boundFacts: ReadonlyArray<BoundFactDetail>;
  unboundClaims: ReadonlyArray<UnboundClaimFinding>;
  canEdit: boolean;
  t: Translate;
}) {
  const invalidFacts = boundFacts.filter((fact) => !fact.usable);
  const hasIssues = invalidFacts.length > 0 || unboundClaims.length > 0;
  const factsHref = `/dashboard/brands/${encodeURIComponent(brandId)}/facts`;

  return (
    <div className="min-w-0 space-y-6">
      {hasIssues ? (
        <section
          id="version-compliance"
          aria-labelledby="version-compliance-heading"
          className="min-w-0 space-y-4 rounded-2xl border border-destructive/40 bg-destructive/5 p-5 text-sm"
        >
          <div className="space-y-1">
            <h2 id="version-compliance-heading" className="text-lg font-semibold text-destructive">
              {t("complianceHeading")}
            </h2>
            <p className="break-words text-sm leading-6 text-muted-foreground">{t("complianceSummary")}</p>
          </div>

          {invalidFacts.length > 0 ? (
            <div className="min-w-0 space-y-2">
              <h3 className="font-medium">{t("invalidFactsListTitle", { count: invalidFacts.length })}</h3>
              <ul className="space-y-2">
                {invalidFacts.map((fact) => {
                  const factLink = fact.factId
                    ? `${factsHref}?fact=${encodeURIComponent(fact.factVersionId)}`
                    : factsHref;
                  return (
                    <li key={fact.factVersionId} className="min-w-0 rounded-xl border border-destructive/30 bg-background px-4 py-3">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <Badge variant="destructive">{t(`factStatus_${fact.status}`)}</Badge>
                        {fact.version !== null ? (
                          <Badge variant="outline">{t("factVersionTag", { version: fact.version })}</Badge>
                        ) : null}
                        <span className="font-medium [overflow-wrap:anywhere]">
                          {fact.title ?? fact.factVersionId}
                        </span>
                      </div>
                      <p className="mt-1.5 break-words text-xs leading-5 text-muted-foreground">
                        {t(`invalidFactGuidance_${fact.status}`)}
                      </p>
                      <p className="mt-1 [overflow-wrap:anywhere] text-xs leading-5 text-muted-foreground">
                        {t("factVersionIdLabel")}: {fact.factVersionId}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-3 text-xs">
                        <Link href={factLink} prefetch={false} className="font-medium text-primary underline underline-offset-4">
                          {t("openFactPage")}
                        </Link>
                        {canEdit ? (
                          <a href="#version-editor" className="underline underline-offset-4">
                            {t("reviseDraftAction")}
                          </a>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          {unboundClaims.length > 0 ? (
            <div className="min-w-0 space-y-2">
              <h3 className="font-medium">{t("unboundClaimsListTitle", { count: unboundClaims.length })}</h3>
              <p className="break-words text-xs leading-5 text-muted-foreground">{t("unboundClaimsGuidance")}</p>
              <ul className="space-y-2">
                {unboundClaims.map((finding) => (
                  <li key={finding.id} className="min-w-0 rounded-xl border border-amber-500/40 bg-background px-4 py-3">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <Badge variant="outline">{t(`unboundClaimKind_${finding.kind}`)}</Badge>
                      <Badge variant="secondary">{finding.token}</Badge>
                      <span className="text-xs text-muted-foreground">
                        {finding.location === "title"
                          ? t("unboundLocationTitle")
                          : t("unboundLocationBodyLine", { line: finding.line })}
                      </span>
                    </div>
                    <p className="mt-1.5 [overflow-wrap:anywhere] text-xs leading-5 text-muted-foreground">
                      {finding.excerpt}
                    </p>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-3 pt-1 text-xs">
                <Link href={factsHref} prefetch={false} className="font-medium text-primary underline underline-offset-4">
                  {t("openFactPage")}
                </Link>
                {canEdit ? (
                  <a href="#version-editor" className="underline underline-offset-4">
                    {t("reviseDraftAction")}
                  </a>
                ) : null}
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      <section
        id="version-bound-facts"
        aria-labelledby="version-bound-facts-heading"
        className="min-w-0 space-y-3 rounded-2xl border bg-card p-5 text-sm"
      >
        <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
          <h2 id="version-bound-facts-heading" className="text-lg font-semibold">
            {t("boundFactsHeading")}
          </h2>
          <Link href={factsHref} prefetch={false} className="text-xs text-primary underline underline-offset-4">
            {t("brandFactsLink")}
          </Link>
        </div>
        <p className="break-words text-sm leading-6 text-muted-foreground">{t("boundFactsHint")}</p>
        {boundFacts.length === 0 ? (
          <p className="rounded-xl border border-dashed px-4 py-4 text-sm text-muted-foreground">{t("boundFactsEmpty")}</p>
        ) : (
          <ul className="space-y-3">
            {boundFacts.map((fact) => {
              const sourceLabel = sourceTypeLabel(t, fact.sourceType);
              const factLink = fact.factId
                ? `${factsHref}?fact=${encodeURIComponent(fact.factVersionId)}`
                : factsHref;
              return (
                <li key={fact.factVersionId} className="min-w-0 space-y-2 rounded-xl border bg-background px-4 py-3">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <Badge variant={factStatusVariant(fact.status)}>{t(`factStatus_${fact.status}`)}</Badge>
                    {fact.version !== null ? (
                      <Badge variant="outline">{t("factVersionTag", { version: fact.version })}</Badge>
                    ) : null}
                    {sourceLabel ? <Badge variant="outline">{sourceLabel}</Badge> : null}
                    <span className="font-medium [overflow-wrap:anywhere]">{fact.title ?? fact.factVersionId}</span>
                  </div>
                  {fact.claim ? (
                    <p className="[overflow-wrap:anywhere] text-sm leading-6">{fact.claim}</p>
                  ) : fact.permission && fact.permission !== "public" ? (
                    <p className="text-xs text-muted-foreground">{t("factExcerptNonPublic")}</p>
                  ) : null}
                  {fact.sourceExcerpt ? (
                    <blockquote className="border-l-2 pl-3 [overflow-wrap:anywhere] text-xs leading-5 text-muted-foreground">
                      <span className="font-medium text-foreground">{t("factPublicExcerptLabel")}: </span>
                      {fact.sourceExcerpt}
                    </blockquote>
                  ) : null}
                  <div className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    {fact.sourceDate ? <span>{t("factSourceDate")}: {fact.sourceDate}</span> : null}
                    {fact.validity === "dated" && fact.validThrough ? (
                      <span>{t("factValidThrough")}: {fact.validThrough}</span>
                    ) : fact.validity === "longTerm" ? (
                      <span>{t("factValidityLongTerm")}</span>
                    ) : null}
                    {fact.sourceLocator ? (
                      <span className="[overflow-wrap:anywhere]">{t("factSourceLocator")}: {fact.sourceLocator}</span>
                    ) : null}
                    <span className="[overflow-wrap:anywhere]">{t("factVersionIdLabel")}: {fact.factVersionId}</span>
                  </div>
                  {fact.sourceReference ? (
                    <p className="[overflow-wrap:anywhere] text-xs leading-5 text-muted-foreground">
                      {t("factSourceRefLabel")}: {fact.sourceReference}
                    </p>
                  ) : null}
                  <div className="pt-0.5 text-xs">
                    <Link href={factLink} prefetch={false} className="text-primary underline underline-offset-4">
                      {t("openFactPage")}
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
