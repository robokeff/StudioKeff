-- StudioKeff v1.18: מסלולי מנוי, הגדרות, אישור אוטומטי
-- להרצה ב-Supabase > SQL Editor (אפשר להריץ שוב בלי נזק)

create table if not exists public.sk_plans(
  id text primary key check (id ~ '^[a-z0-9_-]{2,24}$'),
  name text not null, tagline text default '',
  price_month numeric(10,2) not null default 0, price_year numeric(10,2),
  paid boolean not null default true, ai_quota int not null default 30,
  max_quality text not null default '4k', features text[] not null default '{}',
  highlight boolean not null default false, active boolean not null default true,
  sort int not null default 10, updated_at timestamptz default now());
alter table public.sk_plans enable row level security;
drop policy if exists sk_plans_read on public.sk_plans;
create policy sk_plans_read on public.sk_plans for select using (active or public.sk_is_admin());
drop policy if exists sk_plans_admin on public.sk_plans;
create policy sk_plans_admin on public.sk_plans for all using (public.sk_is_admin()) with check (public.sk_is_admin());
grant select on public.sk_plans to anon, authenticated;
grant insert,update,delete on public.sk_plans to authenticated;
insert into public.sk_plans(id,name,tagline,price_month,price_year,paid,ai_quota,max_quality,features,highlight,sort) values
('free','חינם','לכל מי שמתחבר ומאושר',0,0,false,0,'1080p',array['עורך מלא בעברית, בדפדפן','14 תבניות ותשעה סגנונות פתיח','חיתוך אוטומטי לפי קצב השיר','Google Photos ומהמחשב','לוגו, פתיח וסיום מעוצבים','הורדה בלי סימן מים'],false,1),
('pro','Pro','למשפחות ויוצרים',29,249,true,30,'4k',array['30 רקעים ב-AI בחודש','שמירה בענן וגלריה אישית','ספריית לוגואים','ייצוא עד 4K','שיתוף סרטון בוואטסאפ בקישור'],true,2),
('school','בית ספר','לכיתה שלמה, מורה ותלמידים',149,1290,true,200,'4k',array['כל מה שב-Pro לכל התלמידים','200 יצירות AI בחודש לכיתה','כיתות עם קוד הצטרפות','גלריה כיתתית וניהול מורה','לוגו בית הספר בכל סרטון','הדרכה מרובוכיף'],false,3)
on conflict (id) do nothing;

alter table public.sk_profiles drop constraint if exists sk_profiles_plan_check;
alter table public.sk_profiles add column if not exists plan_until date;

create table if not exists public.sk_settings(key text primary key, value jsonb not null default '{}', updated_at timestamptz default now());
alter table public.sk_settings enable row level security;
drop policy if exists sk_settings_admin on public.sk_settings;
create policy sk_settings_admin on public.sk_settings for all using (public.sk_is_admin()) with check (public.sk_is_admin());
grant select,insert,update,delete on public.sk_settings to authenticated;
insert into public.sk_settings(key,value) values('auto_approve','false'::jsonb) on conflict do nothing;

create or replace function public.sk_is_pro() returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from sk_profiles p left join sk_plans pl on pl.id=p.plan
    where p.id=auth.uid() and p.status='approved'
      and (p.role='admin' or (coalesce(pl.paid,p.plan='pro') and (p.plan_until is null or p.plan_until>=current_date))));
$$;

create or replace function public.sk_my_quota() returns int language sql stable security definer set search_path=public as $$
  select case when p.role='admin' then greatest(coalesce(pl.ai_quota,0),1000) else coalesce(pl.ai_quota,30) end
  from sk_profiles p left join sk_plans pl on pl.id=p.plan where p.id=auth.uid();
$$;
grant execute on function public.sk_my_quota() to authenticated;

create or replace function public.sk_profiles_guard() returns trigger language plpgsql security definer set search_path=public as $$
declare em text; auto boolean;
begin
  if tg_op = 'INSERT' then
    select email into em from auth.users where id = new.id;
    new.email := em;
    if lower(em) = 'robokeff@gmail.com' then new.role := 'admin'; new.status := 'approved'; new.plan := 'pro';
    else
      select coalesce((value)::text::boolean,false) into auto from sk_settings where key='auto_approve';
      new.role := 'user'; new.status := case when coalesce(auto,false) then 'approved' else 'pending' end; new.plan := 'free'; new.plan_until := null;
    end if;
    new.created_at := now(); new.last_seen_at := now();
  elsif tg_op = 'UPDATE' then
    if not public.sk_is_admin() then
      new.role := old.role; new.status := old.status; new.email := old.email; new.id := old.id; new.plan := old.plan; new.plan_until := old.plan_until;
    end if;
  end if;
  return new;
end $$;
