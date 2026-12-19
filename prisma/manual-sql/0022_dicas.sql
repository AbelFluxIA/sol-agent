-- V2, área DIC (dicas dos viajantes por lugar). 19/12/2026. Rodar à mão; pode repetir.
-- Dica curta de quem esteve no lugar (RA-DIC-04), escrita por maior de idade (RA-DIC-01), sem foto, link
-- nem contato (RA-DIC-03). Só aparece para os outros depois da aprovação da equipe (RA-V2-05).
-- estados: analise → aprovado | recusado; "retirado" quando o dono apaga ou a equipe tira do ar.
create table if not exists public.sol_dicas (
  id            bigserial primary key,
  phone         text not null,
  lugar_chave   text not null,              -- nome e cidade do lugar, sem acento e em minúsculas
  lugar         text not null,
  cidade        text not null,
  texto         text not null,
  apelido       text,                        -- só o primeiro nome de quem escreveu
  estado        text not null default 'analise',
  motivo        text,
  uteis         integer not null default 0,
  criado_em     timestamptz not null default now(),
  decidido_em   timestamptz,
  decidido_por  text,
  unique (phone, lugar_chave)
);
create index if not exists sol_dicas_lugar_idx on public.sol_dicas (lugar_chave) where estado = 'aprovado';
create index if not exists sol_dicas_estado_idx on public.sol_dicas (estado);
alter table public.sol_dicas enable row level security;

-- "Útil": um voto por conta (RA-DIC-02)
create table if not exists public.sol_dicas_votos (
  dica_id  bigint not null references public.sol_dicas (id) on delete cascade,
  phone    text not null,
  primary key (dica_id, phone)
);
alter table public.sol_dicas_votos enable row level security;

-- Dica denunciada some para quem denunciou (DIC-02.3)
create table if not exists public.sol_dicas_ocultas (
  dica_id  bigint not null references public.sol_dicas (id) on delete cascade,
  phone    text not null,
  primary key (dica_id, phone)
);
alter table public.sol_dicas_ocultas enable row level security;
