ALTER TABLE `content_approval` ADD `snapshot_json` text;--> statement-breakpoint
ALTER TABLE `content_version` ADD `previous_snapshot_json` text;