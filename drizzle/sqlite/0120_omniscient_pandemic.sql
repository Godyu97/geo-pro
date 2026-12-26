CREATE TABLE `brand_owned_asset` (
	`id` text PRIMARY KEY NOT NULL,
	`brand_id` text NOT NULL,
	`owner_id` text NOT NULL,
	`record_type` text NOT NULL,
	`raw_url` text NOT NULL,
	`normalized_target` text NOT NULL,
	`platform_name` text NOT NULL,
	`proof_note` text NOT NULL,
	`status` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`revoked_by` text,
	`revoked_at` text,
	`revoke_reason` text,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`owner_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "brand_owned_asset_state_check" CHECK(length("brand_owned_asset"."id") = 36
    and length("brand_owned_asset"."brand_id") = 36
    and length("brand_owned_asset"."owner_id") between 1 and 128
    and length("brand_owned_asset"."created_by") between 1 and 128
    and "brand_owned_asset"."record_type" in ('owned_domain', 'owned_account')
    and length("brand_owned_asset"."raw_url") between 1 and 2048
    and length("brand_owned_asset"."normalized_target") between 1 and 2048
    and length("brand_owned_asset"."platform_name") between 1 and 80
    and length("brand_owned_asset"."proof_note") between 2 and 500
    and "brand_owned_asset"."status" in ('active', 'revoked')
    and length("brand_owned_asset"."created_at") between 20 and 40
    and (
      ("brand_owned_asset"."status" = 'active' and "brand_owned_asset"."revoked_at" is null and "brand_owned_asset"."revoked_by" is null and "brand_owned_asset"."revoke_reason" is null)
      or ("brand_owned_asset"."status" = 'revoked'
        and "brand_owned_asset"."revoked_at" is not null and length("brand_owned_asset"."revoked_at") between 20 and 40
        and "brand_owned_asset"."revoked_by" is not null and length("brand_owned_asset"."revoked_by") between 1 and 128
        and ("brand_owned_asset"."revoke_reason" is null or length("brand_owned_asset"."revoke_reason") <= 500))
    ))
);
--> statement-breakpoint
CREATE INDEX `brand_owned_asset_brand_status_idx` ON `brand_owned_asset` (`brand_id`,`status`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `brand_owned_asset_owner_brand_idx` ON `brand_owned_asset` (`owner_id`,`brand_id`,`created_at`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `brand_owned_asset_active_target_uidx` ON `brand_owned_asset` (`brand_id`,`record_type`,`normalized_target`) WHERE "brand_owned_asset"."status" = 'active';