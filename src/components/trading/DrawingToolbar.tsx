import {
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  Copy,
  Eye,
  EyeOff,
  Layers,
  ListOrdered,
  LockKeyhole,
  Magnet,
  Minus,
  MousePointer2,
  MoveVertical,
  Pencil,
  Redo2,
  Repeat2,
  Ruler,
  Square,
  Save,
  TrendingDown,
  Trash2,
  TrendingUp,
  Type,
  Undo2,
  UnlockKeyhole,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  DEFAULT_DRAWING_STYLE,
  type Drawing,
  type DrawingStyle,
  type DrawingTool,
} from "@/lib/drawings";
import { cn } from "@/lib/utils";

export const DRAWING_TOOLS = [
  { id: "trend", label: "Trend line", icon: TrendingUp, group: "Lines" },
  { id: "long", label: "Long position", icon: TrendingUp, group: "Positions" },
  { id: "short", label: "Short position", icon: TrendingDown, group: "Positions" },
  { id: "hline", label: "Horizontal line", icon: Minus, group: "Lines" },
  { id: "ray", label: "Ray", icon: ArrowRight, group: "Lines" },
  { id: "vline", label: "Vertical line", icon: MoveVertical, group: "Lines" },
  { id: "channel", label: "Parallel channel", icon: Copy, group: "Lines" },
  { id: "fib", label: "Fibonacci retracement", icon: ListOrdered, group: "Fibonacci" },
  { id: "rect", label: "Rectangle", icon: Square, group: "Shapes" },
  { id: "brush", label: "Brush", icon: Pencil, group: "Shapes" },
  { id: "arrow", label: "Arrow", icon: ArrowUpRight, group: "Shapes" },
  { id: "text", label: "Text note", icon: Type, group: "Annotations" },
  { id: "measure", label: "Measure", icon: Ruler, group: "Measure" },
] satisfies { id: DrawingTool; label: string; icon: typeof Minus; group: string }[];

interface Props {
  tool: DrawingTool;
  onTool: (tool: DrawingTool) => void;
  selected: Drawing | undefined;
  drawings: Drawing[];
  onSelect: (id: string) => void;
  style: DrawingStyle;
  onStyle: (style: DrawingStyle) => void;
  magnet: boolean;
  onMagnet: () => void;
  hidden: boolean;
  onHide: () => void;
  stay: boolean;
  onStay: () => void;
  locked: boolean;
  onLock: () => void;
  onLockSelected: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onDelete: () => void;
  onClear: () => void;
  onDuplicate: () => void;
  noteText: string;
  onNoteText: (text: string) => void;
  onSave: () => void;
  saveStatus: "idle" | "saved" | "error";
}

const SWATCHES: { color: DrawingStyle["color"]; label: string; className: string }[] = [
  { color: "primary", label: "Gold", className: "bg-primary" },
  { color: "buy", label: "Green", className: "bg-buy" },
  { color: "sell", label: "Red", className: "bg-sell" },
  { color: "chart-4", label: "Blue", className: "bg-chart-4" },
  { color: "foreground", label: "White", className: "bg-foreground" },
];

function ToolButton({
  label,
  active = false,
  children,
  ...props
}: React.ComponentProps<typeof Button> & { label: string; active?: boolean }) {
  return (
    <Button
      variant={active ? "secondary" : "ghost"}
      size="icon"
      title={label}
      aria-label={label}
      className={cn(
        "h-8 w-8 shrink-0 rounded-sm",
        active ? "text-primary" : "text-muted-foreground",
      )}
      {...props}
    >
      {children}
    </Button>
  );
}

export function DrawingToolbar(p: Props) {
  const style = p.selected?.style ?? p.style ?? DEFAULT_DRAWING_STYLE;
  return (
    <>
      <div
        role="toolbar"
        aria-label="Drawing tools"
        className="no-scrollbar absolute left-1 top-2 z-10 flex max-h-[calc(100%-2rem)] flex-col gap-0.5 overflow-y-auto rounded-md border bg-panel/95 p-0.5 shadow-md backdrop-blur"
      >
        <ToolButton
          label="Select drawings / pan"
          active={p.tool === "pointer"}
          onClick={() => p.onTool("pointer")}
        >
          <MousePointer2 />
        </ToolButton>
        <ToolButton
          label="Trend line"
          active={p.tool === "trend"}
          onClick={() => p.onTool("trend")}
        >
          <TrendingUp />
        </ToolButton>
        {["Lines", "Positions", "Fibonacci", "Shapes", "Annotations", "Measure"].map((group) => {
          const tools = DRAWING_TOOLS.filter((t) => t.group === group);
          const current = tools.find((t) => t.id === p.tool) ?? tools[0];
          if (!current) return null;
          return (
            <DropdownMenu key={group}>
              <DropdownMenuTrigger asChild>
                <ToolButton label={group} active={tools.some((t) => t.id === p.tool)}>
                  <current.icon />
                  <ChevronDown className="absolute bottom-0.5 right-0.5 !size-2" />
                </ToolButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="right" align="start" className="w-56">
                <DropdownMenuLabel>{group}</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {tools.map((t) => (
                  <DropdownMenuItem key={t.id} onSelect={() => p.onTool(t.id)}>
                    <t.icon />
                    {t.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          );
        })}
        <div className="my-1 border-t" />
        <ToolButton
          label={
            p.saveStatus === "saved"
              ? "Drawings saved in this browser"
              : p.saveStatus === "error"
                ? "Save failed — try again"
                : "Save drawings in this browser"
          }
          onClick={p.onSave}
          active={p.saveStatus === "saved"}
        >
          <Save />
        </ToolButton>
        <ToolButton
          label="Magnet: snap to candle OHLC"
          active={p.magnet}
          aria-pressed={p.magnet}
          onClick={p.onMagnet}
        >
          <Magnet />
        </ToolButton>
        <ToolButton
          label="Stay in drawing mode"
          active={p.stay}
          aria-pressed={p.stay}
          onClick={p.onStay}
        >
          <Repeat2 />
        </ToolButton>
        <ToolButton
          label={p.locked ? "Unlock all drawings" : "Lock all drawings"}
          active={p.locked}
          onClick={p.onLock}
        >
          {p.locked ? <LockKeyhole /> : <UnlockKeyhole />}
        </ToolButton>
        <ToolButton
          label={p.hidden ? "Show drawings" : "Hide drawings"}
          active={p.hidden}
          onClick={p.onHide}
        >
          {p.hidden ? <EyeOff /> : <Eye />}
        </ToolButton>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <ToolButton label="Drawing object list">
              <Layers />
            </ToolButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="right" align="end" className="w-56">
            <DropdownMenuLabel>Drawings ({p.drawings.length})</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {p.drawings.length === 0 && <DropdownMenuItem disabled>No drawings</DropdownMenuItem>}
            {p.drawings.map((d, i) => (
              <DropdownMenuItem key={d.id} onSelect={() => p.onSelect(d.id)}>
                {d.locked && <LockKeyhole />}
                {DRAWING_TOOLS.find((t) => t.id === d.type)?.label ?? d.type} {i + 1}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <div className="my-1 border-t" />
        <ToolButton label="Undo drawing change" disabled={!p.canUndo} onClick={p.onUndo}>
          <Undo2 />
        </ToolButton>
        <ToolButton label="Redo drawing change" disabled={!p.canRedo} onClick={p.onRedo}>
          <Redo2 />
        </ToolButton>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <ToolButton label="Remove drawings" disabled={!p.drawings.length}>
              <Trash2 />
            </ToolButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="right" align="end">
            <DropdownMenuItem onSelect={p.onDelete} disabled={!p.selected}>
              Delete selected drawing
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={p.onClear}>Remove all drawings</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {(p.tool !== "pointer" || p.selected) && (
        <div
          role="toolbar"
          aria-label="Drawing settings"
          className="no-scrollbar absolute left-12 top-2 z-10 flex max-w-[calc(100%-7rem)] items-center gap-1 overflow-x-auto rounded-md border bg-panel/95 px-1 py-0.5 shadow-md backdrop-blur"
        >
          {SWATCHES.map((s) => (
            <ToolButton
              key={s.color}
              label={`${s.label} drawing color`}
              active={style.color === s.color}
              onClick={() => p.onStyle({ ...style, color: s.color })}
            >
              <span className={cn("h-4 w-4 rounded-full", s.className)} />
            </ToolButton>
          ))}
          <span className="mx-1 h-5 border-l" />
          <select
            aria-label="Drawing line width"
            value={style.width}
            onChange={(e) =>
              p.onStyle({ ...style, width: Number(e.target.value) as DrawingStyle["width"] })
            }
            className="h-8 rounded-sm bg-secondary px-1 text-xs outline-none focus:ring-1 focus:ring-ring"
          >
            {[1, 2, 3, 4].map((w) => (
              <option key={w} value={w}>
                {w}px
              </option>
            ))}
          </select>
          <select
            aria-label="Drawing line style"
            value={style.dash}
            onChange={(e) => p.onStyle({ ...style, dash: e.target.value as DrawingStyle["dash"] })}
            className="h-8 rounded-sm bg-secondary px-1 text-xs outline-none focus:ring-1 focus:ring-ring"
          >
            <option value="solid">Solid</option>
            <option value="dashed">Dashed</option>
            <option value="dotted">Dotted</option>
          </select>
          {(p.tool === "text" || p.selected?.type === "text") && (
            <input
              aria-label="Note text"
              value={p.selected?.type === "text" ? p.selected.text : p.noteText}
              onChange={(e) => p.onNoteText(e.target.value)}
              className="h-8 w-32 shrink-0 rounded-sm bg-secondary px-2 text-xs outline-none focus:ring-1 focus:ring-ring"
            />
          )}
          {p.selected && (
            <>
              <span className="mx-1 h-5 border-l" />
              <ToolButton
                label={p.selected.locked ? "Unlock selected drawing" : "Lock selected drawing"}
                onClick={p.onLockSelected}
              >
                {p.selected.locked ? <LockKeyhole /> : <UnlockKeyhole />}
              </ToolButton>
              <ToolButton label="Duplicate selected drawing" onClick={p.onDuplicate}>
                <Copy />
              </ToolButton>
              <ToolButton label="Delete selected drawing" onClick={p.onDelete}>
                <Trash2 />
              </ToolButton>
            </>
          )}
        </div>
      )}
    </>
  );
}
