-- Esquema de Mise. Pegar en Supabase → SQL Editor → Run.
-- Después: `pnpm seed` para cargar las recetas de ejemplo de src/data/seed.json.
-- OJO: borra las tablas si ya existían.

drop table if exists inventory_movements, recipe_ingredients, recipes, ingredients,
  scale_readings, devices, movements cascade;
drop type if exists unit_kind, movement_type, movement_source cascade;

create type unit_kind as enum ('g', 'ml', 'pza');
create type movement_type as enum ('entrada', 'uso', 'merma', 'ajuste');
create type movement_source as enum ('bascula', 'manual', 'si');

-- Insumos
create table ingredients (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  unit unit_kind not null default 'g',
  stock_qty numeric(12, 2) not null default 0 check (stock_qty >= 0),
  min_stock numeric(12, 2) not null default 0 check (min_stock >= 0),
  cost_per_unit numeric(12, 4),
  updated_at timestamptz not null default now()
);

-- Recetas: una receta por tamaño, sin factor de escala
create table recipes (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  category text,
  yield_qty numeric(10, 2) not null check (yield_qty > 0),
  yield_unit text not null default 'piezas',
  oven_temp_c integer,
  oven_minutes integer,
  container text,
  units_per_container integer check (units_per_container > 0),
  steps text[] not null default '{}',
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Qué lleva cada receta, por tanda. `position` = orden en que se pesa.
create table recipe_ingredients (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references recipes(id) on delete cascade,
  ingredient_id uuid not null references ingredients(id),
  quantity numeric(12, 2) not null check (quantity > 0),
  unit unit_kind not null,
  position integer not null default 0,
  unique (recipe_id, ingredient_id)
);
create index recipe_ingredients_recipe_idx on recipe_ingredients (recipe_id, position);

-- Historial de inventario
create table inventory_movements (
  id bigserial primary key,
  ingredient_id uuid not null references ingredients(id) on delete cascade,
  type movement_type not null,
  quantity numeric(12, 2) not null,
  recipe_id uuid references recipes(id) on delete set null,
  source movement_source not null default 'manual',
  created_at timestamptz not null default now()
);
create index inventory_movements_ingredient_idx on inventory_movements (ingredient_id, created_at desc);

-- Lo que manda la báscula (ESP32)
create table scale_readings (
  id bigserial primary key,
  device_id text not null,
  grams numeric(10, 1) not null,
  created_at timestamptz not null default now()
);
create index scale_readings_device_idx on scale_readings (device_id, created_at desc);

-- Conversación con Mise (web y báscula), para ver el historial en la app
create table chat_messages (
  id bigserial primary key,
  device_id text not null,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  source text not null default 'web' check (source in ('web', 'bascula')),
  created_at timestamptz not null default now()
);
create index chat_messages_device_idx on chat_messages (device_id, id desc);

-- Básculas registradas (opcional)
create table devices (
  id text primary key,
  name text not null,
  token_hash text,
  created_at timestamptz not null default now()
);

-- La app entra con la service role key desde el servidor; RLS cerrado para el resto.
alter table ingredients enable row level security;
alter table recipes enable row level security;
alter table recipe_ingredients enable row level security;
alter table inventory_movements enable row level security;
alter table scale_readings enable row level security;
alter table devices enable row level security;
alter table chat_messages enable row level security;
