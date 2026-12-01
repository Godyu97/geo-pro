import Link from "next/link";
import { ArrowLeft, Shield } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { formatDateTime, formatNumber } from "@/lib/i18n/format";
import { getLocale, getTranslator } from "@/lib/i18n/server";
import { loadAdminWorkspace } from "./commands";
import type { AdminAuditAction } from "./contracts";

const actionClass = "h-auto min-h-10 max-w-full whitespace-normal py-2 text-left";
const selectClass = "h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export async function generateMetadata() {
  const t = await getTranslator("admin");
  return { title: t("title"), robots: { index: false, follow: false } };
}

function firstParam(value: string | string[] | undefined) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

const auditActionKeys: Record<AdminAuditAction, "actionProfileUpdate" | "actionMemberGrant" | "actionMemberRevoke" | "actionMemberPromote"> = {
  "brand.profile.update": "actionProfileUpdate",
  "brand.member.grant": "actionMemberGrant",
  "brand.member.revoke": "actionMemberRevoke",
  "brand.member.promote": "actionMemberPromote",
};

export default async function AdminConsolePage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { user } = await requireSession();
  const locale = await getLocale();
  const t = await getTranslator("admin");
  const raw = searchParams ? await searchParams : {};
  const query = {
    userQuery: firstParam(raw.userQuery),
    groupId: firstParam(raw.groupId),
    groupQuery: firstParam(raw.groupQuery),
    brandQuery: firstParam(raw.brandQuery),
    userId: firstParam(raw.userId),
  };

  let loaded: Awaited<ReturnType<typeof loadAdminWorkspace>> | null = null;
  let unavailable = false;
  try {
    loaded = await loadAdminWorkspace(getConnection(), user.id, query);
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
            <a href="/dashboard/admin">{t("reload")}</a>
          </Button>
        </section>
      </div>
    );
  }

  if (loaded.status === "denied") {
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

  const { brands, groups, audits, filter } = loaded;
  const hasFilters = Boolean(filter.userQuery || filter.groupId || filter.groupQuery || filter.brandQuery || filter.userId);

  return (
    <div className="min-w-0 space-y-8">
      <header className="min-w-0 space-y-3">
        <Shield className="size-7 text-primary" aria-hidden="true" />
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="max-w-3xl text-sm leading-7 text-muted-foreground">{t("description")}</p>
        <p className="max-w-3xl rounded-xl border bg-muted/40 px-4 py-3 text-sm leading-6 text-muted-foreground">
          {t("privacyBoundary")}
        </p>
        <Button asChild variant="outline" className={actionClass}>
          <Link href="/dashboard" prefetch={false}><ArrowLeft aria-hidden="true" />{t("backWorkspace")}</Link>
        </Button>
      </header>

      <section aria-labelledby="admin-search-heading" className="min-w-0 space-y-4 rounded-xl border bg-card p-5">
        <h2 id="admin-search-heading" className="text-lg font-semibold">{t("searchHeading")}</h2>
        <form key={JSON.stringify(filter)} method="get" action="/dashboard/admin" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="min-w-0 space-y-2">
            <Label htmlFor="admin-user-query">{t("userQueryLabel")}</Label>
            <Input
              id="admin-user-query"
              name="userQuery"
              defaultValue={filter.userQuery ?? ""}
              placeholder={t("userQueryPlaceholder")}
            />
          </div>
          <div className="min-w-0 space-y-2">
            <Label htmlFor="admin-group-select">{t("groupSelectLabel")}</Label>
            <select
              id="admin-group-select"
              name="groupId"
              defaultValue={filter.groupId ?? ""}
              className={selectClass}
            >
              <option value="">{t("allGroups")}</option>
              {groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.name} ({group.ownerEmail}) · {t("groupBrandsCount", { count: formatNumber(locale, group.brandCount) })}
                </option>
              ))}
            </select>
          </div>
          <div className="min-w-0 space-y-2">
            <Label htmlFor="admin-group-query">{t("groupQueryLabel")}</Label>
            <Input
              id="admin-group-query"
              name="groupQuery"
              defaultValue={filter.groupQuery ?? ""}
              placeholder={t("groupQueryPlaceholder")}
            />
          </div>
          <div className="min-w-0 space-y-2">
            <Label htmlFor="admin-brand-query">{t("brandQueryLabel")}</Label>
            <Input
              id="admin-brand-query"
              name="brandQuery"
              defaultValue={filter.brandQuery ?? ""}
              placeholder={t("brandQueryPlaceholder")}
            />
          </div>
          <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-4">
            <Button type="submit" className={actionClass}>{t("searchAction")}</Button>
            {hasFilters && (
              <Button asChild variant="outline" className={actionClass}>
                <Link href="/dashboard/admin" prefetch={false}>{t("clearFilters")}</Link>
              </Button>
            )}
          </div>
        </form>
      </section>

      <section aria-labelledby="admin-brands-heading" className="min-w-0 space-y-4">
        <h2 id="admin-brands-heading" className="text-lg font-semibold tabular-nums">
          {t("brandsHeading", { count: formatNumber(locale, brands.length) })}
        </h2>
        {brands.length === 0 ? (
          <p className="rounded-xl border border-dashed bg-card p-6 text-sm text-muted-foreground">{t("emptyBrands")}</p>
        ) : (
          <div className="grid gap-4">
            {brands.map((item) => {
              const statusLabel = item.frozenAt
                ? t("statusFrozen")
                : item.status === "archived"
                  ? t("statusArchived")
                  : t("statusActive");
              const groupKindLabel = item.groupKind === "team" ? t("groupKindTeam") : t("groupKindPersonal");
              const brandQuery = `brandId=${encodeURIComponent(item.brandId)}`;
              return (
                <Card key={item.brandId} className="min-w-0 py-0 shadow-none">
                  <CardContent className="space-y-4 p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <h3 className="text-base font-semibold wrap-anywhere">{item.name}</h3>
                        <p className="break-all text-xs text-muted-foreground">{item.brandId}</p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Badge variant={item.status === "active" && !item.frozenAt ? "secondary" : "outline"}>{statusLabel}</Badge>
                        <Badge variant="outline">
                          {t("versionRevisionLabel", {
                            version: formatNumber(locale, item.entityVersion),
                            revision: formatNumber(locale, item.revision),
                          })}
                        </Badge>
                      </div>
                    </div>
                    <div className="grid gap-1 text-sm text-muted-foreground sm:grid-cols-2">
                      <p className="wrap-anywhere">{t("ownerLabel", { name: item.ownerName, email: item.ownerEmail })}</p>
                      <p className="wrap-anywhere">
                        {item.groupName && item.groupKind
                          ? t("groupLabel", { name: item.groupName, kind: groupKindLabel })
                          : t("unassignedGroup")}
                      </p>
                      <p className="tabular-nums">{t("memberCountLabel", { count: formatNumber(locale, item.activeMemberCount) })}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button asChild className={actionClass}>
                        <Link href={`/dashboard/admin/brands/${item.brandId}`} prefetch={false}>{t("manageBrand")}</Link>
                      </Button>
                      <Button asChild variant="outline" className={actionClass}>
                        <Link href={`/dashboard/brands/${item.brandId}`} prefetch={false}>{t("openBrandDetail")}</Link>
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
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      <section aria-labelledby="admin-audits-heading" className="min-w-0 space-y-4">
        <h2 id="admin-audits-heading" className="text-lg font-semibold">{t("auditHeading")}</h2>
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
                <p className="wrap-anywhere text-muted-foreground">
                  {t("auditTargetBrand", { name: entry.targetBrandName, id: entry.targetBrandId })}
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
