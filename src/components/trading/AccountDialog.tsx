import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { RotateCcw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { profileQuery, resetTradingAccount, updateProfile } from "@/lib/trades-api";
import { formatMoney } from "@/lib/instruments";

export function AccountDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const { data: profile } = useQuery(profileQuery());
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [balance, setBalance] = useState("");
  const [saving, setSaving] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetScope, setResetScope] = useState<"demo" | "all" | "">("");
  const [confirmation, setConfirmation] = useState("");
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    if (open && profile) {
      setName(profile.display_name);
      setBalance(String(profile.starting_balance));
    }
  }, [open, profile]);

  const save = async () => {
    const bal = Number(balance);
    if (!name.trim()) {
      toast.error("Please enter a name");
      return;
    }
    if (!Number.isFinite(bal) || bal <= 0) {
      toast.error("Starting balance must be above 0");
      return;
    }
    setSaving(true);
    try {
      await updateProfile({ display_name: name.trim().slice(0, 60), starting_balance: bal });
      await qc.invalidateQueries({ queryKey: ["profile"] });
      toast.success("Account updated");
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save");
    } finally {
      setSaving(false);
    }
  };

  const reset = async () => {
    if (!resetScope || confirmation !== "RESET" || resetting) return;
    setResetting(true);
    try {
      await qc.cancelQueries();
      const result = await resetTradingAccount(resetScope, confirmation);
      if (result.screenshotCleanupFailed) {
        window.alert("Account reset. Some old screenshot files could not be removed.");
      }
      qc.clear();
      // A fresh page also discards unsaved replay positions and cached order tickets.
      window.location.assign("/terminal");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not reset account");
      setResetting(false);
      void qc.invalidateQueries();
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Account settings</DialogTitle>
            <DialogDescription>
              Your demo balance is your starting balance plus all closed demo trades.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="acc-name">Display name</Label>
              <Input
                id="acc-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={60}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="acc-bal">Starting balance (USD)</Label>
              <Input
                id="acc-bal"
                inputMode="decimal"
                className="num"
                value={balance}
                onChange={(e) => setBalance(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setResetScope("");
                setConfirmation("");
                onOpenChange(false);
                setResetOpen(true);
              }}
              disabled={saving}
            >
              <RotateCcw /> Reset account
            </Button>
            <Button variant="hero" onClick={save} disabled={saving}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={resetOpen}
        onOpenChange={(next) => {
          if (!resetting) setResetOpen(next);
        }}
      >
        <DialogContent
          onEscapeKeyDown={(e) => {
            if (resetting) e.preventDefault();
          }}
          onPointerDownOutside={(e) => {
            if (resetting) e.preventDefault();
          }}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <RotateCcw className="h-5 w-5" /> Reset trading account
            </DialogTitle>
            <DialogDescription>
              Start fresh without creating a new login. Deleted trades cannot be recovered.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="flex items-center justify-between border-y py-3 text-sm">
              <span className="text-muted-foreground">Balance after reset</span>
              <span className="num font-semibold">
                {formatMoney(Number(profile?.starting_balance ?? 10000))}
              </span>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="reset-scope">History to clear</Label>
              <Select
                value={resetScope}
                onValueChange={(value) => {
                  if (value === "demo" || value === "all") setResetScope(value);
                }}
                disabled={resetting}
              >
                <SelectTrigger id="reset-scope">
                  <SelectValue placeholder="Choose history" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="demo">Demo trades only</SelectItem>
                  <SelectItem value="all">Demo and backtest trades</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {resetScope && (
              <div className="flex gap-2 text-sm text-destructive">
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <p>
                  {resetScope === "demo"
                    ? "All open and closed demo trades, their notes, tags, and screenshots will be deleted. Backtest history stays."
                    : "All demo and backtest trades, their notes, tags, and screenshots will be deleted. Monthly review will be empty."}
                </p>
              </div>
            )}
            <p className="text-sm text-muted-foreground">
              Your login, display name, starting balance, and saved chart drawings stay unchanged.
              Any unsaved replay session will end.
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="reset-confirm">Type RESET to confirm</Label>
              <Input
                id="reset-confirm"
                value={confirmation}
                onChange={(e) => setConfirmation(e.target.value)}
                autoComplete="off"
                disabled={resetting}
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={resetting}
              onClick={() => {
                setResetOpen(false);
                onOpenChange(true);
              }}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={resetting || !resetScope || confirmation !== "RESET"}
              onClick={reset}
            >
              <RotateCcw />
              {resetting ? "Resetting…" : "Reset account"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
