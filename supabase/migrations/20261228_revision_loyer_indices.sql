alter table public.baux
  add column if not exists indice_revision_type text,
  add column if not exists indice_revision_base numeric(12,3),
  add column if not exists indice_revision_nouveau numeric(12,3),
  add column if not exists date_effet_revision date;
