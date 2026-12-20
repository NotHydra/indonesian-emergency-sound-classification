import { GUIDED_TOUR_SEEN_STORAGE_KEY } from "@/components/guided-tour";
import Home from "@/pages/index";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import axios from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("axios", () => ({
    default: {
        post: vi.fn(),
        isAxiosError: vi.fn((err: unknown) => Boolean((err as { isAxiosError?: boolean })?.isAxiosError)),
    },
}));

const mockedAxiosPost = vi.mocked(axios.post);

describe("Home page end-to-end UI workflows", () => {
    const originalFetch = globalThis.fetch;

    beforeEach(() => {
        mockedAxiosPost.mockReset();
        window.localStorage.clear();
        window.localStorage.setItem(GUIDED_TOUR_SEEN_STORAGE_KEY, "1");
        window.sessionStorage.clear();
        window.scrollTo = vi.fn();
        Element.prototype.scrollIntoView = vi.fn();

        globalThis.URL.createObjectURL = vi.fn(() => "blob:preview-url") as unknown as typeof URL.createObjectURL;
        globalThis.URL.revokeObjectURL = vi.fn() as unknown as typeof URL.revokeObjectURL;

        Object.defineProperty(navigator, "mediaDevices", {
            configurable: true,
            value: { getUserMedia: vi.fn() },
        });
        globalThis.MediaRecorder = vi.fn() as unknown as typeof MediaRecorder;

        // JSDOM does not implement HTMLMediaElement.prototype.pause
        vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    });

    afterEach(() => {
        globalThis.fetch = originalFetch;
        document.querySelectorAll(".driver-popover, .driver-overlay").forEach((el) => el.remove());
        document.body.classList.remove("driver-active", "driver-fade", "driver-simple");
        vi.restoreAllMocks();
    });

    it("renders Upload File tab, disabled Analyze button, and footer analytics notice", () => {
        render(<Home />);

        expect(screen.getByText("Indonesian Emergency Sound Classification")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: /Analyze Sound/i })).toBeDisabled();
        expect(screen.getByText(/Anonymous usage, device, and network metadata is logged/i)).toBeInTheDocument();
    });

    it("validates unsupported file types and oversized files", () => {
        const { container } = render(<Home />);
        const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;

        const invalidFile = new File(["hello"], "notes.txt", { type: "text/plain" });
        fireEvent.change(fileInput, { target: { files: [invalidFile] } });
        expect(screen.getByText(/Invalid file type/i)).toBeInTheDocument();
        expect(screen.getByRole("button", { name: /Analyze Sound/i })).toBeDisabled();

        const oversizedFile = new File([new Uint8Array(11 * 1024 * 1024)], "huge.wav", { type: "audio/wav" });
        fireEvent.change(fileInput, { target: { files: [oversizedFile] } });
        expect(screen.getByText(/File too large/i)).toBeInTheDocument();
    });

    it("selects a sample audio file, submits FormData with telemetry metadata, displays result modal, and closes on Escape", async () => {
        globalThis.fetch = vi.fn().mockResolvedValue({
            ok: true,
            blob: async () => new Blob(["RIFF-fake-wav"], { type: "audio/wav" }),
        } as unknown as Response);

        mockedAxiosPost.mockResolvedValueOnce({
            data: {
                success: true,
                status: 201,
                message: "Classification successful",
                data: {
                    isAmbulance: true,
                    confidence: 0.994,
                    confidencePercent: "99.4%",
                },
            },
        });

        render(<Home />);

        fireEvent.click(screen.getByRole("button", { name: "Use Ambulance Siren #1" }));

        await waitFor(() => {
            expect(screen.getByText("Sample audio loaded")).toBeInTheDocument();
        });

        const analyzeBtn = screen.getByRole("button", { name: /Analyze Sound/i });
        expect(analyzeBtn).toBeEnabled();
        fireEvent.click(analyzeBtn);

        await waitFor(() => {
            expect(screen.getByText("Ambulance Siren Detected!")).toBeInTheDocument();
        });

        expect(screen.getByText("99.4%")).toBeInTheDocument();
        expect(screen.getByText("Ambulance Siren #1 (ambulance-siren-1.wav)")).toBeInTheDocument();

        // Verify FormData contains both audio file and client submitter metadata
        expect(mockedAxiosPost).toHaveBeenCalledTimes(1);
        const [postedUrl, formData] = mockedAxiosPost.mock.calls[0];
        expect(postedUrl).toBe("/api/classify");
        expect(formData).toBeInstanceOf(FormData);
        const sentMeta = JSON.parse((formData as FormData).get("metadata") as string);
        expect(sentMeta.input_source).toBe("sample");
        expect(sentMeta.sample_id).toBe("ambulance-1");
        expect(sentMeta.visitor_id).toBeTruthy();

        // Escape key dismisses result modal
        fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => {
            expect(screen.queryByText("Ambulance Siren Detected!")).not.toBeInTheDocument();
        });
    });

    it("displays server error message when classification API fails", async () => {
        const { container } = render(<Home />);
        const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;

        const validWav = new File(["wav-bytes"], "test-clip.wav", { type: "audio/wav" });
        fireEvent.change(fileInput, { target: { files: [validWav] } });

        mockedAxiosPost.mockRejectedValueOnce({
            isAxiosError: true,
            response: { data: { message: "Model prediction failed. Please try again later." } },
        });

        fireEvent.click(screen.getByRole("button", { name: /Analyze Sound/i }));

        await waitFor(() => {
            expect(screen.getByText("Model prediction failed. Please try again later.")).toBeInTheDocument();
        });

        // Clear removes selected file and error
        fireEvent.click(screen.getByRole("button", { name: "Clear selected audio" }));
        expect(screen.queryByText("Model prediction failed. Please try again later.")).not.toBeInTheDocument();
        expect(screen.getByRole("button", { name: /Analyze Sound/i })).toBeDisabled();
    });

    it("switches cleanly to the Record Audio tab", () => {
        render(<Home />);

        fireEvent.click(screen.getByRole("button", { name: /Record Audio/i }));
        expect(screen.getByText("Record live audio")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: /Start Recording/i })).toBeEnabled();
    });

    it("launches the interactive cross-tab guide from the hero Guide button and restores the starting tab", async () => {
        render(<Home />);

        const guideButton = await screen.findByRole("button", { name: "Start Interactive Guide" });
        await waitFor(() => {
            expect(guideButton).toHaveAttribute("aria-disabled", "false");
        });

        fireEvent.click(guideButton);

        await waitFor(() => {
            expect(document.querySelector(".driver-popover")).not.toBeNull();
        });
        expect(document.querySelector(".driver-popover-progress-text")?.textContent).toBe("1 of 6");

        // Advance to Step 5 (Record Live Microphone Audio) and confirm automatic tab switch
        for (let step = 2; step <= 5; step++) {
            fireEvent.click(document.querySelector<HTMLButtonElement>(".driver-popover-next-btn")!);
            await waitFor(() => {
                expect(document.querySelector(".driver-popover-progress-text")?.textContent).toBe(`${step} of 6`);
            });
        }
        expect(screen.getByText("Record live audio")).toBeInTheDocument();

        // Skip finishes tour and returns cleanly to the initial Upload File tab
        fireEvent.click(document.querySelector<HTMLButtonElement>(".driver-popover-skip-btn")!);
        await waitFor(() => {
            expect(document.querySelector(".driver-popover")).toBeNull();
        });
        expect(screen.getByText("Drop your audio file here or click to browse")).toBeInTheDocument();
    });
});
