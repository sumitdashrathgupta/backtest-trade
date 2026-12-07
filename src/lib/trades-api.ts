import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import type { Side, Symbol, Timeframe, TradeMode } from "./instruments";
import type { CloseReason } from "./trading";

export type TradeRow = Database["public"]["Tables"]["trades"]["Row"];
export type ProfileRow = Database["public"]["Tables"]["profiles"]["Row"];

async function requireUserId(): Promise<string> {
  const { data } = await supabase.auth.getUser();
  if (!data.user) throw new Error("Please sign in again");
  return data.user.id;
}

export const profileQuery = () =>
  queryOptions({
    queryKey: ["profile"],
    queryFn: async () => {
      const id = await requireUserId();
      const { data, error } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      if (error) throw error;
      if (data) return data;
      // Fallback for accounts created before profiles existed.
      const { data: created, error: insErr } = await supabase
        .from("profiles")
        .insert({ id, display_name: "Trader" })
        .select("*")
        .single();
      if (insErr) throw insErr;
      return created;
    },
  });

export async function updateProfile(patch: { display_name?: string; starting_balance?: number }) {
  const id = await requireUserId();
  const { error } = await supabase
    .from("profiles")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

/** Reset only the authenticated user's selected trading history; preserve their profile. */
export async function resetTradingAccount(scope: "demo" | "all", confirmation: string) {
  if (confirmation !== "RESET") throw new Error("Type RESET to confirm");
  if (scope !== "demo" && scope !== "all") throw new Error("Choose what to reset");
  const id = await requireUserId();
  let request = supabase.from("trades").delete().eq("user_id", id);
  if (scope === "demo") request = request.eq("mode", "demo");
  const { data, error } = await request.select("screenshots");
  if (error) throw error;
  const paths = [...new Set((data ?? []).flatMap((row) => row.screenshots ?? []))].filter((path) =>
    path.startsWith(`${id}/`),
  );
  let screenshotCleanupFailed = false;
  for (let offset = 0; offset < paths.length; offset += 100) {
    try {
      const result = await supabase.storage
        .from("trade-screenshots")
        .remove(paths.slice(offset, offset + 100));
      if (result.error) screenshotCleanupFailed = true;
    } catch {
      screenshotCleanupFailed = true;
    }
  }
  return { screenshotCleanupFailed };
}

export const demoRealizedQuery = () =>
  queryOptions({
    queryKey: ["demo-realized"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("demo_realized_pnl");
      if (error) throw error;
      return Number(data ?? 0);
    },
  });

export const openDemoTradesQuery = () =>
  queryOptions({
    queryKey: ["trades", "open-demo"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("trades")
        .select("*")
        .eq("mode", "demo")
        .eq("status", "open")
        .order("entry_time", { ascending: false });
      if (error) throw error;
      return data;
    },
  });

export const recentClosedQuery = (mode: TradeMode, limit = 15) =>
  queryOptions({
    queryKey: ["trades", "recent", mode, limit],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("trades")
        .select("*")
        .eq("mode", mode)
        .eq("status", "closed")
        .order("closed_at", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return data;
    },
  });

export const monthTradesQuery = (startIso: string, endIso: string) =>
  queryOptions({
    queryKey: ["trades", "month", startIso],
    queryFn: async () => {
      const all: TradeRow[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase
          .from("trades")
          .select("*")
          .eq("status", "closed")
          .gte("closed_at", startIso)
          .lt("closed_at", endIso)
          .order("closed_at", { ascending: false })
          .range(from, from + 999);
        if (error) throw error;
        all.push(...data);
        if (data.length < 1000) break;
      }
      return all;
    },
  });

export interface NewTrade {
  mode: TradeMode;
  symbol: Symbol;
  timeframe: Timeframe;
  side: Side;
  lots: number;
  entry_price: number;
  stop_loss: number | null;
  take_profit: number | null;
  entry_time: string;
  session_id?: string | null;
  tags?: string[];
  screenshots?: string[];
  /** Lets backtests name the trade up front so screenshots can be uploaded before it is saved. */
  id?: string;
}

export async function openTrade(t: NewTrade): Promise<TradeRow> {
  const user_id = await requireUserId();
  const { data, error } = await supabase
    .from("trades")
    .insert({ ...t, user_id, status: "open" })
    .select("*")
    .single();
  if (error) throw error;
  return data;
}

export async function closeTrade(
  id: string,
  close: { exit_price: number; exit_time: string; pnl: number; close_reason: CloseReason },
) {
  const { error } = await supabase
    .from("trades")
    .update({ ...close, status: "closed", closed_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "open");
  if (error) throw error;
}

/** Backtest trades are stored once they finish. */
export async function saveClosedTrade(
  t: NewTrade & { exit_price: number; exit_time: string; pnl: number; close_reason: CloseReason },
) {
  const user_id = await requireUserId();
  const { error } = await supabase
    .from("trades")
    .insert({ ...t, user_id, status: "closed", closed_at: new Date().toISOString() });
  if (error) throw error;
}

export async function updateTradeNotes(id: string, notes: string) {
  const { error } = await supabase.from("trades").update({ notes }).eq("id", id);
  if (error) throw error;
}

export async function updateTradeLevels(
  id: string,
  levels: { stop_loss: number | null; take_profit: number | null },
) {
  const { error } = await supabase.from("trades").update(levels).eq("id", id).eq("status", "open");
  if (error) throw error;
}

export async function updateTradeTags(id: string, tags: string[]) {
  const { error } = await supabase.from("trades").update({ tags }).eq("id", id);
  if (error) throw error;
}

const SHOTS = "trade-screenshots";

/** Uploads a chart image for a trade and returns its storage path. */
export async function uploadTradeScreenshot(
  tradeId: string,
  label: string,
  file: Blob,
): Promise<string> {
  const uid = await requireUserId();
  const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
  const path = `${uid}/${tradeId}-${label}-${Date.now()}.${ext}`;
  const { error } = await supabase.storage
    .from(SHOTS)
    .upload(path, file, { contentType: file.type || "image/jpeg" });
  if (error) throw error;
  return path;
}

export async function addTradeScreenshots(id: string, paths: string[]) {
  if (paths.length === 0) return;
  const { data, error } = await supabase.from("trades").select("screenshots").eq("id", id).single();
  if (error) throw error;
  const { error: upErr } = await supabase
    .from("trades")
    .update({ screenshots: [...(data.screenshots ?? []), ...paths] })
    .eq("id", id);
  if (upErr) throw upErr;
}

export async function removeTradeScreenshot(id: string, path: string, remaining: string[]) {
  const { error } = await supabase.from("trades").update({ screenshots: remaining }).eq("id", id);
  if (error) throw error;
  await supabase.storage.from(SHOTS).remove([path]);
}

/** Temporary links (1 hour) for private screenshot files. */
export async function screenshotUrls(paths: string[]): Promise<Record<string, string>> {
  if (paths.length === 0) return {};
  const { data, error } = await supabase.storage.from(SHOTS).createSignedUrls(paths, 3600);
  if (error) throw error;
  const out: Record<string, string> = {};
  for (const d of data) if (d.path && d.signedUrl) out[d.path] = d.signedUrl;
  return out;
}
