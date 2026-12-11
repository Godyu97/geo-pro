import "server-only";

import { isRedisCacheConfigured } from "@/lib/cache/store";
import { parseDatabaseConfig } from "@/lib/db/config";
import { getTranslator } from "@/lib/i18n/server";
import { parseStorageEnvironment } from "@/lib/storage/config";

export async function InfrastructureStatus({ databaseReadable }: { databaseReadable: boolean }) {
  const t = await getTranslator("capabilities");
  const storage = parseStorageEnvironment();
  const database = databaseReadable ? "databaseReadable"
    : parseDatabaseConfig(process.env).success ? "databaseUnavailable" : "serviceUnconfigured";
  const storageConfigured = storage.success && !storage.data.browserEndpointInvalid;
  return (
    <dl className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground">
      <div className="flex gap-1.5"><dt>{t("databaseStatus")}</dt><dd>{t(database)}</dd></div>
      <div className="flex gap-1.5"><dt>{t("storageStatus")}</dt><dd>{t(storageConfigured ? "serviceConfigured" : "serviceUnconfigured")}</dd></div>
      <div className="flex gap-1.5"><dt>{t("cacheStatus")}</dt><dd>{t(isRedisCacheConfigured() ? "serviceConfigured" : "serviceUnconfigured")}</dd></div>
    </dl>
  );
}
