-- 19/12/2026. Rodar à mão; pode repetir.
-- V2, extra PRD (tela "Padrões da viagem" do protótipo): os valores que a Sol já deixa preenchidos em cada
-- viagem nova (cidade de origem, horário de chegada, horário de partida e quem vai). Mudar aqui vale para as
-- próximas viagens; viagens e roteiros já feitos não mudam. Uma linha por conta.
create table if not exists public.sol_padroes_viagem (
  phone         text primary key,
  origem        text,
  hora_chegada  text,
  hora_partida  text,
  quem_vai      text,
  atualizado_em timestamptz not null default now()
);
alter table public.sol_padroes_viagem enable row level security;
