alter table public.remuneration_gerant
  add column if not exists km_comptable numeric(10,2) not null default 0,
  add column if not exists frais_km_comptable numeric(12,2) not null default 0,
  add column if not exists frais_km_comptable_transmis boolean not null default false,
  add column if not exists frais_km_comptable_date_transmission date,
  add column if not exists frais_km_comptable_note text;

create or replace function public.set_remuneration_total_compte_courant()
returns trigger
language plpgsql
as $$
begin
  new.total_compte_courant := round(
    new.encaissements_ht * 0.07 * 0.70
    + new.km * new.bareme_km
    + round((coalesce(new.prime_edl, 0) + coalesce(new.prime_responsabilite, 0)) * 0.70, 2)
    + coalesce(new.frais_km_comptable, 0)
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
  + coalesce(frais_km_comptable, 0)
  + case when autres_frais_inclus_total then coalesce(autres_frais, 0) else 0 end,
  2
);
