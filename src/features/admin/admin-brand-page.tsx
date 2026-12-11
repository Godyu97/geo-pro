import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Shield } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { formatDateTime, formatNumber } from "@/lib/i18n/format";
import { getLocale, getMessages, getTranslator } from "@/lib/i18n/server";
import { BrandQuotaMaintenance } from "../quotas/maintenance-panel";
import { AdminBrandMembersPanel, AdminBrandProfileForm } from "./admin-brand-forms";
import { loadAdminBrandDetail } from "./commands";
import type { AdminAuditAction } from "./contracts";

const actionClass = "h-auto min-h-10 max-w-full whitespace-normal py-2 text-left";

export async function generateMetadata() {
  const t = await getTranslator("admin");
  return { title: t("title"), robots: { index: false, follow: false } };
}

const auditActionKeys: Record<AdminAuditAction, "actionProfileUpdate" | "actionMemberGrant" | "actionMemberRevoke" | "actionMemberPromote"> = {
  "brand.profile.update": "actionProfileUpdate",
  "brand.member.grant": "actionMemberGrant",
  "brand.member.revoke": "actionMemberRevoke",
  "brand.member.promote": "actionMemberPromote",
};

export default async function AdminBrandDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { user } = await requireSession();
  const { id } = await params;
  const locale = await getLocale();
  const t = await getTranslator("admin");
  const messages = getMessages(locale).admin;

  let loaded: Awaited<ReturnType<typeof loadAdminBrandDetail>> | null = null;
  let unavailable = false;
  try {
    loaded = await loadAdminBrandDetail(getConnection(), user.id, id);
  } catch {
    unavailable = true;
  }

  if (unavailable || !loaded) {
    return (
      <div className="min-w-0 space-y-6">
        <header className="space-y-3">
          <Shield className="size-7 text-primary" aria-hidden="true" />
          <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        </header>
        <section role="alert" className="space-y-3 rounded-xl border bg-card p-5">
          <p className="font-medium">{t("SERVICE_UNAVAILABLE")}</p>
          <Button asChild className={actionClass}>
            <a href={`/dashboard/admin/brands/${encodeURIComponent(id)}`}>{t("reload")}</a>
          </Button>
        </section>
      </div>
    );
  }

  if (loaded.status === "denied") {
    if (loaded.error === "NOT_FOUND" || loaded.error === "INVALID_INPUT") notFound();
    return (
      <div className="min-w-0 space-y-6">
        <header className="space-y-3">
          <Shield className="size-7 text-primary" aria-hidden="true" />
          <h1 className="text-2xl font-semibold tracking-tight">{t("deniedTitle")}</h1>
          <p className="max-w-2xl text-sm leading-7 text-muted-foreground">{t("deniedDescription")}</p>
        </header>
        <section role="status" className="rounded-xl border bg-card p-5">
          <p className="font-medium">{t(loaded.error)}</p>
        </section>
        <Button asChild variant="outline" className={actionClass}>
          <Link href="/dashboard" prefetch={false}><ArrowLeft aria-hidden="true" />{t("backWorkspace")}</Link>
        </Button>
      </div>
    );
  }

  const { brand, owner, group, counts, members, audits } = loaded.detail;
  const active = brand.status === "active" && !brand.frozenAt;
  const statusLabel = brand.frozenAt
    ? t("statusFrozen")
    : brand.status === "archived"
      ? t("statusArchived")
      : t("statusActive");
  const brandQuery = `brandId=${encodeURIComponent(brand.id)}`;

  return (
    <div className="min-w-0 space-y-8">
      <header className="min-w-0 space-y-3">
        <Link
          href="/dashboard/admin"
          prefetch={false}
          className="inline-flex items-center gap-2 rounded-sm text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          {t("backList")}
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight wrap-anywhere">
            {t("detailTitle", { name: brand.fields.name })}
          </h1>
          <Badge variant={active ? "secondary" : "outline"}>{statusLabel}</Badge>
          <Badge variant="outline">
            {t("versionRevisionLabel", {
              version: formatNumber(locale, brand.entityVersion),
              revision: formatNumber(locale, brand.revision),
            })}
          </Badge>
        </div>
        <p className="max-w-3xl text-sm leading-7 text-muted-foreground">{t("detailDescription")}</p>
        <div className="grid gap-1 text-sm text-muted-foreground sm:grid-cols-2">
          <p className="wrap-anywhere">{t("ownerLabel", { name: owner.name, email: owner.email })}</p>
          <p className="wrap-anywhere">
            {group
              ? t("groupLabel", { name: group.name, kind: group.kind === "team" ? t("groupKindTeam") : t("groupKindPersonal") })
              : t("unassignedGroup")}
          </p>
        </div>
        <p className="max-w-3xl rounded-xl border bg-muted/40 px-4 py-3 text-sm leading-6 text-muted-foreground">
          {t("privacyBoundary")}
        </p>
      </header>

      <section aria-labelledby="admin-business-summary" className="min-w-0 space-y-3 rounded-xl border bg-card p-5">
        <h2 id="admin-business-summary" className="text-lg font-semibold">{t("businessSummaryHeading")}</h2>
        <p className="text-sm tabular-nums text-muted-foreground">
          {t("countsSummary", {
            observations: formatNumber(locale, counts.observations),
            contentVersions: formatNumber(locale, counts.contentVersions),
            reportSnapshots: formatNumber(locale, counts.reportSnapshots),
          })}
        </p>
        <nav aria-label={t("businessSummaryHeading")} className="flex flex-wrap gap-2">
          <Button asChild variant="outline" className={actionClass}>
            <Link href={`/dashboard/brands/${brand.id}`} prefetch={false}>{t("openBrandDetail")}</Link>
          </Button>
          <Button asChild variant="outline" className={actionClass}>
            <Link href={`/dashboard/monitoring/overview?${brandQuery}`} prefetch={false}>{t("openMonitoringOverview")}</Link>
          </Button>
          <Button asChild variant="outline" className={actionClass}>
            <Link href={`/dashboard/monitoring/answers?${brandQuery}`} prefetch={false}>{t("openMonitoringAnswers")}</Link>
          </Button>
          <Button asChild variant="outline" className={actionClass}>
            <Link href={`/dashboard/content?${brandQuery}`} prefetch={false}>{t("openContent")}</Link>
          </Button>
          <Button asChild variant="outline" className={actionClass}>
            <Link href={`/dashboard/reports?${brandQuery}`} prefetch={false}>{t("openReports")}</Link>
          </Button>
        </nav>
      </section>

      {active && <BrandQuotaMaintenance actorId={user.id} brandId={brand.id} locale={locale} />}

      <AdminBrandProfileForm
        key={brand.id}
        brandId={brand.id}
        revision={brand.revision}
        active={active}
        fields={brand.fields}
        messages={messages}
      />

      <AdminBrandMembersPanel
        key={brand.id}
        brandId={brand.id}
        active={active}
        members={members}
        messages={messages}
      />

      <section aria-labelledby="admin-brand-audits-heading" className="min-w-0 space-y-4">
        <h2 id="admin-brand-audits-heading" className="text-lg font-semibold">{t("auditHeading")}</h2>
        {audits.length === 0 ? (
          <p className="rounded-xl border border-dashed bg-card p-6 text-sm text-muted-foreground">{t("auditEmpty")}</p>
        ) : (
          <ul className="space-y-3">
            {audits.map((entry) => (
              <li key={entry.id} className="min-w-0 space-y-1.5 rounded-xl border bg-card p-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{t(auditActionKeys[entry.action])}</span>
                  <Badge variant={entry.crossGroup ? "secondary" : "outline"}>
                    {entry.crossGroup ? t("auditCrossGroup") : t("auditSameGroup")}
                  </Badge>
                </div>
                <p className="wrap-anywhere text-muted-foreground">
                  {t("auditActor", { name: entry.actorName, email: entry.actorEmail, id: entry.actorId })}
                </p>
                {entry.targetGroupId && (
                  <p className="wrap-anywhere text-muted-foreground">
                    {t("auditTargetGroup", { name: entry.targetGroupName ?? entry.targetGroupId, id: entry.targetGroupId })}
                  </p>
                )}
                {entry.targetUserId && (
                  <p className="wrap-anywhere text-muted-foreground">
                    {t("auditTargetUser", {
                      name: entry.targetUserName ?? entry.targetUserId,
                      email: entry.targetUserEmail ?? "",
                      id: entry.targetUserId,
                    })}
                  </p>
                )}
                <p className="break-all text-xs text-muted-foreground">{t("auditSummary", { summary: entry.summary })}</p>
                <p className="text-xs text-muted-foreground">
                  {t("auditOccurredAt", { time: formatDateTime(locale, new Date(entry.occurredAt)) })}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
