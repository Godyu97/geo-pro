PRAGMA foreign_keys=OFF;--> statement-breakpoint
ALTER TABLE `sampling_plan` RENAME TO `__old_sampling_plan`;--> statement-breakpoint
CREATE TABLE `sampling_plan` (
	`id` text NOT NULL,
	`version` integer NOT NULL,
	`brand_id` text NOT NULL,
	`owner_id` text NOT NULL,
	`phase` text NOT NULL,
	`currency` text NOT NULL,
	`budget_minor` integer NOT NULL,
	`spent_minor` integer NOT NULL,
	`pending_minor` integer NOT NULL,
	`created_at` text NOT NULL,
	`trend_threshold_pp` real DEFAULT 10 NOT NULL,
	`prompt_set_id` text,
	`repeat_count` integer DEFAULT 1 NOT NULL,
	PRIMARY KEY(`id`, `version`),
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "sampling_plan_state_check" CHECK("sampling_plan"."version" > 0
    and "sampling_plan"."phase" in ('draft', 'active', 'paused', 'ended')
    and length("sampling_plan"."currency") = 3
    and "sampling_plan"."budget_minor" >= 0 and "sampling_plan"."spent_minor" >= 0 and "sampling_plan"."pending_minor" >= 0
    and "sampling_plan"."trend_threshold_pp" > 0
    and ("sampling_plan"."prompt_set_id" is null or length("sampling_plan"."prompt_set_id") = 36)
    and "sampling_plan"."repeat_count" between 1 and 3
    and length("sampling_plan"."owner_id") between 1 and 128
    and length("sampling_plan"."created_at") between 20 and 40)
);
--> statement-breakpoint
INSERT INTO `sampling_plan`("id", "version", "brand_id", "owner_id", "phase", "currency", "budget_minor", "spent_minor", "pending_minor", "created_at", "trend_threshold_pp", "prompt_set_id", "repeat_count") SELECT "id", "version", "brand_id", "owner_id", "phase", "currency", "budget_minor", "spent_minor", "pending_minor", "created_at", "trend_threshold_pp", NULL, 1 FROM `__old_sampling_plan`;--> statement-breakpoint
DROP TABLE `__old_sampling_plan`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `sampling_plan_owner_idx` ON `sampling_plan` (`brand_id`,`owner_id`,`id`);
