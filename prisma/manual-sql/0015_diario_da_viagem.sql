-- V2, área DIA (diário da viagem). 03/12/2026. Rodar à mão; pode repetir.
-- O diário nasce privado (RA-DIA-02). Para ficar público, a pessoa pede e a equipe aprova antes (RA-V2-05):
-- estados: privado → analise → publico (ou recusado). As fotos vêm do álbum na hora de abrir: quando o álbum
-- expira, o diário público continua, sem as fotos (RA-DIA-07).
create table if not exists public.sol_diarios (
  id            bigserial primary key,
  phone         text not null,
  itinerary_id  text not null,
  notas         jsonb not null default '{}'::jsonb,   -- nota curta por parada: {"d1-0": "texto"}
  ocultas       jsonb not null default '[]'::jsonb,   -- endereços das fotos que o dono escolheu não mostrar
  estado        text not null default 'privado',
  codigo        text unique,
  apelido       text,
  pedido_em     timestamptz,
  decidido_em   timestamptz,
  decidido_por  text,
  motivo        text,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  unique (phone, itinerary_id)
);
create index if not exists sol_diarios_estado_idx on public.sol_diarios (estado);
alter table public.sol_diarios enable row level security;
