-- 19/12/2026. Rodar à mão; pode repetir.
-- V2, extra PRD (bloco "Detalhes da viagem" da tela "Nova viagem" do protótipo): cidade de origem, horário de
-- chegada, horário de partida e quem vai, guardados por viagem. Vêm preenchidos com os padrões do perfil
-- (0029) e mudar aqui vale só para esta viagem. Colunas novas, todas opcionais: nada do que existe muda.
alter table public.sol_viagens add column if not exists origem_cidade text;
alter table public.sol_viagens add column if not exists hora_chegada  text;
alter table public.sol_viagens add column if not exists hora_partida  text;
alter table public.sol_viagens add column if not exists quem_vai      text;
