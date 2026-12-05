-- Guia Sol liberada para todo mundo por um período (dezembro de 2026, pedido do dono do produto).
-- Quem recebeu a Guia pela liberação fica anotado aqui; quando o período acaba, só estas contas
-- são desligadas (e só se não tiverem prazo pago valendo nem forem da equipe com recursos desbloqueados).
create table if not exists public.sol_guia_cortesia (
  phone text primary key,
  ate date not null,
  desde timestamptz not null default now()
);
alter table public.sol_guia_cortesia enable row level security;
