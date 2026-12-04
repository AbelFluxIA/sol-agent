-- V2 · diário da viagem: a página pública mostra exatamente a versão que a equipe aprovou.
-- em_analise: a versão que o dono enviou e a equipe está vendo; publicado: a última versão aprovada.
-- Mudanças feitas depois (notas, fotos novas, roteiro alterado) só aparecem quando o dono envia de novo
-- e a equipe aprova. Esconder ou apagar uma foto continua valendo na hora.
alter table public.sol_diarios add column if not exists em_analise jsonb;
alter table public.sol_diarios add column if not exists publicado jsonb;
