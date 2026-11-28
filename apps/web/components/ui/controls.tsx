"use client";

import { Dialog as RDialog, Slider as RSlider, Switch as RSwitch, ToggleGroup } from "radix-ui";
import { X } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { playSound } from "@/lib/audio";
import { cn } from "@/lib/utils";

export function Panel({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn("paper-card rounded-2xl border border-walnut/10 p-4 sm:p-5", className)}
      {...props}
    />
  );
}

export function Input({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      className={cn(
        "h-11 w-full rounded-xl border border-walnut/25 bg-white/80 px-3 text-base text-ink shadow-inner outline-none placeholder:text-ink-soft/50 focus:border-emerald focus:ring-2 focus:ring-emerald/30",
        className,
      )}
      {...props}
    />
  );
}

export function Label({ className, ...props }: ComponentProps<"label">) {
  return <label className={cn("text-sm font-semibold text-ink-soft", className)} {...props} />;
}

export function Switch({
  checked,
  onCheckedChange,
  label,
  disabled,
  id,
}: {
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  label: ReactNode;
  disabled?: boolean;
  id: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-1.5">
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
      </label>
      <RSwitch.Root
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(v) => {
          playSound("click");
          onCheckedChange(v);
        }}
        className="relative h-7 w-12 shrink-0 rounded-full bg-walnut/25 transition-colors data-[state=checked]:bg-emerald disabled:opacity-50"
      >
        <RSwitch.Thumb className="block size-6 translate-x-0.5 rounded-full bg-paper shadow transition-transform data-[state=checked]:translate-x-[22px]" />
      </RSwitch.Root>
    </div>
  );
}

export function Slider({
  value,
  onValueChange,
  label,
  min = 0,
  max = 1,
  step = 0.05,
  disabled,
}: {
  value: number;
  onValueChange: (v: number) => void;
  label: string;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center gap-4 py-2">
      <span className="w-36 shrink-0 text-sm font-medium text-ink">{label}</span>
      <RSlider.Root
        className="relative flex h-6 w-full touch-none select-none items-center"
        value={[value]}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onValueChange={([v]) => onValueChange(v ?? 0)}
        aria-label={label}
      >
        <RSlider.Track className="relative h-2 grow overflow-hidden rounded-full bg-walnut/20">
          <RSlider.Range className="absolute h-full bg-emerald" />
        </RSlider.Track>
        <RSlider.Thumb
          aria-label={label}
          className="block size-5 rounded-full border-2 border-emerald bg-paper shadow focus:outline-none focus-visible:ring-2 focus-visible:ring-gold"
        />
      </RSlider.Root>
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  onValueChange,
  options,
  label,
  disabled,
  className,
}: {
  value: T;
  onValueChange: (v: T) => void;
  options: { value: T; label: ReactNode }[];
  label?: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <ToggleGroup.Root
      type="single"
      value={value}
      disabled={disabled}
      aria-label={label}
      onValueChange={(v) => {
        if (!v) return;
        playSound("click");
        onValueChange(v as T);
      }}
      className={cn("flex flex-wrap gap-1 rounded-xl bg-walnut/10 p-1", className)}
    >
      {options.map((o) => (
        <ToggleGroup.Item
          key={o.value}
          value={o.value}
          className="min-h-9 flex-1 rounded-lg px-3 text-sm font-semibold text-ink-soft transition-colors hover:text-ink data-[state=on]:bg-paper data-[state=on]:text-ink data-[state=on]:shadow disabled:opacity-50"
        >
          {o.label}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}

export function Dialog({
  open,
  onOpenChange,
  title,
  children,
  className,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <RDialog.Portal>
        <RDialog.Overlay className="fixed inset-0 z-50 bg-walnut-deep/60 backdrop-blur-sm" />
        <RDialog.Content
          className={cn(
            "paper-card fixed inset-x-0 bottom-0 z-50 max-h-[88dvh] overflow-y-auto rounded-t-3xl p-5 pb-[max(1.25rem,var(--safe-bottom))] sm:inset-auto sm:left-1/2 sm:top-1/2 sm:w-[min(32rem,92vw)] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-3xl",
            className,
          )}
        >
          <div className="mb-3 flex items-center justify-between gap-3">
            <RDialog.Title className="text-xl font-bold text-ink">{title}</RDialog.Title>
            <RDialog.Close
              className="rounded-full p-2 text-ink-soft hover:bg-black/5"
              aria-label="Close"
            >
              <X className="size-5" />
            </RDialog.Close>
          </div>
          <RDialog.Description className="sr-only">
            {typeof title === "string" ? title : "Dialog"}
          </RDialog.Description>
          {children}
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}
