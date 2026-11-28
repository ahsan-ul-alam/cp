"use client";

import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type { ComponentProps } from "react";
import { playSound } from "@/lib/audio";
import { cn } from "@/lib/utils";

export const buttonVariants = cva(
  "inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-xl font-semibold transition-[transform,background-color,box-shadow,opacity] duration-150 active:translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold focus-visible:ring-offset-2 focus-visible:ring-offset-cream disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-[1.15em] [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary:
          "bg-emerald text-paper shadow-[0_4px_0_var(--emerald-dark),0_10px_20px_-10px_rgb(0_0_0/0.5)] hover:bg-[#348a65] active:shadow-[0_2px_0_var(--emerald-dark)]",
        gold: "bg-gold text-walnut-deep shadow-[0_4px_0_#a8761a,0_10px_20px_-10px_rgb(0_0_0/0.5)] hover:bg-[#e8b13a] active:shadow-[0_2px_0_#a8761a]",
        paper:
          "paper-card text-ink border border-walnut/15 hover:border-walnut/35 shadow-[0_3px_0_rgb(107_66_38/0.25)]",
        ghost: "text-current hover:bg-black/5",
        stage: "bg-white/10 text-paper border border-white/15 hover:bg-white/15 backdrop-blur",
        danger: "bg-danger text-paper shadow-[0_4px_0_#7d2c20] hover:bg-[#c24a37]",
      },
      size: {
        sm: "h-9 px-3 text-sm",
        md: "h-11 px-5 text-base",
        lg: "h-14 px-7 text-lg",
        icon: "size-11",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

type ButtonProps = ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & { asChild?: boolean; silent?: boolean };

export function Button({
  className,
  variant,
  size,
  asChild,
  silent,
  onClick,
  ...props
}: ButtonProps) {
  const Comp = asChild ? Slot.Root : "button";
  return (
    <Comp
      className={cn(buttonVariants({ variant, size }), className)}
      onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
        if (!silent) playSound("click");
        onClick?.(e);
      }}
      {...props}
    />
  );
}
