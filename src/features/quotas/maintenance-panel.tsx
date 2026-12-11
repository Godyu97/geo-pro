import "server-only";

import { getConnection } from "@/lib/db/connection";
import type { Locale } from "@/lib/i18n/locale";
import { getMessages, getTranslator } from "@/lib/i18n/server";
import { currentMaintenanceAccess } from "../maintenance/service";
import { QuotaDao } from "./dao";
import { quotaKinds } from "./contracts";
import { QuotaMaintenanceForm } from "./maintenance-form";

export async function BrandQuotaMaintenance({ actorId, brandId, locale }: { actorId: string; brandId: string; locale: Locale }) {
  const access = await currentMaintenanceAccess("quotas.manage");
  if (access.status === "denied") return null;
  const t = await getTranslator("quotas");
  const items = access.status === "allowed" ? await new QuotaDao(getConnection()).brandSummary(brandId).catch(() => null) : null;
  return (
    <section id="quota-management" aria-labelledby="quota-management-title" className="min-w-0 space-y-4 rounded-xl border bg-card p-5">
      <h2 id="quota-management-title" className="text-lg font-semibold">{t("manageTitle")}</h2>
      {!items?.length ? <p role="alert" className="text-sm text-muted-foreground">{t("SERVICE_UNAVAILABLE")}</p> : (
        <>
          <p className="text-sm text-muted-foreground">{t("manageDescription")}</p>
          <div className="grid min-w-0 gap-3 xl:grid-cols-2">
            {quotaKinds.map((kind) => <QuotaMaintenanceForm
              key={kind} actorId={actorId} brandId={brandId} kind={kind} locale={locale}
              initialGrant={items.find((item) => item.kind === kind)?.grant ?? null} messages={getMessages(locale).quotas}
            />)}
          </div>
        </>
      )}
    </section>
  );
}
