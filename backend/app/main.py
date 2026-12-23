import os
from contextlib import asynccontextmanager
from pathlib import Path
from dotenv import load_dotenv
import sqlite3

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from .api.health import router as health_router
from .api.ai import router as ai_router
from .api.tasks import router as task_router
from .api.executions import router as execution_router
from .api.vision import router as vision_router
from .api.calibration import router as calibration_router
from .database import Database
from .vision.service import Vision
from .vision.calibration import IntrinsicsCalibration
from .api.hardware import router as hardware_router
from .hardware.controller import HardwareController

DEFAULT_FRONTEND_ORIGINS = (
    "http://127.0.0.1:5173,http://localhost:5173,"
    "http://127.0.0.1:4173,http://localhost:4173"
)

load_dotenv(Path(__file__).resolve().parents[1] / ".env", override=False, interpolate=False)


def create_app(database_path: str | Path | None = None) -> FastAPI:
    default_path = Path(__file__).resolve().parents[1] / "data" / "robotic_arm.sqlite3"
    database = Database(Path(database_path or os.getenv("ROBOT_DATABASE_PATH") or default_path))
    vision = Vision(database)
    hardware = HardwareController()

    @asynccontextmanager
    async def lifespan(application: FastAPI):
        database.initialize()
        hardware.start()
        try:
            yield
        finally:
            await run_in_threadpool(hardware.close)
            await run_in_threadpool(vision.stop)

    app = FastAPI(title="Robotic Arm API", version="0.6.0", lifespan=lifespan)
    app.state.database = database
    app.state.vision = vision
    app.state.calibration = IntrinsicsCalibration()
    app.state.hardware = hardware
    origins = os.getenv("FRONTEND_ORIGINS", DEFAULT_FRONTEND_ORIGINS)
    app.state.frontend_origins = [origin.strip() for origin in origins.split(",") if origin.strip()]
    app.add_middleware(
        CORSMiddleware,
        allow_origins=app.state.frontend_origins,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Content-Type", "If-Match", "X-Vision-Action", "X-Vision-Options", "X-Hardware-Action", "X-Hardware-Owner"],
    )

    @app.exception_handler(sqlite3.Error)
    async def database_error(request: Request, error: sqlite3.Error):
        if isinstance(error, sqlite3.IntegrityError):
            return JSONResponse(status_code=409, content={"detail": "Database constraints prevented this change."})
        return JSONResponse(status_code=503, content={"detail": "Task database is unavailable. Retry when it is accessible."})

    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, error: RequestValidationError):
        return JSONResponse(status_code=422, content={"detail": [
            {key: item[key] for key in ("loc", "msg", "type")} for item in error.errors()
        ]})

    app.include_router(health_router)
    app.include_router(ai_router)
    app.include_router(task_router)
    app.include_router(execution_router)
    app.include_router(vision_router)
    app.include_router(calibration_router)
    app.include_router(hardware_router)
    return app


app = create_app()
