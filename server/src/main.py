import os

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from model_manager import model_manager
from models.classify.controller import router as classify_router
from utilities.auth import verify_api_key
from utilities.history import HistoryLogger

load_dotenv()
HistoryLogger.ensure_initialized()


_DEFAULT_CORS_ORIGINS = [
    "http://localhost:3000",
    "https://ambulance.demo.irswanda.com",
    "https://www.ambulance.demo.irswanda.com",
]


def _get_cors_origins() -> list[str]:
    raw_origins = os.getenv("CORS_ORIGINS", "").strip()
    if not raw_origins:
        return _DEFAULT_CORS_ORIGINS
    origins = [origin.strip() for origin in raw_origins.split(",") if origin.strip()]
    return origins or _DEFAULT_CORS_ORIGINS


app: FastAPI = FastAPI(root_path="/api", dependencies=[Depends(verify_api_key)])


@app.exception_handler(HTTPException)
async def http_exception_handler(_request: Request, exc: HTTPException) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "success": False,
            "status": exc.status_code,
            "message": str(exc.detail),
            "data": None,
        },
    )

app.add_middleware(
    CORSMiddleware,
    allow_origins=_get_cors_origins(),
    allow_credentials=True,
    allow_methods=["POST", "GET"],
    allow_headers=["*"],
)

app.include_router(classify_router)


@app.get("/")
async def main() -> str:
    return "API for ambulance.irswanda.com"


@app.get("/health")
async def health_check() -> dict:
    """Health check endpoint for monitoring and load balancers."""
    
    return {
        "status": "healthy",
        "service": "Indonesian Emergency Sound Classification API Server",
        "model": {
            "is_loaded": model_manager.is_model_loaded(),
            "message": "loaded" if model_manager.is_model_loaded() else "not loaded yet",
        },
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=int(os.getenv("PORT", "3001")))
