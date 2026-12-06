-- Pentest de 06/12/2026: fechamento de leituras abertas pela chave pública do app (Supabase).
--
-- 1) "Conversation", "Message" e "Itinerary" tinham a regra "authenticated ... USING (true)": qualquer pessoa
--    que criasse uma conta por e-mail no Supabase (o cadastro estava aberto) lia TODAS as conversas, mensagens
--    e roteiros. Agora só lê quem está em sol_admins, a mesma regra das outras tabelas do painel antigo.
-- 2) A visão referral_stats rodava com os direitos do dono e estava liberada para o papel "anon": sem login
--    nenhum dava para ler nome, código de indicação e créditos de todos os clientes.
-- 3) _prisma_migrations estava sem RLS e com leitura e escrita para anon.
-- O bot usa a conexão direta (dono das tabelas) e a chave de serviço: nada disto muda para ele.

drop policy if exists authenticated_can_read_conversations on public."Conversation";
drop policy if exists authenticated_can_read_messages on public."Message";
drop policy if exists authenticated_can_read_itineraries on public."Itinerary";
drop policy if exists admin_le_conversas on public."Conversation";
drop policy if exists admin_le_mensagens on public."Message";
drop policy if exists admin_le_roteiros on public."Itinerary";

create policy admin_le_conversas on public."Conversation" for select to authenticated
  using (lower(auth.jwt() ->> 'email') in (select lower(email) from public.sol_admins));
create policy admin_le_mensagens on public."Message" for select to authenticated
  using (lower(auth.jwt() ->> 'email') in (select lower(email) from public.sol_admins));
create policy admin_le_roteiros on public."Itinerary" for select to authenticated
  using (lower(auth.jwt() ->> 'email') in (select lower(email) from public.sol_admins));

-- As visões passam a respeitar as regras de quem consulta, e o papel sem login perde o acesso
alter view public.referral_stats set (security_invoker = true);
revoke all on public.referral_stats from anon;
revoke all on public.v_metrics from anon;
revoke insert, update, delete, truncate on public.referral_stats from authenticated;
revoke insert, update, delete, truncate on public.v_metrics from authenticated;

revoke all on public._prisma_migrations from anon, authenticated;
alter table public._prisma_migrations enable row level security;

-- Função de gravação de foto: só o servidor chama
revoke execute on function public.append_customer_photo(text, text) from anon, authenticated, public;
grant execute on function public.append_customer_photo(text, text) to service_role;
