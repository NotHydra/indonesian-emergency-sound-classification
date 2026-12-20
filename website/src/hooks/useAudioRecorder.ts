import { useCallback, useEffect, useRef, useState } from "react";

export interface UseAudioRecorderReturn {
    isRecording: boolean;
    isPaused: boolean;
    duration: number;
    audioLevel: number; // Normalized 0..1 live microphone volume
    audioLevels: number[]; // Normalized 0..1 equalizer bars for waveform visualization
    audioBlob: Blob | null;
    audioUrl: string | null;
    error: string | null;
    startRecording: () => Promise<void>;
    stopRecording: () => void;
    resetRecording: () => void;
    isSupported: boolean;
}

interface UseAudioRecorderOptions {
    maxDuration?: number; // Maximum recording duration in seconds
    barCount?: number; // Number of live input level bars
    onMaxDurationReached?: () => void;
}

const PREFERRED_MIME_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];
const DEFAULT_BAR_COUNT = 21;

function createEmptyBars(count: number): number[] {
    return Array.from({ length: count }, () => 0);
}

export function useAudioRecorder(options: UseAudioRecorderOptions = {}): UseAudioRecorderReturn {
    const { maxDuration = 15, barCount = DEFAULT_BAR_COUNT, onMaxDurationReached } = options;

    const [isRecording, setIsRecording] = useState<boolean>(false);
    const [isPaused, setIsPaused] = useState<boolean>(false);
    const [duration, setDuration] = useState<number>(0);
    const [audioLevel, setAudioLevel] = useState<number>(0);
    const [audioLevels, setAudioLevels] = useState<number[]>(() => createEmptyBars(barCount));
    const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
    const [audioUrl, setAudioUrl] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [isSupported, setIsSupported] = useState<boolean>(true);

    const mediaRecorderRef = useRef<MediaRecorder | null>(null);
    const chunksRef = useRef<Blob[]>([]);
    const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const streamRef = useRef<MediaStream | null>(null);
    const audioContextRef = useRef<AudioContext | null>(null);
    const analyserRef = useRef<AnalyserNode | null>(null);
    const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
    const rafRef = useRef<number | null>(null);
    const smoothedLevelRef = useRef<number>(0);
    const isStartingRef = useRef<boolean>(false);
    const onMaxDurationReachedRef = useRef<(() => void) | undefined>(onMaxDurationReached);

    useEffect(() => {
        onMaxDurationReachedRef.current = onMaxDurationReached;
    }, [onMaxDurationReached]);

    // Check browser support on mount
    useEffect(() => {
        if (typeof window !== "undefined") {
            const supported = !!(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === "function" && typeof MediaRecorder !== "undefined");
            setIsSupported(supported);
        }
    }, []);

    // Revoke previous object URL when audioUrl changes or on unmount
    useEffect(() => {
        return () => {
            if (audioUrl) {
                URL.revokeObjectURL(audioUrl);
            }
        };
    }, [audioUrl]);

    const clearTimer = useCallback((): void => {
        if (timerRef.current) {
            clearInterval(timerRef.current);
            timerRef.current = null;
        }
    }, []);

    const stopAudioMeter = useCallback((): void => {
        if (rafRef.current !== null) {
            cancelAnimationFrame(rafRef.current);
            rafRef.current = null;
        }
        if (sourceNodeRef.current) {
            try {
                sourceNodeRef.current.disconnect();
            } catch {
                // Ignore disconnect errors
            }
            sourceNodeRef.current = null;
        }
        if (analyserRef.current) {
            try {
                analyserRef.current.disconnect();
            } catch {
                // Ignore disconnect errors
            }
            analyserRef.current = null;
        }
        if (audioContextRef.current) {
            const ctx = audioContextRef.current;
            audioContextRef.current = null;
            ctx.close().catch(() => {
                // Ignore close errors
            });
        }
        smoothedLevelRef.current = 0;
        setAudioLevel(0);
        setAudioLevels(createEmptyBars(barCount));
    }, [barCount]);

    const stopStreamTracks = useCallback((): void => {
        if (streamRef.current) {
            streamRef.current.getTracks().forEach((track) => track.stop());
            streamRef.current = null;
        }
    }, []);

    const startAudioMeter = useCallback(
        (stream: MediaStream): void => {
            stopAudioMeter();

            if (typeof window === "undefined") return;
            const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
            if (!AudioCtx) return;

            try {
                const audioContext = new AudioCtx();
                if (audioContext.state === "suspended") {
                    audioContext.resume().catch(() => {
                        // Ignore resume error
                    });
                }

                const analyser = audioContext.createAnalyser();
                analyser.fftSize = 256;
                analyser.smoothingTimeConstant = 0.72;

                const source = audioContext.createMediaStreamSource(stream);
                source.connect(analyser);

                audioContextRef.current = audioContext;
                analyserRef.current = analyser;
                sourceNodeRef.current = source;

                const timeData = new Uint8Array(analyser.fftSize);
                const freqData = new Uint8Array(analyser.frequencyBinCount);
                const halfCount = Math.ceil(barCount / 2);

                const updateMeter = (): void => {
                    if (!analyserRef.current) return;

                    // Compute smooth RMS loudness (0..1) from time-domain waveform
                    analyserRef.current.getByteTimeDomainData(timeData);
                    let sumSquares = 0;
                    for (let i = 0; i < timeData.length; i++) {
                        const centered = (timeData[i] - 128) / 128;
                        sumSquares += centered * centered;
                    }
                    const rms = Math.sqrt(sumSquares / timeData.length);
                    // Noise gate + responsive gain so normal speech/siren drives meter naturally
                    const gated = Math.max(0, rms - 0.012);
                    const normalizedLevel = Math.min(1, gated * 3.8);
                    const smoothed = smoothedLevelRef.current * 0.55 + normalizedLevel * 0.45;
                    smoothedLevelRef.current = smoothed;
                    setAudioLevel(smoothed);

                    // Compute symmetric spectrum bars (center = lower/mid energy, edges = higher freq)
                    analyserRef.current.getByteFrequencyData(freqData);
                    // Focus on audible vocal + siren range (~80 Hz to ~6 kHz: bins 1..38 at 44.1/48kHz)
                    const usableBins = Math.min(38, freqData.length - 1);
                    const binsPerBar = Math.max(1, Math.floor(usableBins / halfCount));
                    const halfBars: number[] = [];

                    for (let i = 0; i < halfCount; i++) {
                        const startBin = 1 + i * binsPerBar;
                        const endBin = Math.min(freqData.length, startBin + binsPerBar);
                        let peak = 0;
                        for (let b = startBin; b < endBin; b++) {
                            if (freqData[b] > peak) peak = freqData[b];
                        }
                        const norm = Math.min(1, Math.max(0, (peak / 255 - 0.06) * 1.35));
                        halfBars.push(norm);
                    }

                    // Mirror around center so visualizer expands symmetrically like meeting apps
                    const bars = new Array<number>(barCount);
                    const center = Math.floor(barCount / 2);
                    for (let i = 0; i < barCount; i++) {
                        const dist = Math.abs(i - center);
                        const raw = halfBars[Math.min(dist, halfBars.length - 1)] ?? 0;
                        // Subtle envelope taper toward outer edges
                        const edgeWeight = 1 - (dist / (halfCount + 1)) * 0.25;
                        bars[i] = Math.min(1, raw * edgeWeight);
                    }
                    setAudioLevels(bars);

                    rafRef.current = requestAnimationFrame(updateMeter);
                };

                rafRef.current = requestAnimationFrame(updateMeter);
            } catch {
                // Gracefully degrade if Web Audio API is unavailable
                stopAudioMeter();
            }
        },
        [barCount, stopAudioMeter]
    );

    // Stop active timer, audio meter, recorder, and mic stream strictly on unmount
    useEffect(() => {
        return () => {
            clearTimer();
            stopAudioMeter();
            if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
                try {
                    mediaRecorderRef.current.stop();
                } catch {
                    // Ignore stop error during unmount
                }
            }
            stopStreamTracks();
        };
    }, [clearTimer, stopAudioMeter, stopStreamTracks]);

    const startRecording = useCallback(async (): Promise<void> => {
        if (isStartingRef.current || (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive")) {
            return;
        }

        if (typeof window === "undefined" || typeof navigator.mediaDevices?.getUserMedia !== "function" || typeof MediaRecorder === "undefined") {
            setIsSupported(false);
            setError("Audio recording is not supported in this browser");
            return;
        }

        isStartingRef.current = true;

        try {
            setError(null);
            chunksRef.current = [];

            // Request microphone access
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    channelCount: 1,
                    sampleRate: 44100,
                    echoCancellation: true,
                    noiseSuppression: true,
                },
            });

            streamRef.current = stream;

            // Pick best supported MIME type, falling back to browser default
            const supportedMimeType = PREFERRED_MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
            const mediaRecorder = supportedMimeType ? new MediaRecorder(stream, { mimeType: supportedMimeType }) : new MediaRecorder(stream);
            mediaRecorderRef.current = mediaRecorder;

            mediaRecorder.ondataavailable = (event: BlobEvent) => {
                if (event.data.size > 0) {
                    chunksRef.current.push(event.data);
                }
            };

            mediaRecorder.onstop = () => {
                clearTimer();
                stopAudioMeter();
                stopStreamTracks();
                setIsRecording(false);
                setIsPaused(false);

                const resolvedMimeType = mediaRecorder.mimeType || supportedMimeType || "audio/webm";
                const blob = new Blob(chunksRef.current, { type: resolvedMimeType });

                if (blob.size === 0) {
                    setAudioBlob(null);
                    setAudioUrl(null);
                    setError("Recording was too short. Please record for at least a moment.");
                    return;
                }

                setAudioBlob(blob);
                const url = URL.createObjectURL(blob);
                setAudioUrl(url);
            };

            mediaRecorder.onerror = () => {
                clearTimer();
                stopAudioMeter();
                stopStreamTracks();
                setError("Recording error occurred. Please try again.");
                setIsRecording(false);
                setIsPaused(false);
            };

            // Clear previous recording state before starting
            setAudioBlob(null);
            setAudioUrl(null);
            setDuration(0);

            // Start live microphone input level metering
            startAudioMeter(stream);

            // Start recording
            mediaRecorder.start(100);
            setIsRecording(true);

            // Start duration timer
            const startTime = Date.now();
            timerRef.current = setInterval(() => {
                const elapsed = Math.floor((Date.now() - startTime) / 1000);
                setDuration(Math.min(elapsed, maxDuration));

                if (elapsed >= maxDuration) {
                    clearTimer();
                    if (mediaRecorder.state !== "inactive") {
                        mediaRecorder.stop();
                    }
                    onMaxDurationReachedRef.current?.();
                }
            }, 100);
        } catch (err) {
            clearTimer();
            stopAudioMeter();
            stopStreamTracks();

            if (err instanceof Error) {
                if (err.name === "NotAllowedError") {
                    setError("Microphone access denied. Please allow microphone access to record audio.");
                } else if (err.name === "NotFoundError") {
                    setError("No microphone found. Please connect a microphone.");
                } else {
                    setError(`Failed to start recording: ${err.message}`);
                }
            } else {
                setError("Failed to start recording");
            }
            setIsRecording(false);
        } finally {
            isStartingRef.current = false;
        }
    }, [maxDuration, clearTimer, startAudioMeter, stopAudioMeter, stopStreamTracks]);

    const stopRecording = useCallback((): void => {
        clearTimer();

        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
            mediaRecorderRef.current.stop();
        } else {
            stopAudioMeter();
            stopStreamTracks();
            setIsRecording(false);
            setIsPaused(false);
        }
    }, [clearTimer, stopAudioMeter, stopStreamTracks]);

    const resetRecording = useCallback((): void => {
        clearTimer();
        stopAudioMeter();

        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
            mediaRecorderRef.current.onstop = null;
            mediaRecorderRef.current.stop();
        }
        stopStreamTracks();

        setIsRecording(false);
        setIsPaused(false);
        setDuration(0);
        setAudioBlob(null);
        setAudioUrl(null);
        setError(null);
        chunksRef.current = [];
    }, [clearTimer, stopAudioMeter, stopStreamTracks]);

    return {
        isRecording,
        isPaused,
        duration,
        audioLevel,
        audioLevels,
        audioBlob,
        audioUrl,
        error,
        startRecording,
        stopRecording,
        resetRecording,
        isSupported,
    };
}
