-- Production catalog probe for migration 127 (CUL-2960). READ-ONLY: one SELECT,
-- safe to run through the Supabase MCP's execute_sql after `apply 127`.
-- Every row must read 'pass'.
--
-- Run before the apply (2026-12-02) it read FAIL on the four TRUNCATE rows and
-- pass on the rest, so it is not vacuous: the before numbers are in the
-- "nothing else moved" rows' want column, read from production that day.
-- Those counts assume no public table is created or dropped between the read
-- and the apply; if one is, re-read them with the snapshot query in the PR.
WITH rel AS (
  SELECT c.oid, c.relname
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','f')
),
counts AS (
  SELECT r.role, p.priv, count(*) FILTER (WHERE has_table_privilege(r.role, rel.oid, p.priv)) AS n
    FROM rel
   CROSS JOIN (VALUES ('anon'),('authenticated'),('service_role')) r(role)
   CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER')) p(priv)
   GROUP BY r.role, p.priv
),
want(role, priv, n) AS (VALUES
  ('anon','SELECT',16),('anon','INSERT',15),('anon','UPDATE',16),('anon','DELETE',15),
  ('anon','REFERENCES',16),('anon','TRIGGER',15),('anon','TRUNCATE',0),
  ('authenticated','SELECT',36),('authenticated','INSERT',23),('authenticated','UPDATE',24),
  ('authenticated','DELETE',22),('authenticated','REFERENCES',25),('authenticated','TRIGGER',24),
  ('authenticated','TRUNCATE',0),
  ('service_role','SELECT',39),('service_role','INSERT',36),('service_role','UPDATE',32),
  ('service_role','DELETE',28),('service_role','REFERENCES',36),('service_role','TRIGGER',35),
  ('service_role','TRUNCATE',28)
),
pg_acl AS (
  SELECT split_part(a::text, '=', 1) AS grantee, split_part(split_part(a::text, '=', 2), '/', 1) AS privs
    FROM pg_default_acl d JOIN pg_namespace n ON n.oid = d.defaclnamespace, unnest(d.defaclacl) a
   WHERE n.nspname = 'public' AND d.defaclobjtype = 'r' AND d.defaclrole = 'postgres'::regrole
)
SELECT CASE WHEN got = want THEN 'pass' ELSE 'FAIL' END AS verdict, label, want, got FROM (
  SELECT 'sweep: public tables where anon or authenticated holds TRUNCATE' AS label, '' AS want,
         coalesce((SELECT string_agg(r.role || ':' || rel.relname, ',' ORDER BY r.role, rel.relname)
                     FROM rel CROSS JOIN (VALUES ('anon'),('authenticated')) r(role)
                    WHERE has_table_privilege(r.role, rel.oid, 'TRUNCATE')), '') AS got
  UNION ALL
  SELECT 'default ACL (postgres, public): anon and authenticated without D (TRUNCATE)', 'anon:f,authenticated:f',
         coalesce((SELECT string_agg(grantee || ':' || left((privs LIKE '%D%')::text, 1), ',' ORDER BY grantee)
                     FROM pg_acl WHERE grantee IN ('anon', 'authenticated')), 'none')
  UNION ALL
  SELECT 'default ACL (postgres, public): anon and authenticated keep a, r, w, d', 'anon:t,authenticated:t',
         coalesce((SELECT string_agg(grantee || ':' || left((privs LIKE 'arwd%')::text, 1), ',' ORDER BY grantee)
                     FROM pg_acl WHERE grantee IN ('anon', 'authenticated')), 'none')
  UNION ALL
  SELECT 'default ACL (postgres, public): service_role keeps D', 'service_role:t',
         coalesce((SELECT string_agg(grantee || ':' || left((privs LIKE '%D%')::text, 1), ',')
                     FROM pg_acl WHERE grantee = 'service_role'), 'none')
  UNION ALL
  -- A global (no-schema) default ACL is not subtracted by 127's schema-level
  -- revoke; production had none on 2026-12-02 (rls-privacy-reviewer).
  SELECT 'default ACL (postgres, global): none grants anon or authenticated D', '',
         coalesce((SELECT string_agg(a::text, ',')
                     FROM pg_default_acl d, unnest(d.defaclacl) a
                    WHERE d.defaclnamespace = 0 AND d.defaclobjtype = 'r'
                      AND d.defaclrole = 'postgres'::regrole
                      AND split_part(a::text, '=', 1) IN ('anon', 'authenticated')
                      AND split_part(split_part(a::text, '=', 2), '/', 1) LIKE '%D%'), '')
  UNION ALL
  SELECT 'count: ' || w.role || ' ' || w.priv || (CASE WHEN w.priv = 'TRUNCATE' AND w.role <> 'service_role'
           THEN ' (127)' ELSE ' (nothing else moved)' END),
         w.n::text, coalesce(c.n, 0)::text
    FROM want w LEFT JOIN counts c USING (role, priv)
) t
ORDER BY verdict, label;
