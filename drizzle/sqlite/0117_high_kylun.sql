ALTER TABLE `capability_version` ADD `search_pricing` text;--> statement-breakpoint
ALTER TABLE `monitoring_attempt` ADD `model_cost_minor` integer;--> statement-breakpoint
ALTER TABLE `monitoring_attempt` ADD `tool_cost_minor` integer;--> statement-breakpoint
ALTER TABLE `monitoring_attempt` ADD `tool_billed_units` integer;--> statement-breakpoint
ALTER TABLE `monitoring_attempt` ADD `visible_query_count` integer;--> statement-breakpoint
ALTER TABLE `monitoring_attempt` ADD `native_citation_count` integer;--> statement-breakpoint
ALTER TABLE `monitoring_attempt` ADD `price_version` text;