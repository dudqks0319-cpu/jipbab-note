begin;

insert into auth.users (id) values
  ('10000000-0000-4000-8000-000000000001'),
  ('10000000-0000-4000-8000-000000000002');
insert into public.ingredients (device_id, name) values ('shared-local-id', 'Legacy fixture');

set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":true}';
insert into public.ingredients (device_id, user_id, name)
  values ('shared-local-id', auth.uid(), 'First guest ingredient');
insert into public.shopping_items (device_id, user_id, name)
  values ('shared-local-id', auth.uid(), 'First guest shopping');
do $$
begin
  if (select count(*) from public.ingredients) <> 1 or (select count(*) from public.shopping_items) <> 1 then
    raise exception 'the first signed guest must see their own records';
  end if;
  update public.ingredients set name = 'Updated by owner';
  if not found then raise exception 'the owner must be able to update'; end if;
end;
$$;

set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":true}';
do $$
begin
  if exists (select 1 from public.ingredients) or exists (select 1 from public.shopping_items) then
    raise exception 'a separate signed guest must see none of the first guest or legacy records';
  end if;
  update public.ingredients set name = 'Other account update';
  if found then raise exception 'separate accounts must not update each other'; end if;
  delete from public.shopping_items;
  if found then raise exception 'separate accounts must not delete each other'; end if;
end;
$$;
insert into public.shopping_items (device_id, user_id, name)
  values ('shared-local-id', auth.uid(), 'Second guest shopping');
do $$
begin
  if (select count(*) from public.shopping_items) <> 1 then
    raise exception 'the second signed guest must see only their own record';
  end if;
end;
$$;

reset role;
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
do $$
begin
  begin
    if exists (select 1 from public.ingredients) or exists (select 1 from public.shopping_items) then
      raise exception 'a request without a session must see no private records';
    end if;
  exception when insufficient_privilege then
    null;
  end;
end;
$$;

rollback;
