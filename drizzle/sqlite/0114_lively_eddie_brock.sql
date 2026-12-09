CREATE TABLE `__old_intervention_batch_page` AS SELECT id, batch_id, brand_id, owner_id, page_key, verified_at, created_at, updated_at FROM `intervention_batch_page`;
--> statement-breakpoint
DROP TABLE `intervention_batch_page`;
--> statement-breakpoint
CREATE TABLE `intervention_batch_page` (
	`id` text PRIMARY KEY NOT NULL,
	`batch_id` text NOT NULL,
	`brand_id` text NOT NULL,
	`owner_id` text NOT NULL,
	`page_key` text NOT NULL,
	`verified_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`publication_id` text,
	`evidence_grade` text,
	FOREIGN KEY (`brand_id`) REFERENCES `brand`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`batch_id`) REFERENCES `intervention_batch`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`publication_id`) REFERENCES `content_publication`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "intervention_batch_page_state_check" CHECK(length("intervention_batch_page"."id") = 36
    and length("intervention_batch_page"."batch_id") = 36
    and length("intervention_batch_page"."brand_id") = 36
    and length("intervention_batch_page"."owner_id") between 1 and 128
    and length("intervention_batch_page"."page_key") between 1 and 300
    and ("intervention_batch_page"."verified_at" is null or length("intervention_batch_page"."verified_at") between 20 and 40)
    and (
      ("intervention_batch_page"."publication_id" is null and "intervention_batch_page"."evidence_grade" is null)
      or (length("intervention_batch_page"."publication_id") = 36
        and "intervention_batch_page"."evidence_grade" in ('public', 'manual')
        and "intervention_batch_page"."verified_at" is not null)
    )
    and length("intervention_batch_page"."created_at") between 20 and 40
    and length("intervention_batch_page"."updated_at") between 20 and 40)
);
--> statement-breakpoint
INSERT INTO `intervention_batch_page` (id, batch_id, brand_id, owner_id, page_key, verified_at, created_at, updated_at) SELECT id, batch_id, brand_id, owner_id, page_key, verified_at, created_at, updated_at FROM `__old_intervention_batch_page`;
--> statement-breakpoint
DROP TABLE `__old_intervention_batch_page`;
--> statement-breakpoint
CREATE UNIQUE INDEX `intervention_batch_page_key_uidx` ON `intervention_batch_page` (`batch_id`,`page_key`);
