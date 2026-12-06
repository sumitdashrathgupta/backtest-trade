import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LogOut, Settings, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { supabase } from "@/integrations/supabase/client";
import { profileQuery } from "@/lib/trades-api";
import { AccountDialog } from "./AccountDialog";

export function Logo() {
  return (
    <Link to="/" aria-label="Aurum Terminal home" className="flex shrink-0 items-center gap-2.5">
      <svg viewBox="0 0 36 36" aria-hidden="true" className="h-9 w-9 text-primary" fill="none">
        <path d="M18 2 33 10.5v15L18 34 3 25.5v-15Z" className="fill-primary/10" stroke="currentColor" strokeWidth="1.5" />
        <path d="M11 19v8m7-17v15m7-19v15" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        <path d="M8.5 20h5v4h-5zm7-6h5v7h-5zm7-4h5v7h-5z" fill="currentColor" />
      </svg>
      <span className="font-display text-lg font-semibold">Aurum<span className="text-primary">.</span><span className="font-normal text-muted-foreground">Terminal</span></span>
    </Link>
  );
}

const NAV = [
  { to: "/terminal", label: "Demo terminal" },
  { to: "/backtest", label: "Backtest" },
  { to: "/review", label: "Monthly review" },
] as const;

export function AppHeader() {
  const { data: profile } = useQuery(profileQuery());
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [accountOpen, setAccountOpen] = useState(false);

  const signOut = async () => {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    navigate({ to: "/auth", search: { redirect: undefined }, replace: true });
  };

  return (
    <header className="sticky top-0 z-30 border-b bg-panel/95 backdrop-blur">
      <div className="flex h-14 items-center gap-6 px-4">
        <Logo />
        <nav className="flex items-center gap-1">
          {NAV.map((n) => (
            <Link
              key={n.to}
              to={n.to}
              className="rounded-md px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              activeProps={{ className: "bg-secondary text-foreground" }}
            >
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm">
                <User /> {profile?.display_name || "Account"}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuLabel className="font-normal text-muted-foreground">Signed in</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setAccountOpen(true)}>
                <Settings /> Account settings
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={signOut}>
                <LogOut /> Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <AccountDialog open={accountOpen} onOpenChange={setAccountOpen} />
    </header>
  );
}
