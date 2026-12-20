import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("collectSubmitterMetadata", () => {
    beforeEach(() => {
        vi.resetModules();
        window.localStorage.clear();
        window.sessionStorage.clear();
        window.history.replaceState({}, "", "/");
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("collects persistent visitor_id, session_id, UTM params, color scheme, and fingerprint", async () => {
        window.history.replaceState({}, "", "/?utm_source=github&utm_medium=readme&utm_campaign=demo");
        Object.defineProperty(window, "matchMedia", {
            writable: true,
            configurable: true,
            value: vi.fn().mockImplementation((query: string) => ({
                matches: query === "(prefers-color-scheme: dark)",
                media: query,
                onchange: null,
                addListener: vi.fn(),
                removeListener: vi.fn(),
                addEventListener: vi.fn(),
                removeEventListener: vi.fn(),
                dispatchEvent: vi.fn(),
            })),
        });

        const { collectSubmitterMetadata } = await import("@/utilities/submitterMetadata");

        const first = await collectSubmitterMetadata({ inputSource: "sample", sampleId: "ambulance-1" });
        const second = await collectSubmitterMetadata({ inputSource: "upload" });

        expect(first.visitor_id).toBeTruthy();
        expect(first.visitor_id).toBe(second.visitor_id);
        expect(first.session_id).toBeTruthy();
        expect(first.session_id).toBe(second.session_id);
        expect(first.fingerprint_hash).toBeTruthy();
        expect(first.fingerprint_hash).toBe(second.fingerprint_hash);

        expect(first.input_source).toBe("sample");
        expect(first.sample_id).toBe("ambulance-1");
        expect(second.input_source).toBe("upload");
        expect(second.sample_id).toBeNull();

        expect(first.utm_source).toBe("github");
        expect(first.utm_medium).toBe("readme");
        expect(first.utm_campaign).toBe("demo");
        expect(first.color_scheme).toBe("dark");
        expect(first.page_url).toContain("utm_source=github");

        // Clearing sessionStorage rotates session_id while keeping visitor_id
        window.sessionStorage.clear();
        const third = await collectSubmitterMetadata({ inputSource: "record" });
        expect(third.visitor_id).toBe(first.visitor_id);
        expect(third.session_id).not.toBe(first.session_id);
    });

    it("gracefully degrades when storage throws and crypto.subtle is unavailable", async () => {
        vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
            throw new Error("Storage blocked");
        });

        const originalCrypto = globalThis.crypto;
        Object.defineProperty(globalThis, "crypto", {
            configurable: true,
            value: {},
        });

        try {
            const { collectSubmitterMetadata } = await import("@/utilities/submitterMetadata");
            const meta = await collectSubmitterMetadata({ inputSource: "upload" });

            expect(meta.visitor_id).toBeNull();
            expect(meta.session_id).toBeNull();
            expect(meta.fingerprint_hash).toMatch(/^[0-9a-f]{16}$/);
        } finally {
            Object.defineProperty(globalThis, "crypto", {
                configurable: true,
                value: originalCrypto,
            });
        }
    });
});
