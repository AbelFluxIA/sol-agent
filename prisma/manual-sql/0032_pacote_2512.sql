-- 25/12/2026. Rodar à mão; pode repetir.
-- Pacote de 25/12:
-- 1) Crédito de roteiro por indicação (RA-IND-08): a cada 2 indicações aceitas, 1 crédito, que vale 1 roteiro de 1 dia.
--    Uma linha por par (origem = 'indicacao-par-N'), para nunca dar o mesmo par duas vezes.
-- 2) Dia em que a Guia começou (RA-ROT-03): o limite de 30 roteiros por mês conta a partir dele.
-- 3) "Primeiros passos" do Início (RA-NAV-10): o que a pessoa já fez ou tirou da lista.
-- 4) Horário dos avisos no celular (RA-ALE-12): padrão (7h às 22h) ou '24h'.
create table if not exists public.sol_creditos_roteiro (
  id           bigserial primary key,
  phone        text not null,
  origem       text not null,
  libera_em    timestamptz not null default now(),
  expira_em    timestamptz not null,
  usado_em     timestamptz,
  itinerary_id text,
  criado_em    timestamptz not null default now(),
  unique (phone, origem)
);
create index if not exists sol_creditos_roteiro_phone_idx on public.sol_creditos_roteiro (phone);
alter table public.sol_creditos_roteiro enable row level security;

alter table public.sol_cadastro add column if not exists guia_desde date;
alter table public.sol_cadastro add column if not exists primeiros_passos jsonb;
alter table public.sol_cadastro add column if not exists avisos_horario text;
