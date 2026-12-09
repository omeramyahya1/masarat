-- Company verification (services/companyReviews.ts): a company signs up with its TIN, its
-- applicant's ID number and two documents, and stays `pending` until a government supervisor
-- approves or declines it (company_reviews, company_documents); only an approved company bills.
-- The companies that exist already are approved. A TIN is unique among the real companies: where
-- several share one, the oldest keeps it and the others are declined without a TIN, with a comment
-- asking them to send their documents (Profile → Verification).
-- Supervisors (and the admin) decide, with the new permission `govt.companies.review` (locked
-- roles' permissions come from the code); its CHECK only widens, so it's added NOT VALID.
CREATE TABLE "company_documents" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "company_documents_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"review_id" integer NOT NULL,
	"company_id" integer NOT NULL,
	"doc_type" text NOT NULL,
	"file_name" text NOT NULL,
	"stored_name" text NOT NULL,
	"size" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_documents_type_check" CHECK ("company_documents"."doc_type" IN ('owner_id', 'tax_certificate'))
);
--> statement-breakpoint
CREATE TABLE "company_reviews" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "company_reviews_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"company_id" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"tin" text NOT NULL,
	"id_type" text NOT NULL,
	"id_number" text NOT NULL,
	"submitted_by" integer NOT NULL,
	"decided_by" integer,
	"decided_at" timestamp with time zone,
	"comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_reviews_status_check" CHECK ("company_reviews"."status" IN ('pending', 'approved', 'declined')),
	CONSTRAINT "company_reviews_id_type_check" CHECK ("company_reviews"."id_type" IN ('national_id', 'passport')),
	CONSTRAINT "company_reviews_decided_check" CHECK (("company_reviews"."status" = 'pending') = ("company_reviews"."decided_at" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "role_permissions" DROP CONSTRAINT "role_permissions_permission_check";--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "status" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "review_comment" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "review_seen_at" timestamp with time zone;--> statement-breakpoint
UPDATE "companies" SET "status" = 'approved';--> statement-breakpoint
UPDATE "companies" c
SET "status" = 'declined', "tin" = NULL, "reviewed_at" = now(),
    "review_comment" = 'Another company has registered this TIN. Send your tax registration certificate and ID again.'
WHERE NOT c."is_demo" AND c."tin" IS NOT NULL
  AND EXISTS (SELECT 1 FROM "companies" o
    WHERE NOT o."is_demo" AND o."tin" = c."tin"
      AND (o."created_at", o."id") < (c."created_at", c."id"));--> statement-breakpoint
ALTER TABLE "company_documents" ADD CONSTRAINT "company_documents_review_id_company_reviews_id_fk" FOREIGN KEY ("review_id") REFERENCES "public"."company_reviews"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_documents" ADD CONSTRAINT "company_documents_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_reviews" ADD CONSTRAINT "company_reviews_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_reviews" ADD CONSTRAINT "company_reviews_submitted_by_users_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_reviews" ADD CONSTRAINT "company_reviews_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "company_documents_review_type_idx" ON "company_documents" USING btree ("review_id","doc_type");--> statement-breakpoint
CREATE UNIQUE INDEX "company_reviews_one_pending_idx" ON "company_reviews" USING btree ("company_id") WHERE "company_reviews"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "company_reviews_company_idx" ON "company_reviews" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "company_reviews_status_created_idx" ON "company_reviews" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "companies_tin_idx" ON "companies" USING btree ("tin") WHERE NOT "companies"."is_demo" AND "companies"."tin" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_status_check" CHECK ("companies"."status" IN ('pending', 'approved', 'declined'));--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_check" CHECK ("role_permissions"."permission" IN ('trips.view', 'trips.edit', 'trips.bill', 'templates.use', 'templates.manage', 'fleet.view', 'fleet.manage', 'drivers.view', 'drivers.manage', 'company.profile', 'branches.manage', 'members.manage', 'roles.manage', 'govt.dashboard', 'govt.search', 'govt.exports', 'govt.charges', 'govt.settings', 'govt.users', 'govt.reports.create', 'govt.reports.review', 'govt.activity', 'govt.companies.review', 'ops.business', 'ops.fee', 'ops.statements', 'ops.system', 'ops.support')) NOT VALID;