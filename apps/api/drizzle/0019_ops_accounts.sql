-- The platform operators' side (ops.masarat.com): an `ops` account kind, its two role keys and its
-- permissions. Each CHECK only widens (every existing row passes it), so they are added NOT VALID,
-- without reading the tables (new and changed rows are still checked).
ALTER TABLE "role_permissions" DROP CONSTRAINT "role_permissions_permission_check";--> statement-breakpoint
ALTER TABLE "roles" DROP CONSTRAINT "roles_key_check";--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT "users_kind_check";--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_check" CHECK ("role_permissions"."permission" IN ('trips.view', 'trips.edit', 'trips.bill', 'templates.use', 'templates.manage', 'fleet.view', 'fleet.manage', 'drivers.view', 'drivers.manage', 'company.profile', 'branches.manage', 'members.manage', 'roles.manage', 'govt.dashboard', 'govt.search', 'govt.exports', 'govt.charges', 'govt.settings', 'govt.users', 'govt.reports.create', 'govt.reports.review', 'ops.business', 'ops.fee', 'ops.statements', 'ops.system')) NOT VALID;--> statement-breakpoint
ALTER TABLE "roles" ADD CONSTRAINT "roles_key_check" CHECK ("roles"."key" IS NULL OR "roles"."key" IN ('company_admin', 'clerk', 'accountant', 'govt_admin', 'govt_supervisor', 'govt_agent', 'ops_admin', 'ops_dev')) NOT VALID;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_kind_check" CHECK ("users"."kind" IN ('company', 'govt', 'ops')) NOT VALID;