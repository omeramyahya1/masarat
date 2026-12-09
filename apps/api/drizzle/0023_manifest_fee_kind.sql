-- The manifest fee (AMD's own, services/opsFee.ts) can be a percentage of the trip cost or a fixed
-- amount, chosen by the platform admin. A change of kind is logged (field `kind`), and each logged
-- value keeps the kind it was in (old_value_kind, new_value_kind), so the history still reads
-- right after a change.
-- The field CHECK only widens, so it's added NOT VALID, without reading the table.
ALTER TABLE "charge_changes" DROP CONSTRAINT "charge_changes_field_check";--> statement-breakpoint
ALTER TABLE "charge_changes" ADD COLUMN "old_value_kind" text;--> statement-breakpoint
ALTER TABLE "charge_changes" ADD COLUMN "new_value_kind" text;--> statement-breakpoint
ALTER TABLE "charge_changes" ADD CONSTRAINT "charge_changes_value_kind_check" CHECK (coalesce("charge_changes"."old_value_kind", 'fixed') IN ('percent', 'fixed') AND coalesce("charge_changes"."new_value_kind", 'fixed') IN ('percent', 'fixed'));--> statement-breakpoint
ALTER TABLE "charge_changes" ADD CONSTRAINT "charge_changes_field_check" CHECK ("charge_changes"."field" IN ('created', 'name', 'nameAr', 'cargoValue', 'passengerValue', 'active', 'kind')) NOT VALID;--> statement-breakpoint
-- The logged values so far were all in their charge's kind of today
UPDATE "charge_changes" cc
SET "old_value_kind" = CASE WHEN cc."old_value" IS NULL THEN NULL ELSE c."kind" END,
    "new_value_kind" = CASE WHEN cc."new_value" IS NULL THEN NULL ELSE c."kind" END
FROM "charges" c
WHERE c."id" = cc."charge_id" AND cc."field" IN ('cargoValue', 'passengerValue');--> statement-breakpoint
-- The new default: 2% of the trip cost, on cargo and passenger trips alike. Bills already issued
-- keep the line they were issued with (manifest_charges). Not logged: a migration has no user to
-- log it under; the platform admin's history starts with their first change.
UPDATE "charges" SET "kind" = 'percent', "cargo_value" = 200, "passenger_value" = 200, "updated_at" = now()
WHERE "code" = 'manifest_fee';
