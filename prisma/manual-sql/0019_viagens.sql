-- Viagem como entidade própria, independente do roteiro (RA-VIA-01 a 07, D-362 a D-365). 06/12/2026.
-- Rodar à mão; pode repetir.
-- A viagem nasce explícita ("Nova viagem") ou como atalho quando um roteiro é gerado (RA-VIA-02).
-- Pode ter 0, 1 ou vários roteiros; com mais de um, a pessoa escolhe o principal (RA-VIA-03).
create table if not exists public.sol_viagens (
  id            bigserial primary key,
  phone         text not null,
  destino       text not null,
  chegada       date not null,
  saida         date not null,
  origem        text not null default 'roteiro',   -- 'roteiro' (criada junto com um roteiro) ou 'manual' (Nova viagem)
  ja_aconteceu  boolean not null default false,    -- "Essa viagem já aconteceu" (RA-VIA-06): só álbum, sem roteiro
  principal     text,                              -- id do roteiro principal, quando a pessoa escolheu
  criada_em     timestamptz not null default now()
);
create index if not exists sol_viagens_phone_idx on public.sol_viagens (phone, chegada);
alter table public.sol_viagens enable row level security;

-- Cada roteiro já conferido: a qual viagem pertence (viagem_id nulo = a pessoa desfez o vínculo)
create table if not exists public.sol_viagem_roteiros (
  itinerary_id  text primary key,
  viagem_id     bigint references public.sol_viagens(id) on delete set null,
  phone         text not null,
  criado_em     timestamptz not null default now()
);
create index if not exists sol_viagem_roteiros_viagem_idx on public.sol_viagem_roteiros (viagem_id);
alter table public.sol_viagem_roteiros enable row level security;

-- Fotos enviadas direto para uma viagem que já aconteceu (as outras continuam agrupadas pela data de envio)
create table if not exists public.sol_viagem_fotos (
  arquivo       text primary key,                  -- nome do arquivo da foto
  viagem_id     bigint not null references public.sol_viagens(id) on delete cascade,
  phone         text not null,
  criado_em     timestamptz not null default now()
);
create index if not exists sol_viagem_fotos_viagem_idx on public.sol_viagem_fotos (viagem_id);
alter table public.sol_viagem_fotos enable row level security;

-- Roteiro excluído pela pessoa: o conteúdo some; fica só esta linha (data, dias, se foi pago),
-- porque o limite da semana conta roteiro GERADO (RA-VIA-05, RA-ROT-01) e excluir não devolve o limite.
create table if not exists public.sol_roteiros_excluidos (
  itinerary_id  text primary key,
  phone         text not null,
  dias          int,
  pago          boolean not null default false,
  criado_em     timestamptz not null,
  excluido_em   timestamptz not null default now()
);
create index if not exists sol_roteiros_excluidos_phone_idx on public.sol_roteiros_excluidos (phone, criado_em);
alter table public.sol_roteiros_excluidos enable row level security;
