export const GUIDED_TOUR_SEEN_STORAGE_KEY = "iesc_guided_tour_seen_v1";

/**
 * Returns `true` if the visitor has already seen the auto-launched guided tour
 * (or if `localStorage` is unavailable, so restricted browsers never loop).
 */
export function hasSeenGuidedTour(): boolean {
    if (typeof window === "undefined") {
        return true;
    }

    try {
        return window.localStorage.getItem(GUIDED_TOUR_SEEN_STORAGE_KEY) === "1";
    } catch {
        return true;
    }
}

export function markGuidedTourSeen(): void {
    if (typeof window === "undefined") {
        return;
    }

    try {
        window.localStorage.setItem(GUIDED_TOUR_SEEN_STORAGE_KEY, "1");
    } catch {
        // Ignore storage quota/privacy restrictions
    }
}

export function resetGuidedTourSeen(): void {
    if (typeof window === "undefined") {
        return;
    }

    try {
        window.localStorage.removeItem(GUIDED_TOUR_SEEN_STORAGE_KEY);
    } catch {
        // Ignore storage errors
    }
}
