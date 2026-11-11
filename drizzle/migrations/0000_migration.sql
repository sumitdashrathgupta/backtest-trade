-- Profiles
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name text NOT NULL DEFAULT '',
  starting_balance numeric(14,2) NOT NULL DEFAULT 10000 CHECK (starting_balance > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users view own profile" ON public.profiles
  FOR SELECT TO authenticated USING (auth.uid() = id);
CREATE POLICY "Users insert own profile" ON public.profiles
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = id);
CREATE POLICY "Users update own profile" ON public.profiles
  FOR UPDATE TO authenticated USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  bal numeric;
BEGIN
  BEGIN
    bal := NULLIF(NEW.raw_user_meta_data->>'starting_balance', '')::numeric;
  EXCEPTION WHEN others THEN
    bal := NULL;
  END;
  IF bal IS NULL OR bal <= 0 THEN
    bal := 10000;
  END IF;

  INSERT INTO public.profiles (id, display_name, starting_balance)
  VALUES (
    NEW.id,
    COALESCE(NULLIF(NEW.raw_user_meta_data->>'display_name', ''), NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name', split_part(NEW.email, '@', 1), 'Trader'),
    bal
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Trades (demo + backtest)
CREATE TABLE public.trades (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid(),
  mode text NOT NULL CHECK (mode IN ('demo', 'backtest')),
  symbol text NOT NULL CHECK (symbol IN ('XAUUSD', 'BTCUSD')),
  timeframe text NOT NULL DEFAULT '1m',
  side text NOT NULL CHECK (side IN ('buy', 'sell')),
  lots numeric(14,4) NOT NULL CHECK (lots > 0),
  entry_price numeric(18,4) NOT NULL,
  exit_price numeric(18,4),
  stop_loss numeric(18,4),
  take_profit numeric(18,4),
  entry_time timestamptz NOT NULL,
  exit_time timestamptz,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  pnl numeric(14,2),
  close_reason text CHECK (close_reason IN ('manual', 'stop_loss', 'take_profit')),
  notes text NOT NULL DEFAULT '',
  session_id uuid,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.trades TO authenticated;
GRANT ALL ON public.trades TO service_role;

ALTER TABLE public.trades ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users view own trades" ON public.trades
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "Users insert own trades" ON public.trades
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users update own trades" ON public.trades
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users delete own trades" ON public.trades
  FOR DELETE TO authenticated USING (auth.uid() = user_id);

CREATE INDEX trades_user_closed_idx ON public.trades (user_id, closed_at DESC);
CREATE INDEX trades_user_status_idx ON public.trades (user_id, status);