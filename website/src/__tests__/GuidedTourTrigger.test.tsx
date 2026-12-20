import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GUIDED_TOUR_SEEN_STORAGE_KEY, GuidedTourTrigger, HOME_GUIDED_TOUR } from "@/components/guided-tour";

function TestHarness({
    enabled = true,
    autoStartOnFirstVisit = false,
    autoStartDelayMs = 10,
    initialTab = "upload",
}: {
    enabled?: boolean;
    autoStartOnFirstVisit?: boolean;
    autoStartDelayMs?: number;
    initialTab?: "upload" | "record";
}) {
    const [activeTab, setActiveTab] = useState<"upload" | "record">(initialTab);

    return (
        <main>
            <header>
                <GuidedTourTrigger
                    tour={HOME_GUIDED_TOUR}
                    enabled={enabled}
                    activeTab={activeTab}
                    onSwitchTab={(tab) => setActiveTab(tab as "upload" | "record")}
                    autoStartOnFirstVisit={autoStartOnFirstVisit}
                    autoStartDelayMs={autoStartDelayMs}
                />
            </header>
            <div data-guided-tour="home-intro">Hero intro</div>
            <div data-guided-tour="home-tabs">
                <button type="button" onClick={() => setActiveTab("upload")}>
                    Upload File
                </button>
                <button type="button" onClick={() => setActiveTab("record")}>
                    Record Audio
                </button>
            </div>
            {activeTab === "upload" ? (
                <>
                    <div data-guided-tour="home-upload-zone">Upload Zone</div>
                    <div data-guided-tour="home-samples">Sample Picker</div>
                </>
            ) : (
                <div data-guided-tour="home-record-panel">Record Panel</div>
            )}
            <button type="button" data-guided-tour="home-analyze-button">
                Analyze Sound
            </button>
            <span data-testid="current-tab">{activeTab}</span>
        </main>
    );
}

describe("GuidedTourTrigger with real driver.js DOM integration", () => {
    beforeEach(() => {
        window.localStorage.clear();
        window.scrollTo = vi.fn();
        Element.prototype.scrollIntoView = vi.fn();
    });

    afterEach(() => {
        document.querySelectorAll(".driver-popover, .driver-overlay").forEach((el) => el.remove());
        document.body.classList.remove("driver-active", "driver-fade", "driver-simple");
        vi.restoreAllMocks();
    });

    it("renders aria-disabled (never native disabled) when disabled and explains why in tooltip", async () => {
        const { rerender } = render(<TestHarness enabled={false} />);

        const trigger = screen.getByRole("button", { name: /Finish the current action/i });
        expect(trigger).not.toBeDisabled();
        expect(trigger).toHaveAttribute("aria-disabled", "true");

        fireEvent.click(trigger);
        expect(document.querySelector(".driver-popover")).toBeNull();

        rerender(<TestHarness enabled={true} />);
        await waitFor(() => {
            expect(trigger).toHaveAttribute("aria-disabled", "false");
        });
    });

    it("drives all 6 steps across Upload and Record tabs, restores initial tab, and cleans up DOM on Done", async () => {
        render(<TestHarness initialTab="upload" />);

        const trigger = await screen.findByRole("button", { name: "Start Interactive Guide" });
        await waitFor(() => {
            expect(trigger).toHaveAttribute("aria-disabled", "false");
        });

        fireEvent.click(trigger);

        await waitFor(() => {
            expect(document.querySelector(".driver-popover")).not.toBeNull();
        });
        expect(document.querySelector(".driver-popover-progress-text")?.textContent).toBe("1 of 6");

        // Advance through Steps 1 -> 2 -> 3 -> 4 -> 5 (switches to Record tab) -> 6 -> Done
        for (let step = 2; step <= 6; step++) {
            const nextBtn = document.querySelector<HTMLButtonElement>(".driver-popover-next-btn")!;
            fireEvent.click(nextBtn);
            await waitFor(() => {
                expect(document.querySelector(".driver-popover-progress-text")?.textContent).toBe(`${step} of 6`);
            });
            if (step === 5) {
                expect(screen.getByTestId("current-tab").textContent).toBe("record");
            }
        }

        // Click Done on Step 6
        fireEvent.click(document.querySelector<HTMLButtonElement>(".driver-popover-next-btn")!);

        await waitFor(() => {
            expect(document.querySelector(".driver-popover")).toBeNull();
            expect(document.querySelector(".driver-overlay")).toBeNull();
        });
        expect(document.body.classList.contains("driver-active")).toBe(false);
        expect(screen.getByTestId("current-tab").textContent).toBe("upload");
        await waitFor(() => {
            expect(document.activeElement).toBe(trigger);
        });
    });

    for (const dismissAction of ["skip", "close", "escape", "unmount"] as const) {
        it(`cleans up real driver.js overlay and restores focus on ${dismissAction}`, async () => {
            const view = render(<TestHarness initialTab="record" />);

            const trigger = await screen.findByRole("button", { name: "Start Interactive Guide" });
            await waitFor(() => {
                expect(trigger).toHaveAttribute("aria-disabled", "false");
            });

            fireEvent.click(trigger);
            await waitFor(() => {
                expect(document.querySelector(".driver-popover")).not.toBeNull();
            });

            if (dismissAction === "skip") {
                fireEvent.click(document.querySelector<HTMLButtonElement>(".driver-popover-skip-btn")!);
            } else if (dismissAction === "close") {
                fireEvent.click(document.querySelector<HTMLButtonElement>(".driver-popover-close-btn")!);
            } else if (dismissAction === "escape") {
                window.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape", bubbles: true }));
            } else {
                view.unmount();
            }

            await waitFor(() => {
                expect(document.querySelector(".driver-popover")).toBeNull();
                expect(document.querySelector(".driver-overlay")).toBeNull();
            });
            expect(document.body.classList.contains("driver-active")).toBe(false);

            if (dismissAction !== "unmount") {
                expect(screen.getByTestId("current-tab").textContent).toBe("record");
                await waitFor(() => {
                    expect(document.activeElement).toBe(trigger);
                });
            }
        });
    }

    it("auto-launches once on first visit, persists seen flag, and does not auto-launch again", async () => {
        const firstRender = render(<TestHarness autoStartOnFirstVisit autoStartDelayMs={15} />);

        await waitFor(() => {
            expect(document.querySelector(".driver-popover")).not.toBeNull();
        });
        expect(window.localStorage.getItem(GUIDED_TOUR_SEEN_STORAGE_KEY)).toBe("1");

        // Close and unmount
        fireEvent.click(document.querySelector<HTMLButtonElement>(".driver-popover-skip-btn")!);
        await waitFor(() => {
            expect(document.querySelector(".driver-popover")).toBeNull();
        });
        firstRender.unmount();

        // Second mount should NOT auto-launch
        render(<TestHarness autoStartOnFirstVisit autoStartDelayMs={15} />);
        await new Promise((resolve) => setTimeout(resolve, 60));
        expect(document.querySelector(".driver-popover")).toBeNull();
    });
});
