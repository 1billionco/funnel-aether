"use client";

import { useActionState, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";

import {
  clearBillingFlag,
  restoreOrg,
  createInvite,
  resumeOrgEmail,
  saveAiControls,
  saveCreditPackPrices,
  saveEmailControls,
  saveExchangeRate,
  saveSignupSettings,
  type AdminState,
} from "./actions";

function Status({ state }: { state: AdminState }) {
  if (!state.message) return null;
  return (
    <p className={state.ok ? "text-sm text-approve-fg" : "text-sm text-danger-fg"}>
      {state.message}
    </p>
  );
}

export function SignupSettingsForm({ mode, maxOrgs }: { mode: string; maxOrgs: number }) {
  const [state, action, pending] = useActionState<AdminState, FormData>(saveSignupSettings, {});
  return (
    <form action={action} className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="signupMode">Sign-up mode</Label>
          <Select
            id="signupMode"
            name="signupMode"
            defaultValue={mode}
            options={[
              { value: "invite", label: "Invite only" },
              { value: "open", label: "Open" },
              { value: "closed", label: "Closed" },
            ]}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="maxOrgs">Maximum businesses</Label>
          <Input id="maxOrgs" name="maxOrgs" type="number" min={0} defaultValue={maxOrgs} />
        </div>
      </div>
      <Status state={state} />
      <Button type="submit" variant="outline" loading={pending} className="self-start">
        Save
      </Button>
    </form>
  );
}

export function CreateInviteForm() {
  const [state, action, pending] = useActionState<AdminState, FormData>(createInvite, {});
  return (
    <form action={action} className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="code">Code (blank = random)</Label>
          <Input id="code" name="code" autoCapitalize="characters" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="maxUses">Uses</Label>
          <Input id="maxUses" name="maxUses" type="number" min={1} defaultValue={1} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="market">Country</Label>
          <Select
            id="market"
            name="market"
            defaultValue="ANY"
            options={[
              { value: "ANY", label: "Any" },
              { value: "UK", label: "UK" },
              { value: "NG", label: "Nigeria" },
            ]}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="expiresInDays">Expires in days (0 = never)</Label>
          <Input id="expiresInDays" name="expiresInDays" type="number" min={0} defaultValue={30} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="grantsPlan">Free plan for testers</Label>
          <Select
            id="grantsPlan"
            name="grantsPlan"
            defaultValue="none"
            options={[
              { value: "none", label: "None (Free plan)" },
              { value: "growth", label: "Growth, free" },
              { value: "advanced", label: "Advanced, free" },
            ]}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="grantUntil">Free plan ends on</Label>
          <Input id="grantUntil" name="grantUntil" type="date" />
        </div>
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor="note">Note</Label>
          <Input id="note" name="note" placeholder="Who is it for?" />
        </div>
      </div>
      <p className="text-xs text-muted">
        With a free plan, everyone who joins with this code gets it at no charge until the end date,
        then moves to Free automatically (keeping their data). Nobody is asked to pay.
      </p>
      <Status state={state} />
      <Button type="submit" loading={pending} className="self-start">
        Create invite
      </Button>
    </form>
  );
}

export function AiControlsForm({ killSwitch, budget }: { killSwitch: boolean; budget: number }) {
  const [state, action, pending] = useActionState<AdminState, FormData>(saveAiControls, {});
  return (
    <form action={action} className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="killSwitch">AI generation</Label>
          <Select
            id="killSwitch"
            name="killSwitch"
            defaultValue={killSwitch ? "on" : "off"}
            options={[
              { value: "off", label: "Running" },
              { value: "on", label: "Paused (kill switch on)" },
            ]}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="budget">Daily AI budget (USD)</Label>
          <Input id="budget" name="budget" type="number" min={0} step="0.5" defaultValue={budget} />
        </div>
      </div>
      <Status state={state} />
      <Button type="submit" variant="outline" loading={pending} className="self-start">
        Save
      </Button>
    </form>
  );
}

export function EmailControlsForm({
  paused,
  dailyCap,
  monthlyCap,
}: {
  paused: boolean;
  dailyCap: number;
  monthlyCap: number;
}) {
  const [state, action, pending] = useActionState<AdminState, FormData>(saveEmailControls, {});
  return (
    <form action={action} className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="email-paused">Email sending</Label>
          <Select
            id="email-paused"
            name="paused"
            defaultValue={paused ? "on" : "off"}
            options={[
              { value: "off", label: "Running" },
              { value: "on", label: "Paused for everyone" },
            ]}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="dailyCap">Daily cap (all businesses)</Label>
          <Input id="dailyCap" name="dailyCap" type="number" min={0} defaultValue={dailyCap} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="monthlyCap">Monthly cap</Label>
          <Input
            id="monthlyCap"
            name="monthlyCap"
            type="number"
            min={0}
            defaultValue={monthlyCap}
          />
        </div>
      </div>
      <Status state={state} />
      <Button type="submit" variant="outline" loading={pending} className="self-start">
        Save
      </Button>
    </form>
  );
}

export function ResumeEmailButton({ orgId }: { orgId: string }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <span className="flex items-center gap-2">
      <Button
        size="sm"
        variant="outline"
        loading={pending}
        onClick={() => start(async () => setMsg((await resumeOrgEmail(orgId)).message ?? null))}
      >
        Resume sending
      </Button>
      {msg ? <span className="text-sm text-muted">{msg}</span> : null}
    </span>
  );
}

export function ExchangeRateForm({ rate }: { rate: number | null }) {
  const [state, action, pending] = useActionState<AdminState, FormData>(saveExchangeRate, {});
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="gbpPerUsd">£ per $1 (for cost tiles)</Label>
        <Input
          id="gbpPerUsd"
          name="gbpPerUsd"
          inputMode="decimal"
          defaultValue={rate ?? ""}
          placeholder="e.g. today's rate"
          className="w-40"
        />
      </div>
      <Button type="submit" variant="outline" loading={pending}>
        Save rate
      </Button>
      <Status state={state} />
    </form>
  );
}

export function CreditPackPricesForm({
  packs,
}: {
  packs: { id: string; credits: number; price: number | null }[];
}) {
  const [state, action, pending] = useActionState<AdminState, FormData>(saveCreditPackPrices, {});
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      {packs.map((p) => (
        <div key={p.id} className="flex flex-col gap-1.5">
          <Label htmlFor={`pack-${p.id}`}>{p.credits} credits (₦)</Label>
          <Input
            id={`pack-${p.id}`}
            name={p.id}
            inputMode="numeric"
            defaultValue={p.price ?? ""}
            placeholder="Not on sale"
            className="w-40"
          />
        </div>
      ))}
      <Button type="submit" variant="outline" loading={pending}>
        Save pack prices
      </Button>
      <Status state={state} />
    </form>
  );
}

export function ClearFlagButton({ orgId }: { orgId: string }) {
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      variant="outline"
      loading={pending}
      onClick={() => start(async () => void (await clearBillingFlag(orgId)))}
    >
      Mark reviewed
    </Button>
  );
}

export function RestoreOrgButton({ orgId }: { orgId: string }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <span className="flex items-center gap-2">
      <Button
        size="sm"
        variant="outline"
        loading={pending}
        onClick={() => start(async () => setMsg((await restoreOrg(orgId)).message ?? null))}
      >
        Restore
      </Button>
      {msg ? <span className="text-sm text-muted">{msg}</span> : null}
    </span>
  );
}
