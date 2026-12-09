-- The checkpoint officer, a fourth fixed government role (locked: its permission `govt.checkpoint`
-- comes from the code, so no role_permissions rows): it opens a manifest's receipt and full
-- manifest online, from its QR code or its number. Both CHECKs only widen, so they're added NOT
-- VALID, without reading the tables.
ALTER TABLE "role_permissions" DROP CONSTRAINT "role_permissions_permission_check";--> statement-breakpoint
ALTER TABLE "roles" DROP CONSTRAINT "roles_key_check";--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_check" CHECK ("role_permissions"."permission" IN ('trips.view', 'trips.edit', 'trips.bill', 'templates.use', 'templates.manage', 'fleet.view', 'fleet.manage', 'drivers.view', 'drivers.manage', 'company.profile', 'branches.manage', 'members.manage', 'roles.manage', 'govt.dashboard', 'govt.search', 'govt.exports', 'govt.charges', 'govt.settings', 'govt.users', 'govt.reports.create', 'govt.reports.review', 'govt.activity', 'govt.companies.review', 'govt.checkpoint', 'ops.business', 'ops.fee', 'ops.statements', 'ops.system', 'ops.support')) NOT VALID;--> statement-breakpoint
ALTER TABLE "roles" ADD CONSTRAINT "roles_key_check" CHECK ("roles"."key" IS NULL OR "roles"."key" IN ('company_admin', 'clerk', 'accountant', 'govt_admin', 'govt_supervisor', 'govt_agent', 'govt_officer', 'ops_admin', 'ops_dev')) NOT VALID;--> statement-breakpoint
INSERT INTO "roles" ("company_id", "key", "name", "scope")
VALUES (NULL, 'govt_officer', 'Checkpoint officer', 'company')
ON CONFLICT DO NOTHING;
