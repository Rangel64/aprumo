-- 0003 (T18, KAN-49): reserva de uso de IA da redação (limite diário, teto global e kill switch).
-- Migration ADITIVA: só cria funções. Não altera tabelas, políticas nem a 0001 e a 0002.
--
-- Regra (plano §4, D-020; espelhada em src/domain/quota.ts):
--   * conta no limite diário: 'succeeded' e 'reserved' criada há menos de 3 min, no dia de
--     America/Sao_Paulo; 'failed' não conta;
--   * limite: profiles.essay_daily_limit_override, senão essay_daily_limit_demo (conta demo) ou
--     essay_daily_limit_per_user;
--   * gasto no teto global: TODAS as linhas. Reserva que nunca foi confirmada (função morta, falha
--     de escrita) continua valendo a estimativa: o provedor pode ter cobrado (falha fechado).
-- D-042 (proposta provisória): retorno em jsonb com o id da reserva ou o código de erro; a
-- estimativa de custo é calculada no servidor (models.ts) e entra em p_estimate_usd.
-- Divergência do plano: a trava é GLOBAL (não por usuário), senão dois usuários ao mesmo tempo
-- passariam juntos pelo teto global. A transação é curta.
--
-- Rollback: drop function public.reserve_ai_usage(uuid, text, numeric);
--           drop function public.ai_budget_spent_usd();

-- Gasto que conta no teto global (sem prazo de validade). Mesma regra de /api/health.
create function public.ai_budget_spent_usd()
returns numeric
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(sum(cost_usd), 0) from public.ai_usage;
$$;

create function public.reserve_ai_usage(p_user uuid, p_feature text, p_estimate_usd numeric default 0)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_is_demo boolean;
  v_override integer;
  v_enabled jsonb;
  v_per_user integer;
  v_demo integer;
  v_budget numeric;
  v_limit integer;
  v_used integer;
  v_spent numeric;
  v_id uuid;
begin
  if p_feature is distinct from 'essay_feedback' then
    raise exception 'feature de IA inválida';
  end if;
  -- 'NaN' em numeric é maior que qualquer número: recusado junto com nulo e negativo.
  if p_estimate_usd is null or p_estimate_usd < 0 or p_estimate_usd = 'NaN'::numeric then
    raise exception 'estimativa de custo inválida';
  end if;

  -- Serializa as reservas até o fim da transação; a leitura abaixo enxerga as já gravadas.
  perform pg_advisory_xact_lock(hashtextextended('aprumo:ai_usage', 0));

  select is_demo, essay_daily_limit_override
    into v_is_demo, v_override
    from public.profiles
    where id = p_user;
  if not found then
    raise exception 'perfil inexistente';
  end if;

  select value into v_enabled from public.app_config where key = 'ai_enabled';
  select (value #>> '{}')::integer into v_per_user from public.app_config where key = 'essay_daily_limit_per_user';
  select (value #>> '{}')::integer into v_demo from public.app_config where key = 'essay_daily_limit_demo';
  select (value #>> '{}')::numeric into v_budget from public.app_config where key = 'ai_global_budget_usd';
  -- Configuração incompleta falha fechado: nenhuma reserva, nenhuma chamada de IA.
  if v_enabled is null or v_per_user is null or v_demo is null or v_budget is null then
    raise exception 'app_config incompleta para a IA';
  end if;

  v_limit := coalesce(v_override, case when v_is_demo then v_demo else v_per_user end);

  select count(*) into v_used
    from public.ai_usage
    where user_id = p_user
      and feature = p_feature
      and usage_date = v_today
      and (status = 'succeeded' or (status = 'reserved' and created_at > now() - interval '3 minutes'));

  if v_enabled <> 'true'::jsonb then
    return jsonb_build_object('ok', false, 'code', 'AI_DISABLED', 'used', v_used, 'limit', v_limit);
  end if;

  if v_used >= v_limit then
    return jsonb_build_object('ok', false, 'code', 'QUOTA_USER_EXCEEDED', 'used', v_used, 'limit', v_limit);
  end if;

  v_spent := public.ai_budget_spent_usd();
  if v_spent >= v_budget or v_spent + p_estimate_usd > v_budget then
    return jsonb_build_object('ok', false, 'code', 'QUOTA_GLOBAL_EXCEEDED', 'used', v_used, 'limit', v_limit);
  end if;

  insert into public.ai_usage (user_id, feature, status, cost_usd)
  values (p_user, p_feature, 'reserved', p_estimate_usd)
  returning id into v_id;

  return jsonb_build_object('ok', true, 'reservation_id', v_id, 'used', v_used, 'limit', v_limit);
end;
$$;

-- Fora da API pública: só a service role chama (o aluno não reserva nem lê o gasto global).
revoke all on function public.ai_budget_spent_usd() from public, anon, authenticated;
revoke all on function public.reserve_ai_usage(uuid, text, numeric) from public, anon, authenticated;
grant execute on function public.ai_budget_spent_usd() to service_role;
grant execute on function public.reserve_ai_usage(uuid, text, numeric) to service_role;
