import { sql } from "drizzle-orm";
import { check, index, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { user } from "./auth-schema.sqlite";
import { brand } from "./brand-schema.sqlite";

// Ledger of confirmed brand-owned domains and shared-platform official accounts/pages.
// Additions and revocations never overwrite brand_version history or report snapshots.
export const brandOwnedAsset = sqliteTable("brand_owned_asset", {
  id: text("id").primaryKey(),
  brandId: text("brand_id").notNull().references(() => brand.id, { onDelete: "cascade" }),
  ownerId: text("owner_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  recordType: text("record_type").notNull(),
  rawUrl: text("raw_url").notNull(),
  normalizedTarget: text("normalized_target").notNull(),
  platformName: text("platform_name").notNull(),
  proofNote: text("proof_note").notNull(),
  status: text("status").notNull(),
  createdBy: text("created_by").notNull().references(() => user.id, { onDelete: "cascade" }),
  createdAt: text("created_at").notNull(),
  revokedBy: text("revoked_by"),
  revokedAt: text("revoked_at"),
  revokeReason: text("revoke_reason"),
}, (table) => [
  index("brand_owned_asset_brand_status_idx").on(table.brandId, table.status, table.createdAt, table.id),
  index("brand_owned_asset_owner_brand_idx").on(table.ownerId, table.brandId, table.createdAt, table.id),
  uniqueIndex("brand_owned_asset_active_target_uidx")
    .on(table.brandId, table.recordType, table.normalizedTarget)
    .where(sql`${table.status} = 'active'`),
  check("brand_owned_asset_state_check", sql`length(${table.id}) = 36
    and length(${table.brandId}) = 36
    and length(${table.ownerId}) between 1 and 128
    and length(${table.createdBy}) between 1 and 128
    and ${table.recordType} in ('owned_domain', 'owned_account')
    and length(${table.rawUrl}) between 1 and 2048
    and length(${table.normalizedTarget}) between 1 and 2048
    and length(${table.platformName}) between 1 and 80
    and length(${table.proofNote}) between 2 and 500
    and ${table.status} in ('active', 'revoked')
    and length(${table.createdAt}) between 20 and 40
    and (
      (${table.status} = 'active' and ${table.revokedAt} is null and ${table.revokedBy} is null and ${table.revokeReason} is null)
      or (${table.status} = 'revoked'
        and ${table.revokedAt} is not null and length(${table.revokedAt}) between 20 and 40
        and ${table.revokedBy} is not null and length(${table.revokedBy}) between 1 and 128
        and (${table.revokeReason} is null or length(${table.revokeReason}) <= 500))
    )`),
]);
