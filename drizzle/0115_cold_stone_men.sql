ALTER TABLE "intervention_batch_page" DROP CONSTRAINT "intervention_batch_page_state_check";--> statement-breakpoint
ALTER TABLE "intervention_batch_page" ADD COLUMN "publication_id" text;--> statement-breakpoint
ALTER TABLE "intervention_batch_page" ADD COLUMN "evidence_grade" text;--> statement-breakpoint
ALTER TABLE "intervention_batch_page" ADD CONSTRAINT "intervention_batch_page_publication_fk" FOREIGN KEY ("publication_id") REFERENCES "public"."content_publication"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_batch_page" ADD CONSTRAINT "intervention_batch_page_state_check" CHECK (length("intervention_batch_page"."id") = 36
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
    and length("intervention_batch_page"."updated_at") between 20 and 40);