import { SampleAudioPicker } from "@/components/SampleAudioPicker";
import { SAMPLE_AUDIO_FILES } from "@/data/sampleAudio";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

class MockAudio {
    static instances: MockAudio[] = [];
    src: string;
    currentTime = 0;
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    play = vi.fn().mockResolvedValue(undefined);
    pause = vi.fn();

    constructor(src: string) {
        this.src = src;
        MockAudio.instances.push(this);
    }
}

describe("SampleAudioPicker", () => {
    const originalAudio = globalThis.Audio;

    beforeEach(() => {
        MockAudio.instances = [];
        globalThis.Audio = MockAudio as unknown as typeof Audio;
    });

    afterEach(() => {
        globalThis.Audio = originalAudio;
        vi.restoreAllMocks();
    });

    it("renders all sample items with titles, badges, and actions", () => {
        render(
            <SampleAudioPicker
                samples={SAMPLE_AUDIO_FILES}
                selectedSampleId={null}
                loadingSampleId={null}
                onSelectSample={vi.fn().mockResolvedValue(undefined)}
            />
        );

        for (const sample of SAMPLE_AUDIO_FILES) {
            expect(screen.getByText(sample.title)).toBeInTheDocument();
        }
        expect(screen.getAllByRole("listitem")).toHaveLength(SAMPLE_AUDIO_FILES.length);
    });

    it("supports exclusive inline audio preview and external stop signal", async () => {
        const onPreviewPlay = vi.fn();
        const { rerender } = render(
            <SampleAudioPicker
                samples={SAMPLE_AUDIO_FILES}
                selectedSampleId={null}
                loadingSampleId={null}
                stopPlaybackSignal={0}
                onSelectSample={vi.fn().mockResolvedValue(undefined)}
                onPreviewPlay={onPreviewPlay}
            />
        );

        const previewBtn1 = screen.getByRole("button", { name: "Preview Ambulance Siren #1" });
        fireEvent.click(previewBtn1);

        await waitFor(() => {
            expect(screen.getByRole("button", { name: "Pause Ambulance Siren #1" })).toHaveAttribute("aria-pressed", "true");
        });
        expect(onPreviewPlay).toHaveBeenCalledTimes(1);
        expect(MockAudio.instances[0].play).toHaveBeenCalledTimes(1);

        // Starting a second sample stops the first
        const previewBtn2 = screen.getByRole("button", { name: "Preview Traffic Noise #1" });
        fireEvent.click(previewBtn2);

        await waitFor(() => {
            expect(screen.getByRole("button", { name: "Pause Traffic Noise #1" })).toHaveAttribute("aria-pressed", "true");
        });
        expect(MockAudio.instances[0].pause).toHaveBeenCalledTimes(1);
        expect(MockAudio.instances[1].play).toHaveBeenCalledTimes(1);

        // External stop signal pauses active sample preview
        rerender(
            <SampleAudioPicker
                samples={SAMPLE_AUDIO_FILES}
                selectedSampleId={null}
                loadingSampleId={null}
                stopPlaybackSignal={1}
                onSelectSample={vi.fn().mockResolvedValue(undefined)}
                onPreviewPlay={onPreviewPlay}
            />
        );

        expect(MockAudio.instances[1].pause).toHaveBeenCalledTimes(1);
        expect(screen.getByRole("button", { name: "Preview Traffic Noise #1" })).toHaveAttribute("aria-pressed", "false");
    });

    it("calls onSelectSample when Use is clicked and ignores re-clicking already selected sample", async () => {
        const onSelectSample = vi.fn().mockResolvedValue(undefined);
        const { rerender } = render(
            <SampleAudioPicker samples={SAMPLE_AUDIO_FILES} selectedSampleId={null} loadingSampleId={null} onSelectSample={onSelectSample} />
        );

        fireEvent.click(screen.getByRole("button", { name: "Use Ambulance Siren #1" }));
        expect(onSelectSample).toHaveBeenCalledTimes(1);
        expect(onSelectSample).toHaveBeenCalledWith(SAMPLE_AUDIO_FILES[0]);

        rerender(<SampleAudioPicker samples={SAMPLE_AUDIO_FILES} selectedSampleId="ambulance-1" loadingSampleId={null} onSelectSample={onSelectSample} />);

        const selectedBtn = screen.getByRole("button", { name: "Ambulance Siren #1 selected" });
        expect(selectedBtn).toHaveAttribute("aria-pressed", "true");
        fireEvent.click(selectedBtn);
        expect(onSelectSample).toHaveBeenCalledTimes(1);
    });

    it("reports preview playback failure via onPreviewError", async () => {
        class FailingAudio extends MockAudio {
            play = vi.fn().mockRejectedValue(new Error("Autoplay blocked"));
        }
        globalThis.Audio = FailingAudio as unknown as typeof Audio;

        const onPreviewError = vi.fn();
        render(
            <SampleAudioPicker
                samples={SAMPLE_AUDIO_FILES}
                selectedSampleId={null}
                loadingSampleId={null}
                onSelectSample={vi.fn().mockResolvedValue(undefined)}
                onPreviewError={onPreviewError}
            />
        );

        fireEvent.click(screen.getByRole("button", { name: "Preview Ambulance Siren #1" }));

        await waitFor(() => {
            expect(onPreviewError).toHaveBeenCalledWith("Unable to play preview for Ambulance Siren #1");
        });
    });
});
