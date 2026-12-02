begin;

insert into auth.users (id) values
  ('10000000-0000-4000-8000-000000000001'), ('10000000-0000-4000-8000-000000000002');
insert into public.ingredients (device_id, name) values ('historical-device', 'Legacy fixture');

set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000001","is_anonymous":true}';
insert into public.ingredients (device_id, user_id, name)
  values ('public-fixture-device', auth.uid(), 'Owner ingredient');
insert into public.shopping_items (device_id, user_id, name)
  values ('public-fixture-device', auth.uid(), 'Owner shopping');
insert into public.community_posts (device_id, user_id, title, content)
  values ('public-fixture-device', auth.uid(), 'Public fixture', 'Fixture body');
do $$
begin
  if (select count(*) from public.ingredients) <> 1 or (select count(*) from public.shopping_items) <> 1 then
    raise exception 'owner must see their own rows';
  end if;
  update public.ingredients set name = 'Owner updated';
  if not found then raise exception 'owner must be able to update'; end if;
end;
$$;

reset role;
set local role service_role;
do $$
declare invite text;
begin
  perform public.create_family_group(
    '10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', 'Fixture family', 'Owner'
  );
  begin
    insert into public.family_members (family_group_id, device_id, display_name)
      values ('10000000-0000-4000-8000-000000000003', 'old-device', 'Legacy');
    raise exception 'legacy rollout could still create a device-only member';
  exception when check_violation then null;
  end;
  select invite_code into invite from public.family_groups where id = '10000000-0000-4000-8000-000000000003';
  perform public.join_family_group_by_invite_code('10000000-0000-4000-8000-000000000002', invite, 'Member');
  if not public.allow_family_group_request('10000000-0000-4000-8000-000000000002', 1) or
    public.allow_family_group_request('10000000-0000-4000-8000-000000000002', 1) then
    raise exception 'family request limit must persist';
  end if;
end;
$$;

reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000002","is_anonymous":true}';
set local request.headers = '{"x-device-id":"public-fixture-device"}';
do $$
begin
  if (select count(title) from public.community_posts) <> 1 then raise exception 'missing public projection'; end if;
  if has_column_privilege('public.community_posts', 'device_id', 'SELECT')
    or has_column_privilege('public.community_comments', 'device_id', 'SELECT')
    or has_column_privilege('public.community_likes', 'device_id', 'SELECT')
    or has_table_privilege('public.family_members', 'SELECT')
    or has_function_privilege('public.join_family_group_by_invite_code(uuid,text,text)', 'EXECUTE') then
    raise exception 'client has an internal projection or write privilege';
  end if;
  if (select count(*) from public.get_family_group_members('10000000-0000-4000-8000-000000000003')) <> 2
    or exists (select 1 from public.get_family_group_members('10000000-0000-4000-8000-000000000003') m
      where to_jsonb(m) ?| array['device_id', 'user_id']) then
    raise exception 'family must return only member display details';
  end if;
  if exists (select 1 from public.ingredients) or exists (select 1 from public.shopping_items) then
    raise exception 'other guest data visible';
  end if;
  update public.ingredients set name = 'Wrong owner';
  if found then raise exception 'other guest ingredient changed'; end if;
  delete from public.ingredients;
  if found then raise exception 'other guest ingredient deleted'; end if;
  update public.shopping_items set checked = true;
  if found then raise exception 'other guest shopping changed'; end if;
  delete from public.shopping_items;
  if found then raise exception 'other guest shopping deleted'; end if;
  begin
    insert into public.ingredients (device_id, user_id, name)
      values ('public-fixture-device', '10000000-0000-4000-8000-000000000001', 'Wrong owner');
    raise exception 'wrong owner insert succeeded';
  exception when insufficient_privilege then null;
  end;
  insert into public.ingredients (device_id, user_id, name) values ('public-fixture-device', auth.uid(), 'Own row');
  delete from public.ingredients where user_id = auth.uid();
  if not found then raise exception 'owner must be able to delete their row'; end if;
end;
$$;

reset role;
set local role anon;
set local request.jwt.claims = '{}';
set local request.headers = '{"x-device-id":"historical-device"}';
do $$
begin
  if has_table_privilege('public.ingredients', 'SELECT') or has_table_privilege('public.shopping_items', 'UPDATE') then
    raise exception 'unauthenticated client can access private tables';
  end if;
  if (select count(title) from public.community_posts) <> 1 or app.current_device_id() is not null then
    raise exception 'unexpected unauthenticated behavior';
  end if;
end;
$$;
rollback;
