-- Medição própria de visitas e cliques do site (tripsol.com.br), pedida em 28/11/2026. Rodar à mão; pode repetir.
-- Sem cookie e sem identificar ninguém: o IP NÃO é gravado. "visitante" é um código anônimo que muda todo dia
-- (serve só para contar pessoas diferentes no dia). Guarda 13 meses.
create table if not exists public.sol_site_eventos (
  id           bigserial primary key,
  em           timestamptz not null default now(),
  tipo         text not null,              -- visita | clique | chegada_app
  pagina       text not null,
  alvo         text,                       -- botão clicado (data-medir) ou de onde veio no app
  destino      text,
  origem       text,                       -- domínio do site de onde a pessoa veio
  utm_fonte    text,
  utm_meio     text,
  utm_campanha text,
  aparelho     text,                       -- celular | tablet | computador
  visitante    text
);
create index if not exists sol_site_eventos_em_idx on public.sol_site_eventos (em);
create index if not exists sol_site_eventos_tipo_em_idx on public.sol_site_eventos (tipo, em);
alter table public.sol_site_eventos enable row level security;
