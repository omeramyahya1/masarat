-- The platform's operators (ops.masarat.com): Masarat itself, not the government. Two fixed,
-- locked roles with no company, like the government's: the platform admin (business figures, the
-- manifest fee, the settlement statement) and the developer (the system's health). Their
-- permissions come from the code (BUILTIN_ROLES in packages/shared/src/permissions.ts), so nothing
-- goes into role_permissions.
INSERT INTO "roles" ("company_id", "key", "name", "scope") VALUES
  (NULL, 'ops_admin', 'Platform admin', 'company'),
  (NULL, 'ops_dev', 'Developer', 'company')
ON CONFLICT DO NOTHING;--> statement-breakpoint

-- Two accounts only: at most one user holds each role (as users_one_govt_admin_idx does for the
-- government admin). They're made from the server's shell: bun run ops:create-user.
DO $$
DECLARE
  admin_role integer := (SELECT id FROM roles WHERE company_id IS NULL AND key = 'ops_admin');
  dev_role integer := (SELECT id FROM roles WHERE company_id IS NULL AND key = 'ops_dev');
BEGIN
  EXECUTE format(
    'CREATE UNIQUE INDEX users_one_ops_admin_idx ON users ((true)) WHERE role_id = %s',
    admin_role
  );
  EXECUTE format(
    'CREATE UNIQUE INDEX users_one_ops_dev_idx ON users ((true)) WHERE role_id = %s',
    dev_role
  );
END
$$;
