-- 0121 added the variant reference with SQLite's default NO ACTION.
-- Replace only that column so cascading children of content_publication stay intact.
DROP INDEX `content_publication_variant_idx`;--> statement-breakpoint
ALTER TABLE `content_publication` RENAME COLUMN `channel_variant_id` TO `previous_variant_id`;--> statement-breakpoint
ALTER TABLE `content_publication` ADD `channel_variant_id` text REFERENCES `content_channel_variant`(`id`) ON UPDATE no action ON DELETE restrict;--> statement-breakpoint
UPDATE `content_publication` SET `channel_variant_id` = `previous_variant_id` WHERE `previous_variant_id` IS NOT NULL;--> statement-breakpoint
ALTER TABLE `content_publication` DROP COLUMN `previous_variant_id`;--> statement-breakpoint
CREATE INDEX `content_publication_variant_idx` ON `content_publication` (`channel_variant_id`,`created_at`,`id`);
