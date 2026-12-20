import { SAMPLE_AUDIO_FILES } from "@/data/sampleAudio";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const PUBLIC_DIR = path.resolve(__dirname, "../../public");

describe("SAMPLE_AUDIO_FILES manifest & bundled WAV assets", () => {
    it("defines unique sample items covering ambulance and traffic categories", () => {
        expect(SAMPLE_AUDIO_FILES.length).toBeGreaterThanOrEqual(4);

        const ids = SAMPLE_AUDIO_FILES.map((s) => s.id);
        const urls = SAMPLE_AUDIO_FILES.map((s) => s.url);
        expect(new Set(ids).size).toBe(ids.length);
        expect(new Set(urls).size).toBe(urls.length);

        const categories = new Set(SAMPLE_AUDIO_FILES.map((s) => s.category));
        expect(categories.has("ambulance")).toBe(true);
        expect(categories.has("traffic")).toBe(true);
    });

    it("backs every sample entry with a valid 44.1 kHz mono PCM WAV file", () => {
        for (const sample of SAMPLE_AUDIO_FILES) {
            const diskPath = path.join(PUBLIC_DIR, sample.url.replace(/^\//, ""));
            expect(fs.existsSync(diskPath), `Missing sample file at ${diskPath}`).toBe(true);

            const buf = fs.readFileSync(diskPath);
            expect(buf.length).toBeGreaterThan(44);
            expect(buf.toString("ascii", 0, 4)).toBe("RIFF");
            expect(buf.toString("ascii", 8, 12)).toBe("WAVE");

            const audioFormat = buf.readUInt16LE(20);
            const numChannels = buf.readUInt16LE(22);
            const sampleRate = buf.readUInt32LE(24);

            expect(audioFormat).toBe(1); // PCM
            expect(numChannels).toBe(1); // Mono
            expect(sampleRate).toBe(44100); // Matches model training sample rate
        }
    });
});
