-- V2, área CRI (criadores e influencers). 03/12/2026. Rodar à mão; pode repetir.
-- Criador é conta de maior de idade aprovada pela equipe (RA-CRI-01). Tem vitrine pública com roteiros e links
-- de produtos de outros sites (RA-CRI-08 e 09). Tudo que aparece para outras pessoas passa pela equipe antes.
create table if not exists public.sol_criadores (
  phone         text primary key,
  slug          text unique not null,
  nome_publico  text not null,
  bio           text,
  redes         jsonb not null default '{}'::jsonb,
  especialidade text,
  estado        text not null default 'analise',   -- analise | aprovado | recusado
  motivo        text,
  termos_em     timestamptz,
  pedido_em     timestamptz not null default now(),
  decidido_em   timestamptz,
  decidido_por  text
);
alter table public.sol_criadores enable row level security;

create table if not exists public.sol_criador_produtos (
  id           bigserial primary key,
  phone        text not null,
  titulo       text not null,
  descricao    text,
  url          text not null,
  imagem       text,
  publicidade  boolean not null default false,     -- parceria paga, afiliado ou ganho do influencer (RA-CRI-12)
  estado       text not null default 'analise',    -- analise | aprovado | recusado | retirado
  motivo       text,
  cliques      integer not null default 0,
  criado_em    timestamptz not null default now(),
  decidido_em  timestamptz,
  decidido_por text
);
create index if not exists sol_criador_produtos_phone_idx on public.sol_criador_produtos (phone);
alter table public.sol_criador_produtos enable row level security;

-- Roteiro público publicado por criador: selo com o nome, aviso de parceria paga e aprovação para entrar na vitrine
alter table public.sol_roteiros_publicos add column if not exists parceria_paga boolean not null default false;
alter table public.sol_roteiros_publicos add column if not exists vitrine text;   -- null | analise | aprovado | recusado
