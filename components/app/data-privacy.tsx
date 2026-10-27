"use client";

import { useActionState, useState } from "react";
import { Download, Trash2 } from "lucide-react";

import { deleteOrganization } from "@/app/(app)/[org]/_actions/settings";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Settings → Data & privacy: export everything, or delete the business (owner only). */
export function DataPrivacy({ slug, orgName }: { slug: string; orgName: string }) {
  const [state, action, pending] = useActionState(deleteOrganization.bind(null, slug), {});
  const [typed, setTyped] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  async function download() {
    setExporting(true);
    setExportError(null);
    try {
      const res = await fetch(`/api/org/export?org=${encodeURIComponent(slug)}`);
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        setExportError(j.error ?? "The download didn't work. Please try again.");
        return;
      }
      const name =
        /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ??
        "funnel-aether-export.zip";
      const url = URL.createObjectURL(await res.blob());
      const a = Object.assign(document.createElement("a"), { href: url, download: name });
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setExportError("We couldn't reach the server. Check your connection and try again.");
    } finally {
      setExporting(false);
    }
  }
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <p className="text-sm text-muted">
          Download everything we hold for this business: your brand, drafts, leads with their
          consent records, campaigns, billing records and activity, as a zip (JSON plus a leads
          CSV).
        </p>
        <Button variant="outline" className="self-start" loading={exporting} onClick={download}>
          <Download /> Download all data
        </Button>
        {exportError ? (
          <p role="alert" className="text-sm text-danger-fg">
            {exportError}
          </p>
        ) : null}
      </div>
      <div className="flex flex-col gap-2 border-t border-line pt-5">
        <p className="text-sm text-muted">
          Deleting the business removes it for everyone on the team straight away. Its forms stop
          working and no more emails are sent. Everything is permanently erased after 30 days; until
          then we can restore it if you change your mind.
        </p>
        <Dialog>
          <DialogTrigger asChild>
            <Button variant="outline" className="self-start text-danger-fg">
              <Trash2 /> Delete this business
            </Button>
          </DialogTrigger>
          <DialogContent
            title="Delete this business?"
            description="It disappears for everyone now and is erased after 30 days. Download your data first if you need it."
          >
            <form action={action} className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="confirm-delete">
                  Type <strong>{orgName}</strong> to confirm
                </Label>
                <Input
                  id="confirm-delete"
                  name="confirm"
                  autoComplete="off"
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                />
              </div>
              {state.message ? (
                <p role="alert" className="text-sm text-danger-fg">
                  {state.message}
                </p>
              ) : null}
              <Button
                type="submit"
                variant="danger"
                loading={pending}
                disabled={typed.trim().toLowerCase() !== orgName.trim().toLowerCase()}
              >
                Delete business
              </Button>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}
