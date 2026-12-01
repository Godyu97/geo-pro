PRAGMA foreign_keys=OFF;--> statement-breakpoint
ALTER TABLE `brand_delegation` RENAME TO `__old_brand_delegation`;--> statement-breakpoint
CREATE TABLE `brand_delegation` (
	`id` text PRIMARY KEY NOT NULL,
	`brand_id` text NOT NULL,
	`organization_id` text NOT NULL,
	`active` integer NOT NULL,
	`expires_at` text NOT NULL,
	`scope` text NOT NULL,
	`created_at` text NOT NULL,
	`expired_at` text,
	`allowed_actions` text DEFAULT 'read' NOT NULL,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "brand_delegation_state_check" CHECK("brand_delegation"."active" in (0, 1)
    and length("brand_delegation"."id") = 36
    and length("brand_delegation"."brand_id") = 36
    and length("brand_delegation"."organization_id") = 36
    and length("brand_delegation"."expires_at") between 20 and 40
    and length("brand_delegation"."created_at") between 20 and 40
    and length("brand_delegation"."scope") between 8 and 600
    and "brand_delegation"."scope" = lower("brand_delegation"."scope")
    and "brand_delegation"."scope" not glob '*[^-a-z0-9,]*'
    and "brand_delegation"."scope" not like '%,,%'
    and "brand_delegation"."scope" not like ',%'
    and "brand_delegation"."scope" not like '%,'
    and (("brand_delegation"."active" = 1 and "brand_delegation"."expired_at" is null)
      or ("brand_delegation"."active" = 0 and length("brand_delegation"."expired_at") between 20 and 40))),
	CONSTRAINT "brand_delegation_actions_check" CHECK("brand_delegation"."allowed_actions" in ('read', 'read,download', 'read,write', 'read,write,download'))
);--> statement-breakpoint
INSERT INTO `brand_delegation`("id", "brand_id", "organization_id", "active", "expires_at", "scope", "created_at", "expired_at", "allowed_actions") SELECT "id", "brand_id", "organization_id", "active", "expires_at", "scope", "created_at", "expired_at", 'read' FROM `__old_brand_delegation`;--> statement-breakpoint
ALTER TABLE `delegation_action` RENAME TO `__old_delegation_action`;--> statement-breakpoint
CREATE TABLE `delegation_action` (
	`id` text PRIMARY KEY NOT NULL,
	`delegation_id` text NOT NULL,
	`status` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`delegation_id`) REFERENCES `brand_delegation`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "delegation_action_state_check" CHECK("delegation_action"."status" in ('queued', 'stopped')
    and length("delegation_action"."id") = 36
    and length("delegation_action"."delegation_id") = 36
    and length("delegation_action"."created_at") between 20 and 40)
);--> statement-breakpoint
INSERT INTO `delegation_action`("id", "delegation_id", "status", "created_at") SELECT "id", "delegation_id", "status", "created_at" FROM `__old_delegation_action`;--> statement-breakpoint
DROP TABLE `__old_delegation_action`;--> statement-breakpoint
DROP TABLE `__old_brand_delegation`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `brand_delegation_pair_uidx` ON `brand_delegation` (`organization_id`,`brand_id`);--> statement-breakpoint
CREATE INDEX `brand_delegation_org_idx` ON `brand_delegation` (`organization_id`,`brand_id`);--> statement-breakpoint
CREATE INDEX `brand_delegation_brand_idx` ON `brand_delegation` (`brand_id`,`organization_id`) WHERE "brand_delegation"."active" = 1;--> statement-breakpoint
CREATE INDEX `delegation_action_delegation_idx` ON `delegation_action` (`delegation_id`,`status`);