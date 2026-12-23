-- 23/12/2026. Rodar à mão; pode repetir.
-- V2, área VOZ: tempo de conversa por voz usado por conta e por dia (horário de Brasília). Sem a Guia vale a soma
-- do mês (2 minutos por mês, D-555); com a Guia, a soma do dia (uso justo, D-490). Não guarda áudio nem texto.
create table if not exists public.sol_voz_uso (
  phone         text not null,
  dia           date not null,
  segundos      integer not null default 0,
  sessoes       integer not null default 0,
  atualizado_em timestamptz not null default now(),
  primary key (phone, dia)
);
alter table public.sol_voz_uso enable row level security;
