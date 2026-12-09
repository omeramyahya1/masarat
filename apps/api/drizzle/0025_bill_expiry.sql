-- E-Sali clears unpaid bill IDs every night at midnight. A bill now expires then (expires_at, the
-- next midnight in Sudan time after it was issued; services/billExpiry.ts), and the trip can be
-- billed again: one bill per trip that isn't expired, any number of expired ones as its history.
-- The live and archive tables change alike, and all_payments gains the column.
ALTER TABLE "archive"."payments" DROP CONSTRAINT "payments_manifest_id_unique";--> statement-breakpoint
ALTER TABLE "payments" DROP CONSTRAINT "payments_manifest_id_unique";--> statement-breakpoint
ALTER TABLE "archive"."payments" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
-- Every bill so far expires at the midnight after it was issued, Sudan time. An unpaid one from an
-- earlier day expires at the expiry job's first run, once E-Sali has been asked whether it's paid.
UPDATE "archive"."payments"
SET "expires_at" = ((("created_at" AT TIME ZONE 'Africa/Khartoum')::date + 1)::timestamp) AT TIME ZONE 'Africa/Khartoum';--> statement-breakpoint
UPDATE "payments"
SET "expires_at" = ((("created_at" AT TIME ZONE 'Africa/Khartoum')::date + 1)::timestamp) AT TIME ZONE 'Africa/Khartoum';--> statement-breakpoint
ALTER TABLE "archive"."payments" ALTER COLUMN "expires_at" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ALTER COLUMN "expires_at" SET NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "payments_manifest_current_idx" ON "archive"."payments" USING btree ("manifest_id") WHERE "archive"."payments"."status" <> 'expired';--> statement-breakpoint
CREATE INDEX "payments_manifest_created_idx" ON "archive"."payments" USING btree ("manifest_id","created_at");--> statement-breakpoint
CREATE INDEX "payments_pending_expiry_idx" ON "archive"."payments" USING btree ("expires_at") WHERE "archive"."payments"."status" = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "payments_manifest_current_idx" ON "payments" USING btree ("manifest_id") WHERE "payments"."status" <> 'expired';--> statement-breakpoint
CREATE INDEX "payments_manifest_created_idx" ON "payments" USING btree ("manifest_id","created_at");--> statement-breakpoint
CREATE INDEX "payments_pending_expiry_idx" ON "payments" USING btree ("expires_at") WHERE "payments"."status" = 'pending';--> statement-breakpoint
-- The view gains the column (appended, so CREATE OR REPLACE keeps it and its grants)
CREATE OR REPLACE VIEW "all_payments" AS
  SELECT "id", "manifest_id", "bill_id", "amount", "currency", "status", "bank", "payment_ref", "paid_at", "created_at", "updated_at", "expires_at"
  FROM "public"."payments"
  UNION ALL
  SELECT "id", "manifest_id", "bill_id", "amount", "currency", "status", "bank", "payment_ref", "paid_at", "created_at", "updated_at", "expires_at"
  FROM "archive"."payments";
