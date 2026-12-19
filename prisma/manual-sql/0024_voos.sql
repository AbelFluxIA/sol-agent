-- V2, área VOO (voos da viagem). 19/12/2026. Rodar à mão; pode repetir.
-- O voo pertence à viagem (RA-VOO-02). A Sol guarda só companhia, número, data e trajeto:
-- nada de localizador, bilhete ou documento (RA-VOO-07, RA-VOO-13).
create table if not exists public.sol_voos (
  id              bigserial primary key,
  phone           text not null,
  viagem_id       bigint references public.sol_viagens (id) on delete cascade,
  companhia       text not null,
  companhia_nome  text,
  numero          text not null,
  data            date not null,
  origem          text not null,
  destino         text not null,
  partida         text,
  chegada         text,
  fonte           text not null default 'pessoa',
  criado_em       timestamptz not null default now(),
  unique (phone, companhia, numero, data)
);
create index if not exists sol_voos_phone_idx on public.sol_voos (phone);
alter table public.sol_voos enable row level security
