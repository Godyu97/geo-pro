ALTER TABLE "assistant_plan_item" DROP CONSTRAINT "assistant_plan_item_state_check";--> statement-breakpoint
ALTER TABLE "assistant_plan_item" ALTER COLUMN "fact_version_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_plan_item" ADD COLUMN "source_json" text;--> statement-breakpoint
ALTER TABLE "assistant_plan_item" ADD CONSTRAINT "assistant_plan_item_state_check" CHECK ("assistant_plan_item"."position" between 1 and 5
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
    and length("assistant_plan_item"."updated_at") between 20 and 40);