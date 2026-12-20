import type { Config, Driver, PopoverDOM } from "driver.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    addSkipButton,
    checkTourAvailability,
    createGuidedTourController,
    defineTour,
    focusPopover,
    formatTourCopy,
    getTourCopy,
    GUIDED_TOUR_SEEN_STORAGE_KEY,
    hasSeenGuidedTour,
    HOME_GUIDED_TOUR,
    isTourTargetUsable,
    markGuidedTourSeen,
    NO_GUIDED_TOUR,
    resetGuidedTourSeen,
    resolveTourSteps,
    restoreFocus,
    tourTarget,
} from "@/components/guided-tour";

function fakeDriver(onCreate: (options: Config) => void = () => {}) {
    let options: Config | undefined;
    let activeIndex = 0;
    const calls: string[] = [];

    const driverInstance = {
        drive: (index = 0) => {
            activeIndex = index;
            calls.push(`drive:${index}`);
        },
        destroy: () => {
            calls.push("destroy");
            options?.onDestroyed?.(undefined, {} as never, {
                config: options,
                state: {},
                driver: driverInstance,
                index: activeIndex,
            });
        },
        moveTo: (index: number) => {
            activeIndex = index;
            calls.push(`moveTo:${index}`);
        },
        getActiveIndex: () => activeIndex,
        getActiveElement: () => {
            const step = options?.steps?.[activeIndex];
            if (!step) return undefined;
            if (typeof step.element === "function") return step.element();
            if (typeof step.element === "string") return document.querySelector(step.element) ?? undefined;
            return step.element;
        },
    } as unknown as Driver;

    return {
        calls,
        driverInstance,
        options: () => options,
        factory: (driverOptions: Config) => {
            options = driverOptions;
            onCreate(driverOptions);
            return driverInstance;
        },
    };
}

function mountMain(html: string): void {
    document.body.innerHTML = `<main>${html}</main>`;
}

describe("Guided tour definitions and copy", () => {
    it("derives kebab-case targets and copy keys from scope and step ids", () => {
        expect(tourTarget("home", "uploadZone")).toBe("home-upload-zone");

        const tour = defineTour("sampleScope", [
            "firstStep",
            { id: "secondStep", tab: "upload", side: "bottom", align: "center" },
            { id: "thirdStep", target: "shared-target", copy: "ui.pageGuide" },
        ]);

        expect(tour.id).toBe("sample-scope");
        expect(tour.labelKey).toBe("sampleScope.label");
        expect(tour.steps.map((s) => s.target)).toEqual([
            '[data-guided-tour="sample-scope-first-step"]',
            '[data-guided-tour="sample-scope-second-step"]',
            '[data-guided-tour="shared-target"]',
        ]);
        expect(tour.steps[1].tab).toBe("upload");
        expect(tour.steps[2].titleKey).toBe("ui.pageGuide.title");
    });

    it("has complete non-empty English copy for every step in HOME_GUIDED_TOUR", () => {
        expect(HOME_GUIDED_TOUR.steps).toHaveLength(6);
        expect(getTourCopy(HOME_GUIDED_TOUR.labelKey)).not.toBe(HOME_GUIDED_TOUR.labelKey);
        expect(NO_GUIDED_TOUR.steps).toHaveLength(0);

        for (const step of HOME_GUIDED_TOUR.steps) {
            const title = getTourCopy(step.titleKey);
            const description = getTourCopy(step.descriptionKey);
            expect(title).not.toBe(step.titleKey);
            expect(title.trim().length).toBeGreaterThan(0);
            expect(description).not.toBe(step.descriptionKey);
            expect(description.trim().length).toBeGreaterThan(0);
        }

        expect(formatTourCopy("ui.progress", { current: 2, total: 6 })).toBe("2 of 6");
    });
});

describe("Target selection and availability", () => {
    beforeEach(() => {
        mountMain("");
    });

    afterEach(() => {
        document.body.innerHTML = "";
    });

    it("skips hidden, inert, aria-hidden, aria-busy, skeleton, empty, and detached targets", () => {
        mountMain(`
            <div data-guided-tour="home-intro" hidden>Intro</div>
            <div aria-hidden="true"><div data-guided-tour="home-tabs">Tabs</div></div>
            <div aria-busy="true"><div data-guided-tour="home-upload-zone">Upload</div></div>
            <div inert><div data-guided-tour="home-samples">Samples</div></div>
            <div data-guided-tour="home-record-panel"><span data-slot="skeleton"></span></div>
            <div data-guided-tour="home-analyze-button"></div>
        `);

        expect(checkTourAvailability(HOME_GUIDED_TOUR, true)).toBe(false);
        expect(isTourTargetUsable(document.createElement("div"))).toBe(false);
        expect(isTourTargetUsable(null)).toBe(false);
    });

    it("includes cross-tab steps when tab switching is supported and respects isStepEligible", () => {
        mountMain(`
            <div data-guided-tour="home-intro">Intro</div>
            <div data-guided-tour="home-tabs">Tabs</div>
            <div data-guided-tour="home-upload-zone">Upload</div>
            <div data-guided-tour="home-samples">Samples</div>
            <button data-guided-tour="home-analyze-button">Analyze</button>
        `);

        const withRecord = resolveTourSteps(HOME_GUIDED_TOUR, {
            activeTab: "upload",
            canSwitchTab: true,
            isStepEligible: () => true,
        });
        expect(withRecord.map((r) => r.step.id)).toEqual(["intro", "tabs", "uploadZone", "samples", "recordPanel", "analyzeButton"]);

        const withoutRecord = resolveTourSteps(HOME_GUIDED_TOUR, {
            activeTab: "upload",
            canSwitchTab: true,
            isStepEligible: (step) => step.tab !== "record",
        });
        expect(withoutRecord.map((r) => r.step.id)).toEqual(["intro", "tabs", "uploadZone", "samples", "analyzeButton"]);
    });

    it("binds a step to the first usable match", () => {
        mountMain(`
            <div data-guided-tour="home-intro" hidden>Hidden copy</div>
            <div data-guided-tour="home-intro" id="visible-intro">Visible copy</div>
        `);

        const resolved = resolveTourSteps(HOME_GUIDED_TOUR);
        expect(resolved[0]?.element?.id).toBe("visible-intro");
    });
});

describe("Tour controller lifecycle & cross-tab switching", () => {
    const originalRAF = globalThis.requestAnimationFrame;

    beforeEach(() => {
        mountMain("");
        globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
            cb(0);
            return 0;
        }) as typeof requestAnimationFrame;
    });

    afterEach(() => {
        document.body.innerHTML = "";
        globalThis.requestAnimationFrame = originalRAF;
    });

    it("does not start when unavailable or disabled", () => {
        const fake = fakeDriver();
        const controller = createGuidedTourController({
            getTour: () => HOME_GUIDED_TOUR,
            isEnabled: () => true,
            driverFactory: fake.factory,
        });

        expect(controller.startTour()).toBeNull();
        expect(fake.options()).toBeUndefined();
    });

    it("switches tabs automatically on Next/Prev and restores initial tab on finish", async () => {
        let activeTab: "upload" | "record" = "upload";

        const renderTabDom = () => {
            mountMain(`
                <div data-guided-tour="home-intro">Intro</div>
                <div data-guided-tour="home-tabs">Tabs</div>
                ${
                    activeTab === "upload"
                        ? '<div data-guided-tour="home-upload-zone">Upload</div><div data-guided-tour="home-samples">Samples</div>'
                        : '<div data-guided-tour="home-record-panel">Record</div>'
                }
                <button data-guided-tour="home-analyze-button">Analyze</button>
            `);
        };
        renderTabDom();

        const switchedTabs: string[] = [];
        const fake = fakeDriver();
        const controller = createGuidedTourController({
            getTour: () => HOME_GUIDED_TOUR,
            getActiveTab: () => activeTab,
            switchTab: (nextTab) => {
                switchedTabs.push(nextTab);
                activeTab = nextTab as "upload" | "record";
                renderTabDom();
            },
            waitForPaint: async () => {},
            driverFactory: fake.factory,
        });

        expect(controller.startTour()).toBe(fake.driverInstance);
        const opts = fake.options()!;
        const hooks = {
            config: opts,
            state: {},
            driver: fake.driverInstance,
            index: 0,
        };

        // Step 0 -> 1 -> 2 -> 3 (all on upload)
        opts.onNextClick?.(undefined, {} as never, hooks);
        opts.onNextClick?.(undefined, {} as never, hooks);
        opts.onNextClick?.(undefined, {} as never, hooks);
        expect(fake.calls).toEqual(["drive:0", "moveTo:1", "moveTo:2", "moveTo:3"]);
        expect(activeTab).toBe("upload");

        // Step 3 -> 4 (crosses into record tab)
        opts.onNextClick?.(undefined, {} as never, hooks);
        await vi.waitFor(() => {
            expect(fake.calls).toContain("moveTo:4");
        });
        expect(activeTab).toBe("record");

        // Step 4 -> 3 (Back crosses back to upload tab)
        opts.onPrevClick?.(undefined, {} as never, hooks);
        await vi.waitFor(() => {
            expect(activeTab).toBe("upload");
            expect(fake.driverInstance.getActiveIndex()).toBe(3);
        });

        // Advance to Step 4 (record) -> Step 5 (analyzeButton) -> Done
        opts.onNextClick?.(undefined, {} as never, hooks);
        await vi.waitFor(() => {
            expect(activeTab).toBe("record");
            expect(fake.driverInstance.getActiveIndex()).toBe(4);
        });
        opts.onNextClick?.(undefined, {} as never, hooks);
        expect(fake.driverInstance.getActiveIndex()).toBe(5);

        // Next on last step destroys tour and restores initialTab ("upload")
        opts.onNextClick?.(undefined, {} as never, hooks);
        expect(controller.getActiveTour()).toBeNull();
        expect(activeTab).toBe("upload");
        expect(switchedTabs).toEqual(["record", "upload", "record", "upload"]);
    });

    it("closes when the active target leaves the DOM and restores focus to main", () => {
        mountMain(`
            <div data-guided-tour="home-intro">Intro</div>
            <div data-guided-tour="home-tabs">Tabs</div>
        `);

        const detachedTrigger = document.createElement("button");
        const fake = fakeDriver();
        const controller = createGuidedTourController({
            getTour: () => HOME_GUIDED_TOUR,
            getTriggerElement: () => detachedTrigger,
            driverFactory: fake.factory,
        });

        controller.startTour();
        document.querySelector('[data-guided-tour="home-intro"]')?.remove();
        controller.refreshAvailability();

        expect(fake.calls).toEqual(["drive:0", "destroy"]);
        expect(controller.getActiveTour()).toBeNull();
        expect(document.activeElement).toBe(document.querySelector("main"));
    });
});

describe("Popover accessibility and first-visit storage", () => {
    const originalRAF = globalThis.requestAnimationFrame;

    beforeEach(() => {
        mountMain("");
        window.localStorage.clear();
        globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
            cb(0);
            return 0;
        }) as typeof requestAnimationFrame;
    });

    afterEach(() => {
        document.body.innerHTML = "";
        globalThis.requestAnimationFrame = originalRAF;
        vi.restoreAllMocks();
    });

    function createPopoverDom(): PopoverDOM {
        const div = () => document.createElement("div");
        const footer = div();
        const footerButtons = div();
        footer.append(footerButtons);

        return {
            wrapper: div(),
            arrow: div(),
            title: div(),
            description: div(),
            footer,
            previousButton: document.createElement("button"),
            nextButton: document.createElement("button"),
            closeButton: document.createElement("button"),
            footerButtons,
            progress: div(),
        };
    }

    it("injects a single Skip button that destroys the tour", () => {
        let destroyed = 0;
        const dom = createPopoverDom();
        const driverStub = { destroy: () => (destroyed += 1) } as unknown as Driver;

        addSkipButton(dom, driverStub);
        addSkipButton(dom, driverStub); // Calling twice should not duplicate

        const skipButtons = dom.footer.querySelectorAll<HTMLButtonElement>(".driver-popover-skip-btn");
        expect(skipButtons).toHaveLength(1);
        expect(skipButtons[0].textContent).toBe("Skip");

        skipButtons[0].click();
        expect(destroyed).toBe(1);
    });

    it("marks popover as an accessible dialog and traps Tab focus", () => {
        const dom = createPopoverDom();
        dom.footerButtons.append(dom.previousButton, dom.nextButton);
        dom.wrapper.append(dom.closeButton, dom.footer);
        document.body.append(dom.wrapper);

        focusPopover(dom, "Interactive Guide");

        expect(dom.wrapper.getAttribute("role")).toBe("dialog");
        expect(dom.wrapper.getAttribute("aria-label")).toBe("Interactive Guide");
        expect(document.activeElement).toBe(dom.wrapper);

        // Shift+Tab on first focusable wraps to last
        dom.closeButton.focus();
        dom.wrapper.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true }));
        expect(document.activeElement).toBe(dom.nextButton);

        // Tab on last focusable wraps to first
        dom.wrapper.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
        expect(document.activeElement).toBe(dom.closeButton);
    });

    it("falls back focus to <main> when trigger is detached", () => {
        const detached = document.createElement("button");
        restoreFocus(detached, document);
        expect(document.activeElement).toBe(document.querySelector("main"));
        expect(document.querySelector("main")?.getAttribute("tabindex")).toBe("-1");
    });

    it("persists first-visit seen flag and fails safely if localStorage throws", () => {
        expect(hasSeenGuidedTour()).toBe(false);
        markGuidedTourSeen();
        expect(window.localStorage.getItem(GUIDED_TOUR_SEEN_STORAGE_KEY)).toBe("1");
        expect(hasSeenGuidedTour()).toBe(true);

        resetGuidedTourSeen();
        expect(hasSeenGuidedTour()).toBe(false);

        vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
            throw new Error("Storage blocked");
        });
        expect(hasSeenGuidedTour()).toBe(true);
    });
});
