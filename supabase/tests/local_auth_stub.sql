-- The few Supabase-provided objects the migrations expect, for a throwaway
-- local Postgres. Creating the auth schema comes first on purpose: on a real
-- Supabase database it already exists, so this file stops before doing anything.
create schema auth;
create schema extensions;

do $$
declare v_role text;
begin
  foreach v_role in array array['anon', 'authenticated', 'service_role'] loop
    if not exists (select 1 from pg_roles where rolname = v_role) then
      execute format('create role %I nologin', v_role);
    end if;
  end loop;
end
$$;

create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  is_anonymous boolean default true,
  created_at timestamptz default now(),
  last_sign_in_at timestamptz
);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

grant usage on schema auth, public, extensions to anon, authenticated, service_role;
create publication supabase_realtime;
