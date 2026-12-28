alter table public.loyers_mensuels
  add column if not exists origine_pointage text;

update public.loyers_mensuels
set origine_pointage = case
  when mois < date '2026-11-01' then 'excel'
  else 'logiciel'
end
where origine_pointage is null;

alter table public.loyers_mensuels
  alter column origine_pointage set default 'logiciel',
  alter column origine_pointage set not null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'loyers_mensuels_origine_pointage_check'
      and conrelid = 'public.loyers_mensuels'::regclass
  ) then
    alter table public.loyers_mensuels
      add constraint loyers_mensuels_origine_pointage_check
      check (origine_pointage in ('logiciel', 'excel'));
  end if;
end $$;
