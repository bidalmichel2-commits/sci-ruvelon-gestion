-- Additive, opt-in field inspection storage. Do not remove any existing data.
create table if not exists public.edl_dossiers (
  id uuid primary key,
  owner_id uuid not null references auth.users(id),
  server_version integer not null default 1 check (server_version > 0),
  payload jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_edl_dossiers_local on public.edl_dossiers ((payload->'snapshot'->'local'->>'id'));
create index if not exists idx_edl_dossiers_bail on public.edl_dossiers ((payload->'snapshot'->'bail'->>'id'));
create index if not exists idx_edl_dossiers_updated on public.edl_dossiers (updated_at desc);

alter table public.edl_dossiers enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'edl_dossiers' and policyname = 'edl_dossiers_read_authorized') then
    create policy edl_dossiers_read_authorized on public.edl_dossiers
      for select to authenticated using (owner_id = auth.uid() and public.ruvelon_is_admin());
  end if;
end $$;

create or replace function public.save_edl_dossier(
  p_id uuid,
  p_owner_id uuid,
  p_expected_version integer,
  p_payload jsonb
)
returns table(ok boolean, conflict boolean, server_version integer)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_version integer;
begin
  if auth.uid() is null or auth.uid() <> p_owner_id or not public.ruvelon_is_admin() then
    raise exception 'Acces refuse';
  end if;
  if p_id is null or p_payload is null or p_expected_version < 0 then
    raise exception 'Dossier invalide';
  end if;

  insert into public.edl_dossiers as current_row (id, owner_id, server_version, payload)
  values (p_id, p_owner_id, 1, p_payload)
  on conflict (id) do update
    set server_version = current_row.server_version + 1,
        payload = excluded.payload,
        updated_at = now()
    where current_row.owner_id = p_owner_id
      and current_row.server_version = p_expected_version
  returning current_row.server_version into v_version;

  if v_version is null then
    select d.server_version into v_version
      from public.edl_dossiers d
      where d.id = p_id and d.owner_id = p_owner_id;
    return query select false, true, v_version;
  else
    return query select true, false, v_version;
  end if;
end;
$$;

revoke all on function public.save_edl_dossier(uuid, uuid, integer, jsonb) from public, anon;
grant execute on function public.save_edl_dossier(uuid, uuid, integer, jsonb) to authenticated;
grant select on public.edl_dossiers to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('sci-ruvelon-edl', 'sci-ruvelon-edl', false, 26214400, array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do nothing;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'edl_private_read_authorized') then
    create policy edl_private_read_authorized on storage.objects
      for select to authenticated
      using (bucket_id = 'sci-ruvelon-edl' and public.ruvelon_is_admin() and (storage.foldername(name))[1] = auth.uid()::text);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'edl_private_insert_owner') then
    create policy edl_private_insert_owner on storage.objects
      for insert to authenticated
      with check (
        bucket_id = 'sci-ruvelon-edl'
        and public.ruvelon_is_admin()
        and (storage.foldername(name))[1] = auth.uid()::text
      );
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'edl_private_update_owner') then
    create policy edl_private_update_owner on storage.objects
      for update to authenticated
      using (bucket_id = 'sci-ruvelon-edl' and public.ruvelon_is_admin() and (storage.foldername(name))[1] = auth.uid()::text)
      with check (bucket_id = 'sci-ruvelon-edl' and public.ruvelon_is_admin() and (storage.foldername(name))[1] = auth.uid()::text);
  end if;
end $$;
