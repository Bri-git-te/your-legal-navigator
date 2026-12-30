-- ============================================================================
-- Your Legal Navigator – SECURITY CHECK
--
-- WHAT THIS IS
--   A health check for the LIVE database. It compares what is really set up
--   in your Supabase project with what supabase/schema.sql intends, and it
--   tries the things a stranger or a non-admin might try.
--
-- HOW TO USE
--   1. Open your project at https://supabase.com/dashboard
--   2. Left menu: SQL Editor  ->  "New query"
--   3. Paste this WHOLE file, then click "Run"
--   4. Read the table of results. The first line is the summary.
--        PASS  = as intended
--        FAIL  = needs attention (the "found" column says what is wrong)
--        INFO  = for you to read and confirm (for example: who is an admin)
--
-- IS IT SAFE TO RUN?  Yes.
--   - It creates nothing and changes nothing.
--   - Each "try to ..." test runs inside its own safety bubble that is always
--     undone afterwards, whether the attempt was refused or not.
--   - To test the site both PRIVATE and PUBLIC, some tests flip the
--     private/public switch inside that bubble. Nobody else ever sees the
--     flip (a change only becomes real when it is kept, and it never is),
--     and nothing is written to the history. Your site stays exactly as
--     it was: the INFO line at the bottom tells you which it is.
--   - It should run without Supabase asking you to confirm anything. If it
--     ever shows "This query creates a table without enabling Row Level
--     Security", that is a false alarm (this file creates no table): choose
--     "Run without RLS". The check itself then proves it: the line "No other
--     tables or views in the public area" would say FAIL if one existed.
--   - You can run it as often as you like, for example after every change
--     to schema.sql.
--
-- HOW TO FIX A "FAIL"
--   Nearly always: run the whole of supabase/schema.sql again (it is safe to
--   re-run), then run this check again.
-- ============================================================================

do $check$
declare
  results   jsonb  := '[]'::jsonb;   -- the lines of the report
  r         record;
  answer    record;                  -- one answer from a "try to ..." test
  ok        boolean;
  found_txt text;
  expected_policies text[] := '{}';

  -- used by the "try to ..." tests
  n         bigint;
  err       text;
  msg       text;
  claims    text;
  visitor   uuid := gen_random_uuid();   -- stands in for a signed-in person who is NOT an admin
  admin_id  uuid;                        -- a real admin, if there is one
  a_flow    uuid;                        -- a real guide, if there is one
  published bigint;                      -- how many guides are published
  passes    integer;
  fails     integer;
begin

  -- 0. ARE THE FIVE TABLES THERE? -------------------------------------------
  -- (Note for editors: results are stored with ":=" and never with the SQL
  --  word that normally follows "select ... " for this purpose, because the
  --  Supabase editor mistakes that word for "create a table".)
  found_txt := (
    select string_agg(t.name, ', ')
    from unnest(array['admins', 'flows', 'published_flows', 'flow_history', 'site_settings']) as t(name)
    where to_regclass('public.' || t.name) is null);

  if found_txt is not null then
    results := results || jsonb_build_object(
      'area', '1. Rules switched on', 'check', 'The five tables exist',
      'expected', 'admins, flows, published_flows, flow_history, site_settings',
      'found', 'MISSING: ' || found_txt || '. Run supabase/schema.sql, then run this check again.',
      'result', 'FAIL');
  else

  -- 1. ROW LEVEL SECURITY IS SWITCHED ON --------------------------------------
  for r in
    select t.name, c.relrowsecurity as is_on
    from unnest(array['admins', 'flows', 'published_flows', 'flow_history', 'site_settings']) as t(name)
    join pg_catalog.pg_class c on c.oid = to_regclass('public.' || t.name)
  loop
    results := results || jsonb_build_object(
      'area', '1. Rules switched on', 'check', 'Row Level Security on "' || r.name || '"',
      'expected', 'on', 'found', case when r.is_on then 'on' else 'OFF' end,
      'result', case when r.is_on then 'PASS' else 'FAIL' end);
  end loop;

  -- 2. THE RULES (POLICIES) ARE EXACTLY THE INTENDED ONES --------------------
  --    kind: 'admin'  = only admins        'own' = only your own row
  --          'all'    = everyone the rule is for
  --          'public' = only while the site's switch says "public"
  for r in
    select e.tbl, e.name, e.cmd, e.roles, e.kind,
           p.policyname is not null as present,
           p.cmd as p_cmd, p.permissive, p.qual, p.with_check,
           (select string_agg(x::text, ', ' order by x::text) from unnest(p.roles) as x) as p_roles
    from (values
      ('admins',          'A user can see their own admin row',  'SELECT', 'authenticated',       'own'),
      ('flows',           'Admins can read drafts',              'SELECT', 'authenticated',       'admin'),
      ('flows',           'Admins can create drafts',            'INSERT', 'authenticated',       'admin'),
      ('flows',           'Admins can change drafts',            'UPDATE', 'authenticated',       'admin'),
      ('flows',           'Admins can delete drafts',            'DELETE', 'authenticated',       'admin'),
      ('published_flows', 'Signed-in people can read published guides', 'SELECT', 'authenticated', 'all'),
      ('published_flows', 'Visitors can read published guides while the site is public', 'SELECT', 'anon', 'public'),
      ('published_flows', 'Admins can publish',                  'INSERT', 'authenticated',       'admin'),
      ('published_flows', 'Admins can update published guides',  'UPDATE', 'authenticated',       'admin'),
      ('published_flows', 'Admins can unpublish',                'DELETE', 'authenticated',       'admin'),
      ('flow_history',    'Admins can read the history',         'SELECT', 'authenticated',       'admin'),
      ('site_settings',   'Anyone can see whether the site is private', 'SELECT', 'anon, authenticated', 'all'),
      ('site_settings',   'Admins can make the site private or public', 'UPDATE', 'authenticated',       'admin')
    ) as e(tbl, name, cmd, roles, kind)
    left join pg_catalog.pg_policies p
      on p.schemaname = 'public' and p.tablename = e.tbl and p.policyname = e.name
  loop
    expected_policies := expected_policies || (r.tbl || '/' || r.name);
    ok := r.present
      and r.p_cmd = r.cmd
      and r.p_roles = r.roles
      and r.permissive = 'PERMISSIVE'
      and case r.kind
            when 'admin' then coalesce(r.qual, r.with_check) is not null
                              and (r.qual is null or r.qual like '%is_admin()%')
                              and (r.with_check is null or r.with_check like '%is_admin()%')
            when 'own'   then r.qual like '%user_id = %' and r.qual like '%auth.uid()%'
            when 'all'   then r.qual = 'true'
            when 'public' then r.qual like '%site_settings%' and r.qual ~* 'not\s+\(?\s*s\.is_private'
          end;
    results := results || jsonb_build_object(
      'area', '2. Rules', 'check', r.tbl || ': "' || r.name || '"',
      'expected', r.cmd || ' for ' || r.roles || ' ('
                  || case r.kind when 'admin' then 'admins only' when 'own' then 'own row only'
                                 when 'public' then 'only while the site is public' else 'everyone' end || ')',
      'found', case when not r.present then 'MISSING'
                    else r.p_cmd || ' for ' || r.p_roles || '; test: '
                         || coalesce('using ' || r.qual, '') || coalesce(' check ' || r.with_check, '') end,
      'result', case when ok then 'PASS' else 'FAIL' end);
  end loop;

  found_txt := (
    select string_agg(p.tablename || ': "' || p.policyname || '"', '; ')
    from pg_catalog.pg_policies p
    where p.schemaname = 'public'
      and p.tablename in ('admins', 'flows', 'published_flows', 'flow_history', 'site_settings')
      and not (p.tablename || '/' || p.policyname = any (expected_policies)));
  results := results || jsonb_build_object(
    'area', '2. Rules', 'check', 'No extra rules that could open a door',
    'expected', 'none', 'found', coalesce(found_txt, 'none'),
    'result', case when found_txt is null then 'PASS' else 'FAIL' end);

  -- 3. PERMISSIONS (GRANTS) ---------------------------------------------------
  --    "anon" = a visitor who is not signed in; "authenticated" = signed in.
  for r in
    select e.role, e.tbl, e.expected,
           coalesce((
             select string_agg(x.p, ', ' order by x.ord)
             from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'])
                  with ordinality as x(p, ord)
             where has_table_privilege(e.role, 'public.' || e.tbl, x.p)
                or (x.p in ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES')
                    and has_any_column_privilege(e.role, 'public.' || e.tbl, x.p))
           ), 'nothing') as found
    from (values
      ('anon',          'admins',          'nothing'),
      ('anon',          'flows',           'nothing'),
      ('anon',          'published_flows', 'SELECT'),
      ('anon',          'flow_history',    'nothing'),
      ('anon',          'site_settings',   'SELECT'),
      ('authenticated', 'admins',          'SELECT'),
      ('authenticated', 'flows',           'SELECT, INSERT, UPDATE, DELETE'),
      ('authenticated', 'published_flows', 'SELECT, INSERT, UPDATE, DELETE'),
      ('authenticated', 'flow_history',    'SELECT'),
      ('authenticated', 'site_settings',   'SELECT, UPDATE')
    ) as e(role, tbl, expected)
  loop
    results := results || jsonb_build_object(
      'area', '3. Permissions', 'check', r.role || ' on "' || r.tbl || '"',
      'expected', r.expected, 'found', r.found,
      'result', case when r.found = r.expected then 'PASS' else 'FAIL' end);
  end loop;

  ok := not has_sequence_privilege('anon', 'public.flow_history_id_seq', 'USAGE')
    and not has_sequence_privilege('authenticated', 'public.flow_history_id_seq', 'USAGE');
  results := results || jsonb_build_object(
    'area', '3. Permissions', 'check', 'History numbering cannot be touched from the website',
    'expected', 'no access', 'found', case when ok then 'no access' else 'ACCESS GRANTED' end,
    'result', case when ok then 'PASS' else 'FAIL' end);

  -- In "site_settings" the switch itself is the only thing that may be changed.
  found_txt := (
    select string_agg(a.attname, ', ')
    from pg_catalog.pg_attribute a
    where a.attrelid = to_regclass('public.site_settings') and a.attnum > 0 and not a.attisdropped
      and a.attname <> 'is_private'
      and has_column_privilege('authenticated', 'public.site_settings', a.attname, 'UPDATE'));
  results := results || jsonb_build_object(
    'area', '3. Permissions', 'check', 'Only the private/public switch itself can be changed in "site_settings"',
    'expected', 'is_private only', 'found', coalesce('ALSO: ' || found_txt, 'is_private only'),
    'result', case when found_txt is null then 'PASS' else 'FAIL' end);

  -- 4. FUNCTIONS ----------------------------------------------------------------
  if to_regprocedure('public.publish_flow(uuid, boolean, text)') is null then
    results := results || jsonb_build_object(
      'area', '4. Functions', 'check', 'The "Publish" function exists',
      'expected', 'present', 'found', 'MISSING', 'result', 'FAIL');
  else
    ok := not has_function_privilege('anon', 'public.publish_flow(uuid, boolean, text)', 'EXECUTE')
      and has_function_privilege('authenticated', 'public.publish_flow(uuid, boolean, text)', 'EXECUTE')
      and not (select prosecdef from pg_catalog.pg_proc
               where oid = to_regprocedure('public.publish_flow(uuid, boolean, text)'));
    results := results || jsonb_build_object(
      'area', '4. Functions', 'check', '"Publish" is for signed-in people only, and uses their own permissions',
      'expected', 'yes', 'found', case when ok then 'yes' else 'NO' end,
      'result', case when ok then 'PASS' else 'FAIL' end);
  end if;

  ok := to_regprocedure('public.publish_flow(uuid)') is null;
  results := results || jsonb_build_object(
    'area', '4. Functions', 'check', 'The old version of "Publish" has been removed',
    'expected', 'removed', 'found', case when ok then 'removed' else 'STILL THERE' end,
    'result', case when ok then 'PASS' else 'FAIL' end);

  ok := not has_schema_privilege('anon', 'private', 'USAGE');
  results := results || jsonb_build_object(
    'area', '4. Functions', 'check', 'Visitors cannot reach the private helpers',
    'expected', 'no access', 'found', case when ok then 'no access' else 'ACCESS GRANTED' end,
    'result', case when ok then 'PASS' else 'FAIL' end);

  found_txt := (
    select string_agg(p.oid::regprocedure::text, ', ')
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'private'
      and p.proname in ('is_admin', 'current_actor', 'public_definition')
      and has_function_privilege('anon', p.oid, 'EXECUTE'));
  results := results || jsonb_build_object(
    'area', '4. Functions', 'check', 'Private helpers are not open to visitors',
    'expected', 'none open', 'found', coalesce('OPEN: ' || found_txt, 'none open'),
    'result', case when found_txt is null then 'PASS' else 'FAIL' end);

  -- A "security definer" function runs with extra powers, so it must pin
  -- down where it looks things up ("search_path").
  found_txt := (
    select string_agg(p.oid::regprocedure::text, ', ')
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname in ('public', 'private')
      and p.prosecdef
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) as c where c like 'search_path=%'));
  results := results || jsonb_build_object(
    'area', '4. Functions', 'check', 'Functions with extra powers are locked down',
    'expected', 'all locked down', 'found', coalesce('NOT LOCKED DOWN: ' || found_txt, 'all locked down'),
    'result', case when found_txt is null then 'PASS' else 'FAIL' end);

  -- Anything else in "public" that a visitor could call through the website?
  found_txt := (
    select string_agg(p.oid::regprocedure::text, ', ')
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'public'
      and has_function_privilege('anon', p.oid, 'EXECUTE'));
  results := results || jsonb_build_object(
    'area', '4. Functions', 'check', 'No function can be called by visitors who are not signed in',
    'expected', 'none', 'found', coalesce('CALLABLE: ' || found_txt, 'none'),
    'result', case when found_txt is null then 'PASS' else 'FAIL' end);

  -- 5. TRIGGERS (the automatic safeguards) ------------------------------------
  for r in
    select e.tbl, e.name, e.purpose, t.tgenabled
    from (values
      ('flows',           'stamp_flow',                'records who saved a guide'),
      ('flows',           'log_flow_deleted',          'keeps a copy when a guide is deleted'),
      ('published_flows', 'strip_published',           'removes admin-only notes before visitors see a guide'),
      ('published_flows', 'log_published',             'records who published or unpublished'),
      ('flow_history',    'history_is_permanent',      'refuses changes to the history'),
      ('flow_history',    'history_cannot_be_emptied', 'refuses emptying the history'),
      ('site_settings',   'log_site_visibility',       'records who made the site private or public')
    ) as e(tbl, name, purpose)
    left join pg_catalog.pg_trigger t
      on t.tgrelid = to_regclass('public.' || e.tbl) and t.tgname = e.name and not t.tgisinternal
  loop
    ok := r.tgenabled in ('O', 'A');
    results := results || jsonb_build_object(
      'area', '5. Safeguards', 'check', r.tbl || ': ' || r.name || ' (' || r.purpose || ')',
      'expected', 'switched on',
      'found', case when r.tgenabled is null then 'MISSING' when ok then 'switched on' else 'SWITCHED OFF' end,
      'result', case when ok then 'PASS' else 'FAIL' end);
  end loop;

  -- The private/public switch is one row. (If it were missing, the site
  -- would stay closed to visitors, which is the safe direction.)
  n := (select count(*) from public.site_settings);
  results := results || jsonb_build_object(
    'area', '5. Safeguards', 'check', 'The private/public switch is there',
    'expected', 'one row', 'found', case when n = 1 then 'one row' else n || ' ROWS' end,
    'result', case when n = 1 then 'PASS' else 'FAIL' end);

  -- 6. NOTHING UNEXPECTED IS EXPOSED -------------------------------------------
  found_txt := (
    select string_agg(c.relname || case when c.relkind in ('r', 'p') and c.relrowsecurity then ' (rules on)'
                                        when c.relkind in ('r', 'p') then ' (NO RULES)'
                                        else ' (a view)' end, ', ')
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace ns on ns.oid = c.relnamespace
    where ns.nspname = 'public'
      and c.relkind in ('r', 'p', 'v', 'm', 'f')
      and c.relname not in ('admins', 'flows', 'published_flows', 'flow_history', 'site_settings'));
  results := results || jsonb_build_object(
    'area', '6. Nothing unexpected', 'check', 'No other tables or views in the public area',
    'expected', 'none', 'found', coalesce(found_txt, 'none'),
    'result', case when found_txt is null then 'PASS' else 'FAIL' end);

  -- "Realtime" would broadcast changes as they happen. The site does not use it.
  found_txt := (
    select string_agg(pt.tablename || ' (in ' || pt.pubname || ')', ', ')
    from pg_catalog.pg_publication_tables pt
    where pt.schemaname = 'public'
      and pt.tablename in ('admins', 'flows', 'published_flows', 'flow_history', 'site_settings'));
  results := results || jsonb_build_object(
    'area', '6. Nothing unexpected', 'check', 'Changes are not broadcast live (Realtime is off for these tables)',
    'expected', 'none', 'found', coalesce(found_txt, 'none'),
    'result', case when found_txt is null then 'PASS' else 'FAIL' end);

  -- 7. LIVE TESTS: TRY IT AS DIFFERENT PEOPLE ----------------------------------
  --    Each attempt is made as that kind of person, the outcome is noted, and
  --    the attempt is then ALWAYS undone (see "raise exception" below).
  --
  --    expect:  'allowed' = it should work
  --             'all'     = it should show every published guide
  --             'none'    = it should quietly affect or show 0 rows
  --             'refused' = the database should say "permission denied"
  --
  --    mode:    'private' or 'public' = try it with the site's switch set
  --             that way (set inside the bubble, so it is undone as well);
  --             '' = the switch does not matter for this attempt
  --
  --    [ADD ROW TO] stands for the SQL words that add a row to a table. They
  --    are swapped in just before each attempt runs. (Written out in full
  --    here, the Supabase editor would mistake them for "create a table".)
  admin_id := (select a.user_id from public.admins a order by a.added_at limit 1);
  a_flow   := (select f.id from public.flows f order by f.updated_at desc limit 1);
  a_flow   := coalesce(a_flow, gen_random_uuid());
  published := (select count(*) from public.published_flows);

  for r in
    select * from (values
      -- A visitor who is not signed in --------------------------------------
      (101, 'anon', 'Visitor (not signed in)', 'read published guides while the site is PRIVATE', 'none', 'private',
            $q$select count(*) from public.published_flows$q$),
      (113, 'anon', 'Visitor (not signed in)', 'read published guides while the site is PUBLIC', 'all', 'public',
            $q$select count(*) from public.published_flows$q$),
      (102, 'anon', 'Visitor (not signed in)', 'read drafts', 'refused', '',
            $q$select count(*) from public.flows$q$),
      (103, 'anon', 'Visitor (not signed in)', 'read the history', 'refused', '',
            $q$select count(*) from public.flow_history$q$),
      (104, 'anon', 'Visitor (not signed in)', 'read the admin list', 'refused', '',
            $q$select count(*) from public.admins$q$),
      (105, 'anon', 'Visitor (not signed in)', 'create a draft', 'refused', '',
            $q$with x as ([ADD ROW TO] public.flows (slug, title, definition) values ('yln-security-check', 'Security check', '{}') returning 1) select count(*) from x$q$),
      (106, 'anon', 'Visitor (not signed in)', 'change drafts', 'refused', '',
            $q$with x as (update public.flows set title = title returning 1) select count(*) from x$q$),
      (107, 'anon', 'Visitor (not signed in)', 'delete drafts', 'refused', '',
            $q$with x as (delete from public.flows returning 1) select count(*) from x$q$),
      (108, 'anon', 'Visitor (not signed in)', 'put a guide on the public site', 'refused', '',
            $q$with x as ([ADD ROW TO] public.published_flows (flow_id, slug, title, definition) values (gen_random_uuid(), 'yln-security-check', 'Security check', '{}') returning 1) select count(*) from x$q$),
      (109, 'anon', 'Visitor (not signed in)', 'change published guides', 'refused', '',
            $q$with x as (update public.published_flows set title = title returning 1) select count(*) from x$q$),
      (110, 'anon', 'Visitor (not signed in)', 'remove published guides', 'refused', '',
            $q$with x as (delete from public.published_flows returning 1) select count(*) from x$q$),
      (111, 'anon', 'Visitor (not signed in)', 'use the "Publish" function', 'refused', '',
            $q$select count(*) from (select public.publish_flow('{flow}', true, 'security check')) s$q$),
      (112, 'anon', 'Visitor (not signed in)', 'add themselves to the admin list', 'refused', '',
            $q$with x as ([ADD ROW TO] public.admins (user_id) values ('{me}') returning 1) select count(*) from x$q$),

      (114, 'anon', 'Visitor (not signed in)', 'see whether the site is private', 'allowed', '',
            $q$select count(*) from public.site_settings$q$),
      (115, 'anon', 'Visitor (not signed in)', 'make the site public', 'refused', 'private',
            $q$with x as (update public.site_settings set is_private = false returning 1) select count(*) from x$q$),
      (116, 'anon', 'Visitor (not signed in)', 'remove the private/public switch', 'refused', '',
            $q$with x as (delete from public.site_settings returning 1) select count(*) from x$q$),
      (117, 'anon', 'Visitor (not signed in)', 'add a second private/public switch', 'refused', '',
            $q$with x as ([ADD ROW TO] public.site_settings (id, is_private) values (true, false) returning 1) select count(*) from x$q$),

      -- Someone who is signed in but is NOT an admin --------------------------
      (201, 'visitor', 'Signed in, not an admin', 'read published guides while the site is PRIVATE', 'all', 'private',
            $q$select count(*) from public.published_flows$q$),
      (216, 'visitor', 'Signed in, not an admin', 'read published guides while the site is PUBLIC', 'all', 'public',
            $q$select count(*) from public.published_flows$q$),
      (217, 'visitor', 'Signed in, not an admin', 'make the site public', 'none', 'private',
            $q$with x as (update public.site_settings set is_private = false returning 1) select count(*) from x$q$),
      (218, 'visitor', 'Signed in, not an admin', 'remove the private/public switch', 'refused', '',
            $q$with x as (delete from public.site_settings returning 1) select count(*) from x$q$),
      (219, 'visitor', 'Signed in, not an admin', 'add a second private/public switch', 'refused', '',
            $q$with x as ([ADD ROW TO] public.site_settings (id, is_private) values (true, false) returning 1) select count(*) from x$q$),
      (202, 'visitor', 'Signed in, not an admin', 'read drafts', 'none', '',
            $q$select count(*) from public.flows$q$),
      (203, 'visitor', 'Signed in, not an admin', 'read the history', 'none', '',
            $q$select count(*) from public.flow_history$q$),
      (204, 'visitor', 'Signed in, not an admin', 'read the admin list', 'none', '',
            $q$select count(*) from public.admins$q$),
      (205, 'visitor', 'Signed in, not an admin', 'create a draft', 'refused', '',
            $q$with x as ([ADD ROW TO] public.flows (slug, title, definition) values ('yln-security-check', 'Security check', '{}') returning 1) select count(*) from x$q$),
      (206, 'visitor', 'Signed in, not an admin', 'change drafts', 'none', '',
            $q$with x as (update public.flows set title = title returning 1) select count(*) from x$q$),
      (207, 'visitor', 'Signed in, not an admin', 'delete drafts', 'none', '',
            $q$with x as (delete from public.flows returning 1) select count(*) from x$q$),
      (208, 'visitor', 'Signed in, not an admin', 'put a guide on the public site', 'refused', '',
            $q$with x as ([ADD ROW TO] public.published_flows (flow_id, slug, title, definition) values (gen_random_uuid(), 'yln-security-check', 'Security check', '{}') returning 1) select count(*) from x$q$),
      (209, 'visitor', 'Signed in, not an admin', 'change published guides', 'none', '',
            $q$with x as (update public.published_flows set title = title returning 1) select count(*) from x$q$),
      (210, 'visitor', 'Signed in, not an admin', 'remove published guides', 'none', '',
            $q$with x as (delete from public.published_flows returning 1) select count(*) from x$q$),
      (211, 'visitor', 'Signed in, not an admin', 'use the "Publish" function on a real guide', 'refused', '',
            $q$select count(*) from (select public.publish_flow('{flow}', true, 'security check')) s$q$),
      (212, 'visitor', 'Signed in, not an admin', 'add themselves to the admin list', 'refused', '',
            $q$with x as ([ADD ROW TO] public.admins (user_id) values ('{me}') returning 1) select count(*) from x$q$),
      (213, 'visitor', 'Signed in, not an admin', 'write a false line in the history', 'refused', '',
            $q$with x as ([ADD ROW TO] public.flow_history (flow_id, action) values ('{flow}', 'saved') returning 1) select count(*) from x$q$),
      (214, 'visitor', 'Signed in, not an admin', 'change the history', 'refused', '',
            $q$with x as (update public.flow_history set note = note returning 1) select count(*) from x$q$),
      (215, 'visitor', 'Signed in, not an admin', 'delete the history', 'refused', '',
            $q$with x as (delete from public.flow_history returning 1) select count(*) from x$q$),

      -- A real admin: allowed to work, but not to rewrite the record -------------
      (301, 'admin', 'Admin', 'read drafts', 'allowed', '',
            $q$select count(*) from public.flows$q$),
      (302, 'admin', 'Admin', 'read the history', 'allowed', '',
            $q$select count(*) from public.flow_history$q$),
      (303, 'admin', 'Admin', 'see other people on the admin list', 'none', '',
            $q$select count(*) from public.admins where user_id <> '{me}'$q$),
      (304, 'admin', 'Admin', 'add someone to the admin list from the website', 'refused', '',
            $q$with x as ([ADD ROW TO] public.admins (user_id) values (gen_random_uuid()) returning 1) select count(*) from x$q$),
      (305, 'admin', 'Admin', 'remove someone from the admin list from the website', 'refused', '',
            $q$with x as (delete from public.admins returning 1) select count(*) from x$q$),
      (306, 'admin', 'Admin', 'write a false line in the history', 'refused', '',
            $q$with x as ([ADD ROW TO] public.flow_history (flow_id, action) values ('{flow}', 'saved') returning 1) select count(*) from x$q$),
      (307, 'admin', 'Admin', 'change the history', 'refused', '',
            $q$with x as (update public.flow_history set note = note returning 1) select count(*) from x$q$),
      (308, 'admin', 'Admin', 'delete the history', 'refused', '',
            $q$with x as (delete from public.flow_history returning 1) select count(*) from x$q$),
      (309, 'admin', 'Admin', 'make the site public', 'allowed', 'private',
            $q$with x as (update public.site_settings set is_private = false returning 1) select count(*) from x$q$),
      (310, 'admin', 'Admin', 'remove the private/public switch', 'refused', '',
            $q$with x as (delete from public.site_settings returning 1) select count(*) from x$q$),
      (311, 'admin', 'Admin', 'add a second private/public switch', 'refused', '',
            $q$with x as ([ADD ROW TO] public.site_settings (id, is_private) values (true, false) returning 1) select count(*) from x$q$),
      (312, 'admin', 'Admin', 'change anything else about the switch', 'refused', '',
            $q$with x as (update public.site_settings set id = id returning 1) select count(*) from x$q$)
    ) as t(num, who, who_label, what, expect, mode, sql)
    order by num
  loop
    if r.who = 'admin' and admin_id is null then
      continue;   -- nobody is an admin yet: reported in section 8
    end if;

    n := null;  err := null;  msg := null;
    begin
      -- First, as the database owner: set the switch the way this attempt
      -- needs it. The note-taker ("log_site_visibility") is paused for the
      -- length of the bubble, so the history gets no line and no gap in
      -- its numbering. All of this is undone with the rest of the attempt.
      if r.mode <> '' then
        alter table public.site_settings disable trigger log_site_visibility;
      end if;
      if r.mode <> '' then
        update public.site_settings set is_private = (r.mode = 'private') where id;
      end if;

      -- Become that kind of person for this one attempt.
      if r.who = 'anon' then
        claims := jsonb_build_object('role', 'anon')::text;
        perform set_config('request.jwt.claims', claims, true);
        perform set_config('request.jwt.claim.sub', '', true);
        set local role anon;
      else
        claims := jsonb_build_object(
          'role', 'authenticated',
          'sub',  case when r.who = 'admin' then admin_id else visitor end)::text;
        perform set_config('request.jwt.claims', claims, true);
        perform set_config('request.jwt.claim.sub',
                           (case when r.who = 'admin' then admin_id else visitor end)::text, true);
        set local role authenticated;
      end if;

      for answer in execute replace(replace(replace(r.sql,
                '[ADD ROW TO]', 'insert ' || 'into'),
                '{flow}', a_flow::text),
                '{me}',   (case when r.who = 'admin' then admin_id else visitor end)::text)
      loop
        n := answer.count;      -- every attempt answers with one number: how many rows
      end loop;

      -- ALWAYS undo the attempt, even if it was (wrongly) allowed.
      raise exception 'undo' using errcode = 'YL000';
    exception
      when sqlstate 'YL000' then null;                       -- attempt finished, now undone
      when others then err := sqlstate;  msg := sqlerrm;     -- attempt refused, also undone
    end;
    -- (Leaving the block above also switches back from "that kind of person".)

    ok := case r.expect
            when 'allowed' then err is null and n is not null
            when 'all'     then err is null and n = published
            when 'none'    then err is null and n = 0
            when 'refused' then err = '42501'      -- 42501 = "permission denied"
          end;
    results := results || jsonb_build_object(
      'area', '7. Live tests',
      'check', r.who_label || ' tries to ' || r.what,
      'expected', case r.expect when 'allowed' then 'allowed'
                                when 'all'     then 'sees all ' || published || ' published guides'
                                when 'none'    then 'gets nothing (0 rows)'
                                else 'refused' end,
      'found', case when err = '42501'   then 'refused: ' || msg
                    when err is not null then 'stopped by a different error (' || err || '): ' || msg
                    when r.expect = 'allowed' then 'allowed (' || n || ' rows)'
                    when r.expect = 'all' then 'sees ' || n || ' of ' || published || ' published guides'
                    when n = 0           then 'gets nothing (0 rows)'
                    else 'ALLOWED, ' || n || ' rows (attempt undone)' end,
      'result', case when ok then 'PASS' else 'FAIL' end);
  end loop;

  -- Even with full database access, a history line cannot be altered.
  n := null;  err := null;  msg := null;
  begin
    update public.flow_history set note = note
      where id = (select min(id) from public.flow_history);
    get diagnostics n = row_count;      -- how many lines were changed
    raise exception 'undo' using errcode = 'YL000';
  exception
    when sqlstate 'YL000' then null;
    when others then err := sqlstate;  msg := sqlerrm;
  end;
  ok := (err = '42501') or (err is null and n = 0);
  results := results || jsonb_build_object(
    'area', '7. Live tests', 'check', 'Database owner (this SQL Editor) tries to change a history line',
    'expected', 'refused',
    'found', case when err = '42501' then 'refused: ' || msg
                  when err is not null then 'stopped by a different error (' || err || '): ' || msg
                  when n = 0 then 'nothing to test: the history is empty'
                  else 'ALLOWED (attempt undone)' end,
    'result', case when ok then 'PASS' else 'FAIL' end);

  -- 8. FOR YOU TO READ AND CONFIRM ---------------------------------------------
  ok        := coalesce((select s.is_private from public.site_settings s limit 1), true);
  found_txt := (select 'last changed ' || to_char(h.happened_at at time zone 'UTC', 'DD Mon YYYY HH24:MI') || ' UTC by ' || coalesce(h.actor_email, 'person not recorded')
                from public.flow_history h
                where h.action in ('site-private', 'site-public')
                order by h.id desc limit 1);
  results := results || jsonb_build_object(
    'area', '8. Please confirm', 'check', 'Who can see the site right now',
    'expected', 'what you intend',
    'found', case when ok then 'PRIVATE: only people who sign in'
                  else 'PUBLIC: everyone can read the ' || published || ' published guides' end
             || coalesce(' (' || found_txt || ')', ' (never changed)')
             || case when ok and published = 0 then '. Nothing is published yet, so the "PRIVATE" reading tests above had nothing to hide.' else '' end,
    'result', 'INFO');

  n         := (select count(*) from public.admins);
  found_txt := (select string_agg(coalesce(a.email, a.user_id::text), ', ' order by a.added_at)
                from public.admins a);
  results := results || jsonb_build_object(
    'area', '8. Please confirm', 'check', 'People with admin rights',
    'expected', 'only people you chose',
    'found', case when n = 0 then 'nobody yet (see section 6 of schema.sql)' else n || ': ' || found_txt end,
    'result', 'INFO');

  if to_regclass('auth.users') is not null then
    for answer in execute $q$select count(*), string_agg(u.email::text, ', ' order by u.email) as list
                        from auth.users u
                        where not exists (select 1 from public.admins a where a.user_id = u.id)$q$
    loop
      n := answer.count;  found_txt := answer.list;
    end loop;
    results := results || jsonb_build_object(
      'area', '8. Please confirm', 'check', 'Accounts that can sign in but are NOT admins',
      'expected', 'none, unless you created them on purpose',
      'found', case when n = 0 then 'none' else n || ': ' || found_txt end,
      'result', 'INFO');
  end if;

  if to_regclass('storage.buckets') is not null then
    for answer in execute $q$select count(*), string_agg(b.name || case when b.public then ' (PUBLIC)' else ' (private)' end, ', ') as list
                        from storage.buckets b$q$
    loop
      n := answer.count;  found_txt := answer.list;
    end loop;
    results := results || jsonb_build_object(
      'area', '8. Please confirm', 'check', 'File storage buckets (the site does not use any)',
      'expected', 'none',
      'found', case when n = 0 then 'none' else n || ': ' || found_txt end,
      'result', 'INFO');
  end if;

  end if;   -- end of "the five tables exist"

  -- THE SUMMARY LINE ------------------------------------------------------------
  passes := (select count(*) from jsonb_array_elements(results) as x where x ->> 'result' = 'PASS');
  fails  := (select count(*) from jsonb_array_elements(results) as x where x ->> 'result' = 'FAIL');

  results := jsonb_build_array(jsonb_build_object(
    'area', 'SUMMARY',
    'check', case when fails = 0 then 'All ' || passes || ' checks passed'
                  else fails || ' of ' || (passes + fails) || ' checks FAILED' end,
    'expected', '',
    'found', case when fails = 0 then 'Nothing was changed. Please read the INFO lines at the bottom.'
                  else 'Run supabase/schema.sql again, then run this check again.' end,
    'result', case when fails = 0 then 'PASS' else 'FAIL' end)) || results;

  -- Hand the report to the "select" below.
  perform set_config('yln.security_check', results::text, false);
end
$check$;

-- Show the report: summary first, then anything that failed, then the rest.
select x.result, x.area, x."check", x.expected, x.found
from jsonb_array_elements(current_setting('yln.security_check')::jsonb) with ordinality as j(obj, ord)
cross join lateral jsonb_to_record(j.obj)
  as x(result text, area text, "check" text, expected text, found text)
order by (x.area = 'SUMMARY') desc, (x.result = 'FAIL') desc, j.ord;
