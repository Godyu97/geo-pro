import Link from "next/link";
import { notFound } from "next/navigation";
import { WorkspaceJump } from "@/components/layout/workspace-jump";
import { WorkspaceReadError, workspaceActionClass } from "@/components/layout/workspace-read-error";
import { Button } from "@/components/ui/button";
import { brandIdSchema } from "@/features/brands/contracts";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { getLocale, getMessages, getTranslator } from "@/lib/i18n/server";
import { loadOwnedLabels } from "../team-access/commands.ts";
import { ApprovalPolicyPanel } from "./approval-policy-panel";
import { listApprovalPolicies } from "./commands.ts";

const entry = "/dashboard/settings/approval-policy";
const settingsHref = "/dashboard/settings";
const teamHref = "/dashboard/settings/team";

export async function generateMetadata() {
  const t = await getTranslator("approvalPolicy");
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function ApprovalPolicyPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { user } = await requireSession();
  const params = searchParams ? await searchParams : {};
  const rawBrandId = params.brandId;
  if (Array.isArray(rawBrandId)) notFound();
  const requestedBrandId = typeof rawBrandId === "string" ? rawBrandId : undefined;
  if (requestedBrandId !== undefined && !brandIdSchema.safeParse(requestedBrandId).success) notFound();
  const brandQuery = requestedBrandId ? `?brandId=${encodeURIComponent(requestedBrandId)}` : "";
  const returnPath = `${entry}${brandQuery}`;
  const backSettingsHref = `${settingsHref}${brandQuery}`;
  const locale = await getLocale();
  const messages = getMessages(locale).approvalPolicy;
  let loaded;
  try {
    const db = getConnection();
    const result = await listApprovalPolicies(db, user.id, requestedBrandId);
    const labels = result ? await loadOwnedLabels(db, result.policies.map(({ brandId }) => brandId)) : [];
    loaded = { result, labels };
  } catch {
    return <WorkspaceReadError title={messages.title} message={messages.SERVICE_UNAVAILABLE} reloadHref={returnPath}
      backHref={backSettingsHref} backLabel={messages.backSettings} logEvent="approval-policy-page-unavailable" />;
  }

  if (!loaded.result) notFound();
  const { result, labels } = loaded;
  const primary = result.policies.length > 0
    ? <WorkspaceJump href="#approval-policies">{messages.viewPolicies}</WorkspaceJump>
    : <Link href="/dashboard/brands" prefetch={false}>{messages.openBrands}</Link>;
  return (
    <div className="min-w-0 space-y-6">
      <header className="min-w-0 space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">{messages.title}</h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">{messages.description}</p>
        <div className="flex flex-wrap gap-2">
          <Button asChild className={workspaceActionClass}>{primary}</Button>
          <Button asChild variant="outline" className={workspaceActionClass}>
            <Link href={teamHref} prefetch={false}>{messages.backTeam}</Link>
          </Button>
          {requestedBrandId && (
            <Button asChild variant="outline" className={workspaceActionClass}>
              <Link href={entry} prefetch={false}>{messages.viewAllBrands}</Link>
            </Button>
          )}
          <Button asChild variant="outline" className={workspaceActionClass}>
            <Link href={backSettingsHref} prefetch={false}>{messages.backSettings}</Link>
          </Button>
        </div>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">{messages.fixtureNote}</p>
      </header>
      <ApprovalPolicyPanel labels={labels} policies={result.policies} messages={messages} returnPath={returnPath} />
    </div>
  );
}
