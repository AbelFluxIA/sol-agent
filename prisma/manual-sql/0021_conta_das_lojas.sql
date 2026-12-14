-- Conta de demonstração das lojas (Google Play e App Store): estado da rotina que mantém o roteiro de
-- exemplo em dia e devolve a conta ao exemplo depois de cada visita de avaliador (conta-lojas.service.ts).
-- Uma linha só. Rodar uma vez, à mão (o projeto não usa "prisma db push").
create table if not exists public.sol_conta_lojas_estado (
  id int primary key default 1 check (id = 1),
  roteiro_atual text,                          -- roteiro de exemplo em andamento
  roteiros_fixos text[] not null default '{}', -- outros roteiros de exemplo que ficam (viagem já feita)
  pedido_em timestamptz,                       -- roteiro novo pedido e ainda em preparação
  pedido_chegada date,
  falhou_em timestamptz,                       -- último pedido que não ficou pronto
  conversa_ate timestamptz not null default now() -- mensagens depois deste momento são de visita de avaliador
);
alter table public.sol_conta_lojas_estado enable row level security;
