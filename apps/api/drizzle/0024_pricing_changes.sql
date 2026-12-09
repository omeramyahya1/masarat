-- The government admin sets the pricing rates (services/pricingRates.ts): each change is logged here,
-- like the taxes and fees in charge_changes. Its grants come from 0010's default privileges.
CREATE TABLE "pricing_changes" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "pricing_changes_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"rate_id" integer NOT NULL,
	"field" text NOT NULL,
	"old_value" integer NOT NULL,
	"new_value" integer NOT NULL,
	"changed_by" integer NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pricing_changes_field_check" CHECK ("pricing_changes"."field" IN ('ratePerKm', 'perQuantity'))
);
--> statement-breakpoint
ALTER TABLE "pricing_changes" ADD CONSTRAINT "pricing_changes_rate_id_pricing_rates_id_fk" FOREIGN KEY ("rate_id") REFERENCES "public"."pricing_rates"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_changes" ADD CONSTRAINT "pricing_changes_changed_by_users_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pricing_changes_changed_at_idx" ON "pricing_changes" USING btree ("changed_at");