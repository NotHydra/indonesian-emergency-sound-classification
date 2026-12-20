export type SampleAudioCategory = "ambulance" | "traffic";

export interface SampleAudioItem {
    id: string;
    title: string;
    description: string;
    category: SampleAudioCategory;
    categoryLabel: string;
    fileName: string;
    url: string;
    mimeType: string;
    durationLabel: string;
}

export const SAMPLE_AUDIO_FILES: SampleAudioItem[] = [
    {
        id: "ambulance-1",
        title: "Ambulance Siren #1",
        description: "Yelp emergency siren sweep",
        category: "ambulance",
        categoryLabel: "Ambulance",
        fileName: "ambulance-siren-1.wav",
        url: "/samples/ambulance-siren-1.wav",
        mimeType: "audio/wav",
        durationLabel: "0:03",
    },
    {
        id: "ambulance-2",
        title: "Ambulance Siren #2",
        description: "Rapid priority siren tone",
        category: "ambulance",
        categoryLabel: "Ambulance",
        fileName: "ambulance-siren-2.wav",
        url: "/samples/ambulance-siren-2.wav",
        mimeType: "audio/wav",
        durationLabel: "0:03",
    },
    {
        id: "traffic-1",
        title: "Traffic Noise #1",
        description: "City street ambient noise",
        category: "traffic",
        categoryLabel: "Traffic Noise",
        fileName: "traffic-noise-1.wav",
        url: "/samples/traffic-noise-1.wav",
        mimeType: "audio/wav",
        durationLabel: "0:03",
    },
    {
        id: "traffic-2",
        title: "Traffic Noise #2",
        description: "Highway road & vehicle rumble",
        category: "traffic",
        categoryLabel: "Traffic Noise",
        fileName: "traffic-noise-2.wav",
        url: "/samples/traffic-noise-2.wav",
        mimeType: "audio/wav",
        durationLabel: "0:03",
    },
];
