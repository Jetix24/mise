-- Esquema de Mise. Pegar en Supabase → SQL Editor → Run.
-- Después: `pnpm seed` para cargar recetas e insumos de src/data/seed.json.

create table if not exists ingredients (
  id text primary key,
  name text not null,
  stock_g numeric not null default 0,
  min_g numeric not null default 0
);

create table if not exists recipes (
  id text primary key,
  data jsonb not null
);

create table if not exists scale_readings (
  id bigserial primary key,
  device_id text not null,
  grams numeric not null,
  created_at timestamptz not null default now()
);
create index if not exists scale_readings_device_idx on scale_readings (device_id, created_at desc);

create table if not exists movements (
  id bigserial primary key,
  ingredient_id text not null references ingredients(id),
  delta_g numeric not null,
  reason text not null,
  created_at timestamptz not null default now()
);

-- La app usa la service role key desde el servidor; RLS cerrado para el resto.
alter table ingredients enable row level security;
alter table recipes enable row level security;
alter table scale_readings enable row level security;
alter table movements enable row level security;
