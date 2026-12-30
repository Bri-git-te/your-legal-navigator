-- ============================================================================
-- schema.sql  –  sets up the database for Your Legal Navigator
--
-- HOW TO USE (once):
--   1. Open your project at https://supabase.com/dashboard
--   2. Click "SQL Editor" in the left menu, then "New query"
--   3. Paste this whole file in and click "Run"
--
-- It is safe to run this file again later: it only creates things that are
-- missing and re-applies the security rules. It never deletes your guides.
--
-- WHAT IT CREATES
--   admins            who is allowed to manage guides
--   flows             every guide being worked on (drafts) – admins only
--   published_flows   copies that visitors can see        – everyone can read
--
-- HOW THE SECURITY WORKS ("Row Level Security", RLS)
--   The website talks to this database directly from the visitor's browser,
--   using a PUBLIC key. So the database itself must decide who may do what.
--   Each "policy" below is one rule. Anything not allowed by a policy is
--   refused. In short:
--     visitors (not signed in)  can only READ published_flows
--     signed-in admins          can read and change flows and published_flows
--     nobody (via the website)  can change the admins list – that is done
--                               only here, in the SQL Editor (see the end)
-- ============================================================================


-- 1. THE ADMIN LIST ----------------------------------------------------------

create table if not exists public.admins (
  user_id  uuid primary key references auth.users (id) on delete cascade,
  email    text,                              -- just a reminder of who this is
  added_at timestamptz not null default now()
);

alter table public.admins enable row level security;

-- A signed-in person may see ONLY their own row (the site uses this to ask
-- "am I an admin?"). There are deliberately no rules allowing insert, update
-- or delete, so the admin list cannot be changed from the website.
drop policy if exists "A user can see their own admin row" on public.admins;
create policy "A user can see their own admin row"
  on public.admins for select
  to authenticated
  using (user_id = (select auth.uid()));


-- A helper the rules below use: "is the person making this request an admin?"
-- It lives in a separate "private" schema so it cannot be called from the web.
create schema if not exists private;

create or replace function private.is_admin()
returns boolean
language sql
stable
security definer            -- lets the function read the admins table
set search_path = ''        -- safety: always use fully-qualified names
as $$
  select exists (
    select 1 from public.admins where user_id = (select auth.uid())
  );
$$;

revoke all on function private.is_admin() from public;
grant usage on schema private to authenticated;
grant execute on function private.is_admin() to authenticated;


-- 2. DRAFT GUIDES (admins only) ----------------------------------------------

create table if not exists public.flows (
  id         uuid primary key default gen_random_uuid(),
  slug       text not null unique,            -- the name used in the web address
  title      text not null,
  summary    text not null default '',
  definition jsonb not null,                  -- the steps of the guide
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,

  -- Basic sanity checks, enforced by the database whatever the website sends
  constraint flows_slug_format   check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60),
  constraint flows_title_length  check (char_length(title) between 1 and 200),
  constraint flows_summary_length check (char_length(summary) <= 500),
  constraint flows_definition_is_object check (jsonb_typeof(definition) = 'object'),
  constraint flows_definition_size check (pg_column_size(definition) < 1000000)
);

alter table public.flows enable row level security;

drop policy if exists "Admins can read drafts" on public.flows;
create policy "Admins can read drafts"
  on public.flows for select
  to authenticated
  using ((select private.is_admin()));

drop policy if exists "Admins can create drafts" on public.flows;
create policy "Admins can create drafts"
  on public.flows for insert
  to authenticated
  with check ((select private.is_admin()));

drop policy if exists "Admins can change drafts" on public.flows;
create policy "Admins can change drafts"
  on public.flows for update
  to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));

drop policy if exists "Admins can delete drafts" on public.flows;
create policy "Admins can delete drafts"
  on public.flows for delete
  to authenticated
  using ((select private.is_admin()));

-- Record when a draft was last changed, and by whom, automatically.
create or replace function private.stamp_flow()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  new.updated_by := (select auth.uid());
  return new;
end;
$$;

drop trigger if exists stamp_flow on public.flows;
create trigger stamp_flow
  before insert or update on public.flows
  for each row execute function private.stamp_flow();


-- 3. PUBLISHED GUIDES (everyone can read) ------------------------------------

create table if not exists public.published_flows (
  flow_id      uuid primary key references public.flows (id) on delete cascade,
  slug         text not null unique,
  title        text not null,
  summary      text not null default '',
  definition   jsonb not null,
  published_at timestamptz not null default now()
);

alter table public.published_flows enable row level security;

drop policy if exists "Anyone can read published guides" on public.published_flows;
create policy "Anyone can read published guides"
  on public.published_flows for select
  to anon, authenticated
  using (true);

drop policy if exists "Admins can publish" on public.published_flows;
create policy "Admins can publish"
  on public.published_flows for insert
  to authenticated
  with check ((select private.is_admin()));

drop policy if exists "Admins can update published guides" on public.published_flows;
create policy "Admins can update published guides"
  on public.published_flows for update
  to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));

drop policy if exists "Admins can unpublish" on public.published_flows;
create policy "Admins can unpublish"
  on public.published_flows for delete
  to authenticated
  using ((select private.is_admin()));


-- The "Publish" button calls this. It copies the saved draft into the public
-- table in one step. "security invoker" means it runs with the caller's own
-- permissions, so the rules above still apply: a non-admin cannot read the
-- draft, and so cannot publish anything.
create or replace function public.publish_flow(p_flow_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  draft public.flows%rowtype;
begin
  select * into draft from public.flows where id = p_flow_id;
  if not found then
    raise exception 'Guide not found, or you do not have permission to publish it.'
      using errcode = '42501';
  end if;

  insert into public.published_flows (flow_id, slug, title, summary, definition, published_at)
  values (draft.id, draft.slug, draft.title, draft.summary, draft.definition, now())
  on conflict (flow_id) do update
    set slug         = excluded.slug,
        title        = excluded.title,
        summary      = excluded.summary,
        definition   = excluded.definition,
        published_at = excluded.published_at;
end;
$$;

revoke all on function public.publish_flow(uuid) from public, anon;
grant execute on function public.publish_flow(uuid) to authenticated;


-- 4. PERMISSIONS -------------------------------------------------------------
-- Row Level Security decides WHICH ROWS someone can touch. These "grants"
-- decide which TABLES each kind of visitor can touch at all. We give the
-- minimum needed.

revoke all on public.admins, public.flows, public.published_flows from anon, authenticated;

grant select                         on public.published_flows to anon;
grant select                         on public.admins          to authenticated;
grant select, insert, update, delete on public.flows           to authenticated;
grant select, insert, update, delete on public.published_flows to authenticated;


-- ============================================================================
-- 5. MAKE SOMEONE AN ADMIN  (run separately, when you need it)
--
--   First create the person's login in the dashboard:
--     Authentication > Users > "Add user" > "Create new user"
--   Then run this in the SQL Editor, with their email address:
--
--     insert into public.admins (user_id, email)
--     select id, email from auth.users where email = 'you@example.com';
--
--   To remove an admin:
--
--     delete from public.admins where email = 'you@example.com';
--
--   To see who the admins are:
--
--     select email, added_at from public.admins;
-- ============================================================================
