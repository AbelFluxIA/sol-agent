-- V2, área GRU (roteiro em grupo). 19/12/2026. Rodar à mão; pode repetir.
-- O dono de um roteiro convida pessoas por link (RA-GRU-01). Participante sugere paradas, vota e confirma
-- presença; só o dono inclui no roteiro, fecha e apaga (RA-GRU-02). A Sol não divide dinheiro (RA-GRU-05).
create table if not exists public.sol_grupos (
  id            bigserial primary key,
  itinerary_id  text not null unique,
  phone         text not null,              -- dono do roteiro e do grupo
  codigo        text not null unique,       -- vai no link do convite
  fechado_em    timestamptz,                -- roteiro fechado pelo dono: daí em diante vale "Eu vou / Não vou"
  criado_em     timestamptz not null default now()
);
alter table public.sol_grupos enable row level security;

create table if not exists public.sol_grupo_membros (
  id           bigserial primary key,       -- número usado pelo app (o telefone nunca vai para os outros)
  grupo_id     bigint not null references public.sol_grupos (id) on delete cascade,
  phone        text not null,
  apelido      text,                        -- só o primeiro nome
  presenca     text,                        -- vou | nao_vou
  presenca_em  timestamptz,
  entrou_em    timestamptz not null default now(),
  unique (grupo_id, phone)
);
create index if not exists sol_grupo_membros_phone_idx on public.sol_grupo_membros (phone);
alter table public.sol_grupo_membros enable row level security;

create table if not exists public.sol_grupo_sugestoes (
  id            bigserial primary key,
  grupo_id      bigint not null references public.sol_grupos (id) on delete cascade,
  phone         text not null,
  apelido       text,
  nome          text not null,              -- lugar sugerido
  identificado  boolean not null default false,  -- a Sol achou o lugar no mapa, na cidade do roteiro
  estado        text not null default 'sugestao', -- sugestao | incluida | recusada
  criado_em     timestamptz not null default now(),
  decidido_em   timestamptz
);
create index if not exists sol_grupo_sugestoes_grupo_idx on public.sol_grupo_sugestoes (grupo_id);
alter table public.sol_grupo_sugestoes enable row level security;

create table if not exists public.sol_grupo_votos (
  sugestao_id  bigint not null references public.sol_grupo_sugestoes (id) on delete cascade,
  phone        text not null,
  voto         text not null,               -- quero | outra
  primary key (sugestao_id, phone)
);
alter table public.sol_grupo_votos enable row level security;
