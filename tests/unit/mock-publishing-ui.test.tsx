// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { renderToString } from "react-dom/server";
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
vi.mock("@/app/(app)/[org]/_actions/mock-media", () => ({
  changeMockMedia: vi.fn(),
  approveReviewedMockMedia: vi.fn(),
}));
import { MockMediaEditor } from "@/components/review/mock-media";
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
  it("keeps server-rendered scheduling controls disabled until hydration", () => {
    const html = renderToString(<MockPublishForm slug="business" draft={draft} />);
    const doc = new DOMParser().parseFromString(html, "text/html");
    expect(doc.querySelector('input[type="datetime-local"]')?.hasAttribute("disabled")).toBe(true);
    expect(doc.querySelector('input[type="checkbox"]')?.hasAttribute("disabled")).toBe(true);
    expect(doc.querySelector('button[type="submit"]')?.hasAttribute("disabled")).toBe(true);
  });
  it("requires fresh confirmation when the exact draft changes", () => {
    const { rerender } = render(<MockPublishForm slug="business" draft={draft} />);
    const button = screen.getByRole("button", { name: "Approve & schedule mock delivery" });
    fireEvent.change(screen.getByLabelText("Schedule time (UTC)"), {
      target: { value: "2027-01-01T11:30" },
    });
    fireEvent.click(screen.getByRole("checkbox"));
    expect(button).toBeEnabled();
    rerender(
      <MockPublishForm
        slug="business"
        draft={{ ...draft, body: "Updated post", updated_at: "2026-12-25T10:01:00Z" }}
      />,
    );
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    expect(button).toBeDisabled();
    expect(mocks.schedule).not.toHaveBeenCalled();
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
  it("requires the exact attached image to load before allowing confirmation", () => {
    const media = {
      id: draft.id,
      digest: "a".repeat(64),
      alt: "Fictional Hartley deadline reminder",
      width: 12,
      height: 8,
    };
    render(
      <MockPublishForm
        slug="business"
        draft={{ ...draft, metadata: { ...draft.metadata, mock_media: media } }}
      />,
    );
    const button = screen.getByRole("button", { name: "Approve & schedule mock delivery" });
    fireEvent.change(screen.getByLabelText("Schedule time (UTC)"), {
      target: { value: "2027-01-01T11:30" },
    });
    expect(screen.getByRole("checkbox")).toBeDisabled();
    expect(button).toBeDisabled();
    const image = screen.getByAltText(media.alt);
    expect(image).toHaveAttribute(
      "src",
      `/api/mock-media/business/${draft.id}/${media.id}/${media.digest}`,
    );
    fireEvent.load(image);
    expect(button).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(button).toBeEnabled();
    fireEvent.error(image);
    expect(button).toBeDisabled();
  });
  it("detects a decoded image that finished loading before hydration without weakening broken-image blocking", () => {
    const complete = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    const width = vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(12);
    const height = vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(8);
    const media = {
      id: draft.id,
      digest: "b".repeat(64),
      alt: "Already decoded demo image",
      width: 12,
      height: 8,
    };
    try {
      const { unmount } = render(
        <MockPublishForm
          slug="business"
          draft={{ ...draft, metadata: { ...draft.metadata, mock_media: media } }}
        />,
      );
      expect(screen.getByRole("checkbox")).toBeEnabled();
      expect(
        screen.getByRole("button", { name: "Approve & schedule mock delivery" }),
      ).toBeDisabled();
      unmount();
      width.mockReturnValue(0);
      height.mockReturnValue(0);
      render(
        <MockPublishForm
          slug="business"
          draft={{ ...draft, metadata: { ...draft.metadata, mock_media: media } }}
        />,
      );
      expect(screen.getByRole("checkbox")).toBeDisabled();
    } finally {
      complete.mockRestore();
      width.mockRestore();
      height.mockRestore();
    }
  });
  it("shows the exact media approval copy and blocks approval while text is unsaved", () => {
    const media = {
      id: draft.id,
      digest: "a".repeat(64),
      alt: "Demo visual",
      width: 12,
      height: 8,
    };
    const pending = {
      ...draft,
      status: "pending",
      metadata: { ...draft.metadata, mock_media: media },
    };
    const { rerender } = render(
      <MockMediaEditor
        slug="business"
        draft={pending}
        canEdit={true}
        canDecide={true}
        unsaved={true}
      />,
    );
    fireEvent.load(screen.getByAltText(media.alt));
    expect(screen.getByLabelText("Exact draft text for media approval")).toHaveTextContent(
      "Exact body #existing #new",
    );
    expect(screen.getByRole("button", { name: "Approve reviewed image & draft" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Save or discard");
    rerender(
      <MockMediaEditor
        slug="business"
        draft={pending}
        canEdit={true}
        canDecide={true}
        unsaved={false}
      />,
    );
    const confirmation = screen.getByLabelText("I reviewed this exact draft, image and alt text.");
    fireEvent.click(confirmation);
    expect(screen.getByRole("button", { name: "Approve reviewed image & draft" })).toBeEnabled();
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
