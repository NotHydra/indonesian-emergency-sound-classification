export interface TourStepCopy {
    title: string;
    description: string;
}

export const TOUR_COPY = {
    ui: {
        pageGuide: "Interactive Guide",
        triggerLabel: "Guide",
        start: "Start {label}",
        learn: "Take an interactive walkthrough",
        unavailable: "Finish the current action before starting the guide",
        none: "No guide available for this view",
        progress: "{current} of {total}",
        previous: "Back",
        next: "Next",
        done: "Done",
        skip: "Skip",
        close: "Close guide",
    },
    home: {
        label: "Interactive Guide",
        intro: {
            title: "Indonesian Emergency Sound Classification",
            description:
                "Welcome! This AI-powered tool analyzes audio clips to detect Indonesian emergency ambulance sirens. Follow this quick walkthrough to explore every feature.",
        },
        tabs: {
            title: "Choose Your Audio Input Mode",
            description:
                "Switch between uploading an existing audio file or recording live sound directly from your microphone. This guide will walk you through both modes.",
        },
        uploadZone: {
            title: "Upload or Drop an Audio File",
            description:
                "Drag and drop an audio clip here, or click to browse from your device. Supports WAV, MP3, WebM, OGG, and M4A files up to 10 MB with built-in playback preview.",
        },
        samples: {
            title: "Try Built-In Sample Audio",
            description:
                "No audio clip handy? Preview bundled Indonesian ambulance sirens and street traffic recordings right here, then click Use to load one straight into the analyzer.",
        },
        recordPanel: {
            title: "Record Live Microphone Audio",
            description:
                "Capture up to 15 seconds of live sound from your microphone with a real-time input level meter and waveform. Preview or re-record your clip before running analysis.",
        },
        analyzeButton: {
            title: "Run AI Sound Analysis",
            description:
                "Once an audio file, sample, or live recording is ready, click Analyze Sound to classify it with the CNN model and view the detection result and confidence score. Replay this guide anytime from the Guide button at the top right.",
        },
    },
} as const;

function lookupCopy(root: Record<string, unknown>, path: string): string | undefined {
    let current: unknown = root;

    for (const segment of path.split(".")) {
        if (current === null || typeof current !== "object" || !(segment in current)) {
            return undefined;
        }
        current = (current as Record<string, unknown>)[segment];
    }

    return typeof current === "string" ? current : undefined;
}

export function getTourCopy(key: string): string {
    return lookupCopy(TOUR_COPY as unknown as Record<string, unknown>, key) ?? key;
}

export function formatTourCopy(key: string, params: Record<string, string | number>): string {
    let text = getTourCopy(key);

    for (const [param, value] of Object.entries(params)) {
        text = text.replaceAll(`{${param}}`, String(value));
    }

    return text;
}
