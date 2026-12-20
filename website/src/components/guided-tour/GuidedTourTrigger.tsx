"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { GuidedTourDefinition, GuidedTourStep } from "./define-tour";
import { createGuidedTourController } from "./guided-tour-controller";
import { hasSeenGuidedTour, markGuidedTourSeen } from "./guided-tour-storage";
import { NO_GUIDED_TOUR } from "./guided-tours";
import { formatTourCopy, getTourCopy } from "./tour-copy";

export interface GuidedTourTriggerProps {
    tour?: GuidedTourDefinition;
    enabled?: boolean;
    activeTab?: string;
    onSwitchTab?: (tab: string) => void | Promise<void>;
    isStepEligible?: (step: GuidedTourStep) => boolean;
    autoStartOnFirstVisit?: boolean;
    autoStartDelayMs?: number;
    onStarted?: () => void;
    onEnded?: () => void;
}

function prefersReducedMotion(): boolean {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
        return false;
    }
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Accessible `? Guide` pill button that launches the interactive walkthrough.
 *
 * Uses `aria-disabled` (not native `disabled`) when temporarily unavailable so
 * keyboard and pointer users can still inspect the tooltip explaining why.
 */
export function GuidedTourTrigger({
    tour,
    enabled = true,
    activeTab,
    onSwitchTab,
    isStepEligible,
    autoStartOnFirstVisit = false,
    autoStartDelayMs = 450,
    onStarted,
    onEnded,
}: GuidedTourTriggerProps): JSX.Element {
    const triggerRef = useRef<HTMLButtonElement>(null);
    const tooltipId = useId();
    const [isAvailable, setIsAvailable] = useState<boolean>(false);
    const autoLaunchAttemptedRef = useRef<boolean>(false);

    // Keep latest props in refs so a single stable controller spans tab switches and state updates.
    const propsRef = useRef({
        tour: tour ?? NO_GUIDED_TOUR,
        enabled,
        activeTab,
        onSwitchTab,
        isStepEligible,
        onStarted,
        onEnded,
    });
    propsRef.current = {
        tour: tour ?? NO_GUIDED_TOUR,
        enabled,
        activeTab,
        onSwitchTab,
        isStepEligible,
        onStarted,
        onEnded,
    };

    const controllerRef = useRef<ReturnType<typeof createGuidedTourController> | null>(null);
    if (!controllerRef.current) {
        controllerRef.current = createGuidedTourController({
            getTour: () => propsRef.current.tour,
            isEnabled: () => propsRef.current.enabled,
            isReducedMotion: prefersReducedMotion,
            getTriggerElement: () => triggerRef.current,
            getActiveTab: () => propsRef.current.activeTab,
            canSwitchTab: () => Boolean(propsRef.current.onSwitchTab),
            switchTab: (nextTab) => propsRef.current.onSwitchTab?.(nextTab),
            isStepEligible: (step) => propsRef.current.isStepEligible?.(step) ?? true,
            onAvailabilityChange: (available) => {
                setIsAvailable(available);
            },
            onTourEnd: () => {
                propsRef.current.onEnded?.();
            },
        });
    }

    const refreshAvailability = useCallback((): boolean => {
        return controllerRef.current?.refreshAvailability() ?? false;
    }, []);

    // Observe main content mutations so availability stays accurate and removed targets close the tour.
    useEffect(() => {
        refreshAvailability();

        const root = document.querySelector("main") ?? document.body;
        const observer = new MutationObserver(() => {
            refreshAvailability();
        });
        observer.observe(root, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["hidden", "inert", "aria-hidden", "aria-busy"],
        });

        return () => {
            observer.disconnect();
            controllerRef.current?.destroy();
        };
    }, [refreshAvailability]);

    // Refresh availability whenever `tour`, `enabled`, or `activeTab` changes.
    useEffect(() => {
        const frame =
            typeof requestAnimationFrame !== "undefined"
                ? requestAnimationFrame(() => {
                      refreshAvailability();
                  })
                : window.setTimeout(() => {
                      refreshAvailability();
                  }, 0);

        return () => {
            if (typeof cancelAnimationFrame !== "undefined" && typeof requestAnimationFrame !== "undefined") {
                cancelAnimationFrame(frame);
            } else {
                window.clearTimeout(frame);
            }
        };
    }, [tour, enabled, activeTab, refreshAvailability]);

    // Auto-launch once on a visitor's first visit (persisted in localStorage).
    useEffect(() => {
        if (!autoStartOnFirstVisit || !enabled || autoLaunchAttemptedRef.current) {
            return;
        }
        if (hasSeenGuidedTour()) {
            autoLaunchAttemptedRef.current = true;
            return;
        }

        const timer = window.setTimeout(() => {
            if (autoLaunchAttemptedRef.current || !propsRef.current.enabled || hasSeenGuidedTour()) {
                return;
            }
            const controller = controllerRef.current;
            if (!controller || controller.getActiveTour()) {
                return;
            }

            if (controller.startTour()) {
                autoLaunchAttemptedRef.current = true;
                markGuidedTourSeen();
                propsRef.current.onStarted?.();
            }
        }, autoStartDelayMs);

        return () => {
            window.clearTimeout(timer);
        };
    }, [autoStartOnFirstVisit, autoStartDelayMs, enabled]);

    const handleStart = (): void => {
        if (!isAvailable) {
            return;
        }

        if (controllerRef.current?.startTour()) {
            markGuidedTourSeen();
            propsRef.current.onStarted?.();
        }
    };

    const ariaLabel = isAvailable
        ? formatTourCopy("ui.start", { label: getTourCopy((tour ?? NO_GUIDED_TOUR).labelKey) })
        : tour
          ? getTourCopy("ui.unavailable")
          : getTourCopy("ui.none");

    const tooltipText = isAvailable ? getTourCopy("ui.learn") : ariaLabel;

    return (
        <div className="iesc-tour-trigger-wrap">
            <button
                ref={triggerRef}
                type="button"
                className="iesc-tour-trigger"
                aria-label={ariaLabel}
                aria-disabled={!isAvailable}
                aria-describedby={tooltipId}
                onClick={handleStart}
            >
                <i className="fas fa-circle-question" aria-hidden="true"></i>
                <span>{getTourCopy("ui.triggerLabel")}</span>
            </button>
            <span id={tooltipId} role="tooltip" className="iesc-tour-tooltip">
                {tooltipText}
            </span>
        </div>
    );
}
