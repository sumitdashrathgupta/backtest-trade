import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { profileQuery, updateProfile } from "@/lib/trades-api";

export function AccountDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { data: profile } = useQuery(profileQuery());
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [balance, setBalance] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open && profile) {
      setName(profile.display_name);
      setBalance(String(profile.starting_balance));
    }
  }, [open, profile]);

  const save = async () => {
    const bal = Number(balance);
    if (!name.trim()) { toast.error("Please enter a name"); return; }
    if (!Number.isFinite(bal) || bal <= 0) { toast.error("Starting balance must be above 0"); return; }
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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Account settings</DialogTitle>
          <DialogDescription>Your demo balance is your starting balance plus all closed demo trades.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="acc-name">Display name</Label>
            <Input id="acc-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="acc-bal">Starting balance (USD)</Label>
            <Input id="acc-bal" inputMode="decimal" className="num" value={balance} onChange={(e) => setBalance(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="hero" onClick={save} disabled={saving}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
