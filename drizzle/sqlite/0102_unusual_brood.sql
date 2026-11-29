PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_brand_delivery` (
	`id` text PRIMARY KEY NOT NULL,
	`brand_id` text NOT NULL,
	`owner_id` text NOT NULL,
	`title` text NOT NULL,
	`status` text NOT NULL,
	`dispute_reason` text,
	`created_at` text NOT NULL,
	`snapshot_id` text,
	`export_job_id` text,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`owner_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`snapshot_id`) REFERENCES `report_snapshot`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`export_job_id`) REFERENCES `content_export_job`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "brand_delivery_state_check" CHECK("__new_brand_delivery"."status" in ('pending', 'accepted', 'disputed')
    and (("__new_brand_delivery"."status" = 'disputed' and "__new_brand_delivery"."dispute_reason" is not null and length("__new_brand_delivery"."dispute_reason") between 1 and 500)
      or ("__new_brand_delivery"."status" in ('pending', 'accepted') and "__new_brand_delivery"."dispute_reason" is null))
    and length("__new_brand_delivery"."title") between 1 and 120
    and length("__new_brand_delivery"."id") = 36
    and length("__new_brand_delivery"."brand_id") = 36
    and length("__new_brand_delivery"."owner_id") between 1 and 128
    and ("__new_brand_delivery"."snapshot_id" is null or length("__new_brand_delivery"."snapshot_id") = 36)
    and ("__new_brand_delivery"."export_job_id" is null or length("__new_brand_delivery"."export_job_id") = 36)
    and length("__new_brand_delivery"."created_at") between 20 and 40)
);
--> statement-breakpoint
INSERT INTO `__new_brand_delivery`("id", "brand_id", "owner_id", "title", "status", "dispute_reason", "created_at", "snapshot_id", "export_job_id") SELECT "id", "brand_id", "owner_id", "title", "status", "dispute_reason", "created_at", NULL, NULL FROM `brand_delivery`;--> statement-breakpoint
DROP TABLE `brand_delivery`;--> statement-breakpoint
CREATE TABLE `brand_delivery` (
	`id` text PRIMARY KEY NOT NULL,
	`brand_id` text NOT NULL,
	`owner_id` text NOT NULL,
	`title` text NOT NULL,
	`status` text NOT NULL,
	`dispute_reason` text,
	`created_at` text NOT NULL,
	`snapshot_id` text,
	`export_job_id` text,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`owner_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`snapshot_id`) REFERENCES `report_snapshot`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`export_job_id`) REFERENCES `content_export_job`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "brand_delivery_state_check" CHECK("brand_delivery"."status" in ('pending', 'accepted', 'disputed')
    and (("brand_delivery"."status" = 'disputed' and "brand_delivery"."dispute_reason" is not null and length("brand_delivery"."dispute_reason") between 1 and 500)
      or ("brand_delivery"."status" in ('pending', 'accepted') and "brand_delivery"."dispute_reason" is null))
    and length("brand_delivery"."title") between 1 and 120
    and length("brand_delivery"."id") = 36
    and length("brand_delivery"."brand_id") = 36
    and length("brand_delivery"."owner_id") between 1 and 128
    and ("brand_delivery"."snapshot_id" is null or length("brand_delivery"."snapshot_id") = 36)
    and ("brand_delivery"."export_job_id" is null or length("brand_delivery"."export_job_id") = 36)
    and length("brand_delivery"."created_at") between 20 and 40)
);--> statement-breakpoint
INSERT INTO `brand_delivery` SELECT * FROM `__new_brand_delivery`;--> statement-breakpoint
DROP TABLE `__new_brand_delivery`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `brand_delivery_owner_idx` ON `brand_delivery` (`owner_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `brand_delivery_brand_idx` ON `brand_delivery` (`brand_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `brand_delivery_snapshot_idx` ON `brand_delivery` (`snapshot_id`);--> statement-breakpoint
CREATE INDEX `brand_delivery_export_job_idx` ON `brand_delivery` (`export_job_id`);
