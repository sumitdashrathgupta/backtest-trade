CREATE OR REPLACE FUNCTION public.demo_realized_pnl()
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT COALESCE(SUM(pnl), 0)
  FROM public.trades
  WHERE user_id = auth.uid() AND mode = 'demo' AND status = 'closed';
$$;

REVOKE EXECUTE ON FUNCTION public.demo_realized_pnl() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.demo_realized_pnl() TO authenticated;