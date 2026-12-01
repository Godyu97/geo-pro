CREATE TABLE `admin_brand_audit` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_id` text NOT NULL,
	`target_brand_id` text NOT NULL,
	`target_group_id` text,
	`target_user_id` text,
	`action` text NOT NULL,
	`cross_group` integer NOT NULL,
	`summary` text NOT NULL,
	`occurred_at` text NOT NULL,
	FOREIGN KEY (`actor_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`target_brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "admin_brand_audit_state_check" CHECK("admin_brand_audit"."action" in ('brand.profile.update', 'brand.member.grant', 'brand.member.revoke', 'brand.member.promote')
    and "admin_brand_audit"."cross_group" in (0, 1)
    and length("admin_brand_audit"."actor_id") between 1 and 128
    and length("admin_brand_audit"."target_brand_id") between 1 and 128
    and ("admin_brand_audit"."target_group_id" is null or length("admin_brand_audit"."target_group_id") between 1 and 128)
    and ("admin_brand_audit"."target_user_id" is null or length("admin_brand_audit"."target_user_id") between 1 and 128)
    and length("admin_brand_audit"."summary") between 1 and 500
    and length("admin_brand_audit"."occurred_at") between 20 and 40)
);
--> statement-breakpoint
CREATE INDEX `admin_brand_audit_brand_time_idx` ON `admin_brand_audit` (`target_brand_id`,`occurred_at`,`id`);--> statement-breakpoint
CREATE INDEX `admin_brand_audit_actor_time_idx` ON `admin_brand_audit` (`actor_id`,`occurred_at`,`id`);