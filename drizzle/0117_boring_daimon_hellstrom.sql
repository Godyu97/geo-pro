ALTER TABLE "capability_version" ADD COLUMN "native_search" text;--> statement-breakpoint
ALTER TABLE "monitoring_run" ADD COLUMN "search_policy" text;--> statement-breakpoint
ALTER TABLE "sampling_protocol" ADD COLUMN "search_policy" text;