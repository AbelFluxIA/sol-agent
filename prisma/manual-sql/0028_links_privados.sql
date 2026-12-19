-- 19/12/2026. Rodar à mão; pode repetir.
-- V2, área RPU-05 (D-488): o dono envia o roteiro por LINK PRIVADO. Só abre quem recebeu o link; a página não
-- aparece em vitrine nem em busca e não tem "Usar este roteiro". Desativar tira do ar na hora; o próximo link
-- gerado é outro, diferente do primeiro.
create table if not exists public.sol_links_privados (
  codigo        text primary key,
  itinerary_id  text not null,
  phone         text not null,
  criado_em     timestamptz not null default now(),
  desativado_em timestamptz,
  aberturas     integer not null default 0,
  cadastros     integer not null default 0
);
create index if not exists sol_links_privados_phone_idx on public.sol_links_privados (phone);
create index if not exists sol_links_privados_itinerary_idx on public.sol_links_privados (itinerary_id);
alter table public.sol_links_privados enable row level security;
