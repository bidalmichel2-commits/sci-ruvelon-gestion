create table if not exists public.declarations_comptables_gerant (
  id uuid primary key default gen_random_uuid(),
  annee integer not null unique,
  km_reels numeric(10,2) not null default 0,
  montant_frais_km numeric(12,2) not null default 0,
  transmis boolean not null default false,
  date_transmission date,
  reference text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.declarations_comptables_gerant enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'declarations_comptables_gerant' and policyname = 'declarations_comptables_gerant_select') then
    create policy declarations_comptables_gerant_select on public.declarations_comptables_gerant
      for select using (public.ruvelon_is_authorized());
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'declarations_comptables_gerant' and policyname = 'declarations_comptables_gerant_insert') then
    create policy declarations_comptables_gerant_insert on public.declarations_comptables_gerant
      for insert with check (public.ruvelon_is_admin());
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'declarations_comptables_gerant' and policyname = 'declarations_comptables_gerant_update') then
    create policy declarations_comptables_gerant_update on public.declarations_comptables_gerant
      for update using (public.ruvelon_is_admin()) with check (public.ruvelon_is_admin());
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'declarations_comptables_gerant' and policyname = 'declarations_comptables_gerant_delete') then
    create policy declarations_comptables_gerant_delete on public.declarations_comptables_gerant
      for delete using (public.ruvelon_is_admin());
  end if;
end;
$$;

create or replace function public.set_remuneration_total_compte_courant()
returns trigger
language plpgsql
as $$
begin
  new.total_compte_courant := round(
    new.encaissements_ht * 0.07 * 0.70
    + new.km * new.bareme_km
    + round((coalesce(new.prime_edl, 0) + coalesce(new.prime_responsabilite, 0)) * 0.70, 2)
    + case when new.autres_frais_inclus_total then coalesce(new.autres_frais, 0) else 0 end,
    2
  );
  return new;
end;
$$;

update public.remuneration_gerant
set total_compte_courant = round(
  encaissements_ht * 0.07 * 0.70
  + km * bareme_km
  + round((coalesce(prime_edl, 0) + coalesce(prime_responsabilite, 0)) * 0.70, 2)
  + case when autres_frais_inclus_total then coalesce(autres_frais, 0) else 0 end,
  2
);
