alter table public.remuneration_gerant
  drop column if exists km_comptable,
  drop column if exists frais_km_comptable,
  drop column if exists frais_km_comptable_transmis,
  drop column if exists frais_km_comptable_date_transmission,
  drop column if exists frais_km_comptable_note;
