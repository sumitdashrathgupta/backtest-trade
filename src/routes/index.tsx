import { createFileRoute, Link } from "@tanstack/react-router";
import { CalendarDays, CandlestickChart, History, ShieldCheck } from "lucide-react";
import heroGold from "@/assets/hero-gold.jpg";
import { Logo } from "@/components/trading/AppHeader";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Aurum Terminal — Demo trading & backtesting for Gold and Bitcoin" },
      { name: "description", content: "Practise XAUUSD and BTC with live prices, replay past charts candle by candle, and review every trade month by month." },
      { property: "og:title", content: "Aurum Terminal — Demo trading & backtesting for Gold and Bitcoin" },
      { property: "og:description", content: "Practise XAUUSD and BTC with live prices, replay past charts, and review every trade month by month." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Landing,
});

const FEATURES = [
  {
    icon: CandlestickChart,
    title: "Demo terminal",
    body: "Live XAUUSD and BTC charts from 1 minute to daily. Buy or sell with lot size, stop loss and take profit on a virtual balance.",
  },
  {
    icon: History,
    title: "Backtest replay",
    body: "Pick any past day and replay the chart candle by candle. Play, pause, speed up to 25x and trade as if it were live.",
  },
  {
    icon: CalendarDays,
    title: "Monthly review",
    body: "Every demo and backtest trade lands in one place: net P&L, win rate, profit factor, a daily calendar and a notes journal.",
  },
];

function Landing() {
  return (
    <div className="min-h-screen">
      <header className="absolute inset-x-0 top-0 z-20">
        <div className="mx-auto flex h-16 max-w-7xl items-center px-6">
          <Logo />
          <div className="ml-auto flex items-center gap-2">
            <Button asChild variant="ghost" size="sm">
              <Link to="/auth" search={{ redirect: undefined }}>Sign in</Link>
            </Button>
            <Button asChild variant="hero" size="sm">
              <Link to="/terminal">Open terminal</Link>
            </Button>
          </div>
        </div>
      </header>

      <section className="relative isolate overflow-hidden">
        <img
          src={heroGold}
          alt="Gold bars beside a glowing candlestick chart"
          className="absolute inset-0 -z-20 h-full w-full object-cover object-right"
          width={1920}
          height={1080}
        />
        <div className="absolute inset-0 -z-10 bg-fade-left" />
        <div className="mx-auto flex min-h-[86vh] max-w-7xl flex-col justify-center px-6 pb-16 pt-28">
          <p className="num mb-4 text-xs uppercase tracking-[0.3em] text-primary">XAUUSD · BTCUSD</p>
          <h1 className="max-w-2xl text-5xl font-bold leading-[1.05] md:text-6xl">
            Practise the trade <span className="text-gradient-gold">before it costs you.</span>
          </h1>
          <p className="mt-6 max-w-xl text-lg text-muted-foreground">
            A demo terminal and backtest replay for gold and bitcoin, with every trade saved for your end-of-month review.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button asChild variant="hero" size="xl">
              <Link to="/terminal">Start demo trading</Link>
            </Button>
            <Button asChild variant="outline" size="xl">
              <Link to="/backtest">Run a backtest</Link>
            </Button>
          </div>
          <p className="mt-6 flex items-center gap-2 text-sm text-muted-foreground">
            <ShieldCheck className="h-4 w-4 text-primary" /> Virtual money only. No broker, no deposit.
          </p>
        </div>
      </section>

      <section className="border-t bg-panel">
        <div className="mx-auto grid max-w-7xl gap-px bg-border md:grid-cols-3">
          {FEATURES.map((f) => (
            <div key={f.title} className="bg-panel p-8">
              <f.icon className="h-6 w-6 text-primary" />
              <h2 className="mt-4 text-xl font-semibold">{f.title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{f.body}</p>
            </div>
          ))}
        </div>
      </section>

      <footer className="border-t">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-6 py-6 text-xs text-muted-foreground">
          <span>Aurum Terminal — for practice and education only.</span>
          <span>Gold prices track spot gold via a 24/7 live feed.</span>
        </div>
      </footer>
    </div>
  );
}
