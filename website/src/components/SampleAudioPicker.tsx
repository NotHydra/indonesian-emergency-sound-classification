"use client";

import { SampleAudioItem } from "@/data/sampleAudio";
import { MouseEvent, useCallback, useEffect, useRef, useState } from "react";

interface SampleAudioPickerProps {
    samples: SampleAudioItem[];
    selectedSampleId: string | null;
    loadingSampleId: string | null;
    stopPlaybackSignal?: number;
    disabled?: boolean;
    onSelectSample: (sample: SampleAudioItem) => Promise<void>;
    onPreviewPlay?: () => void;
    onPreviewError?: (message: string) => void;
}

export function SampleAudioPicker({
    samples,
    selectedSampleId,
    loadingSampleId,
    stopPlaybackSignal = 0,
    disabled = false,
    onSelectSample,
    onPreviewPlay,
    onPreviewError,
}: SampleAudioPickerProps): JSX.Element {
    const [playingId, setPlayingId] = useState<string | null>(null);
    const audioRef = useRef<HTMLAudioElement | null>(null);

    const stopPlayback = useCallback((): void => {
        if (audioRef.current) {
            audioRef.current.pause();
            audioRef.current.currentTime = 0;
            audioRef.current = null;
        }
        setPlayingId(null);
    }, []);

    useEffect(() => {
        if (stopPlaybackSignal > 0) {
            stopPlayback();
        }
    }, [stopPlaybackSignal, stopPlayback]);

    useEffect(() => {
        return () => {
            stopPlayback();
        };
    }, [stopPlayback]);

    const handleTogglePreview = async (event: MouseEvent<HTMLButtonElement>, sample: SampleAudioItem): Promise<void> => {
        event.stopPropagation();

        if (playingId === sample.id) {
            stopPlayback();
            return;
        }

        stopPlayback();
        onPreviewPlay?.();

        try {
            const audio = new Audio(sample.url);
            audioRef.current = audio;

            audio.onended = () => {
                if (audioRef.current === audio) {
                    setPlayingId(null);
                    audioRef.current = null;
                }
            };

            audio.onerror = () => {
                if (audioRef.current === audio) {
                    setPlayingId(null);
                    audioRef.current = null;
                }
                onPreviewError?.(`Failed to preview ${sample.title}`);
            };

            setPlayingId(sample.id);
            await audio.play();
        } catch {
            stopPlayback();
            onPreviewError?.(`Unable to play preview for ${sample.title}`);
        }
    };

    const handleUseSample = async (sample: SampleAudioItem): Promise<void> => {
        if (disabled || loadingSampleId !== null || selectedSampleId === sample.id) {
            return;
        }
        stopPlayback();
        await onSelectSample(sample);
    };

    return (
        <div className="sample-section" data-guided-tour="home-samples">
            <div className="sample-divider">
                <span>Or try a sample audio</span>
            </div>

            <div className="sample-list" role="list" aria-label="Sample audio files">
                {samples.map((sample) => {
                    const isPlaying = playingId === sample.id;
                    const isSelected = selectedSampleId === sample.id;
                    const isLoadingThis = loadingSampleId === sample.id;
                    const isBusy = disabled || loadingSampleId !== null;

                    return (
                        <div key={sample.id} role="listitem" className={`sample-item ${isSelected ? "is-selected" : ""} ${isPlaying ? "is-playing" : ""}`}>
                            <button
                                type="button"
                                className={`sample-play-btn ${isPlaying ? "is-playing" : ""}`}
                                onClick={(event) => handleTogglePreview(event, sample)}
                                aria-label={isPlaying ? `Pause ${sample.title}` : `Preview ${sample.title}`}
                                aria-pressed={isPlaying}
                                title={isPlaying ? "Pause preview" : "Preview audio"}
                            >
                                <i className={`fas ${isPlaying ? "fa-pause" : "fa-play"}`}></i>
                            </button>

                            <div className="sample-info">
                                <div className="sample-header">
                                    <span className="sample-title">{sample.title}</span>
                                    <span className={`sample-badge ${sample.category}`}>
                                        <i className={`fas ${sample.category === "ambulance" ? "fa-ambulance" : "fa-road"}`}></i>
                                        <span>{sample.categoryLabel}</span>
                                    </span>
                                </div>
                                <div className="sample-meta">
                                    <span className="sample-desc">{sample.description}</span>
                                    <span className="sample-meta-dot" aria-hidden="true">
                                        &middot;
                                    </span>
                                    <span className="sample-duration">{sample.durationLabel}</span>
                                </div>
                            </div>

                            <button
                                type="button"
                                className={`sample-use-btn ${isSelected ? "is-selected" : ""}`}
                                onClick={() => handleUseSample(sample)}
                                disabled={isBusy}
                                aria-pressed={isSelected}
                                aria-label={isSelected ? `${sample.title} selected` : `Use ${sample.title}`}
                            >
                                {isLoadingThis ? (
                                    <span className="loading-spinner sample-spinner"></span>
                                ) : isSelected ? (
                                    <>
                                        <i className="fas fa-check"></i>
                                        <span>Selected</span>
                                    </>
                                ) : (
                                    <>
                                        <i className="fas fa-plus"></i>
                                        <span>Use</span>
                                    </>
                                )}
                            </button>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
