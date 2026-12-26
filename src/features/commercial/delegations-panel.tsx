"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { loginPath } from "@/lib/auth/return-to";
import { useLocale } from "@/lib/i18n/client";
import { formatDateTime, formatNumber } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/server";
import { createTranslator, type MessageParams } from "@/lib/i18n/translate";
import {
  delegationActionScopes,
  delegationActionScopeSchema,
  delegationErrors,
  delegationPortfolioStatuses,
  delegationPortfolioStatusSchema,
  parseDelegationActions,
  type DelegationActionScope,
  type DelegationError,
  type DelegationPortfolioStatus,
  type DelegationWorkspace,
  type ManagedDelegationView,
  type PortfolioRunStatus,
} from "./contracts.ts";

type Copy = Messages["delegations"];
type Translator = (key: keyof Copy, params?: MessageParams) => string;
type Notice = DelegationError | "saved" | "reasonGrant" | "statusQueued" | "statusStopped";

const actionClass = "h-auto min-h-10 max-w-full py-2 whitespace-normal aria-disabled:opacity-50";
const fieldClass = "h-10 w-full min-w-0 scroll-mt-20 rounded-lg border border-input bg-background px-2.5 text-sm focus-visible:outline-2 focus-visible:outline-ring";
const surfaceClass = "min-w-0 space-y-4 rounded-xl border bg-card p-4";
const emptyClass = "rounded-xl border border-dashed bg-card p-4 text-sm text-muted-foreground";
const sectionHeadingClass = "scroll-mt-20 rounded-sm text-lg font-semibold focus-visible:ring-2 focus-visible:ring-ring";
const portfolioStatusLabels = {
  active: "portfolioActive", expiring: "portfolioExpiring", expired: "statusExpired", revoked: "portfolioRevoked",
} as const satisfies Record<DelegationPortfolioStatus, keyof Copy>;
const portfolioLinks = [
  ["/dashboard/monitoring/overview", "openMonitoring"],
  ["/dashboard/content", "openContent"],
  ["/dashboard/reports", "openReports"],
] as const;

function errorFrom(payload: unknown): DelegationError {
  if (!payload || typeof payload !== "object" || !("error" in payload)) return "SERVICE_UNAVAILABLE";
  const error = payload.error;
  if (!error || typeof error !== "object" || !("code" in error) || typeof error.code !== "string") return "SERVICE_UNAVAILABLE";
  return Object.hasOwn(delegationErrors, error.code) ? error.code as DelegationError : "SERVICE_UNAVAILABLE";
}

function OperationNotice({ notice, t }: { notice: Notice | null; t: Translator }) {
  const isError = notice !== null && Object.hasOwn(delegationErrors, notice);
  return (
    <p role="status" className={isError ? "text-sm leading-6 text-destructive" : "text-sm leading-6 empty:sr-only"}>
      {notice && t(notice)}
    </p>
  );
}

function actionStatus(payload: unknown) {
  if (!payload || typeof payload !== "object" || !("action" in payload) || !("reason" in payload)) return null;
  const action = payload.action;
  if (!action || typeof action !== "object" || !("status" in action)) return null;
  if (action.status !== "queued" && action.status !== "stopped") return null;
  return { status: action.status, grant: payload.reason === "grant" };
}

function actionLabel(scope: DelegationActionScope, t: Translator) {
  if (scope === "write") return t("actionWrite");
  if (scope === "download") return t("actionDownload");
  return t("actionRead");
}

function formatUtc(locale: ReturnType<typeof useLocale>["locale"], value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : formatDateTime(locale, date, "UTC");
}

export function DelegationsPanel({ workspace, groups = [], now, initialBrandId, messages, runStatusLabels }: {
  workspace: DelegationWorkspace;
  groups?: { id: string; name: string; kind: "personal" | "team" }[];
  now: string;
  initialBrandId?: string;
  messages: Copy;
  runStatusLabels: Record<PortfolioRunStatus, string>;
}) {
  const { locale } = useLocale();
  const t = createTranslator(locale, messages);
  const readOnly = Boolean(workspace.readOnly);
  return (
    <div className="min-w-0 space-y-6">
      {!readOnly && groups.length > 0 && (
        <section className={surfaceClass} aria-labelledby="delegation-groups-heading">
          <h2 id="delegation-groups-heading" className="text-lg font-semibold">{t("yourGroups")}</h2>
          <ul className="space-y-2 text-sm">
            {groups.map((group) => (
              <li key={group.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2">
                <span className="font-medium wrap-anywhere">{group.name}</span>
                <span className="break-all text-xs text-muted-foreground">{t("groupIdValue")}: {group.id}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!readOnly && (workspace.brands.length === 0 ? <p className={emptyClass}>{t("noBrands")}</p> : (
        <DelegationForm key={initialBrandId} brands={workspace.brands} initialBrandId={initialBrandId} t={t} />
      ))}
      {!readOnly && <MembershipForm t={t} />}
      {!readOnly && <DelegationPortfolio workspace={workspace} runStatusLabels={runStatusLabels} t={t} />}
      <section className="space-y-3" aria-labelledby="delegation-managed-heading">
        <h2 id="delegation-managed-heading" tabIndex={-1} className={sectionHeadingClass}>{t(readOnly ? "brandHistoryTitle" : "managedTitle")}</h2>
        {workspace.managed.length === 0 ? <p className={emptyClass}>{t(readOnly ? "emptyBrandHistory" : "emptyManaged")}</p> : workspace.managed.map((row) => (
            <ManagedRow key={row.id} row={row}
              brandName={workspace.brandNames?.[row.brandId] ?? workspace.brands.find(({ id }) => id === row.brandId)?.name ?? row.brandId}
              expiry={formatUtc(locale, row.expiresAt)} expired={row.expiresAt <= now} readOnly={readOnly} t={t} />
        ))}
      </section>
    </div>
  );
}

function DelegationPortfolio({ workspace, runStatusLabels, t }: {
  workspace: DelegationWorkspace;
  runStatusLabels: Record<PortfolioRunStatus, string>;
  t: Translator;
}) {
  const { locale } = useLocale();
  const query = useSearchParams();
  const selectedStatus = delegationPortfolioStatusSchema.safeParse(query.get("status")).data;
  const selectedAction = delegationActionScopeSchema.safeParse(query.get("action")).data;
  const rows = workspace.portfolio.filter(({ status, delegationId }) =>
    (!selectedStatus || status === selectedStatus)
    && (!selectedAction || workspace.portfolioActions[delegationId]?.includes(selectedAction)));

  function setFilter(name: "status" | "action", value: string) {
    const url = new URL(window.location.href);
    if (value) url.searchParams.set(name, value);
    else url.searchParams.delete(name);
    window.history.replaceState(null, "", url);
  }

  return (
    <section className="space-y-3" aria-labelledby="delegation-portfolio-heading">
      <h2 id="delegation-portfolio-heading" tabIndex={-1} className={sectionHeadingClass}>{t("summary")}</h2>
      {workspace.portfolio.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block min-w-0 space-y-1 text-sm">
            <span>{t("filterStatus")}</span>
            <select className={fieldClass} value={selectedStatus ?? ""} onChange={(event) => setFilter("status", event.target.value)}>
              <option value="">{t("allStatuses")}</option>
              {delegationPortfolioStatuses.map((status) => (
                <option key={status} value={status}>{t(portfolioStatusLabels[status])}</option>
              ))}
            </select>
          </label>
          <label className="block min-w-0 space-y-1 text-sm">
            <span>{t("allowedActions")}</span>
            <select className={fieldClass} value={selectedAction ?? ""} onChange={(event) => setFilter("action", event.target.value)}>
              <option value="">{t("allActions")}</option>
              {delegationActionScopes.map((scope) => <option key={scope} value={scope}>{actionLabel(scope, t)}</option>)}
            </select>
          </label>
        </div>
      )}
      <p role="status" className="text-sm text-muted-foreground">
        {t("portfolioCount", { count: formatNumber(locale, rows.length), total: formatNumber(locale, workspace.portfolio.length) })}
      </p>
      {rows.length === 0 && <p className={emptyClass}>{t(workspace.portfolio.length ? "emptyFilteredPortfolio" : "emptyPortfolio")}</p>}
      {rows.map((row) => (
        <article key={row.delegationId} aria-labelledby={`delegation-portfolio-${row.delegationId}`} className={surfaceClass}>
          <h3 id={`delegation-portfolio-${row.delegationId}`} className="text-sm font-medium [overflow-wrap:anywhere]">
            {row.summary === "visible" ? row.brandName ?? row.brandId : row.brandId}
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={row.status === "expiring" ? "secondary" : "outline"}>{t(portfolioStatusLabels[row.status])}</Badge>
            <Badge variant={row.summary === "visible" ? "secondary" : "outline"}>{t(row.summary === "visible" ? "summaryVisible" : "summaryBlocked")}</Badge>
            {row.summary === "visible" && workspace.portfolioActions[row.delegationId]?.map((scope) => (
              <Badge key={scope} variant="outline">{actionLabel(scope, t)}</Badge>
            ))}
          </div>
          {row.summary === "visible" && (
            <>
              <dl className="grid gap-3 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-muted-foreground">{t("expiresAtUtc")}</dt>
                  <dd><time dateTime={row.expiresAt}>{formatUtc(locale, row.expiresAt)}</time></dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t("latestRunStatus")}</dt>
                  <dd>{row.latestRunStatus ? runStatusLabels[row.latestRunStatus] : t("noRun")}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t("latestSnapshotAt")}</dt>
                  <dd>{row.latestSnapshotAt ? (
                    <time dateTime={row.latestSnapshotAt}>{formatUtc(locale, row.latestSnapshotAt)}</time>
                  ) : t("noSnapshot")}</dd>
                </div>
              </dl>
              <div className="flex flex-wrap gap-2">
                <Button asChild variant="outline" className={actionClass}>
                  <Link href={`/dashboard/brands/${row.brandId}`} prefetch={false}>{t("openBrand")}</Link>
                </Button>
                {portfolioLinks.map(([path, label]) => (
                  <Button key={path} asChild variant="outline" className={actionClass}>
                    <Link href={`${path}?brandId=${encodeURIComponent(row.brandId)}`} prefetch={false}>{t(label)}</Link>
                  </Button>
                ))}
              </div>
            </>
          )}
          {row.summary === "visible" && row.evidenceIds.length > 0 ? (
            <div className="space-y-1">
              <h4 className="text-sm font-medium">{t("evidence")}</h4>
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {row.evidenceIds.map((id) => <li key={id} className="break-all">{id}</li>)}
              </ul>
            </div>
          ) : <p className="text-sm text-muted-foreground">{t("noEvidence")}</p>}
          <div className="space-y-2">
            <h4 className="text-sm font-medium">{t("actions")}</h4>
            {workspace.actions.filter((action) => action.delegationId === row.delegationId).map((action) => (
              <ActionButton key={action.id} actionId={action.id} status={action.status} t={t} />
            ))}
          </div>
        </article>
      ))}
    </section>
  );
}

function MembershipForm({ t }: { t: Translator }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setPending(true);
    setNotice(null);
    try {
      const response = await fetch("/api/settings/delegations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: String(data.get("organizationId") ?? "").trim(),
          userId: String(data.get("userId") ?? "").trim(),
        }),
      });
      if (!response.ok) {
        if (response.status === 401) {
          window.location.replace(loginPath("/dashboard/settings/delegations", "session-required"));
          return;
        }
        setNotice(errorFrom(await response.json()));
        return;
      }
      setNotice("saved");
      form.reset();
      router.refresh();
    } catch {
      setNotice("SERVICE_UNAVAILABLE");
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} aria-labelledby="delegation-membership-form" className={surfaceClass}>
      <h2 id="delegation-membership-form" className="text-lg font-semibold">{t("membershipTitle")}</h2>
      <label className="block space-y-1 text-sm" htmlFor="delegation-organization">
        <span>{t("organizationId")}</span>
        <Input id="delegation-organization" name="organizationId" required maxLength={36} autoComplete="off" className="scroll-mt-20" />
      </label>
      <label className="block space-y-1 text-sm" htmlFor="delegation-user">
        <span>{t("userId")}</span>
        <Input id="delegation-user" name="userId" required maxLength={128} autoComplete="off" />
      </label>
      <Button type="submit" aria-disabled={pending} className={actionClass}>{pending ? t("saving") : t("registerMembership")}</Button>
      <OperationNotice notice={notice} t={t} />
    </form>
  );
}

function DelegationForm({ brands, initialBrandId, t }: {
  brands: { id: string; name: string }[];
  initialBrandId?: string;
  t: Translator;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setPending(true);
    setNotice(null);
    try {
      const selectedActions: DelegationActionScope[] = ["read"];
      for (const value of data.getAll("actions")) {
        if (value === "write" || value === "download") selectedActions.push(value);
      }
      const response = await fetch("/api/settings/delegations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brandId: String(data.get("brandId") ?? ""),
          organizationId: String(data.get("organizationId") ?? "").trim(),
          expiresAt: String(data.get("expiresAt") ?? "").trim(),
          scope: String(data.get("scope") ?? "").trim(),
          actions: selectedActions,
        }),
      });
      if (!response.ok) {
        if (response.status === 401) {
          const path = "/dashboard/settings/delegations";
          window.location.replace(loginPath(initialBrandId ? `${path}?brandId=${encodeURIComponent(initialBrandId)}` : path, "session-required"));
          return;
        }
        setNotice(errorFrom(await response.json()));
        return;
      }
      setNotice("saved");
      form.reset();
      router.refresh();
    } catch {
      setNotice("SERVICE_UNAVAILABLE");
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} aria-labelledby="delegation-registration-form" className={surfaceClass}>
      <h2 id="delegation-registration-form" className="text-lg font-semibold">{t("delegationTitle")}</h2>
      <label className="block space-y-1 text-sm" htmlFor="delegation-brand">
        <span>{t("brand")}</span>
        <select id="delegation-brand" name="brandId" required defaultValue={initialBrandId} className={fieldClass}>
          {initialBrandId === "" && <option value="" disabled>{t("chooseBrand")}</option>}
          {brands.map((brand) => <option key={brand.id} value={brand.id}>{brand.name}</option>)}
        </select>
      </label>
      <div className="space-y-1 text-sm">
        <label htmlFor="delegation-target-org">{t("organizationId")}</label>
        <Input id="delegation-target-org" name="organizationId" required maxLength={36} autoComplete="off" aria-describedby="delegation-org-hint" />
        <p id="delegation-org-hint" className="text-muted-foreground">{t("organizationHint")}</p>
      </div>
      <label className="block space-y-1 text-sm" htmlFor="delegation-expires">
        <span>{t("expiresAtUtc")}</span>
        <Input id="delegation-expires" name="expiresAt" required maxLength={40} autoComplete="off" placeholder="YYYY-MM-DDTHH:mm:ss.sssZ" />
      </label>
      <div className="space-y-1 text-sm">
        <label htmlFor="delegation-scope">{t("scope")}</label>
        <Input id="delegation-scope" name="scope" required maxLength={600} autoComplete="off" aria-describedby="delegation-scope-hint" />
        <p id="delegation-scope-hint" className="text-muted-foreground">{t("scopeHint")}</p>
      </div>
      <fieldset className="space-y-2 text-sm">
        <legend className="font-medium">{t("allowedActions")}</legend>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked disabled className="size-4" />
          <span>{t("actionRead")}</span>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="actions" value="write" className="size-4" />
          <span>{t("actionWrite")}</span>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="actions" value="download" className="size-4" />
          <span>{t("actionDownload")}</span>
        </label>
      </fieldset>
      <Button type="submit" aria-disabled={pending} className={actionClass}>{pending ? t("saving") : t("registerDelegation")}</Button>
      <OperationNotice notice={notice} t={t} />
    </form>
  );
}

function ActionButton({ actionId, status, t }: { actionId: string; status: "queued" | "stopped"; t: Translator }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  async function execute() {
    if (pending) return;
    setPending(true);
    setNotice(null);
    try {
      const response = await fetch(`/api/settings/delegations/actions/${actionId}/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (!response.ok) {
        if (response.status === 401) {
          window.location.replace(loginPath("/dashboard/settings/delegations", "session-required"));
          return;
        }
        setNotice(errorFrom(await response.json()));
        return;
      }
      const outcome = actionStatus(await response.json());
      if (!outcome) {
        setNotice("SERVICE_UNAVAILABLE");
        return;
      }
      if (outcome.grant) setNotice("reasonGrant");
      else setNotice(outcome.status === "queued" ? "statusQueued" : "statusStopped");
      router.refresh();
    } catch {
      setNotice("SERVICE_UNAVAILABLE");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button type="button" variant="outline" disabled={status === "stopped"} aria-disabled={pending} className={actionClass} onClick={() => void execute()}>
        {pending ? t("saving") : t("execute")}
      </Button>
      <span className="text-sm text-muted-foreground">{status === "queued" ? t("statusQueued") : t("statusStopped")}</span>
      <OperationNotice notice={notice} t={t} />
    </div>
  );
}

function ManagedRow({ row, brandName, expiry, expired, readOnly = false, t }: {
  row: ManagedDelegationView;
  brandName: string;
  expiry: string;
  expired: boolean;
  readOnly?: boolean;
  t: Translator;
}) {
  const router = useRouter();
  const heading = useRef<HTMLHeadingElement>(null);
  const expiredOnClose = useRef(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [confirming, setConfirming] = useState(false);
  const titleId = `delegation-managed-${row.id}`;
  const ended = row.active === 0 || notice === "saved";
  const status = ended ? "statusEnded" : expired ? "statusExpired" : "statusActive";

  async function expire() {
    if (pending || ended) return;
    setPending(true);
    setNotice(null);
    try {
      const response = await fetch(`/api/settings/delegations/${row.id}/expire`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (!response.ok) {
        if (response.status === 401) {
          window.location.replace(loginPath("/dashboard/settings/delegations", "session-required"));
          return;
        }
        setNotice(errorFrom(await response.json()));
        return;
      }
      setNotice("saved");
      expiredOnClose.current = true;
      setConfirming(false);
      router.refresh();
    } catch {
      setNotice("SERVICE_UNAVAILABLE");
    } finally {
      setPending(false);
    }
  }

  const allowedScopes = parseDelegationActions(row.allowedActions);

  return (
    <article aria-labelledby={titleId} className={surfaceClass}>
      <h3 id={titleId} ref={heading} tabIndex={-1} className={`${sectionHeadingClass} [overflow-wrap:anywhere]`}>{brandName}</h3>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={status === "statusActive" ? "secondary" : "outline"}>{t(status)}</Badge>
        {allowedScopes.map((scope) => (
          <Badge key={scope} variant="outline">{actionLabel(scope, t)}</Badge>
        ))}
      </div>
      <dl className="space-y-1 text-sm [overflow-wrap:anywhere]">
        <dt className="font-medium">{t("organizationId")}</dt>
        <dd>{row.organizationId}</dd>
        <dt className="font-medium">{t("expiresAtUtc")}</dt>
        <dd><time dateTime={row.expiresAt} title={row.expiresAt}>{expiry}</time></dd>
      </dl>
      {!readOnly && !confirming && <OperationNotice notice={notice} t={t} />}
      {!readOnly && (
        <Dialog open={confirming} onOpenChange={(open) => {
          if (pending) return;
          setNotice(null);
          setConfirming(open);
        }}>
          {!ended && (
            <DialogTrigger asChild>
              <Button type="button" variant="outline" className={actionClass}>{t("expire")}</Button>
            </DialogTrigger>
          )}
          <DialogContent showCloseButton={false} className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
            onCloseAutoFocus={(event) => {
              if (!expiredOnClose.current) return;
              event.preventDefault();
              heading.current?.focus();
            }}>
            <DialogHeader>
              <DialogTitle>{t("expire")}</DialogTitle>
              <DialogDescription>{t("expireImpact")}</DialogDescription>
            </DialogHeader>
            <OperationNotice notice={notice} t={t} />
            <DialogFooter className="flex-col">
              <DialogClose asChild>
                <Button type="button" variant="outline" aria-disabled={pending} className={actionClass}>{t("cancel")}</Button>
              </DialogClose>
              <Button type="button" variant="destructive" aria-disabled={pending} className={actionClass} onClick={() => void expire()}>
                {pending ? t("saving") : t("confirmExpiry")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </article>
  );
}
