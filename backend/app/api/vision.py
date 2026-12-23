from asyncio import timeout
from pathlib import Path
from tempfile import NamedTemporaryFile

from fastapi import APIRouter, Header, HTTPException, Request
from fastapi.responses import Response
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect

from ..vision.config import CameraOptions, Options
from ..vision.detector import VisionError
from ..vision.history import recent

router = APIRouter(prefix="/api/vision", tags=["vision"])


def service(request):
    return request.app.state.vision


def operator(request, token):
    origin = request.headers.get("origin")
    if token != "console" or (origin and origin not in request.app.state.frontend_origins):
        raise HTTPException(403, "Vision actions require the local operator console.")


@router.get("/status")
def status(request: Request):
    vision = service(request)
    return dict(camera=vision.camera.snapshot(), model=vision.detector.status())


@router.get("/config")
def config(request: Request):
    config = service(request).config
    return config.model_dump(exclude={"model"})


@router.post("/camera/start", status_code=202)
def start(request: Request, options: CameraOptions, x_vision_action: str = Header("")):
    operator(request, x_vision_action)
    vision = service(request)
    if not vision.detector.path.is_file():
        raise HTTPException(503, "Install trusted local YOLO weights before starting the camera.")
    try:
        vision.camera.start(options)
    except VisionError as exc:
        raise HTTPException(409, str(exc)) from None
    return vision.camera.snapshot()


@router.post("/camera/stop")
def stop(request: Request, x_vision_action: str = Header("")):
    operator(request, x_vision_action)
    camera = service(request).camera
    camera.stop()
    return camera.snapshot()


def jpeg(data):
    if data is None:
        raise HTTPException(404, "That frame is no longer available.")
    return Response(data, media_type="image/jpeg", headers={"Cache-Control": "no-store"})


@router.get("/camera/frames/{frame_id}")
def frame(request: Request, frame_id: str):
    return jpeg(service(request).camera.image(frame_id))


@router.get("/detections")
def detections(request: Request):
    return service(request).observations()


@router.get("/history")
def history(request: Request):
    return recent(service(request).database)


def upload_options(options):
    try:
        return Options.model_validate_json(options)
    except ValidationError:
        raise HTTPException(422, "Invalid vision options.") from None


async def read_upload(request, limit, file=None):
    length = request.headers.get("content-length")
    if length and (not length.isdecimal() or int(length) > limit):
        raise HTTPException(413, "Upload exceeds the configured size limit.")
    size = 0
    buffer = bytearray()
    try:
        async with timeout(45):
            async for chunk in request.stream():
                size += len(chunk)
                if size > limit:
                    raise HTTPException(413, "Upload exceeds the configured size limit.")
                if file is None:
                    buffer.extend(chunk)
                else:
                    await run_in_threadpool(file.write, chunk)
    except TimeoutError:
        raise HTTPException(408, "Vision upload did not finish within 45 seconds.") from None
    except ClientDisconnect:
        raise HTTPException(400, "Vision upload was interrupted.") from None
    if size == 0:
        raise HTTPException(422, "Upload is empty.")
    return bytes(buffer)


@router.post("/detect-image")
async def image(request: Request, x_vision_action: str = Header(""), x_vision_options: str = Header("{}")):
    operator(request, x_vision_action)
    options = upload_options(x_vision_options)
    vision = service(request)
    if not vision.upload_slot.acquire(blocking=False):
        raise HTTPException(409, "Another media upload is running.")
    try:
        data = await read_upload(request, vision.config.image_mb * 1024**2)
        return await run_in_threadpool(vision.detect_image, data, options)
    except VisionError as exc:
        message = str(exc)
        code = 422 if message.startswith(("Unsupported", "Decoded", "Upload")) else 503
        raise HTTPException(code, message) from None
    finally:
        vision.upload_slot.release()


@router.post("/analyze-video", status_code=202)
async def video(request: Request, x_vision_action: str = Header(""), x_vision_options: str = Header("{}")):
    operator(request, x_vision_action)
    options = upload_options(x_vision_options)
    vision = service(request)
    if not vision.detector.path.is_file():
        raise HTTPException(503, "Install trusted local YOLO weights before analyzing a video.")
    if not vision.upload_slot.acquire(blocking=False):
        raise HTTPException(409, "Another media upload is running.")
    path = None
    try:
        if vision.video_thread and vision.video_thread.is_alive():
            raise HTTPException(409, "A video job is already active.")
        with NamedTemporaryFile(prefix="robot-vision-", suffix=".video", delete=False) as temporary:
            path = Path(temporary.name)
            await read_upload(request, vision.config.video_mb * 1024**2, temporary)
        with path.open("rb") as uploaded:
            signature = uploaded.read(16)
        if not (signature[4:8] == b"ftyp" or signature.startswith(b"\x1a\x45\xdf\xa3")
                or signature[:4] == b"RIFF" and signature[8:12] == b"AVI "):
            raise HTTPException(422, "Upload an MP4, MOV, WebM, MKV or AVI video.")
        job = vision.start_video(path, options)
        path = None
        return {"id": job}
    finally:
        if path is not None:
            path.unlink(missing_ok=True)
        vision.upload_slot.release()


@router.get("/video")
def video_status(request: Request):
    vision = service(request)
    with vision.lock:
        return dict(vision.video) if vision.video else None


@router.get("/video/frames/{frame_id}")
def video_frame(request: Request, frame_id: str):
    vision = service(request)
    with vision.lock:
        preview = vision.video_preview
        return jpeg(preview[1] if preview and preview[0] == frame_id else None)


@router.post("/video/{job}/cancel")
def cancel_video(request: Request, job: str, x_vision_action: str = Header("")):
    operator(request, x_vision_action)
    vision = service(request)
    with vision.lock:
        if not vision.video or vision.video["id"] != job:
            raise HTTPException(404, "Video job not found.")
        vision.cancel_video.set()
    return {"id": job}
