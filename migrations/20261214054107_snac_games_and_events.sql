-- Solo la ruta de servidor de Amplify escribe partidas y calcula puntajes.
create table public.games (
  player_id text not null,
  game_id text not null,
  seed uuid not null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  version integer not null check (version between 0 and 5000),
  -- El motor compara los reintentos por JSON.stringify. Conservar el orden de
  -- las claves al leer las acciones, incluso si el API de datos usa JSONB.
  actions_json text not null check (jsonb_array_length(actions_json::jsonb) = version),
  summary jsonb not null check (jsonb_typeof(summary) = 'object'),
  primary key (player_id, game_id)
);
create index games_by_player on public.games (player_id, updated_at desc, game_id);

create table public.game_events (
  id uuid primary key default gen_random_uuid(),
  player_id text not null,
  session_id text not null,
  event_type text not null,
  event_time bigint not null,
  data jsonb not null
);

-- El identificador anónimo se valida en el servidor. Una clave publicable
-- no autoriza lecturas ni cambios directos en el API de datos.
alter table public.games enable row level security;
alter table public.game_events enable row level security;
revoke all on public.games, public.game_events from public, anon, authenticated;
grant select, insert, update on public.games to service_role;
grant select, insert on public.game_events to service_role;
