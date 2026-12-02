begin;

-- 소유권은 Supabase가 검증한 JWT의 주체로만 확인합니다.
do $$
declare
  relation text;
  operation text;
begin
  foreach relation in array array['ingredients', 'favorites', 'shopping_items',
    'community_posts', 'community_comments', 'community_likes'] loop
    foreach operation in array array['select', 'insert', 'update', 'delete'] loop
      execute format('drop policy if exists %I on public.%I', relation || '_' || operation || '_own', relation);
    end loop;
    execute format('drop policy if exists %I on public.%I', relation || '_session_owner', relation);
    execute format('create policy %I on public.%I for all to authenticated
      using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))',
      relation || '_session_owner', relation);
  end loop;
end;
$$;

revoke all on public.ingredients, public.favorites, public.shopping_items
from public, anon;
grant select, insert, update, delete on public.ingredients, public.favorites, public.shopping_items
to authenticated;

-- 커뮤니티는 공개 필드만 조회합니다. 이전 기기 식별자 열을 공개하지 않습니다.
revoke all on public.community_posts, public.community_comments, public.community_likes
from public, anon, authenticated;
revoke select (device_id) on public.community_posts, public.community_comments, public.community_likes
from public, anon, authenticated;
grant select (id, user_id, author_name, title, content, created_at, updated_at)
on public.community_posts to anon, authenticated;
grant select (id, post_id, user_id, author_name, content, created_at, updated_at)
on public.community_comments to anon, authenticated;
grant select (id, post_id, user_id, created_at)
on public.community_likes to anon, authenticated;
grant insert, update, delete on public.community_posts, public.community_comments, public.community_likes
to authenticated;

drop policy if exists family_groups_select_member on public.family_groups;
drop policy if exists family_groups_insert_owner on public.family_groups;
drop policy if exists family_groups_update_owner on public.family_groups;
drop policy if exists family_members_select_same_group on public.family_members;
drop policy if exists family_members_insert_self_or_owner on public.family_members;
drop policy if exists family_members_delete_self_or_owner on public.family_members;
revoke all on public.family_groups, public.family_members from public, anon, authenticated;
grant select, insert, update, delete on public.family_groups, public.family_members to service_role;

drop policy if exists community_images_insert_own_path on storage.objects;
create policy community_images_insert_own_path on storage.objects
for insert to authenticated
with check (
  bucket_id = 'community-images'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

-- 이전 서버나 클라이언트도 인증 없는 가족 행을 새로 만들거나 갱신할 수 없습니다.
create or replace function app.require_family_group_owner()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.owner_user_id is null and (tg_op = 'INSERT' or old.owner_user_id is null) then
    raise insufficient_privilege;
  end if;
  return new;
end;
$$;
drop trigger if exists require_family_group_owner on public.family_groups;
create trigger require_family_group_owner before insert or update on public.family_groups
for each row execute function app.require_family_group_owner();

alter table public.family_members drop constraint if exists family_members_require_authenticated_user;
alter table public.family_members add constraint family_members_require_authenticated_user
check (user_id is not null) not valid;

drop function if exists public.create_family_group(uuid, text, text, text);
drop function if exists public.join_family_group_by_invite_code(text, text);
drop function if exists public.get_family_group_members(uuid);

-- 남아 있는 이전 호출이 있더라도 공개 헤더를 권한으로 사용할 수 없습니다.
create or replace function app.current_device_id()
returns text
language sql
stable
set search_path = ''
as $$ select null::text $$;

-- 사용자 확인과 요청 제한을 마친 서버만 가족 생성/참여를 호출합니다.
create or replace function public.create_family_group(
  actor_id uuid,
  group_id_input uuid,
  group_name_input text,
  owner_display_name_input text
)
returns table (
  group_id uuid,
  group_name text,
  invite_code text,
  owner_name text,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
set search_path = ''
as $$
declare
  normalized_group_name text := left(trim(coalesce(group_name_input, '')), 40);
  generated_invite_code text := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12));
  normalized_owner_name text := left(trim(coalesce(owner_display_name_input, '')), 24);
  inserted_created_at timestamptz;
  inserted_updated_at timestamptz;
begin
  if group_id_input is null then
    raise exception 'invalid_family_group_id';
  end if;

  if actor_id is null then
    raise insufficient_privilege;
  end if;

  if length(normalized_group_name) = 0 then
    normalized_group_name := '우리 가족 냉장고';
  end if;

  if length(normalized_owner_name) = 0 then
    normalized_owner_name := '나';
  end if;

  insert into public.family_groups (
    id,
    owner_user_id,
    owner_device_id,
    name,
    invite_code
  )
  values (
    group_id_input,
    actor_id,
    gen_random_uuid()::text,
    normalized_group_name,
    generated_invite_code
  )
  returning family_groups.created_at, family_groups.updated_at
  into inserted_created_at, inserted_updated_at;

  insert into public.family_members (
    family_group_id,
    user_id,
    device_id,
    display_name,
    role
  )
  values (
    group_id_input,
    actor_id,
    gen_random_uuid()::text,
    normalized_owner_name,
    'owner'
  );

  group_id := group_id_input;
  group_name := normalized_group_name;
  invite_code := generated_invite_code;
  owner_name := normalized_owner_name;
  created_at := inserted_created_at;
  updated_at := inserted_updated_at;
  return next;
end;
$$;

create or replace function public.join_family_group_by_invite_code(
  actor_id uuid,
  invite_code_input text,
  display_name_input text
)
returns table (
  group_id uuid,
  group_name text,
  invite_code text,
  owner_name text,
  member_count integer,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
set search_path = ''
as $$
declare
  normalized_invite_code text := upper(trim(coalesce(invite_code_input, '')));
  normalized_display_name text := left(trim(coalesce(display_name_input, '')), 24);
  matched_group public.family_groups%rowtype;
  existing_member_id uuid;
  existing_member_role text;
  current_member_count integer;
  owner_display_name text;
begin
  if actor_id is null then
    raise insufficient_privilege;
  end if;

  if length(normalized_display_name) = 0 then
    normalized_display_name := '가족';
  end if;

  if normalized_invite_code !~ '^[A-Z0-9]{4,12}$' then
    raise exception 'invalid_invite_code';
  end if;

  select *
  into matched_group
  from public.family_groups
  where family_groups.invite_code = normalized_invite_code
  for update;

  if not found then
    raise exception 'invalid_invite_code';
  end if;

  select m.id, m.role
  into existing_member_id, existing_member_role
  from public.family_members m
  where m.family_group_id = matched_group.id
    and m.user_id = actor_id
  limit 1;

  if existing_member_id is null then
    select count(*)::integer
    into current_member_count
    from public.family_members m
    where m.family_group_id = matched_group.id;

    if current_member_count >= 4 then
      raise exception 'family_group_full';
    end if;

    insert into public.family_members (
      family_group_id,
      user_id,
      device_id,
      display_name,
      role
    )
    values (
      matched_group.id,
      actor_id,
      gen_random_uuid()::text,
      normalized_display_name,
      'member'
    );
  else
    update public.family_members
    set display_name = normalized_display_name,
        role = coalesce(existing_member_role, 'member'),
        updated_at = now()
    where id = existing_member_id;
  end if;

  select owner.display_name
  into owner_display_name
  from public.family_members owner
  where owner.family_group_id = matched_group.id
    and owner.role = 'owner'
  order by owner.created_at asc
  limit 1;

  select count(*)::integer
  into member_count
  from public.family_members m
  where m.family_group_id = matched_group.id;

  group_id := matched_group.id;
  group_name := matched_group.name;
  invite_code := matched_group.invite_code;
  owner_name := coalesce(owner_display_name, '가족');
  created_at := matched_group.created_at;
  updated_at := matched_group.updated_at;
  return next;
end;
$$;


create function public.get_family_group_members(group_id_input uuid)
returns table (member_id uuid, display_name text, role text, joined_at timestamptz)
language sql
security definer
stable
set search_path = ''
as $$
  select m.id, m.display_name, m.role, m.created_at
  from public.family_members m
  where m.family_group_id = group_id_input
    and exists (
      select 1 from public.family_members viewer
      where viewer.family_group_id = group_id_input and viewer.user_id = (select auth.uid())
    )
  order by m.created_at
$$;

revoke execute on function public.create_family_group(uuid, uuid, text, text),
  public.join_family_group_by_invite_code(uuid, text, text) from public, anon, authenticated;
grant execute on function public.create_family_group(uuid, uuid, text, text),
  public.join_family_group_by_invite_code(uuid, text, text) to service_role;
revoke execute on function public.get_family_group_members(uuid) from public, anon;
grant execute on function public.get_family_group_members(uuid) to authenticated;


create table if not exists app.family_request_limits (
  actor_id uuid primary key references auth.users(id) on delete cascade,
  window_started_at timestamptz not null,
  attempts integer not null
);
alter table app.family_request_limits enable row level security;
revoke all on app.family_request_limits from public, anon, authenticated;
grant usage on schema app to service_role;
grant select, insert, update on app.family_request_limits to service_role;

create or replace function public.allow_family_group_request(actor_id uuid, max_attempts integer)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  this_window timestamptz := date_trunc('minute', clock_timestamp());
  count_now integer;
begin
  insert into app.family_request_limits as limits (actor_id, window_started_at, attempts)
  values (actor_id, this_window, 1)
  on conflict on constraint family_request_limits_pkey do update set
    window_started_at = greatest(limits.window_started_at, excluded.window_started_at),
    attempts = case when limits.window_started_at < excluded.window_started_at
      then 1 else least(limits.attempts + 1, max_attempts + 1) end
  returning attempts into count_now;
  return count_now <= max_attempts;
end;
$$;

revoke execute on function public.allow_family_group_request(uuid, integer) from public, anon, authenticated;
grant execute on function public.allow_family_group_request(uuid, integer) to service_role;

commit;
