-- Agrega el historial del chat a una base que ya existe.
-- Córrelo una vez en el SQL Editor de Supabase (schema.sql ya lo trae para bases nuevas).
create table if not exists chat_messages (
  id bigserial primary key,
  device_id text not null,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  source text not null default 'web' check (source in ('web', 'bascula')),
  created_at timestamptz not null default now()
);
create index if not exists chat_messages_device_idx on chat_messages (device_id, id desc);
alter table chat_messages enable row level security;
