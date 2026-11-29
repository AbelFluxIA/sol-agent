-- Protótipo de 26/11 (noite): "Reportar conteúdo" (comentário da Sol ou foto) e aceite de IA de terceiros.
-- Rodar à mão; pode repetir. O aceite de IA usa a tabela sol_consentimentos que já existe (tipo 'ia_terceiros').
create table if not exists public.sol_reportes (
  id            bigserial primary key,
  phone         text,                       -- quem reportou (vazio quando veio da página pública de uma viagem)
  origem        text not null default 'app', -- app | publico
  alvo          text not null,              -- resposta | foto | foto_compartilhada
  motivo        text not null,
  detalhe       text,
  referencia    jsonb,                      -- trecho da resposta, endereço da foto, código da viagem compartilhada
  criado_em     timestamptz not null default now(),
  resolvido_em  timestamptz,
  resolvido_por text,
  nota          text
);
create index if not exists sol_reportes_criado_idx on public.sol_reportes (criado_em desc);
create index if not exists sol_reportes_abertos_idx on public.sol_reportes (resolvido_em) where resolvido_em is null;
alter table public.sol_reportes enable row level security;
