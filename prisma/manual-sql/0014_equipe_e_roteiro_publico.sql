-- 03/12/2026. Rodar à mão; pode repetir.
-- 1) Modo da equipe: os números de ADMIN_PHONES podem "desbloquear recursos" (tudo sem limite e sem pagamento,
--    e os recursos da V2 visíveis). Bloqueado, a conta volta a ser de usuário comum.
create table if not exists public.sol_equipe (
  phone         text primary key,
  desbloqueado  boolean not null default false,
  atualizado_em timestamptz not null default now()
);
alter table public.sol_equipe enable row level security;

-- 2) V2, área RPU (roteiro público compartilhável): o dono publica um link do roteiro; a página não mostra
--    hospedagem, nome completo nem contato. Sem prazo, até o dono despublicar (RA-RPU-06).
create table if not exists public.sol_roteiros_publicos (
  codigo          text primary key,
  itinerary_id    text not null,
  phone           text not null,
  apelido         text,
  publicado_em    timestamptz not null default now(),
  despublicado_em timestamptz,
  aberturas       integer not null default 0,
  usos            integer not null default 0
);
create index if not exists sol_roteiros_publicos_phone_idx on public.sol_roteiros_publicos (phone);
create index if not exists sol_roteiros_publicos_itinerary_idx on public.sol_roteiros_publicos (itinerary_id);
alter table public.sol_roteiros_publicos enable row level security;
