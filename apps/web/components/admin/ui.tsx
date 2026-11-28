"use client";

/**
 * Admin UI primitives in the shadcn/ui style (Radix + cva + tailwind-merge), themed by the
 * `--a-*` tokens in app/admin/admin.css. Separate from the game's components on purpose.
 */
import { cva, type VariantProps } from "class-variance-authority";
import { Dialog as RDialog } from "radix-ui";
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Info, Loader2, X, XCircle } from "lucide-react";
import { useState, type ComponentProps, type ReactNode } from "react";
import { cn } from "@/lib/utils";

// ---- Button -----------------------------------------------------------------------------------

export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md text-[13px] font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary: "bg-(--a-accent) text-(--a-accent-fg) hover:opacity-90",
        secondary: "border border-(--a-border-strong) bg-(--a-surface) text-(--a-text) hover:bg-(--a-hover)",
        ghost: "text-(--a-text-2) hover:bg-(--a-hover) hover:text-(--a-text)",
        danger: "bg-(--a-critical) text-white hover:opacity-90",
      },
      size: { sm: "h-8 px-2.5", md: "h-9 px-3.5", icon: "size-9" },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);

export function Button({
  className,
  variant,
  size,
  loading,
  children,
  ...props
}: ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { loading?: boolean }) {
  return (
    <button className={cn(buttonVariants({ variant, size }), className)} disabled={loading || props.disabled} {...props}>
      {loading && <Loader2 className="animate-spin" />}
      {children}
    </button>
  );
}

// ---- Card -------------------------------------------------------------------------------------

export function Card({ className, ...props }: ComponentProps<"section">) {
  return (
    <section
      className={cn("rounded-lg border border-(--a-border) bg-(--a-surface) shadow-(--a-shadow)", className)}
      {...props}
    />
  );
}

export function CardHeader({
  title,
  description,
  actions,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-start justify-between gap-3 border-b border-(--a-border) px-4 py-3", className)}>
      <div className="min-w-0">
        <h2 className="text-[14px] font-semibold text-(--a-text)">{title}</h2>
        {description && <p className="mt-0.5 text-[12.5px] text-(--a-text-2)">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function CardBody({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("p-4", className)} {...props} />;
}

// ---- Badge & status ---------------------------------------------------------------------------

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11.5px] font-medium whitespace-nowrap [&_svg]:size-3",
  {
    variants: {
      tone: {
        neutral: "border-(--a-border) bg-(--a-surface-2) text-(--a-text-2)",
        accent: "border-transparent bg-(--a-accent-soft) text-(--a-accent)",
        good: "border-transparent bg-[color-mix(in_srgb,var(--a-good)_14%,transparent)] text-(--a-good-text)",
        warning: "border-transparent bg-[color-mix(in_srgb,var(--a-warning)_20%,transparent)] text-(--a-warning-text)",
        critical: "border-transparent bg-[color-mix(in_srgb,var(--a-critical)_14%,transparent)] text-(--a-critical-text)",
      },
    },
    defaultVariants: { tone: "neutral" },
  },
);

export function Badge({ className, tone, ...props }: ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}

export type StatusTone = "good" | "warning" | "critical" | "neutral";

/** Status always carries an icon + label, never colour alone. */
export function StatusBadge({ tone, label }: { tone: StatusTone; label: string }) {
  const Icon = tone === "good" ? CheckCircle2 : tone === "warning" ? AlertTriangle : tone === "critical" ? XCircle : Info;
  return (
    <Badge tone={tone}>
      <Icon aria-hidden />
      {label}
    </Badge>
  );
}

export function LiveDot({ on, label }: { on: boolean; label?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] text-(--a-text-2)">
      <span
        aria-hidden
        className={cn("size-2 rounded-full", on ? "admin-pulse bg-(--a-good)" : "bg-(--a-text-3)")}
      />
      {label}
    </span>
  );
}

// ---- Form controls ----------------------------------------------------------------------------

export function Input({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      className={cn(
        "h-9 w-full rounded-md border border-(--a-border-strong) bg-(--a-surface) px-3 text-[13px] text-(--a-text) placeholder:text-(--a-text-3)",
        className,
      )}
      {...props}
    />
  );
}

export function Select({ className, children, ...props }: ComponentProps<"select">) {
  return (
    <select
      className={cn(
        "h-9 rounded-md border border-(--a-border-strong) bg-(--a-surface) px-2.5 pr-7 text-[13px] text-(--a-text)",
        className,
      )}
      {...props}
    >
      {children}
    </select>
  );
}

export function Label({ className, ...props }: ComponentProps<"label">) {
  return <label className={cn("mb-1 block text-[12.5px] font-medium text-(--a-text-2)", className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea
      className={cn(
        "min-h-20 w-full rounded-md border border-(--a-border-strong) bg-(--a-surface) px-3 py-2 text-[13px] text-(--a-text) placeholder:text-(--a-text-3)",
        className,
      )}
      {...props}
    />
  );
}

/** Segmented control (one row of mutually exclusive options). */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-md border border-(--a-border-strong) bg-(--a-surface) p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "h-7 rounded px-2.5 text-[12.5px] font-medium transition-colors",
            value === o.value ? "bg-(--a-accent-soft) text-(--a-accent)" : "text-(--a-text-2) hover:text-(--a-text)",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---- Table ------------------------------------------------------------------------------------

export function Table({ className, ...props }: ComponentProps<"table">) {
  return (
    <div className="w-full overflow-x-auto">
      <table className={cn("w-full border-collapse text-left text-[13px]", className)} {...props} />
    </div>
  );
}
export function Th({ className, ...props }: ComponentProps<"th">) {
  return (
    <th
      className={cn(
        "border-b border-(--a-border) px-3 py-2 text-[11.5px] font-medium tracking-wide whitespace-nowrap text-(--a-text-2) uppercase",
        className,
      )}
      {...props}
    />
  );
}
export function Td({ className, ...props }: ComponentProps<"td">) {
  return <td className={cn("border-b border-(--a-border) px-3 py-2 align-middle", className)} {...props} />;
}
export function Tr({ className, ...props }: ComponentProps<"tr">) {
  return <tr className={cn("hover:bg-(--a-hover)", className)} {...props} />;
}

export function Pagination({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (p: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3 text-[12.5px] text-(--a-text-2)">
      <span className="tabular">
        {from}–{to} of {total.toLocaleString("en-US")}
      </span>
      <div className="flex items-center gap-1">
        <Button size="icon" variant="ghost" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft />
        </Button>
        <span className="tabular px-1">
          {page} / {pages}
        </span>
        <Button size="icon" variant="ghost" aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          <ChevronRight />
        </Button>
      </div>
    </div>
  );
}

// ---- States -----------------------------------------------------------------------------------

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("admin-skeleton h-4", className)} />;
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1 px-6 py-10 text-center">
      <p className="text-[13.5px] font-medium text-(--a-text)">{title}</p>
      {children && <div className="max-w-md text-[12.5px] text-(--a-text-2)">{children}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-2 px-6 py-8 text-center">
      <XCircle className="size-5 text-(--a-critical)" aria-hidden />
      <p className="text-[13px] text-(--a-text)">{message}</p>
      {onRetry && (
        <Button size="sm" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

export function Notice({
  tone = "neutral",
  children,
  className,
}: {
  tone?: StatusTone;
  children: ReactNode;
  className?: string;
}) {
  const Icon = tone === "good" ? CheckCircle2 : tone === "warning" ? AlertTriangle : tone === "critical" ? XCircle : Info;
  const color =
    tone === "good"
      ? "text-(--a-good-text)"
      : tone === "warning"
        ? "text-(--a-warning-text)"
        : tone === "critical"
          ? "text-(--a-critical-text)"
          : "text-(--a-text-2)";
  return (
    <div className={cn("flex gap-2 rounded-md border border-(--a-border) bg-(--a-surface-2) px-3 py-2 text-[12.5px] text-(--a-text-2)", className)}>
      <Icon className={cn("mt-0.5 size-4 shrink-0", color)} aria-hidden />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-[20px] font-semibold tracking-tight text-(--a-text)">{title}</h1>
        {description && <p className="mt-1 max-w-3xl text-[13px] text-(--a-text-2)">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Small "definition" disclosure used on KPI cards and charts. */
export function Definition({ children }: { children: ReactNode }) {
  return <p className="text-[11.5px] leading-snug text-(--a-text-3)">{children}</p>;
}

// ---- Dialog -----------------------------------------------------------------------------------

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  side,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  /** Render as a right-hand drawer. */
  side?: boolean;
}) {
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      {/* No portal: content stays inside .admin-root so it inherits the theme tokens. */}
      <RDialog.Overlay className="fixed inset-0 z-50 bg-black/45" />
      <RDialog.Content
        className={cn(
          "fixed z-50 flex flex-col border border-(--a-border) bg-(--a-surface) text-(--a-text) shadow-xl focus:outline-none",
          side
            ? "inset-y-0 right-0 w-full max-w-xl"
            : "top-1/2 left-1/2 max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-lg",
        )}
      >
        <div className="flex items-start justify-between gap-3 border-b border-(--a-border) px-5 py-4">
          <div>
            <RDialog.Title className="text-[15px] font-semibold">{title}</RDialog.Title>
            {description ? (
              <RDialog.Description className="mt-1 text-[12.5px] text-(--a-text-2)">{description}</RDialog.Description>
            ) : (
              <RDialog.Description className="sr-only">{title}</RDialog.Description>
            )}
          </div>
          <RDialog.Close asChild>
            <Button variant="ghost" size="icon" aria-label="Close">
              <X />
            </Button>
          </RDialog.Close>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-(--a-border) px-5 py-3">{footer}</div>}
      </RDialog.Content>
    </RDialog.Root>
  );
}

/**
 * Confirmation for disruptive actions: the operator must type a confirmation word and give a
 * reason. The server re-checks both (and the permission) — this only prevents accidents.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmWord,
  confirmLabel,
  danger,
  extra,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description: ReactNode;
  confirmWord: string;
  confirmLabel: string;
  danger?: boolean;
  extra?: ReactNode;
  onConfirm: (input: { reason: string; confirm: string }) => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ready = reason.trim().length >= 3 && typed.trim().toUpperCase() === confirmWord.toUpperCase();
  const close = (o: boolean) => {
    if (!o) {
      setReason("");
      setTyped("");
      setErr(null);
    }
    onOpenChange(o);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={close}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="ghost" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button
            variant={danger ? "danger" : "primary"}
            disabled={!ready}
            loading={busy}
            data-testid="confirm-action"
            onClick={async () => {
              setBusy(true);
              setErr(null);
              try {
                await onConfirm({ reason: reason.trim(), confirm: typed.trim() });
                close(false);
              } catch (e) {
                setErr(e instanceof Error ? e.message : String(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {extra}
        <div>
          <Label htmlFor="confirm-reason">Reason (recorded in the audit log)</Label>
          <Textarea
            id="confirm-reason"
            data-testid="confirm-reason"
            value={reason}
            maxLength={300}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Why is this action needed?"
          />
        </div>
        <div>
          <Label htmlFor="confirm-word">
            Type <span className="font-mono font-semibold text-(--a-text)">{confirmWord}</span> to confirm
          </Label>
          <Input
            id="confirm-word"
            data-testid="confirm-word"
            autoComplete="off"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
        </div>
        {err && <Notice tone="critical">{err}</Notice>}
      </div>
    </Dialog>
  );
}
