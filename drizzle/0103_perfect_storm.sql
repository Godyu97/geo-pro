ALTER TABLE "brand_delivery" DROP CONSTRAINT "brand_delivery_state_check";--> statement-breakpoint
ALTER TABLE "brand_delivery" ADD COLUMN "snapshot_id" text;--> statement-breakpoint
ALTER TABLE "brand_delivery" ADD COLUMN "export_job_id" text;--> statement-breakpoint
ALTER TABLE "brand_delivery" ADD CONSTRAINT "brand_delivery_snapshot_id_report_snapshot_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."report_snapshot"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_delivery" ADD CONSTRAINT "brand_delivery_export_job_id_content_export_job_id_fk" FOREIGN KEY ("export_job_id") REFERENCES "public"."content_export_job"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "brand_delivery_brand_idx" ON "brand_delivery" USING btree ("brand_id","created_at","id");--> statement-breakpoint
CREATE INDEX "brand_delivery_snapshot_idx" ON "brand_delivery" USING btree ("snapshot_id");--> statement-breakpoint
CREATE INDEX "brand_delivery_export_job_idx" ON "brand_delivery" USING btree ("export_job_id");--> statement-breakpoint
ALTER TABLE "brand_delivery" ADD CONSTRAINT "brand_delivery_state_check" CHECK ("brand_delivery"."status" in ('pending', 'accepted', 'disputed')
    and (("brand_delivery"."status" = 'disputed' and "brand_delivery"."dispute_reason" is not null and length("brand_delivery"."dispute_reason") between 1 and 500)
      or ("brand_delivery"."status" in ('pending', 'accepted') and "brand_delivery"."dispute_reason" is null))
    and length("brand_delivery"."title") between 1 and 120
    and length("brand_delivery"."id") = 36
    and length("brand_delivery"."brand_id") = 36
    and length("brand_delivery"."owner_id") between 1 and 128
    and ("brand_delivery"."snapshot_id" is null or length("brand_delivery"."snapshot_id") = 36)
    and ("brand_delivery"."export_job_id" is null or length("brand_delivery"."export_job_id") = 36)
    and length("brand_delivery"."created_at") between 20 and 40);