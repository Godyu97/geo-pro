ALTER TABLE "content_approval" ADD COLUMN "snapshot_json" text;--> statement-breakpoint
ALTER TABLE "content_version" ADD COLUMN "previous_snapshot_json" text;