"use client";

import { useTransition } from "react";
import { Trash2 } from "lucide-react";

import { deleteForm } from "@/app/(app)/[org]/_actions/leads";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/primitives";

export function DeleteFormButton({ slug, id }: { slug: string; id: string }) {
  const [pending, start] = useTransition();
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" className="self-start text-danger-fg">
          <Trash2 /> Delete form
        </Button>
      </DialogTrigger>
      <DialogContent
        title="Delete this form?"
        description="The link and QR code stop working. Leads who came through it are kept."
      >
        <div className="flex flex-wrap gap-2">
          <Button
            variant="danger"
            disabled={pending}
            onClick={() => start(() => void deleteForm(slug, id))}
          >
            {pending ? "Deleting…" : "Delete form"}
          </Button>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
