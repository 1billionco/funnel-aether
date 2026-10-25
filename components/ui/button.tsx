"use client";

import * as React from "react";
import { useFormStatus } from "react-dom";
import { Slot } from "radix-ui";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-input font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 aria-busy:opacity-80 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary: "bg-primary text-on-primary hover:bg-primary-hover",
        approve: "bg-approve text-white hover:brightness-95",
        danger: "bg-danger text-white hover:brightness-95",
        outline: "border border-line bg-surface text-ink hover:bg-paper",
        ghost: "text-ink hover:bg-ink/5",
        subtle: "bg-primary-tint text-primary-fg hover:brightness-[0.98]",
        link: "h-auto px-0 text-primary-fg underline-offset-4 hover:underline",
      },
      size: {
        // 44px minimum touch target on the default and large sizes (§7.2).
        sm: "h-9 px-3 text-sm",
        md: "h-11 px-4 text-sm",
        lg: "h-12 px-6 text-base",
        icon: "size-11",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

type ButtonProps = React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
    /** Shows a spinner and blocks repeat clicks. Submit buttons get this automatically while their form is sending. */
    loading?: boolean;
  };

function Button({
  className,
  variant,
  size,
  asChild = false,
  loading,
  children,
  ...props
}: ButtonProps) {
  const form = useFormStatus();
  const busy = loading ?? (props.type === "submit" && form.pending);
  if (asChild) {
    return (
      <Slot.Root
        data-slot="button"
        className={cn(buttonVariants({ variant, size }), className)}
        {...props}
      >
        {children}
      </Slot.Root>
    );
  }
  return (
    <button
      data-slot="button"
      className={cn(
        buttonVariants({ variant, size }),
        // While busy, the spinner replaces the button's own icon.
        busy && "[&>svg:not(:first-child)]:hidden",
        className,
      )}
      {...props}
      disabled={props.disabled || busy}
      aria-busy={busy || undefined}
    >
      {busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : null}
      {children}
    </button>
  );
}

export { Button, buttonVariants };
