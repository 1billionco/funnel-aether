// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  show: vi.fn(),
  schedule: vi.fn(),
  cancel: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ show: mocks.show }) }));
vi.mock("@/app/(app)/[org]/_actions/mock-publishing", () => ({
  approveAndScheduleMock: mocks.schedule,
  cancelMockDelivery: mocks.cancel,
}));
import { MockPublishForm, MockPublishingCalendar } from "@/components/review/mock-publishing";
import type { DraftDetailData } from "@/components/review/draft-detail";

const draft: DraftDetailData = {
  id: "a0000000-0000-4000-8000-000000000003",
  type: "social_post",
  channel: "linkedin",
  title: "Approved post",
  body: "Exact body #existing",
  status: "approved",
  metadata: { hashtags: ["#existing", "#new"] },
  brand_match_score: 100,
  brand_match_reasons: [],
  flags: [],
  model_used: null,
  tier: null,
  credits_used: 0,
  is_mock: true,
  error: null,
  rejected_reason: null,
  scheduled_for: null,
  created_at: "2026-12-25T10:00:00Z",
  updated_at: "2026-12-25T10:00:00Z",
  versions: [],
};
describe("mock publishing UI", () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    mocks.schedule.mockResolvedValue({ ok: true, message: "Mock scheduled" });
    mocks.cancel.mockResolvedValue({ ok: true, message: "Cancelled" });
  });
  it("never shows a scheduling action for pending or unsupported drafts", () => {
    const { rerender } = render(
      <MockPublishForm slug="business" draft={{ ...draft, status: "pending" }} />,
    );
    expect(
      screen.queryByRole("form", { name: "Mock publishing confirmation" }),
    ).not.toBeInTheDocument();
    rerender(<MockPublishForm slug="business" draft={{ ...draft, channel: "instagram" }} />);
    expect(
      screen.queryByRole("form", { name: "Mock publishing confirmation" }),
    ).not.toBeInTheDocument();
  });
  it("requires explicit confirmation of exact preview and UTC time, resets on time change", async () => {
    render(<MockPublishForm slug="business" draft={draft} />);
    expect(screen.getByText("Mock LinkedIn account")).toBeInTheDocument();
    expect(screen.getByLabelText("Exact text for simulated delivery").textContent).toBe(
      "Exact body #existing\n\n#new",
    );
    const button = screen.getByRole("button", { name: "Approve & schedule mock delivery" });
    const when = screen.getByLabelText("Schedule time (UTC)");
    const confirmation = screen.getByRole("checkbox");
    expect(button).toBeDisabled();
    fireEvent.change(when, { target: { value: "2027-01-01T10:30" } });
    expect(button).toBeDisabled();
    fireEvent.click(confirmation);
    expect(button).toBeEnabled();
    fireEvent.change(when, { target: { value: "2027-01-01T11:30" } });
    expect(confirmation).not.toBeChecked();
    expect(button).toBeDisabled();
    fireEvent.click(confirmation);
    fireEvent.click(button);
    await waitFor(() =>
      expect(mocks.schedule).toHaveBeenCalledWith("business", {
        draftId: draft.id,
        channel: draft.channel,
        title: draft.title,
        body: draft.body,
        metadata: draft.metadata,
        expectedUpdatedAt: draft.updated_at,
        confirmed: true,
        scheduledFor: "2027-01-01T11:30:00.000Z",
      }),
    );
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
  });
  it("distinguishes simulated receipt from actual posts and only permits queued cancellation", async () => {
    render(
      <MockPublishingCalendar
        slug="business"
        error={false}
        jobs={[
          {
            id: "job-a",
            draft_id: draft.id,
            draft_label: "First draft",
            channel: "linkedin",
            scheduled_for: "2027-01-01T10:00:00Z",
            status: "queued",
            receipt: null,
            delivered_at: null,
            blocked_reason: null,
          },
          {
            id: "job-b",
            draft_id: draft.id,
            draft_label: "Second draft",
            channel: "linkedin",
            scheduled_for: "2027-01-01T10:00:00Z",
            status: "delivered_mock",
            receipt: "mock:job-b",
            delivered_at: "2027-01-01T10:00:03Z",
            blocked_reason: null,
          },
        ]}
      />,
    );
    expect(screen.getByText("First draft")).toBeInTheDocument();
    expect(screen.getByText("Second draft")).toBeInTheDocument();
    expect(screen.getByText("Simulated delivery")).toBeInTheDocument();
    expect(screen.getByText(/Simulation receipt: mock:job-b/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Cancel mock delivery" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Cancel mock delivery" }));
    await waitFor(() => expect(mocks.cancel).toHaveBeenCalledWith("business", "job-a"));
  });
});
