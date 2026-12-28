alter table public.remuneration_gerant
  alter column total_compte_courant drop expression;

create or replace function public.set_remuneration_total_compte_courant()
returns trigger
language plpgsql
as $$
begin
  new.total_compte_courant := round(
    new.encaissements_ht * 0.07 * 0.70
    + new.km * new.bareme_km
    + round((coalesce(new.prime_edl, 0) + coalesce(new.prime_responsabilite, 0)) * 0.70, 2)
    + case
        when new.autres_frais_inclus_total then coalesce(new.autres_frais, 0)
        else 0
      end,
    2
  );
  return new;
end;
$$;

drop trigger if exists tr_remuneration_total_compte_courant
  on public.remuneration_gerant;

create trigger tr_remuneration_total_compte_courant
before insert or update on public.remuneration_gerant
for each row
execute function public.set_remuneration_total_compte_courant();

update public.remuneration_gerant
set total_compte_courant = round(
  encaissements_ht * 0.07 * 0.70
  + km * bareme_km
  + round((coalesce(prime_edl, 0) + coalesce(prime_responsabilite, 0)) * 0.70, 2)
  + case
      when autres_frais_inclus_total then coalesce(autres_frais, 0)
      else 0
    end,
  2
);
