CREATE TABLE `__old_assistant_plan_item` AS SELECT id, plan_id, brand_id, owner_id, position, action_text, fact_version_id, fact_current, status, block_reason, created_at, updated_at FROM `assistant_plan_item`;
--> statement-breakpoint
DROP TABLE `assistant_plan_item`;
--> statement-breakpoint
CREATE TABLE `assistant_plan_item` (
	`id` text PRIMARY KEY NOT NULL,
	`plan_id` text NOT NULL,
	`brand_id` text NOT NULL,
	`owner_id` text NOT NULL,
	`position` integer NOT NULL,
	`action_text` text NOT NULL,
	`fact_version_id` text,
	`fact_current` integer NOT NULL,
	`status` text NOT NULL,
	`block_reason` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`source_json` text,
	FOREIGN KEY (`plan_id`) REFERENCES `assistant_plan`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`brand_id`,`fact_version_id`) REFERENCES `brand_fact_version`(`brand_id`,`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "assistant_plan_item_state_check" CHECK("assistant_plan_item"."position" between 1 and 5
    and "assistant_plan_item"."fact_current" in (0, 1)
    and "assistant_plan_item"."status" in ('draft', 'confirmed', 'executed', 'blocked')
    and (
      ("assistant_plan_item"."status" = 'blocked' and "assistant_plan_item"."block_reason" = 'fact_stale')
      or ("assistant_plan_item"."status" <> 'blocked' and "assistant_plan_item"."block_reason" is null)
    )
    and length("assistant_plan_item"."action_text") between 1 and 200
    and (
      ("assistant_plan_item"."source_json" is null and "assistant_plan_item"."fact_version_id" is not null
        and length("assistant_plan_item"."fact_version_id") between 1 and 64)
      or ("assistant_plan_item"."source_json" is not null and "assistant_plan_item"."fact_version_id" is null
        and "assistant_plan_item"."fact_current" = 0 and "assistant_plan_item"."status" in ('draft', 'confirmed'))
    )
    and length("assistant_plan_item"."owner_id") between 1 and 128
    and length("assistant_plan_item"."created_at") between 20 and 40
    and length("assistant_plan_item"."updated_at") between 20 and 40)
);
--> statement-breakpoint
INSERT INTO `assistant_plan_item` (id, plan_id, brand_id, owner_id, position, action_text, fact_version_id, fact_current, status, block_reason, created_at, updated_at) SELECT id, plan_id, brand_id, owner_id, position, action_text, fact_version_id, fact_current, status, block_reason, created_at, updated_at FROM `__old_assistant_plan_item`;
--> statement-breakpoint
DROP TABLE `__old_assistant_plan_item`;
--> statement-breakpoint
CREATE UNIQUE INDEX `assistant_plan_item_position_uidx` ON `assistant_plan_item` (`plan_id`,`position`);
--> statement-breakpoint
CREATE INDEX `assistant_plan_item_owner_idx` ON `assistant_plan_item` (`owner_id`,`plan_id`,`position`);
