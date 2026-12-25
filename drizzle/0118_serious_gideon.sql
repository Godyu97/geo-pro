ALTER TABLE "capability_version" ADD COLUMN "search_pricing" text;--> statement-breakpoint
ALTER TABLE "monitoring_attempt" ADD COLUMN "model_cost_minor" integer;--> statement-breakpoint
ALTER TABLE "monitoring_attempt" ADD COLUMN "tool_cost_minor" integer;--> statement-breakpoint
ALTER TABLE "monitoring_attempt" ADD COLUMN "tool_billed_units" integer;--> statement-breakpoint
ALTER TABLE "monitoring_attempt" ADD COLUMN "visible_query_count" integer;--> statement-breakpoint
ALTER TABLE "monitoring_attempt" ADD COLUMN "native_citation_count" integer;--> statement-breakpoint
ALTER TABLE "monitoring_attempt" ADD COLUMN "price_version" text;