-- V2, área COD (código promocional de parceiro). 19/12/2026. Rodar à mão; pode repetir.
-- O parceiro distribui um código; a pessoa digita no app e ganha 1 mês da Guia (RA-COD-01).
-- Cada código tem um número de resgates (os cupons do pacote) e vale 12 meses (RA-COD-03).
-- Uma conta resgata uma vez só o cupom de cada parceiro (RA-COD-03).
-- codigo: sempre em maiúsculas, só letras e números (a comparação ignora maiúsculas e espaços).
-- parceiro_chave: nome do parceiro sem acento e em minúsculas; quando o TripBusiness existir, o identificador de lá.
-- anuncio_*: a propaganda do parceiro que aparece no Início de quem resgatou (RA-COD-02).
create table if not exists public.sol_codigos (
  id              bigserial primary key,
  codigo          text not null,
  parceiro_chave  text not null,
  parceiro_nome   text not null,
  quantidade      integer not null check (quantidade > 0),
  usados          integer not null default 0,
  dias            integer not null default 30 check (dias > 0),
  expira_em       timestamptz not null,
  ativo           boolean not null default true,
  anuncio_titulo  text,
  anuncio_imagem  text,
  anuncio_video   text,
  anuncio_link    text,
  criado_por      text,
  criado_em       timestamptz not null default now(),
  desativado_em   timestamptz,
  check (usados >= 0 and usados <= quantidade)
);
create unique index if not exists sol_codigos_codigo_idx on public.sol_codigos (codigo);
create index if not exists sol_codigos_parceiro_idx on public.sol_codigos (parceiro_chave);
alter table public.sol_codigos enable row level security;

-- Resgates: um por conta e por parceiro. guia_inicio e guia_ate ficam vazios até a Guia ser somada.
-- anuncio_ate: até quando a propaganda aparece (o mesmo mês do benefício); anuncio_fechado_em: a pessoa tocou no "x".
create table if not exists public.sol_codigos_resgates (
  id                  bigserial primary key,
  codigo_id           bigint not null references public.sol_codigos (id),
  parceiro_chave      text not null,
  phone               text not null,
  dias                integer not null,
  guia_inicio         date,
  guia_ate            date,
  resgatado_em        timestamptz not null default now(),
  anuncio_ate         timestamptz not null,
  anuncio_fechado_em  timestamptz
);
create unique index if not exists sol_codigos_resgates_conta_idx on public.sol_codigos_resgates (parceiro_chave, phone);
create index if not exists sol_codigos_resgates_phone_idx on public.sol_codigos_resgates (phone, resgatado_em desc);
create index if not exists sol_codigos_resgates_codigo_idx on public.sol_codigos_resgates (codigo_id);
alter table public.sol_codigos_resgates enable row level security;
