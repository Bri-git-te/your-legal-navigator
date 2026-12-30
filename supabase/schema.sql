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
--   flow_history      who created, saved, published, unpublished or deleted
--                     each guide, and when – admins can read it, and NOBODY
--                     can change or delete it through the website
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
--     nobody (via the website)  can write to, edit or delete the history –
--                               the database writes it by itself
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

-- Another helper: "what is the email address of the person making this
-- request?" The history uses it, so that the name written in the log comes
-- from the sign-in itself and can never be typed in by the website.
create or replace function private.current_actor()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when (select auth.uid()) is null
      -- No signed-in person: the change was made straight in the database
      -- (for example in the Supabase SQL Editor).
      then 'Directly in the database (' || session_user || ')'
    else coalesce(
      (select u.email::text from auth.users u where u.id = (select auth.uid())),
      (select a.email from public.admins a where a.user_id = (select auth.uid())),
      'Unknown account ' || (select auth.uid())::text
    )
  end;
$$;

revoke all on function private.current_actor() from public;
grant execute on function private.current_actor() to authenticated;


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

-- Columns added later ("if not exists" makes this safe to run again).
alter table public.flows add column if not exists created_at       timestamptz;
alter table public.flows add column if not exists created_by       uuid;
alter table public.flows add column if not exists created_by_email text;   -- who first created the guide
alter table public.flows add column if not exists updated_by_email text;   -- who saved it last
-- Two "letterbox" columns. When the website saves a guide it may drop a
-- short note here (for example "Restored version 3") and say whether the
-- change includes text suggested by the AI assistant. The database copies
-- them into the history and then empties them again.
alter table public.flows add column if not exists change_note text    not null default '';
alter table public.flows add column if not exists change_ai   boolean not null default false;

alter table public.flows drop constraint if exists flows_change_note_length;
alter table public.flows add  constraint flows_change_note_length check (char_length(change_note) <= 500);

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

-- (The trigger that stamps each change with the date and the person is in
-- section 4, together with the rest of the history.)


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


-- Visitors must never receive the admin-only parts of a guide: the sources
-- behind each step and the briefing for the AI assistant. This helper returns
-- a copy of a guide with those parts removed.
create or replace function private.public_definition(def jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when jsonb_typeof(def -> 'steps') = 'array' then
      (def - 'briefing') || jsonb_build_object(
        'steps',
        coalesce(
          (select jsonb_agg((item.step - 'sources') - 'noSource' order by item.position)
             from jsonb_array_elements(def -> 'steps') with ordinality as item(step, position)),
          '[]'::jsonb
        )
      )
    else def - 'briefing'
  end;
$$;

revoke all on function private.public_definition(jsonb) from public;
grant execute on function private.public_definition(jsonb) to authenticated;

-- Whatever is written to the public table, by whatever route, is stripped
-- of the admin-only parts first.
create or replace function private.strip_published()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.definition := private.public_definition(new.definition);
  return new;
end;
$$;

drop trigger if exists strip_published on public.published_flows;
create trigger strip_published
  before insert or update on public.published_flows
  for each row execute function private.strip_published();


-- The "Publish" button calls this. It copies the saved draft into the public
-- table in one step. "security invoker" means it runs with the caller's own
-- permissions, so the rules above still apply: a non-admin cannot read the
-- draft, and so cannot publish anything.
--   p_sources_confirmed  the person ticked "I have checked this guide
--                        against its sources" – recorded in the history
--   p_note               an optional note for the history
drop function if exists public.publish_flow(uuid);   -- the older, one-value version

create or replace function public.publish_flow(
  p_flow_id           uuid,
  p_sources_confirmed boolean default false,
  p_note              text    default ''
)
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

  -- Pass the sign-off and the note to the history (section 4). They last
  -- only until this one request has finished.
  perform set_config('yln.sources_confirmed', case when p_sources_confirmed then 'yes' else 'no' end, true);
  perform set_config('yln.publish_note', left(coalesce(p_note, ''), 500), true);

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

revoke all on function public.publish_flow(uuid, boolean, text) from public, anon;
grant execute on function public.publish_flow(uuid, boolean, text) to authenticated;


-- 4. HISTORY (who did what, and when) ----------------------------------------
-- Every time a guide is created, saved, published, unpublished or deleted,
-- the database adds one line here with a full copy of the guide as it was
-- at that moment. The lines are written by the database itself ("triggers"),
-- never by the website, so they cannot be faked or skipped from a browser.

create table if not exists public.flow_history (
  id                bigint generated always as identity primary key,
  flow_id           uuid not null,     -- deliberately NOT linked to flows: the
                                       -- history must survive a deleted guide
  action            text not null,
  version           integer,           -- which version of the draft this is about
  slug              text,
  title             text,
  summary           text,
  definition        jsonb,             -- the whole guide at that moment
  actor_id          uuid,              -- the account that did it
  actor_email       text,              -- ... and its email address at the time
  happened_at       timestamptz not null default now(),
  note              text not null default '',
  ai_assisted       boolean not null default false,   -- includes text suggested by the AI assistant
  sources_confirmed boolean,                          -- publishing only: the sign-off

  constraint flow_history_action check
    (action in ('baseline', 'created', 'saved', 'published', 'unpublished', 'deleted'))
);

create index if not exists flow_history_by_guide on public.flow_history (flow_id, id desc);

alter table public.flow_history enable row level security;

-- Admins can READ the history. There are deliberately no rules that allow
-- anyone to insert, update or delete.
drop policy if exists "Admins can read the history" on public.flow_history;
create policy "Admins can read the history"
  on public.flow_history for select
  to authenticated
  using ((select private.is_admin()));

-- A second lock: even an account that somehow had permission is refused.
create or replace function private.refuse_history_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'The history cannot be changed or deleted.' using errcode = '42501';
end;
$$;

drop trigger if exists history_is_permanent on public.flow_history;
create trigger history_is_permanent
  before update or delete on public.flow_history
  for each row execute function private.refuse_history_change();

drop trigger if exists history_cannot_be_emptied on public.flow_history;
create trigger history_cannot_be_emptied
  before truncate on public.flow_history
  for each statement execute function private.refuse_history_change();


-- When a draft is created or saved: stamp it with the date and the person,
-- and add a line to the history if anything actually changed.
-- "security definer" lets this one function write to the history table,
-- which the website itself is not allowed to do.
create or replace function private.stamp_flow()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  who_id       uuid := (select auth.uid());
  who          text := private.current_actor();
  next_version integer;
begin
  new.updated_at       := now();
  new.updated_by       := who_id;
  new.updated_by_email := who;

  if tg_op = 'INSERT' then
    new.created_at       := now();
    new.created_by       := who_id;
    new.created_by_email := who;
  else
    -- "Who created it" can never be changed afterwards.
    new.created_at       := old.created_at;
    new.created_by       := old.created_by;
    new.created_by_email := old.created_by_email;
  end if;

  if tg_op = 'INSERT'
     or (new.slug, new.title, new.summary, new.definition)
        is distinct from (old.slug, old.title, old.summary, old.definition) then
    -- One at a time per guide, so two people saving at once get versions 4 and 5, not 4 and 4.
    perform pg_advisory_xact_lock(hashtextextended(new.id::text, 0));
    select coalesce(max(version), 0) + 1 into next_version
      from public.flow_history where flow_id = new.id;

    insert into public.flow_history
      (flow_id, action, version, slug, title, summary, definition, actor_id, actor_email, note, ai_assisted)
    values
      (new.id, case when tg_op = 'INSERT' then 'created' else 'saved' end, next_version,
       new.slug, new.title, new.summary, new.definition, who_id, who,
       coalesce(new.change_note, ''), coalesce(new.change_ai, false));
  end if;

  -- Empty the "letterbox" columns again.
  new.change_note := '';
  new.change_ai   := false;
  return new;
end;
$$;

drop trigger if exists stamp_flow on public.flows;
create trigger stamp_flow
  before insert or update on public.flows
  for each row execute function private.stamp_flow();


-- When a guide is deleted: keep a last copy in the history.
create or replace function private.log_flow_deleted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.flow_history
    (flow_id, action, version, slug, title, summary, definition, actor_id, actor_email)
  values
    (old.id, 'deleted',
     (select max(version) from public.flow_history where flow_id = old.id),
     old.slug, old.title, old.summary, old.definition,
     (select auth.uid()), private.current_actor());
  return old;
end;
$$;

drop trigger if exists log_flow_deleted on public.flows;
create trigger log_flow_deleted
  after delete on public.flows
  for each row execute function private.log_flow_deleted();


-- When a guide is published or unpublished: add a line saying who did it.
-- For "published" the copy kept is exactly what visitors were given, and
-- "version" says which saved version of the draft it came from.
create or replace function private.log_published()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  draft_version integer;
begin
  if tg_op = 'DELETE' then
    insert into public.flow_history
      (flow_id, action, version, slug, title, summary, definition, actor_id, actor_email)
    values
      (old.flow_id, 'unpublished',
       (select max(version) from public.flow_history where flow_id = old.flow_id),
       old.slug, old.title, old.summary, old.definition,
       (select auth.uid()), private.current_actor());
    return old;
  end if;

  -- Which saved version is this? (Only if it really is the current draft.)
  select (select max(h.version) from public.flow_history h where h.flow_id = f.id)
    into draft_version
    from public.flows f
   where f.id = new.flow_id
     and (f.slug, f.title, f.summary) = (new.slug, new.title, new.summary)
     and private.public_definition(f.definition) = new.definition;

  insert into public.flow_history
    (flow_id, action, version, slug, title, summary, definition, actor_id, actor_email, note, sources_confirmed)
  values
    (new.flow_id, 'published', draft_version,
     new.slug, new.title, new.summary, new.definition,
     (select auth.uid()), private.current_actor(),
     coalesce(current_setting('yln.publish_note', true), ''),
     coalesce(current_setting('yln.sources_confirmed', true), '') = 'yes');
  return new;
end;
$$;

drop trigger if exists log_published on public.published_flows;
create trigger log_published
  after insert or update or delete on public.published_flows
  for each row execute function private.log_published();


-- Guides that already existed before the history was switched on get one
-- starting line each, so that later changes have something to compare with.
insert into public.flow_history (flow_id, action, version, slug, title, summary, definition, actor_id, actor_email, happened_at, note)
select f.id, 'baseline', 1, f.slug, f.title, f.summary, f.definition, f.updated_by,
       (select a.email from public.admins a where a.user_id = f.updated_by),
       f.updated_at,
       'The guide as it was when the history was switched on. Earlier changes were not recorded.'
  from public.flows f
 where not exists (select 1 from public.flow_history h where h.flow_id = f.id);

insert into public.flow_history (flow_id, action, version, slug, title, summary, definition, happened_at, note)
select p.flow_id, 'published', null, p.slug, p.title, p.summary, p.definition, p.published_at,
       'Published before the history was switched on. Who published it was not recorded.'
  from public.published_flows p
 where not exists (select 1 from public.flow_history h where h.flow_id = p.flow_id and h.action = 'published');

-- Tidy the copies that are already public (removes any admin-only parts).
alter table public.published_flows disable trigger log_published;
update public.published_flows
   set definition = private.public_definition(definition)
 where definition is distinct from private.public_definition(definition);
alter table public.published_flows enable trigger log_published;


-- 5. PERMISSIONS -------------------------------------------------------------
-- Row Level Security decides WHICH ROWS someone can touch. These "grants"
-- decide which TABLES each kind of visitor can touch at all. We give the
-- minimum needed.

revoke all on public.admins, public.flows, public.published_flows, public.flow_history from anon, authenticated;
revoke all on sequence public.flow_history_id_seq from anon, authenticated;

grant select                         on public.published_flows to anon;
grant select                         on public.admins          to authenticated;
grant select, insert, update, delete on public.flows           to authenticated;
grant select, insert, update, delete on public.published_flows to authenticated;
grant select                         on public.flow_history    to authenticated;   -- read only


-- ============================================================================
-- 6. MAKE SOMEONE AN ADMIN  (run separately, when you need it)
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
--
--   IMPORTANT for the history: give every person their OWN login. The
--   history records which account made each change, so a shared login
--   cannot show which person it was.
-- ============================================================================
