-- Only the Edge function uses these tables. No user-supplied table names or record kinds.
create table public.studio_grants (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users on delete cascade,
 permissions text[] not null, challenge text, redirect_uri text, code_hash text unique,
 access_hash text unique, refresh_hash text unique, access_until timestamptz,
 expires timestamptz not null, created timestamptz not null default now(), revoked boolean not null default false
);
create table public.studio_changes (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users on delete cascade,
 grant_id uuid not null references public.studio_grants, generation uuid not null,
 title text not null, requires_delete boolean not null, changes jsonb not null,
 base jsonb not null, created timestamptz not null default now(), applied timestamptz, cancelled boolean not null default false
);
create index studio_owner_history on public.studio_changes(owner_id,created desc);
create index studio_owner_grants on public.studio_grants(owner_id);
alter table public.studio_grants enable row level security;
alter table public.studio_changes enable row level security;
revoke all on public.studio_grants, public.studio_changes from public,anon,authenticated;
grant select,insert,update,delete on public.studio_grants, public.studio_changes to service_role;

-- Resetting the learning account must also invalidate old proposals and snapshots.
create function public.studio_on_reset() returns trigger language plpgsql security definer set search_path='' as $$
begin
 delete from public.studio_changes where owner_id=old.user_id;
 delete from public.studio_grants where owner_id=old.user_id;
 return null;
end $$;
revoke all on function public.studio_on_reset() from public,anon,authenticated;
create trigger studio_reset after update of generation on public.review_sync_states
 for each row when (old.generation is distinct from new.generation) execute function public.studio_on_reset();

create function public.studio_apply(actor uuid, proposal uuid, delete_confirmed boolean)
returns timestamptz language plpgsql security invoker set search_path='' as $$
declare op public.studio_changes; t timestamptz; gen uuid; actual jsonb;
begin
 set local timezone = 'UTC';
 select generation into gen from public.review_sync_states where user_id=actor for update;
 select * into strict op from public.studio_changes where id=proposal and owner_id=actor for update;
 if op.applied is not null then return op.applied; end if;
 if op.cancelled or op.generation is distinct from gen or op.created < now()-interval '24 hours'
 or (op.requires_delete and delete_confirmed is not true) then raise exception 'invalid_preview'; end if;
 perform 1 from public.studio_grants where id=op.grant_id and owner_id=actor and not revoked
   and expires>now() and 'write'=any(permissions) and (not op.requires_delete or 'delete'=any(permissions)) for share;
 if not found then raise exception 'invalid_grant'; end if;
 -- Serialize against sync and inserts, including a new shared pack or exam run.
 -- review_merge_records_v2 takes the same owner generation lock.
 perform 1 from public.review_records where user_id=actor and kind in ('pack','node','question','job') for update;
 select coalesce(jsonb_object_agg(id,updated_at),'{}'::jsonb) into actual from public.review_records
 where user_id=actor and (kind in ('node','question','pack') or kind='job' and payload->>'kind' in
 ('pack-version','pack-version-part','pack-removal','exam-paper','exam-asset','exam-asset-chunk','exam-run'));
 if actual<>op.base then raise exception 'stale_preview'; end if;
 if exists(select 1 from jsonb_array_elements(op.changes) x
   left join public.review_records r on r.user_id=actor and r.id=x->>'id'
   where (r.id is not null and (r.kind<>x->>'kind' or not actual ? r.id))
      or x->>'kind' not in ('node','question','pack','job')
      or (x->>'kind'='job' and coalesce(x#>>'{after,payload,kind}','') not in
        ('pack-version','pack-version-part','exam-paper','exam-asset','exam-asset-chunk'))
      or (x#>>'{after,deleted}'='true' and delete_confirmed is not true))
 then raise exception 'protected_record'; end if;
 t:=date_trunc('milliseconds',clock_timestamp());
 if exists(select 1 from public.review_records r join jsonb_array_elements(op.changes) x on x->>'id'=r.id where r.user_id=actor and r.updated_at>=t)
 then raise exception 'clock_conflict'; end if;
 insert into public.review_records(user_id,id,kind,payload,updated_at,deleted)
 select actor,x->>'id',x->>'kind',x#>'{after,payload}',t,(x#>>'{after,deleted}')::boolean from jsonb_array_elements(op.changes) x
 on conflict(user_id,id) do update set payload=excluded.payload,updated_at=t,deleted=excluded.deleted;
 if exists(select 1 from jsonb_array_elements(op.changes) x left join public.review_records r on r.user_id=actor and r.id=x->>'id'
 where r.updated_at is distinct from t or r.deleted is distinct from (x#>>'{after,deleted}')::boolean or r.payload is distinct from x#>'{after,payload}')
 then raise exception 'protected_record'; end if;
 update public.studio_changes set applied=t,base='{}' where id=proposal;
 return t;
end $$;
revoke all on function public.studio_apply(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.studio_apply(uuid,uuid,boolean) to service_role;

create function public.studio_plan(actor uuid) returns text language sql stable security definer set search_path='' as $$
 select coalesce((select plan from review_billing.subscriptions where user_id=actor and expires_at>now()),
 (select 'plus' from review_private.memberships where user_id=actor and until>now()),'free')
$$;
revoke all on function public.studio_plan(uuid) from public,anon,authenticated;
grant execute on function public.studio_plan(uuid) to service_role;
