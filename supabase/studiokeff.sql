-- StudioKeff: משתמשים עם אישור מנהל, פרויקטים, כיתות ואירועים
-- מדביקים ב-Supabase → SQL Editor → Run (פעם אחת)
create table if not exists public.sk_profiles(
  id uuid primary key references auth.users(id) on delete cascade,
  email text, full_name text, avatar_url text,
  role text not null default 'user' check (role in ('admin','user')),
  status text not null default 'pending' check (status in ('pending','approved','blocked')),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create table if not exists public.sk_projects(
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.sk_profiles(id) on delete cascade,
  title text not null default 'פרויקט ללא שם',
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists sk_projects_owner_idx on public.sk_projects(owner_id);
create table if not exists public.sk_classes(
  id uuid primary key default gen_random_uuid(),
  name text not null,
  join_code text not null unique,
  created_by uuid references public.sk_profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create table if not exists public.sk_class_members(
  class_id uuid not null references public.sk_classes(id) on delete cascade,
  user_id uuid not null references public.sk_profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key(class_id,user_id)
);
create index if not exists sk_class_members_user_idx on public.sk_class_members(user_id);
create table if not exists public.sk_events(
  id bigint generated always as identity primary key,
  user_id uuid references public.sk_profiles(id) on delete cascade,
  type text not null check (type in ('login','export','project_save')),
  created_at timestamptz not null default now()
);
create index if not exists sk_events_created_idx on public.sk_events(created_at);
create index if not exists sk_events_user_idx on public.sk_events(user_id);

create or replace function public.sk_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.sk_profiles where id = auth.uid() and role='admin' and status='approved');
$$;
create or replace function public.sk_is_approved() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.sk_profiles where id = auth.uid() and status='approved');
$$;

create or replace function public.sk_profiles_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare em text;
begin
  if tg_op = 'INSERT' then
    select email into em from auth.users where id = new.id;
    new.email := em;
    if lower(em) = 'robokeff@gmail.com' then new.role := 'admin'; new.status := 'approved';
    else new.role := 'user'; new.status := 'pending'; end if;
    new.created_at := now(); new.last_seen_at := now();
  elsif tg_op = 'UPDATE' then
    if not public.sk_is_admin() then
      new.role := old.role; new.status := old.status; new.email := old.email; new.id := old.id;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists sk_profiles_guard on public.sk_profiles;
create trigger sk_profiles_guard before insert or update on public.sk_profiles
for each row execute function public.sk_profiles_guard();

create or replace function public.sk_touch(p_name text, p_avatar text) returns public.sk_profiles
language plpgsql security definer set search_path = public as $$
declare r public.sk_profiles;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  insert into public.sk_profiles(id, full_name, avatar_url) values (auth.uid(), p_name, p_avatar)
  on conflict (id) do update set last_seen_at = now(),
    full_name = coalesce(excluded.full_name, public.sk_profiles.full_name),
    avatar_url = coalesce(excluded.avatar_url, public.sk_profiles.avatar_url)
  returning * into r;
  return r;
end $$;

create or replace function public.sk_join_class(p_code text) returns text
language plpgsql security definer set search_path = public as $$
declare c public.sk_classes;
begin
  if not public.sk_is_approved() then raise exception 'not approved'; end if;
  select * into c from public.sk_classes where upper(join_code) = upper(trim(p_code));
  if c.id is null then raise exception 'code not found'; end if;
  insert into public.sk_class_members(class_id,user_id) values (c.id, auth.uid()) on conflict do nothing;
  return c.name;
end $$;

create or replace function public.sk_log(p_type text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.sk_is_approved() then return; end if;
  insert into public.sk_events(user_id,type) values (auth.uid(), p_type);
end $$;

alter table public.sk_profiles enable row level security;
alter table public.sk_projects enable row level security;
alter table public.sk_classes enable row level security;
alter table public.sk_class_members enable row level security;
alter table public.sk_events enable row level security;

create policy sk_profiles_select on public.sk_profiles for select to authenticated using (id = auth.uid() or public.sk_is_admin());
create policy sk_profiles_update on public.sk_profiles for update to authenticated using (public.sk_is_admin() or id = auth.uid()) with check (public.sk_is_admin() or id = auth.uid());
create policy sk_profiles_delete on public.sk_profiles for delete to authenticated using (public.sk_is_admin() and id <> auth.uid());
create policy sk_projects_owner on public.sk_projects for all to authenticated
  using (owner_id = auth.uid() and public.sk_is_approved()) with check (owner_id = auth.uid() and public.sk_is_approved());
create policy sk_projects_admin_read on public.sk_projects for select to authenticated using (public.sk_is_admin());
create policy sk_classes_admin on public.sk_classes for all to authenticated using (public.sk_is_admin()) with check (public.sk_is_admin());
create policy sk_classes_member_read on public.sk_classes for select to authenticated
  using (exists(select 1 from public.sk_class_members m where m.class_id = sk_classes.id and m.user_id = auth.uid()));
create policy sk_members_admin on public.sk_class_members for all to authenticated using (public.sk_is_admin()) with check (public.sk_is_admin());
create policy sk_members_self_read on public.sk_class_members for select to authenticated using (user_id = auth.uid());
create policy sk_events_admin_read on public.sk_events for select to authenticated using (public.sk_is_admin());

revoke all on function public.sk_touch(text,text) from public, anon;
revoke all on function public.sk_join_class(text) from public, anon;
revoke all on function public.sk_log(text) from public, anon;
revoke all on function public.sk_profiles_guard() from public, anon;
grant execute on function public.sk_touch(text,text) to authenticated;
grant execute on function public.sk_join_class(text) to authenticated;
grant execute on function public.sk_log(text) to authenticated;
grant execute on function public.sk_is_admin() to authenticated;
grant execute on function public.sk_is_approved() to authenticated;

-- ===== מנויים וגלריית סרטונים =====
alter table public.sk_profiles add column if not exists plan text not null default 'free' check (plan in ('free','pro'));
create or replace function public.sk_profiles_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare em text;
begin
  if tg_op = 'INSERT' then
    select email into em from auth.users where id = new.id;
    new.email := em;
    if lower(em) = 'robokeff@gmail.com' then new.role := 'admin'; new.status := 'approved'; new.plan := 'pro';
    else new.role := 'user'; new.status := 'pending'; new.plan := 'free'; end if;
    new.created_at := now(); new.last_seen_at := now();
  elsif tg_op = 'UPDATE' then
    if not public.sk_is_admin() then
      new.role := old.role; new.status := old.status; new.email := old.email; new.id := old.id; new.plan := old.plan;
    end if;
  end if;
  return new;
end $$;
create or replace function public.sk_is_pro() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.sk_profiles where id = auth.uid() and status='approved' and (plan='pro' or role='admin'));
$$;
grant execute on function public.sk_is_pro() to authenticated;

create table if not exists public.sk_videos(
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.sk_profiles(id) on delete cascade,
  title text not null default 'סרטון',
  path text not null,
  size_bytes bigint,
  duration_sec numeric,
  format text,
  thumb text,
  creator_name text,
  creator_email text,
  created_at timestamptz not null default now()
);
create index if not exists sk_videos_owner_idx on public.sk_videos(owner_id);
create or replace function public.sk_videos_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare p public.sk_profiles;
begin
  select * into p from public.sk_profiles where id = new.owner_id;
  new.creator_name := coalesce(p.full_name, p.email); new.creator_email := p.email; new.created_at := now();
  return new;
end $$;
drop trigger if exists sk_videos_guard on public.sk_videos;
create trigger sk_videos_guard before insert on public.sk_videos for each row execute function public.sk_videos_guard();
alter table public.sk_videos enable row level security;
create policy sk_videos_owner_read on public.sk_videos for select to authenticated using (owner_id = auth.uid() or public.sk_is_admin());
create policy sk_videos_pro_insert on public.sk_videos for insert to authenticated with check (owner_id = auth.uid() and public.sk_is_pro());
create policy sk_videos_owner_delete on public.sk_videos for delete to authenticated using (owner_id = auth.uid() or public.sk_is_admin());

-- אחסון הסרטונים (פרטי)
insert into storage.buckets (id, name, public) values ('sk-videos','sk-videos', false) on conflict (id) do nothing;
create policy sk_storage_pro_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'sk-videos' and (storage.foldername(name))[1] = auth.uid()::text and public.sk_is_pro());
create policy sk_storage_read on storage.objects for select to authenticated
  using (bucket_id = 'sk-videos' and ((storage.foldername(name))[1] = auth.uid()::text or public.sk_is_admin()));
create policy sk_storage_delete on storage.objects for delete to authenticated
  using (bucket_id = 'sk-videos' and ((storage.foldername(name))[1] = auth.uid()::text or public.sk_is_admin()));

-- ===== ספריית לוגואים (נוסף ב-v1.13) =====
create table if not exists public.sk_logos(
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.sk_profiles(id) on delete cascade,
  name text not null default 'לוגו',
  data text not null check (length(data) < 700000),
  shared boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.sk_logos enable row level security;
-- (policies: read own/shared, insert own, only admin may share, delete own/admin)
