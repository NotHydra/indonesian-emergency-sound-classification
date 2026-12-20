"use client";

import { GuidedTourTrigger, HOME_GUIDED_TOUR, type GuidedTourStep } from "@/components/guided-tour";
import { SampleAudioPicker } from "@/components/SampleAudioPicker";
import { SAMPLE_AUDIO_FILES, SampleAudioItem } from "@/data/sampleAudio";
import { useAudioRecorder } from "@/hooks/useAudioRecorder";
import { ApiResponse, ClassificationResult } from "@/types/response";
import { collectSubmitterMetadata, SubmissionInputSource } from "@/utilities/submitterMetadata";
import axios from "axios";
import Head from "next/head";
import { ChangeEvent, DragEvent, SyntheticEvent, useCallback, useEffect, useRef, useState } from "react";

type TabType = "upload" | "record";

// Constants
const MAX_FILE_SIZE_MB = 10;
const MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024;
const MAX_RECORDING_DURATION = 15;
const ALLOWED_EXTENSIONS = [".wav", ".mp3", ".webm", ".ogg", ".m4a"];
const ALLOWED_MIME_TYPES = ["audio/wav", "audio/x-wav", "audio/wave", "audio/mpeg", "audio/mp3", "audio/webm", "audio/ogg", "audio/x-m4a", "audio/mp4"];

export default function Home(): JSX.Element {
    const classificationURL: string = process.env.NEXT_PUBLIC_CLASSIFICATION_URL || "http://localhost:3001/api/classify";

    // Tab state
    const [activeTab, setActiveTab] = useState<TabType>("upload");

    // File upload state
    const [file, setFile] = useState<File | null>(null);
    const [fileName, setFileName] = useState<string>("");
    const [selectedSampleId, setSelectedSampleId] = useState<string | null>(null);
    const [loadingSampleId, setLoadingSampleId] = useState<string | null>(null);
    const [uploadPreviewUrl, setUploadPreviewUrl] = useState<string | null>(null);
    const [stopSampleSignal, setStopSampleSignal] = useState<number>(0);
    const [isDragOver, setIsDragOver] = useState<boolean>(false);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const uploadAudioRef = useRef<HTMLAudioElement>(null);

    // Manage object URL for uploaded/selected audio preview
    useEffect(() => {
        if (!file) {
            setUploadPreviewUrl(null);
            return;
        }

        const objectUrl = URL.createObjectURL(file);
        setUploadPreviewUrl(objectUrl);

        return () => {
            URL.revokeObjectURL(objectUrl);
        };
    }, [file]);

    // Recording state
    const {
        isRecording,
        duration: recordingDuration,
        audioLevel,
        audioLevels,
        audioBlob,
        audioUrl,
        error: recordingError,
        startRecording,
        stopRecording,
        resetRecording,
        isSupported: isRecordingSupported,
    } = useAudioRecorder({
        maxDuration: MAX_RECORDING_DURATION,
        onMaxDurationReached: () => {
            // Recording automatically stops
        },
    });

    // Submission state
    const [isLoading, setIsLoading] = useState<boolean>(false);
    const [error, setError] = useState<string | null>(null);

    // Result state
    const [showResult, setShowResult] = useState<boolean>(false);
    const [result, setResult] = useState<ClassificationResult | null>(null);
    const [analyzedLabel, setAnalyzedLabel] = useState<string>("");

    // Close modal on Escape key
    useEffect(() => {
        if (!showResult) return;

        const handleKeyDown = (event: KeyboardEvent): void => {
            if (event.key === "Escape") {
                setShowResult(false);
                setResult(null);
            }
        };

        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [showResult]);

    // Helpers
    const formatDuration = (seconds: number): string => {
        const mins = Math.floor(seconds / 60);
        const secs = seconds % 60;
        return `${mins}:${secs.toString().padStart(2, "0")}`;
    };

    const getConfidenceLevel = (confidence: number): "high" | "medium" | "low" => {
        if (confidence >= 0.8) return "high";
        if (confidence >= 0.5) return "medium";
        return "low";
    };

    const validateFile = (fileToValidate: File): string | null => {
        // Check file size
        if (fileToValidate.size > MAX_FILE_SIZE_BYTES) {
            return `File too large. Maximum size is ${MAX_FILE_SIZE_MB}MB`;
        }

        // Check file type
        const extension = "." + fileToValidate.name.split(".").pop()?.toLowerCase();
        const isValidExtension = ALLOWED_EXTENSIONS.includes(extension);
        const isValidMimeType = ALLOWED_MIME_TYPES.includes(fileToValidate.type);

        if (!isValidExtension && !isValidMimeType) {
            return "Invalid file type. Supported formats: WAV, MP3, WebM, OGG, M4A";
        }

        return null;
    };

    const truncateFileName = (name: string, maxLength: number = 40): string => {
        if (name.length <= maxLength) return name;
        const extension = name.split(".").pop() || "";
        const nameWithoutExt = name.slice(0, name.lastIndexOf("."));
        const truncatedName = nameWithoutExt.slice(0, maxLength - extension.length - 4);
        return `${truncatedName}...${extension}`;
    };

    // File handlers
    const handleFileSelect = useCallback((selectedFile: File, sampleId: string | null = null) => {
        const validationError = validateFile(selectedFile);
        if (validationError) {
            setError(validationError);
            return;
        }

        setFile(selectedFile);
        setFileName(truncateFileName(selectedFile.name));
        setSelectedSampleId(sampleId);
        setError(null);
    }, []);

    const handleSelectSample = useCallback(
        async (sample: SampleAudioItem): Promise<void> => {
            try {
                setLoadingSampleId(sample.id);
                setError(null);

                const response = await fetch(sample.url);
                if (!response.ok) {
                    throw new Error(`HTTP ${response.status}`);
                }

                const blob = await response.blob();
                const sampleFile = new File([blob], sample.fileName, {
                    type: sample.mimeType || blob.type || "audio/wav",
                });

                if (fileInputRef.current) {
                    fileInputRef.current.value = "";
                }

                handleFileSelect(sampleFile, sample.id);
            } catch {
                setError(`Failed to load sample "${sample.title}". Please try again.`);
            } finally {
                setLoadingSampleId(null);
            }
        },
        [handleFileSelect]
    );

    const handleFileChange = (event: ChangeEvent<HTMLInputElement>): void => {
        const files = event.target.files;
        if (files && files.length > 0) {
            handleFileSelect(files[0]);
        }
    };

    const handleDragOver = (event: DragEvent<HTMLDivElement>): void => {
        event.preventDefault();
        setIsDragOver(true);
    };

    const handleDragLeave = (event: DragEvent<HTMLDivElement>): void => {
        event.preventDefault();
        setIsDragOver(false);
    };

    const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
        event.preventDefault();
        setIsDragOver(false);

        const files = event.dataTransfer.files;
        if (files && files.length > 0) {
            handleFileSelect(files[0]);
        }
    };

    const handleUploadZoneClick = (): void => {
        fileInputRef.current?.click();
    };

    const clearFile = (): void => {
        if (uploadAudioRef.current) {
            uploadAudioRef.current.pause();
        }
        setFile(null);
        setFileName("");
        setSelectedSampleId(null);
        setError(null);
        if (fileInputRef.current) {
            fileInputRef.current.value = "";
        }
    };

    const handleSamplePreviewPlay = useCallback((): void => {
        if (uploadAudioRef.current) {
            uploadAudioRef.current.pause();
        }
    }, []);

    const handleUploadAudioPlay = useCallback((): void => {
        setStopSampleSignal((prev) => prev + 1);
    }, []);

    const getRecordingFileName = (mimeType: string): string => {
        const normalized = mimeType.toLowerCase();
        if (normalized.includes("mp4") || normalized.includes("m4a")) return "recording.m4a";
        if (normalized.includes("ogg")) return "recording.ogg";
        if (normalized.includes("wav")) return "recording.wav";
        return "recording.webm";
    };

    const handleRecordedAudioMetadata = (event: SyntheticEvent<HTMLAudioElement>): void => {
        const audio = event.currentTarget;
        if (!Number.isFinite(audio.duration)) {
            audio.currentTime = 1e101;
            const handleSeekReset = (): void => {
                audio.removeEventListener("timeupdate", handleSeekReset);
                audio.currentTime = 0;
            };
            audio.addEventListener("timeupdate", handleSeekReset);
        }
    };

    const handleTabChange = (nextTab: TabType): void => {
        if (nextTab === activeTab) return;
        if (activeTab === "record" && isRecording) {
            stopRecording();
        }
        setError(null);
        setActiveTab(nextTab);
    };

    const handleTourTabSwitch = useCallback((nextTab: string): void => {
        if (nextTab === "upload" || nextTab === "record") {
            setError(null);
            setActiveTab(nextTab);
        }
    }, []);

    const isTourStepEligible = useCallback((step: GuidedTourStep): boolean => step.tab !== "record" || isRecordingSupported, [isRecordingSupported]);

    // Recording handlers
    const handleStartRecording = async (): Promise<void> => {
        setError(null);
        await startRecording();
    };

    const handleStopRecording = (): void => {
        stopRecording();
    };

    const handleResetRecording = (): void => {
        resetRecording();
        setError(null);
    };

    const handleReRecord = async (): Promise<void> => {
        resetRecording();
        setError(null);
        await startRecording();
    };

    // Submit handler
    const handleSubmit = async (): Promise<void> => {
        try {
            setIsLoading(true);
            setError(null);

            let audioData: Blob | File | null = null;
            let audioFileName = "audio.wav";

            if (activeTab === "upload") {
                if (!file) {
                    setError("Please select a file to analyze");
                    setIsLoading(false);
                    return;
                }
                audioData = file;
                audioFileName = file.name;
            } else {
                if (!audioBlob) {
                    setError("Please record audio first");
                    setIsLoading(false);
                    return;
                }
                audioData = audioBlob;
                audioFileName = getRecordingFileName(audioBlob.type);
            }

            const inputSource: SubmissionInputSource = activeTab === "record" ? "record" : selectedSampleId ? "sample" : "upload";
            const metadata = await collectSubmitterMetadata({
                inputSource,
                sampleId: activeTab === "upload" ? selectedSampleId : null,
            });

            const formData = new FormData();
            formData.append("file", audioData, audioFileName);
            formData.append("metadata", JSON.stringify(metadata));

            const response = await axios.post<ApiResponse<ClassificationResult | null>>(classificationURL, formData, {
                headers: {
                    "Content-Type": "multipart/form-data",
                },
            });

            if (response.data.success && response.data.data) {
                const selectedSample = SAMPLE_AUDIO_FILES.find((s) => s.id === selectedSampleId);
                setAnalyzedLabel(activeTab === "record" ? "Recorded Audio" : selectedSample ? `${selectedSample.title} (${audioFileName})` : audioFileName);
                setResult(response.data.data);
                setShowResult(true);
            } else {
                setError(response.data.message || "Classification failed");
            }
        } catch (err) {
            if (axios.isAxiosError(err)) {
                const message = err.response?.data?.message || "Failed to analyze audio. Please try again.";
                setError(message);
            } else {
                setError("An unexpected error occurred. Please try again.");
            }
        } finally {
            setIsLoading(false);
        }
    };

    // Modal handlers
    const handleCloseResult = (): void => {
        setShowResult(false);
        setResult(null);
    };

    // Check if submit is enabled
    const canSubmit = !isLoading && ((activeTab === "upload" && file !== null) || (activeTab === "record" && !isRecording && audioBlob !== null));
    const activeError = error || (activeTab === "record" ? recordingError : null);

    return (
        <>
            <Head>
                <meta name="viewport" content="width=device-width, initial-scale=1" />
                <meta name="description" content="Classify emergency sounds using AI. Upload or record audio to detect ambulance sirens." />
                <title>Indonesian Emergency Sound Classification</title>
            </Head>

            <main className="hero home is-fullheight">
                <header className="hero-head hero-toolbar">
                    <GuidedTourTrigger
                        tour={HOME_GUIDED_TOUR}
                        enabled={!isRecording && !showResult && !isLoading}
                        activeTab={activeTab}
                        onSwitchTab={handleTourTabSwitch}
                        isStepEligible={isTourStepEligible}
                        autoStartOnFirstVisit
                    />
                </header>

                <div className="hero-body">
                    <div className="container">
                        <div className="hero-intro" data-guided-tour="home-intro">
                            <h1 className="main-title">
                                <i className="fas fa-ambulance" style={{ marginRight: "0.75rem" }}></i>
                                Indonesian Emergency Sound Classification
                            </h1>
                            <p className="main-subtitle">Upload or record audio to detect emergency sounds</p>
                        </div>

                        <div className="main-card">
                            {/* Tab Navigation */}
                            <div className="tab-navigation" data-guided-tour="home-tabs">
                                <button
                                    type="button"
                                    className={`tab-button ${activeTab === "upload" ? "active" : ""}`}
                                    onClick={() => handleTabChange("upload")}
                                >
                                    <i className="fas fa-file-audio"></i>
                                    <span>Upload File</span>
                                </button>
                                <button
                                    type="button"
                                    className={`tab-button ${activeTab === "record" ? "active" : ""}`}
                                    onClick={() => handleTabChange("record")}
                                    disabled={!isRecordingSupported}
                                >
                                    <i className="fas fa-microphone"></i>
                                    <span>Record Audio</span>
                                </button>
                            </div>

                            {/* Error Message */}
                            {activeError && (
                                <div className="error-message">
                                    <i className="fas fa-exclamation-circle"></i>
                                    <span>{activeError}</span>
                                </div>
                            )}

                            {/* Upload Tab */}
                            {activeTab === "upload" && (
                                <div data-guided-tour="home-upload-zone">
                                    <input
                                        ref={fileInputRef}
                                        type="file"
                                        accept=".wav,.mp3,.webm,.ogg,.m4a,audio/*"
                                        onChange={handleFileChange}
                                        style={{ display: "none" }}
                                    />

                                    {!file ? (
                                        <div
                                            className={`upload-zone ${isDragOver ? "drag-over" : ""}`}
                                            onClick={handleUploadZoneClick}
                                            onDragOver={handleDragOver}
                                            onDragLeave={handleDragLeave}
                                            onDrop={handleDrop}
                                        >
                                            <div className="upload-icon">
                                                <i className="fas fa-cloud-upload-alt"></i>
                                            </div>
                                            <p className="upload-text">Drop your audio file here or click to browse</p>
                                            <p className="upload-hint">Supports WAV, MP3, WebM, OGG, M4A (max {MAX_FILE_SIZE_MB}MB)</p>
                                        </div>
                                    ) : (
                                        <div
                                            className={`selected-file-card ${isDragOver ? "drag-over" : ""}`}
                                            onDragOver={handleDragOver}
                                            onDragLeave={handleDragLeave}
                                            onDrop={handleDrop}
                                        >
                                            <div className="selected-file-header">
                                                <div className="selected-file-meta">
                                                    <div className="selected-file-icon">
                                                        <i className="fas fa-file-audio"></i>
                                                    </div>
                                                    <div className="selected-file-details">
                                                        <div className="selected-file-status">
                                                            <span>{selectedSampleId ? "Sample audio loaded" : "File selected"}</span>
                                                            {selectedSampleId && <span className="sample-selected-tag">Sample</span>}
                                                        </div>
                                                        <div className="selected-file-name" title={file.name}>
                                                            {fileName}
                                                        </div>
                                                    </div>
                                                </div>

                                                <div className="selected-file-actions">
                                                    <button
                                                        type="button"
                                                        className="btn-inline"
                                                        onClick={handleUploadZoneClick}
                                                        disabled={isLoading}
                                                        title="Choose a different file"
                                                    >
                                                        <i className="fas fa-folder-open"></i>
                                                        <span>Change</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="btn-inline btn-inline-danger"
                                                        onClick={clearFile}
                                                        disabled={isLoading}
                                                        aria-label="Clear selected audio"
                                                        title="Remove file"
                                                    >
                                                        <i className="fas fa-times"></i>
                                                        <span>Clear</span>
                                                    </button>
                                                </div>
                                            </div>

                                            {uploadPreviewUrl && (
                                                <div className="selected-file-preview">
                                                    <audio
                                                        ref={uploadAudioRef}
                                                        controls
                                                        controlsList="nodownload noplaybackrate"
                                                        src={uploadPreviewUrl}
                                                        onPlay={handleUploadAudioPlay}
                                                    />
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Record Tab */}
                            {activeTab === "record" && (
                                <div className="recording-section" data-guided-tour="home-record-panel">
                                    {!isRecordingSupported ? (
                                        <div className="error-message">
                                            <i className="fas fa-exclamation-triangle"></i>
                                            <span>Audio recording is not supported in this browser</span>
                                        </div>
                                    ) : isRecording ? (
                                        <div className="record-panel is-recording">
                                            <div className="record-live-header">
                                                <div className="record-live-status">
                                                    <span className="record-live-dot" aria-hidden="true"></span>
                                                    <span className="record-live-label">{audioLevel >= 0.05 ? "Sound detected" : "Listening..."}</span>
                                                </div>
                                                <div className="record-live-timer">
                                                    {formatDuration(recordingDuration)} / {formatDuration(MAX_RECORDING_DURATION)}
                                                </div>
                                            </div>

                                            <div className="record-meter-stage" aria-label="Live microphone input level">
                                                <div className="mic-meter-orb">
                                                    <span
                                                        className="mic-meter-ring mic-meter-ring-outer"
                                                        style={{
                                                            transform: `scale(${1 + audioLevel * 0.55})`,
                                                            opacity: 0.1 + audioLevel * 0.35,
                                                        }}
                                                        aria-hidden="true"
                                                    ></span>
                                                    <span
                                                        className="mic-meter-ring mic-meter-ring-inner"
                                                        style={{
                                                            transform: `scale(${1 + audioLevel * 0.3})`,
                                                            opacity: 0.2 + audioLevel * 0.45,
                                                        }}
                                                        aria-hidden="true"
                                                    ></span>
                                                    <div className={`mic-meter-core ${audioLevel >= 0.05 ? "is-active" : ""}`}>
                                                        <i className="fas fa-microphone"></i>
                                                    </div>
                                                </div>

                                                <div className="record-waveform" aria-hidden="true">
                                                    {audioLevels.map((level, index) => (
                                                        <span
                                                            key={index}
                                                            className={`record-waveform-bar ${level >= 0.08 ? "is-active" : ""}`}
                                                            style={{
                                                                height: `${Math.round(14 + level * 86)}%`,
                                                            }}
                                                        ></span>
                                                    ))}
                                                </div>
                                            </div>

                                            <div
                                                className="record-progress-track"
                                                role="progressbar"
                                                aria-valuenow={recordingDuration}
                                                aria-valuemin={0}
                                                aria-valuemax={MAX_RECORDING_DURATION}
                                            >
                                                <div
                                                    className="record-progress-fill"
                                                    style={{ width: `${Math.min(100, (recordingDuration / MAX_RECORDING_DURATION) * 100)}%` }}
                                                ></div>
                                            </div>

                                            <div className="record-actions">
                                                <button type="button" className="btn-record-stop" onClick={handleStopRecording}>
                                                    <i className="fas fa-stop"></i>
                                                    <span>Stop Recording</span>
                                                </button>
                                            </div>
                                        </div>
                                    ) : audioBlob && audioUrl ? (
                                        <div className="selected-file-card">
                                            <div className="selected-file-header">
                                                <div className="selected-file-meta">
                                                    <div className="selected-file-icon">
                                                        <i className="fas fa-microphone"></i>
                                                    </div>
                                                    <div className="selected-file-details">
                                                        <div className="selected-file-status">
                                                            <span>Recording ready</span>
                                                            <span className="sample-selected-tag">{formatDuration(recordingDuration)}</span>
                                                        </div>
                                                        <div className="selected-file-name">Recorded Audio</div>
                                                    </div>
                                                </div>

                                                <div className="selected-file-actions">
                                                    <button
                                                        type="button"
                                                        className="btn-inline"
                                                        onClick={handleReRecord}
                                                        disabled={isLoading}
                                                        title="Record a new audio clip"
                                                    >
                                                        <i className="fas fa-redo"></i>
                                                        <span>Re-record</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="btn-inline btn-inline-danger"
                                                        onClick={handleResetRecording}
                                                        disabled={isLoading}
                                                        aria-label="Clear recording"
                                                        title="Remove recording"
                                                    >
                                                        <i className="fas fa-times"></i>
                                                        <span>Clear</span>
                                                    </button>
                                                </div>
                                            </div>

                                            <div className="selected-file-preview">
                                                <audio
                                                    controls
                                                    controlsList="nodownload noplaybackrate"
                                                    src={audioUrl}
                                                    onLoadedMetadata={handleRecordedAudioMetadata}
                                                />
                                            </div>
                                        </div>
                                    ) : (
                                        <div className="record-panel">
                                            <div className="record-ready-icon">
                                                <i className="fas fa-microphone"></i>
                                            </div>
                                            <p className="record-ready-title">Record live audio</p>
                                            <p className="record-ready-hint">
                                                Up to {MAX_RECORDING_DURATION} seconds &middot; Captures live sound from your microphone
                                            </p>
                                            <div className="record-actions">
                                                <button type="button" className="btn-danger" onClick={handleStartRecording} disabled={isLoading}>
                                                    <i className="fas fa-circle"></i>
                                                    <span>Start Recording</span>
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Submit Button */}
                            <button type="button" className="btn-primary" data-guided-tour="home-analyze-button" onClick={handleSubmit} disabled={!canSubmit}>
                                {isLoading ? (
                                    <>
                                        <span className="loading-spinner"></span>
                                        <span>Analyzing...</span>
                                    </>
                                ) : (
                                    <>
                                        <i className="fas fa-search"></i>
                                        <span>Analyze Sound</span>
                                    </>
                                )}
                            </button>

                            {/* Sample Audio Picker (inline in Upload tab, cleanly below primary CTA) */}
                            {activeTab === "upload" && (
                                <SampleAudioPicker
                                    samples={SAMPLE_AUDIO_FILES}
                                    selectedSampleId={selectedSampleId}
                                    loadingSampleId={loadingSampleId}
                                    stopPlaybackSignal={stopSampleSignal}
                                    disabled={isLoading}
                                    onSelectSample={handleSelectSample}
                                    onPreviewPlay={handleSamplePreviewPlay}
                                    onPreviewError={setError}
                                />
                            )}
                        </div>
                    </div>
                </div>
            </main>

            {/* Result Modal */}
            <div className={`result-modal ${showResult ? "is-active" : ""}`} role="dialog" aria-modal="true" aria-labelledby="result-modal-title">
                <div className="result-modal-backdrop" onClick={handleCloseResult}></div>
                <div className="result-modal-content">
                    <button type="button" className="result-modal-close" onClick={handleCloseResult} aria-label="Close result">
                        <i className="fas fa-times"></i>
                    </button>

                    {result && (
                        <>
                            <div className={`result-icon ${result.isAmbulance ? "success" : "danger"}`}>
                                <i className={`fas ${result.isAmbulance ? "fa-ambulance" : "fa-volume-mute"}`}></i>
                            </div>

                            <h2 id="result-modal-title" className="result-title">
                                {result.isAmbulance ? "Ambulance Siren Detected!" : "No Ambulance Siren"}
                            </h2>

                            <p className="result-message">
                                {result.isAmbulance
                                    ? "The audio contains an emergency ambulance siren."
                                    : "No emergency ambulance siren was detected in the audio."}
                            </p>

                            {analyzedLabel && (
                                <div className="result-file-badge" title={analyzedLabel}>
                                    <i className="fas fa-file-audio"></i>
                                    <span>{analyzedLabel}</span>
                                </div>
                            )}

                            <div className="confidence-meter">
                                <div className="confidence-label">Confidence Level</div>
                                <div className="confidence-bar-container">
                                    <div
                                        className={`confidence-bar ${getConfidenceLevel(result.confidence)}`}
                                        style={{ width: `${result.confidence * 100}%` }}
                                    ></div>
                                </div>
                                <div className={`confidence-value ${getConfidenceLevel(result.confidence)}`}>{result.confidencePercent}</div>
                            </div>

                            <button type="button" className="btn-secondary" onClick={handleCloseResult} style={{ width: "100%" }}>
                                <i className="fas fa-times"></i>
                                <span>Close</span>
                            </button>
                        </>
                    )}
                </div>
            </div>

            {/* Footer */}
            <footer className="footer">
                <div className="content has-text-centered">
                    <div className="is-size-3 mb-2">
                        <a
                            className="footer-link"
                            href="https://github.com/NotHydra/indonesian-emergency-sound-classification"
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label="GitHub repository"
                        >
                            <i className="fa-brands fa-github"></i>
                        </a>
                    </div>

                    <p>
                        <strong>
                            Copyright &copy; {new Date().getFullYear()} -{" "}
                            <a className="footer-link" href="https://itk.ac.id" target="_blank" rel="noopener noreferrer">
                                ITK
                            </a>{" "}
                            -{" "}
                            <a className="footer-link" href="https://if.itk.ac.id" target="_blank" rel="noopener noreferrer">
                                IF
                            </a>{" "}
                            - Indonesian Emergency Sound Classification - All Rights Reserved
                        </strong>
                    </p>
                    <p className="footer-notice">Anonymous usage, device, and network metadata is logged for research and demo analytics.</p>
                </div>
            </footer>
        </>
    );
}
