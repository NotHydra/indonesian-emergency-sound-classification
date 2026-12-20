import os
import tempfile
import time
from io import BytesIO
from typing import Optional, Tuple

import librosa
import numpy as np
from fastapi import APIRouter, File, Form, Request, UploadFile
from pydub import AudioSegment

from common.enums.response import ResponseStatusEnum
from model_manager import model_manager
from utilities.history import HistoryLogger
from utilities.logger import Logger
from utilities.response import Response
from utilities.submitter import collect_submitter_context

# Configuration
MAX_FILE_SIZE_MB = 10
MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024
ALLOWED_EXTENSIONS = {".wav", ".mp3", ".webm", ".ogg", ".m4a", ".oga"}
ALLOWED_MIME_TYPES = {
    "audio/wav",
    "audio/x-wav",
    "audio/wave",
    "audio/mpeg",
    "audio/mp3",
    "audio/webm",
    "audio/ogg",
    "audio/x-m4a",
    "audio/mp4",
    "application/octet-stream",  # Some browsers send this for audio files
}


async def convert_to_wav(file_content: bytes, original_format: str) -> BytesIO:
    """Convert audio file to WAV format using pydub."""
    try:
        # Create a temporary file to store the original audio
        with tempfile.NamedTemporaryFile(suffix=original_format, delete=False) as temp_input:
            temp_input.write(file_content)
            temp_input_path = temp_input.name

        try:
            # Determine the format based on extension
            format_map = {
                ".mp3": "mp3",
                ".webm": "webm",
                ".ogg": "ogg",
                ".oga": "ogg",
                ".m4a": "m4a",
                ".wav": "wav",
            }
            
            audio_format = format_map.get(original_format.lower(), "wav")
            
            # Load and convert to WAV
            audio = AudioSegment.from_file(temp_input_path, format=audio_format)
            
            # Export to WAV in memory
            wav_buffer = BytesIO()
            audio.export(wav_buffer, format="wav")
            wav_buffer.seek(0)
            
            return wav_buffer
            
        finally:
            # Clean up temporary file
            os.unlink(temp_input_path)
            
    except Exception as e:
        Logger.error(f"[convert_to_wav] Error converting audio: {e}")

        raise ValueError(f"Failed to convert audio file: {str(e)}")


async def load_and_extract_spectrogram(
    audio_data: BytesIO, n_mels: int = 128, n_fft: int = 1024, hop_length: int = 512
) -> Tuple[np.ndarray, Optional[float]]:
    """Extract mel spectrogram and audio duration (seconds) from audio data."""
    y, sr = librosa.load(audio_data, sr=None)
    duration_sec = float(len(y) / sr) if sr and sr > 0 else None

    mel_spec: np.ndarray = librosa.feature.melspectrogram(
        y=y, sr=sr, n_fft=n_fft, hop_length=hop_length, n_mels=n_mels
    )
    mel_spec_db: np.ndarray = librosa.power_to_db(mel_spec, ref=np.max)

    return mel_spec_db, duration_sec


def get_file_extension(filename: str) -> str:
    """Get the file extension from filename."""
    if not filename:
        return ""

    return os.path.splitext(filename)[1].lower()


router: APIRouter = APIRouter(prefix="/classify", tags=["Classify"])


@router.post("/")
async def upload_file(
    request: Request,
    file: UploadFile = File(...),
    metadata: Optional[str] = Form(default=None),
):
    """
    Classify an audio file to detect ambulance sirens.

    Args:
        request: FastAPI Request object (for client IP, proxy/geo headers, and UA)
        file: Audio file to classify (WAV, MP3, WebM, OGG, M4A)
        metadata: Optional JSON string with client-side anonymous telemetry & context

    Returns:
        Classification result with confidence score
    """
    
    start_time = time.time()
    audio_duration_sec: Optional[float] = None
    
    # Extract comprehensive server-side & client-side submitter context
    submitter_context = await collect_submitter_context(request, metadata)
    client_ip = submitter_context["ip"]["ip_address"]
    user_agent = submitter_context["ua"]["user_agent"]
    
    try:
        Logger.debug(f"[/api/classify] Received file: {file.filename}")

        # Get file extension
        file_extension = get_file_extension(file.filename)
        
        # Read file content
        file_content = await file.read()
        file_size = len(file_content)
        
        # Validate file extension
        if file_extension not in ALLOWED_EXTENSIONS:
            Logger.debug(f"[/api/classify] Invalid file extension: {file_extension}")
            
            error_msg = f"Invalid file type. Supported formats: WAV, MP3, WebM, OGG, M4A"
            
            processing_time = (time.time() - start_time) * 1000
            
            HistoryLogger.log_attempt(
                file_name=file.filename or "unknown",
                file_size=file_size,
                audio_format=file_extension,
                client_ip=client_ip,
                user_agent=user_agent,
                success=False,
                error_message=error_msg,
                processing_time_ms=processing_time,
                audio_duration_sec=audio_duration_sec,
                submitter_context=submitter_context,
            )
            
            return Response[None](
                success=False,
                status=ResponseStatusEnum.BAD_REQUEST_400,
                message=error_msg,
                data=None,
            )

        # Validate file size
        if file_size > MAX_FILE_SIZE_BYTES:
            Logger.debug(f"[/api/classify] File too large: {file_size} bytes")
            
            error_msg = f"File too large. Maximum size is {MAX_FILE_SIZE_MB}MB"
            
            processing_time = (time.time() - start_time) * 1000
            
            HistoryLogger.log_attempt(
                file_name=file.filename or "unknown",
                file_size=file_size,
                audio_format=file_extension,
                client_ip=client_ip,
                user_agent=user_agent,
                success=False,
                error_message=error_msg,
                processing_time_ms=processing_time,
                audio_duration_sec=audio_duration_sec,
                submitter_context=submitter_context,
            )
            
            return Response[None](
                success=False,
                status=ResponseStatusEnum.BAD_REQUEST_400,
                message=error_msg,
                data=None,
            )

        if file_size == 0:
            Logger.debug("[/api/classify] Empty file received")
            
            error_msg = "Empty file received"
            
            processing_time = (time.time() - start_time) * 1000
            
            HistoryLogger.log_attempt(
                file_name=file.filename or "unknown",
                file_size=file_size,
                audio_format=file_extension,
                client_ip=client_ip,
                user_agent=user_agent,
                success=False,
                error_message=error_msg,
                processing_time_ms=processing_time,
                audio_duration_sec=audio_duration_sec,
                submitter_context=submitter_context,
            )
            
            return Response[None](
                success=False,
                status=ResponseStatusEnum.BAD_REQUEST_400,
                message=error_msg,
                data=None,
            )

        # Convert to WAV if necessary
        Logger.debug(f"[/api/classify] Processing audio file (format: {file_extension})")
        
        if file_extension != ".wav":
            Logger.debug(f"[/api/classify] Converting {file_extension} to WAV")
            try:
                audio_data = await convert_to_wav(file_content, file_extension)

            except ValueError as e:
                error_msg = str(e)
                
                Logger.error(f"[/api/classify] Conversion error: {error_msg}")
                
                processing_time = (time.time() - start_time) * 1000
                
                HistoryLogger.log_attempt(
                    file_name=file.filename or "unknown",
                    file_size=file_size,
                    audio_format=file_extension,
                    client_ip=client_ip,
                    user_agent=user_agent,
                    success=False,
                    error_message=error_msg,
                    processing_time_ms=processing_time,
                    submitter_context=submitter_context,
                )
                
                return Response[None](
                    success=False,
                    status=ResponseStatusEnum.BAD_REQUEST_400,
                    message=error_msg,
                    data=None,
                )

        else:
            audio_data = BytesIO(file_content)

        # Extract spectrogram
        Logger.debug("[/api/classify] Extracting spectrogram")
        X = []
        max_time_steps: int = 128
        spectrogram, audio_duration_sec = await load_and_extract_spectrogram(audio_data)
        
        if spectrogram.shape[1] < max_time_steps:
            pad_width: int = max_time_steps - spectrogram.shape[1]
            spectrogram_padded: np.ndarray = np.pad(
                spectrogram, ((0, 0), (0, pad_width)), mode="constant"
            )
            
            X.append(spectrogram_padded)

        else:
            X.append(spectrogram[:, :max_time_steps])

        X = np.array(X)
        X = X[..., np.newaxis]

        # Predict
        Logger.debug("[/api/classify] Running prediction")
        try:
            model = model_manager.get_model()
            prediction: np.ndarray = model.predict(X)
            
        except Exception as e:
            error_msg = "Model prediction failed. Please try again later."
            
            Logger.error(f"[/api/classify] Model prediction failed: {e}")
            
            processing_time = (time.time() - start_time) * 1000
            
            HistoryLogger.log_attempt(
                file_name=file.filename or "unknown",
                file_size=file_size,
                audio_format=file_extension,
                client_ip=client_ip,
                user_agent=user_agent,
                success=False,
                error_message=error_msg,
                processing_time_ms=processing_time,
                audio_duration_sec=audio_duration_sec,
                submitter_context=submitter_context,
            )
            
            return Response[None](
                success=False,
                status=ResponseStatusEnum.INTERNAL_SERVER_ERROR_500,
                message=error_msg,
                data=None,
            )
        
        indices: np.intp = np.argmax(prediction)
        
        # Get confidence score (probability for the predicted class)
        confidence: float = float(prediction[0][indices])
        confidence_percent: str = f"{confidence * 100:.1f}%"
        is_ambulance: bool = bool(indices == 0)  # Convert numpy bool to Python bool

        Logger.debug(
            f"[/api/classify] Result: {indices}, {['Ambulance', 'Traffic Noise'][indices]}, Confidence: {confidence_percent}"
        )

        # Log successful classification
        processing_time = (time.time() - start_time) * 1000
        
        Logger.debug("[/api/classify] Logging successful classification")
        
        HistoryLogger.log_attempt(
            file_name=file.filename or "unknown",
            file_size=file_size,
            audio_format=file_extension,
            client_ip=client_ip,
            user_agent=user_agent,
            success=True,
            classification_result=is_ambulance,
            confidence=confidence,
            processing_time_ms=processing_time,
            audio_duration_sec=audio_duration_sec,
            submitter_context=submitter_context,
        )

        # Return response with confidence scores
        return Response[dict](
            success=True,
            status=ResponseStatusEnum.CREATED_201,
            message="Classification successful",
            data={
                "isAmbulance": is_ambulance,
                "confidence": confidence,
                "confidencePercent": confidence_percent,
            },
        )

    except Exception as e:
        Logger.error(f"[/api/classify] Error: {e}")
        
        # Try to log the error attempt with whatever information we have
        try:
            processing_time = (time.time() - start_time) * 1000
            
            HistoryLogger.log_attempt(
                file_name=file.filename or "unknown",
                file_size=file.size if hasattr(file, 'size') else 0,
                audio_format=get_file_extension(file.filename) if file.filename else "unknown",
                client_ip=client_ip,
                user_agent=user_agent,
                success=False,
                error_message=str(e),
                processing_time_ms=processing_time,
                audio_duration_sec=audio_duration_sec,
                submitter_context=submitter_context,
            )
        
        except Exception as log_error:
            Logger.error(f"[/api/classify] Failed to log error: {log_error}")

        return Response[None](
            success=False,
            status=ResponseStatusEnum.INTERNAL_SERVER_ERROR_500,
            message="Internal Server Error. Please try again.",
            data=None,
        )
