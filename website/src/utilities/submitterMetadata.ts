export type SubmissionInputSource = "upload" | "sample" | "record";

export interface SubmitterMetadataPayload {
    visitor_id: string | null;
    session_id: string | null;
    fingerprint_hash: string | null;
    input_source: SubmissionInputSource;
    sample_id: string | null;
    page_url: string | null;
    referrer: string | null;
    utm_source: string | null;
    utm_medium: string | null;
    utm_campaign: string | null;
    timezone: string | null;
    language: string | null;
    languages: string[] | null;
    platform: string | null;
    screen_width: number | null;
    screen_height: number | null;
    viewport_width: number | null;
    viewport_height: number | null;
    device_pixel_ratio: number | null;
    hardware_concurrency: number | null;
    device_memory_gb: number | null;
    max_touch_points: number | null;
    network_type: string | null;
    color_scheme: "dark" | "light" | null;
    webgl_renderer: string | null;
}

interface NavigatorWithHints extends Navigator {
    deviceMemory?: number;
    connection?: { effectiveType?: string };
    userAgentData?: { platform?: string };
}

const VISITOR_ID_KEY = "iesc_visitor_id";
const SESSION_ID_KEY = "iesc_session_id";

let cachedFingerprint: string | null = null;
let cachedWebGLRenderer: string | null | undefined = undefined;

function generateUuid(): string {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return crypto.randomUUID();
    }
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        const v = c === "x" ? r : (r & 0x3) | 0x8;
        return v.toString(16);
    });
}

function getOrCreateStorageId(storageType: "local" | "session", key: string): string | null {
    if (typeof window === "undefined") return null;
    try {
        const storage = storageType === "local" ? window.localStorage : window.sessionStorage;
        const existing = storage.getItem(key);
        if (existing) return existing;
        const created = generateUuid();
        storage.setItem(key, created);
        return created;
    } catch {
        return null;
    }
}

function getWebGLRenderer(): string | null {
    if (cachedWebGLRenderer !== undefined) return cachedWebGLRenderer;
    if (typeof document === "undefined") return null;

    try {
        const canvas = document.createElement("canvas");
        const gl = canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
        if (!gl || !("getParameter" in gl)) {
            cachedWebGLRenderer = null;
            return null;
        }

        const webgl = gl as WebGLRenderingContext;
        const debugInfo = webgl.getExtension("WEBGL_debug_renderer_info");
        const renderer = debugInfo ? webgl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : webgl.getParameter(webgl.RENDERER);

        cachedWebGLRenderer = typeof renderer === "string" && renderer.trim() ? renderer.trim().slice(0, 160) : null;
        return cachedWebGLRenderer;
    } catch {
        cachedWebGLRenderer = null;
        return null;
    }
}

function getCanvasSignature(): string {
    if (typeof document === "undefined") return "";
    try {
        const canvas = document.createElement("canvas");
        canvas.width = 200;
        canvas.height = 40;
        const ctx = canvas.getContext("2d");
        if (!ctx) return "";
        ctx.textBaseline = "top";
        ctx.font = "14px 'Arial', sans-serif";
        ctx.fillStyle = "#3366b8";
        ctx.fillRect(8, 6, 60, 20);
        ctx.fillStyle = "#111827";
        ctx.fillText("IESC-fp-v1", 12, 10);
        return canvas.toDataURL().slice(-128);
    } catch {
        return "";
    }
}

async function sha256Hex(input: string): Promise<string> {
    if (typeof crypto !== "undefined" && crypto.subtle && typeof TextEncoder !== "undefined") {
        try {
            const bytes = new TextEncoder().encode(input);
            const digest = await crypto.subtle.digest("SHA-256", bytes);
            return Array.from(new Uint8Array(digest))
                .map((b) => b.toString(16).padStart(2, "0"))
                .join("");
        } catch {
            // Fall through to deterministic JS hash
        }
    }

    // Deterministic 64-bit FNV-1a style fallback when crypto.subtle is unavailable
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < input.length; i++) {
        const ch = input.charCodeAt(i);
        h1 ^= ch;
        h1 = Math.imul(h1, 0x01000193);
        h2 ^= ch + i;
        h2 = Math.imul(h2, 0x85ebca6b);
    }
    return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

async function computeSoftFingerprint(): Promise<string | null> {
    if (cachedFingerprint) return cachedFingerprint;
    if (typeof window === "undefined") return null;

    try {
        const nav = navigator as NavigatorWithHints;
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
        const traits = [
            tz,
            nav.language || "",
            nav.userAgentData?.platform || nav.platform || "",
            `${window.screen?.width || 0}x${window.screen?.height || 0}x${window.screen?.colorDepth || 0}`,
            String(window.devicePixelRatio || 1),
            String(nav.hardwareConcurrency || 0),
            String(nav.maxTouchPoints || 0),
            getWebGLRenderer() || "",
            getCanvasSignature(),
        ].join("|");

        const fullHash = await sha256Hex(traits);
        cachedFingerprint = fullHash.slice(0, 32);
        return cachedFingerprint;
    } catch {
        return null;
    }
}

export async function collectSubmitterMetadata(options: { inputSource: SubmissionInputSource; sampleId?: string | null }): Promise<SubmitterMetadataPayload> {
    const { inputSource, sampleId = null } = options;

    if (typeof window === "undefined") {
        return {
            visitor_id: null,
            session_id: null,
            fingerprint_hash: null,
            input_source: inputSource,
            sample_id: sampleId,
            page_url: null,
            referrer: null,
            utm_source: null,
            utm_medium: null,
            utm_campaign: null,
            timezone: null,
            language: null,
            languages: null,
            platform: null,
            screen_width: null,
            screen_height: null,
            viewport_width: null,
            viewport_height: null,
            device_pixel_ratio: null,
            hardware_concurrency: null,
            device_memory_gb: null,
            max_touch_points: null,
            network_type: null,
            color_scheme: null,
            webgl_renderer: null,
        };
    }

    const nav = navigator as NavigatorWithHints;
    const params = new URLSearchParams(window.location.search);
    const fingerprint = await computeSoftFingerprint();

    let colorScheme: "dark" | "light" | null = null;
    if (typeof window.matchMedia === "function") {
        colorScheme = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }

    let timezone: string | null = null;
    try {
        timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || null;
    } catch {
        timezone = null;
    }

    return {
        visitor_id: getOrCreateStorageId("local", VISITOR_ID_KEY),
        session_id: getOrCreateStorageId("session", SESSION_ID_KEY),
        fingerprint_hash: fingerprint,
        input_source: inputSource,
        sample_id: sampleId,
        page_url: window.location.href.slice(0, 512),
        referrer: document.referrer ? document.referrer.slice(0, 512) : null,
        utm_source: params.get("utm_source"),
        utm_medium: params.get("utm_medium"),
        utm_campaign: params.get("utm_campaign"),
        timezone,
        language: nav.language || null,
        languages: Array.isArray(nav.languages) ? Array.from(nav.languages).slice(0, 8) : null,
        platform: nav.userAgentData?.platform || nav.platform || null,
        screen_width: window.screen?.width ?? null,
        screen_height: window.screen?.height ?? null,
        viewport_width: window.innerWidth ?? null,
        viewport_height: window.innerHeight ?? null,
        device_pixel_ratio: typeof window.devicePixelRatio === "number" ? Number(window.devicePixelRatio.toFixed(2)) : null,
        hardware_concurrency: typeof nav.hardwareConcurrency === "number" ? nav.hardwareConcurrency : null,
        device_memory_gb: typeof nav.deviceMemory === "number" ? nav.deviceMemory : null,
        max_touch_points: typeof nav.maxTouchPoints === "number" ? nav.maxTouchPoints : null,
        network_type: nav.connection?.effectiveType || null,
        color_scheme: colorScheme,
        webgl_renderer: getWebGLRenderer(),
    };
}
