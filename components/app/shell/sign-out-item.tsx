"use client";

import { useTransition } from "react";
import { LogOut } from "lucide-react";

import { signOut } from "@/app/(auth)/actions";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";

/**
 * Calls the sign-out action directly. A <form> inside the menu doesn't work:
 * choosing an item closes the menu, which unmounts the form before it submits.
 */
export function SignOutItem() {
  const [pending, start] = useTransition();
  return (
    <DropdownMenuItem
      disabled={pending}
      onSelect={(e) => {
        e.preventDefault();
        start(() => signOut());
      }}
    >
      <LogOut className="size-4" /> {pending ? "Signing out…" : "Sign out"}
    </DropdownMenuItem>
  );
}
