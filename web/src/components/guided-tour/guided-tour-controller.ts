import { driver, type Config, type Driver, type DriveStep, type PopoverDOM } from "driver.js";
import type { GuidedTourDefinition, GuidedTourStep } from "./define-tour";
import { formatTourCopy, getTourCopy } from "./tour-copy";

export interface GuidedTourControllerOptions {
    getTour: () => GuidedTourDefinition;
    isEnabled?: () => boolean;
    isReducedMotion?: () => boolean;
    getTriggerElement?: () => HTMLElement | null;
    getDocument?: () => Document;
    getActiveTab?: () => string | undefined;
    canSwitchTab?: () => boolean;
    switchTab?: (tab: string) => void | Promise<void>;
    isStepEligible?: (step: GuidedTourStep) => boolean;
    waitForPaint?: () => Promise<void>;
    onAvailabilityChange?: (available: boolean) => void;
    onTourEnd?: () => void;
    driverFactory?: (options: Config) => Driver;
}

function scheduleFrame(fn: () => void): void {
    if (typeof requestAnimationFrame !== "undefined") {
        requestAnimationFrame(fn);
    } else {
        setTimeout(fn, 0);
    }
}

function defaultWaitForPaint(): Promise<void> {
    return new Promise((resolve) => {
        scheduleFrame(() => {
            scheduleFrame(resolve);
        });
    });
}

/**
 * Ancestors that hide their subtree from the reader or mark it as still loading.
 */
const UNAVAILABLE_SUBTREE = '[hidden], [inert], [aria-hidden="true"], [aria-busy="true"], [data-slot="skeleton"]';

export function isTourTargetUsable(element: Element | null | undefined): element is HTMLElement {
    if (!element?.isConnected || element.closest(UNAVAILABLE_SUBTREE) || element.querySelector('[data-slot="skeleton"]')) {
        return false;
    }

    if (element.childElementCount === 0 && !element.textContent?.trim()) {
        return false;
    }

    // `checkVisibility` catches `display: none` from responsive CSS; jsdom may omit it.
    return typeof element.checkVisibility !== "function" || element.checkVisibility({ checkVisibilityCSS: true });
}

export function findUsableTourTarget(selector: string, doc: Pick<Document, "querySelectorAll"> = document): HTMLElement | null {
    const matches = Array.from(doc.querySelectorAll(selector));
    return matches.find(isTourTargetUsable) ?? null;
}

export interface ResolvedTourStep {
    step: GuidedTourStep;
    element: HTMLElement | null;
}

export interface ResolveTourStepsOptions {
    doc?: Pick<Document, "querySelectorAll">;
    activeTab?: string;
    canSwitchTab?: boolean;
    isStepEligible?: (step: GuidedTourStep) => boolean;
}

/**
 * Resolves tour steps in reading order. Steps on the current view must have a
 * usable target in the DOM; cross-tab steps are included when a tab switcher is
 * provided and `isStepEligible` allows them.
 */
export function resolveTourSteps(tour: GuidedTourDefinition, options: ResolveTourStepsOptions = {}): ResolvedTourStep[] {
    const { doc = document, activeTab, canSwitchTab = false, isStepEligible } = options;

    return tour.steps.flatMap<ResolvedTourStep>((step) => {
        if (isStepEligible && !isStepEligible(step)) {
            return [];
        }

        const element = findUsableTourTarget(step.target, doc);
        if (element) {
            return [{ step, element }];
        }

        if (step.tab && canSwitchTab && step.tab !== activeTab) {
            return [{ step, element: null }];
        }

        return [];
    });
}

export function checkTourAvailability(tour: GuidedTourDefinition, enabled: boolean = true, options: ResolveTourStepsOptions = {}): boolean {
    if (!enabled) {
        return false;
    }

    const resolved = resolveTourSteps(tour, options);
    return resolved.some(({ element }) => element !== null);
}

const focusTrappedWrappers = new WeakSet<HTMLElement>();

export function focusPopover(popover: PopoverDOM, label?: string): void {
    const { wrapper } = popover;

    wrapper.setAttribute("role", "dialog");
    if (label) {
        wrapper.setAttribute("aria-label", label);
    }
    wrapper.tabIndex = -1;

    if (!focusTrappedWrappers.has(wrapper)) {
        focusTrappedWrappers.add(wrapper);
        wrapper.addEventListener("keydown", (event) => {
            if (event.key !== "Tab") {
                return;
            }

            const focusable = Array.from(wrapper.querySelectorAll<HTMLElement>('button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')).filter(
                (element) => !element.hasAttribute("disabled") && !element.classList.contains("driver-popover-btn-disabled")
            );

            if (focusable.length === 0) {
                return;
            }

            const first = focusable[0]!;
            const last = focusable[focusable.length - 1]!;

            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        });
    }

    scheduleFrame(() => wrapper.focus());
}

export function addSkipButton(popover: PopoverDOM, tour: Driver): void {
    popover.footer.querySelector(".driver-popover-skip-btn")?.remove();

    const skipButton = document.createElement("button");
    skipButton.type = "button";
    skipButton.className = "driver-popover-skip-btn iesc-tour-btn-ghost";
    skipButton.textContent = getTourCopy("ui.skip");
    skipButton.addEventListener("click", () => tour.destroy());
    popover.footer.insertBefore(skipButton, popover.footerButtons);
}

export function restoreFocus(preferredTrigger: HTMLElement | null | undefined, doc: Document = document): void {
    scheduleFrame(() => {
        if (preferredTrigger?.isConnected) {
            preferredTrigger.focus({ preventScroll: true });
            return;
        }

        const fallback = (doc.querySelector("main") as HTMLElement | null) ?? doc.body;
        if (fallback && fallback !== doc.body && !fallback.hasAttribute("tabindex")) {
            fallback.setAttribute("tabindex", "-1");
        }
        fallback?.focus({ preventScroll: true });
    });
}

export function createGuidedTourController(options: GuidedTourControllerOptions) {
    const {
        getTour,
        isEnabled = () => true,
        isReducedMotion = () => false,
        getTriggerElement,
        getDocument = () => document,
        getActiveTab,
        canSwitchTab,
        switchTab,
        isStepEligible,
        waitForPaint = defaultWaitForPaint,
        onAvailabilityChange,
        onTourEnd,
        driverFactory = driver,
    } = options;

    let activeTour: Driver | null = null;
    let isAvailable = false;
    let isTransitioning = false;
    let transitionToken = 0;

    function getResolveOptions(): ResolveTourStepsOptions {
        return {
            doc: getDocument(),
            activeTab: getActiveTab?.(),
            canSwitchTab: canSwitchTab ? canSwitchTab() : Boolean(switchTab),
            isStepEligible,
        };
    }

    function destroy(): void {
        transitionToken += 1;
        isTransitioning = false;
        if (activeTour) {
            const tourToDestroy = activeTour;
            activeTour = null;
            tourToDestroy.destroy();
        }
    }

    function refreshAvailability(): boolean {
        const nowAvailable = checkTourAvailability(getTour(), isEnabled(), getResolveOptions());

        const availabilityChanged = isAvailable !== nowAvailable;
        isAvailable = nowAvailable;

        if (availabilityChanged) {
            onAvailabilityChange?.(nowAvailable);
        }

        if (activeTour && !isTransitioning && (!nowAvailable || !isTourTargetUsable(activeTour.getActiveElement()))) {
            destroy();
        }

        return nowAvailable;
    }

    function startTour(): Driver | null {
        if (!refreshAvailability()) {
            return null;
        }

        destroy();

        const tour = getTour();
        const doc = getDocument();
        const resolved = resolveTourSteps(tour, getResolveOptions());

        if (resolved.length === 0) {
            return null;
        }

        const reduced = isReducedMotion();
        const triggerElement = getTriggerElement?.();
        const label = getTourCopy(tour.labelKey);
        const initialTab = getActiveTab?.();

        const firstStep = resolved[0]!;
        if (firstStep.step.tab && switchTab && getActiveTab?.() !== firstStep.step.tab) {
            void switchTab(firstStep.step.tab);
        }

        function moveTo(tourDriver: Driver, index: number, direction: 1 | -1): void {
            if (isTransitioning || index < 0) {
                return;
            }

            if (index >= resolved.length) {
                tourDriver.destroy();
                return;
            }

            const nextEntry = resolved[index]!;
            const needsTabSwitch = Boolean(nextEntry.step.tab && switchTab && getActiveTab?.() !== nextEntry.step.tab);

            if (!needsTabSwitch) {
                const targetEl = findUsableTourTarget(nextEntry.step.target, doc);
                if (targetEl) {
                    tourDriver.moveTo(index);
                } else {
                    tourDriver.destroy();
                }
                return;
            }

            const token = ++transitionToken;
            isTransitioning = true;

            void (async () => {
                try {
                    await switchTab?.(nextEntry.step.tab!);
                    await waitForPaint();
                } finally {
                    if (token === transitionToken) {
                        isTransitioning = false;
                    }
                }

                if (token !== transitionToken || activeTour !== tourDriver) {
                    return;
                }

                const targetEl = findUsableTourTarget(nextEntry.step.target, doc);
                if (targetEl) {
                    tourDriver.moveTo(index);
                    return;
                }

                // Target did not mount after switching tab; try the next step in the same direction or close cleanly.
                const fallbackIndex = index + direction;
                if (fallbackIndex >= 0 && fallbackIndex < resolved.length) {
                    moveTo(tourDriver, fallbackIndex, direction);
                } else {
                    tourDriver.destroy();
                }
            })();
        }

        const driverSteps: DriveStep[] = resolved.map(({ step, element }) => ({
            element: () => findUsableTourTarget(step.target, doc) ?? element ?? doc.body,
            popover: {
                title: getTourCopy(step.titleKey),
                description: getTourCopy(step.descriptionKey),
                side: step.side,
                align: step.align,
            },
        }));

        activeTour = driverFactory({
            steps: driverSteps,
            animate: !reduced,
            duration: 420,
            allowClose: true,
            allowKeyboardControl: true,
            allowScroll: true,
            smoothScroll: !reduced,
            overlayClickBehavior: "close",
            disableActiveInteraction: true,
            stagePadding: typeof window !== "undefined" && window.innerWidth < 640 ? 8 : 12,
            stageRadius: 10,
            showButtons: ["previous", "next", "close"],
            showProgress: true,
            progressText: formatTourCopy("ui.progress", { current: "{{current}}", total: "{{total}}" }),
            prevBtnText: getTourCopy("ui.previous"),
            nextBtnText: getTourCopy("ui.next"),
            doneBtnText: getTourCopy("ui.done"),
            popoverClass: "iesc-guided-tour-popover",
            onNextClick(_element, _step, { driver: tourDriver }) {
                moveTo(tourDriver, (tourDriver.getActiveIndex() ?? 0) + 1, 1);
            },
            onPrevClick(_element, _step, { driver: tourDriver }) {
                moveTo(tourDriver, (tourDriver.getActiveIndex() ?? 0) - 1, -1);
            },
            onPopoverRender(popover, hookOpts) {
                popover.closeButton.setAttribute("aria-label", getTourCopy("ui.close"));
                popover.footer.style.removeProperty("display");
                popover.previousButton.classList.add("iesc-tour-btn", "iesc-tour-btn-outline");
                popover.nextButton.classList.add("iesc-tour-btn", "iesc-tour-btn-primary");
                popover.previousButton.style.removeProperty("display");
                popover.nextButton.style.removeProperty("display");
                addSkipButton(popover, hookOpts.driver);
                focusPopover(popover, label);
            },
            onDestroyed() {
                transitionToken += 1;
                isTransitioning = false;
                activeTour = null;

                if (initialTab !== undefined && switchTab && getActiveTab?.() !== initialTab) {
                    void switchTab(initialTab);
                }

                onTourEnd?.();
                restoreFocus(triggerElement, doc);
            },
        });

        activeTour.drive();
        return activeTour;
    }

    return {
        refreshAvailability,
        startTour,
        destroy,
        getActiveTour: () => activeTour,
        getIsAvailable: () => isAvailable,
    };
}
