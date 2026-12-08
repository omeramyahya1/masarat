-- The system was renamed AMD (December 2026): the API's role and the search-key function take the
-- new name. Renaming keeps every grant and default privilege (0010, 0012) and the generated
-- columns that call the function (0017): they point to the role and the function, not their names.
--
-- The role belongs to the whole cluster, the grants to each database. So renaming it is
-- cluster-wide: every database whose API logs in as masarat_app must switch to amd_app at once
-- (one database per cluster in production; locally scripts/migrate-local-to-amd.sh does it).
-- - masarat_app alone (an existing database, or a new cluster): rename it. That needs CREATEROLE
--   and, since Postgres 16, ADMIN OPTION on masarat_app: the owner has it when 0010 created the
--   role; for a role the DBA created, the DBA renames it first. A role renamed with an MD5
--   password loses it: set it again (`ALTER ROLE amd_app PASSWORD '…'`); `db:migrate` does that
--   in development.
-- - both (a new database in a cluster already renamed, such as the tests' and the e2e database, or
--   a DBA who created amd_app beforehand): 0010 just made masarat_app again for this database, so
--   amd_app gets the same grants here. masarat_app is left without a login when the owner may
--   change it (ADMIN OPTION); otherwise it stays as the DBA made it.
-- - amd_app alone (the DBA renamed it already): nothing to do.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'masarat_app') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'amd_app') THEN
      ALTER ROLE masarat_app RENAME TO amd_app;
    ELSE
      GRANT USAGE ON SCHEMA public TO amd_app;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO amd_app;
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO amd_app;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO amd_app;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO amd_app;
      GRANT USAGE ON SCHEMA "archive" TO amd_app;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA "archive" TO amd_app;
      ALTER DEFAULT PRIVILEGES IN SCHEMA "archive" GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO amd_app;
      IF pg_has_role('masarat_app', 'MEMBER WITH ADMIN OPTION') THEN
        ALTER ROLE masarat_app NOLOGIN;
      ELSE
        RAISE NOTICE 'masarat_app keeps its login: this role may not change it';
      END IF;
    END IF;
  END IF;
END $$;--> statement-breakpoint
ALTER FUNCTION masarat_name_key(text) RENAME TO amd_name_key;
