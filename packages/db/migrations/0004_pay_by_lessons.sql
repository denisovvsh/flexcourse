DROP INDEX "payments_active_uq";--> statement-breakpoint
ALTER TABLE "lessons" ADD COLUMN "is_free" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "schedule_items" ADD COLUMN "paid_kop" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "payments_active_uq" ON "payments" USING btree ("schedule_item_id") WHERE "payments"."status" in ('creating','pending','unknown');