import { useAudioRecorder } from "@/hooks/useAudioRecorder";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

class MockMediaRecorder {
    static instances: MockMediaRecorder[] = [];
    static supportedTypes = new Set(["audio/webm;codecs=opus", "audio/webm"]);
    static isTypeSupported = vi.fn((type: string) => MockMediaRecorder.supportedTypes.has(type));

    stream: MediaStream;
    mimeType: string;
    state: RecordingState = "inactive";
    ondataavailable: ((event: BlobEvent) => void) | null = null;
    onstop: (() => void) | null = null;
    onerror: (() => void) | null = null;

    constructor(stream: MediaStream, options?: MediaRecorderOptions) {
        this.stream = stream;
        this.mimeType = options?.mimeType || "audio/webm";
        MockMediaRecorder.instances.push(this);
    }

    start = vi.fn(() => {
        this.state = "recording";
    });

    stop = vi.fn(() => {
        if (this.state === "inactive") return;
        this.state = "inactive";
        this.onstop?.();
    });

    emitChunk(data: Blob): void {
        this.ondataavailable?.({ data } as BlobEvent);
    }
}

class MockAnalyserNode {
    fftSize = 256;
    frequencyBinCount = 128;
    smoothingTimeConstant = 0.72;
    disconnect = vi.fn();
    getByteTimeDomainData = vi.fn((arr: Uint8Array) => {
        arr.fill(190);
    });
    getByteFrequencyData = vi.fn((arr: Uint8Array) => {
        arr.fill(160);
    });
}

class MockAudioContext {
    state: AudioContextState = "running";
    analyser = new MockAnalyserNode();
    source = { connect: vi.fn(), disconnect: vi.fn() };
    resume = vi.fn().mockResolvedValue(undefined);
    close = vi.fn().mockResolvedValue(undefined);
    createAnalyser = vi.fn(() => this.analyser);
    createMediaStreamSource = vi.fn(() => this.source);
}

describe("useAudioRecorder", () => {
    let trackStopSpy: ReturnType<typeof vi.fn>;
    let getUserMediaMock: ReturnType<typeof vi.fn>;
    let createObjectURLSpy: ReturnType<typeof vi.fn>;
    let revokeObjectURLSpy: ReturnType<typeof vi.fn>;
    let objectUrlCounter = 0;

    const originalMediaRecorder = globalThis.MediaRecorder;
    const originalAudioContext = globalThis.AudioContext;

    beforeEach(() => {
        MockMediaRecorder.instances = [];
        MockMediaRecorder.isTypeSupported.mockClear();
        objectUrlCounter = 0;

        trackStopSpy = vi.fn();
        getUserMediaMock = vi.fn().mockResolvedValue({
            getTracks: () => [{ stop: trackStopSpy }],
        } as unknown as MediaStream);

        Object.defineProperty(navigator, "mediaDevices", {
            configurable: true,
            value: { getUserMedia: getUserMediaMock },
        });

        globalThis.MediaRecorder = MockMediaRecorder as unknown as typeof MediaRecorder;
        globalThis.AudioContext = MockAudioContext as unknown as typeof AudioContext;

        createObjectURLSpy = vi.fn(() => `blob:mock-audio-${++objectUrlCounter}`);
        revokeObjectURLSpy = vi.fn();
        globalThis.URL.createObjectURL = createObjectURLSpy as unknown as typeof URL.createObjectURL;
        globalThis.URL.revokeObjectURL = revokeObjectURLSpy as unknown as typeof URL.revokeObjectURL;

        vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 1);
        vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    });

    afterEach(() => {
        globalThis.MediaRecorder = originalMediaRecorder;
        globalThis.AudioContext = originalAudioContext;
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it("detects browser support and records audio chunks cleanly across consecutive sessions", async () => {
        const { result } = renderHook(() => useAudioRecorder({ maxDuration: 15 }));
        expect(result.current.isSupported).toBe(true);
        expect(result.current.isRecording).toBe(false);

        // First recording
        await act(async () => {
            await result.current.startRecording();
        });
        expect(result.current.isRecording).toBe(true);
        expect(MockMediaRecorder.instances).toHaveLength(1);

        act(() => {
            MockMediaRecorder.instances[0].emitChunk(new Blob(["audio-bytes-1"], { type: "audio/webm" }));
            result.current.stopRecording();
        });

        expect(result.current.isRecording).toBe(false);
        expect(result.current.audioBlob).not.toBeNull();
        expect(result.current.audioBlob?.size).toBeGreaterThan(0);
        expect(result.current.audioUrl).toBe("blob:mock-audio-1");
        expect(trackStopSpy).toHaveBeenCalledTimes(1);

        // Second consecutive recording must not be disrupted by revoking the first audioUrl
        await act(async () => {
            await result.current.startRecording();
        });
        expect(result.current.isRecording).toBe(true);
        expect(MockMediaRecorder.instances).toHaveLength(2);
        expect(revokeObjectURLSpy).toHaveBeenCalledWith("blob:mock-audio-1");

        act(() => {
            MockMediaRecorder.instances[1].emitChunk(new Blob(["audio-bytes-2"], { type: "audio/webm" }));
            result.current.stopRecording();
        });

        expect(result.current.isRecording).toBe(false);
        expect(result.current.audioUrl).toBe("blob:mock-audio-2");
        expect(trackStopSpy).toHaveBeenCalledTimes(2);
    });

    it("reports an error when recorded audio has zero bytes", async () => {
        const { result } = renderHook(() => useAudioRecorder());

        await act(async () => {
            await result.current.startRecording();
        });

        act(() => {
            result.current.stopRecording();
        });

        expect(result.current.audioBlob).toBeNull();
        expect(result.current.audioUrl).toBeNull();
        expect(result.current.error).toContain("too short");
    });

    it("maps NotAllowedError and NotFoundError to helpful user messages", async () => {
        const deniedError = new Error("Denied");
        deniedError.name = "NotAllowedError";
        getUserMediaMock.mockRejectedValueOnce(deniedError);

        const { result } = renderHook(() => useAudioRecorder());

        await act(async () => {
            await result.current.startRecording();
        });
        expect(result.current.error).toContain("Microphone access denied");

        const missingError = new Error("Missing");
        missingError.name = "NotFoundError";
        getUserMediaMock.mockRejectedValueOnce(missingError);

        await act(async () => {
            await result.current.startRecording();
        });
        expect(result.current.error).toContain("No microphone found");
    });

    it("auto-stops recording when maxDuration is reached and invokes callback", async () => {
        vi.useFakeTimers();
        const onMaxDurationReached = vi.fn();

        const { result } = renderHook(() => useAudioRecorder({ maxDuration: 3, onMaxDurationReached }));

        await act(async () => {
            await result.current.startRecording();
        });
        expect(result.current.isRecording).toBe(true);

        act(() => {
            MockMediaRecorder.instances[0].emitChunk(new Blob(["siren-clip"], { type: "audio/webm" }));
            vi.advanceTimersByTime(3100);
        });

        expect(onMaxDurationReached).toHaveBeenCalledTimes(1);
        expect(result.current.isRecording).toBe(false);
        expect(result.current.duration).toBe(3);
        expect(result.current.audioBlob).not.toBeNull();
    });

    it("cleans up stream tracks and active recording on resetRecording and unmount", async () => {
        const { result, unmount } = renderHook(() => useAudioRecorder());

        await act(async () => {
            await result.current.startRecording();
        });
        act(() => {
            result.current.resetRecording();
        });
        expect(result.current.isRecording).toBe(false);
        expect(result.current.audioBlob).toBeNull();
        expect(trackStopSpy).toHaveBeenCalledTimes(1);

        await act(async () => {
            await result.current.startRecording();
        });
        unmount();
        expect(trackStopSpy).toHaveBeenCalledTimes(2);
    });
});
