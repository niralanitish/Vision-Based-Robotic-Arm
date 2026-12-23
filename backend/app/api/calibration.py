from fastapi import APIRouter, Header, HTTPException, Request
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from .vision import operator, read_upload
from ..vision.calibration import Pattern, Session
from ..vision.detector import VisionError

router = APIRouter(prefix="/api/calibration", tags=["calibration"])


def process(calibration, operation, *args):
    if not calibration.jobs.acquire(blocking=False):
        raise HTTPException(409, "Another calibration operation is running.")
    try:
        return operation(*args)
    except VisionError as error:
        raise HTTPException(422, str(error)) from None
    finally:
        calibration.jobs.release()


@router.post("/checkerboard")
async def checkerboard(request: Request, x_vision_action: str = Header(""), x_vision_options: str = Header("{}")):
    operator(request, x_vision_action)
    try:
        pattern = Pattern.model_validate_json(x_vision_options)
    except ValidationError:
        raise HTTPException(422, "Invalid checkerboard configuration.") from None
    calibration = request.app.state.calibration
    # Use the same bounded upload slot as image and video analysis.
    slot = request.app.state.vision.upload_slot
    if not slot.acquire(blocking=False):
        raise HTTPException(409, "Another media upload is running.")
    try:
        payload = await read_upload(request, 6 * 1024**2)
        return await run_in_threadpool(process, calibration, calibration.accept, payload, pattern)
    finally:
        slot.release()


@router.post("/intrinsics")
def intrinsics(request: Request, session: Session, x_vision_action: str = Header("")):
    operator(request, x_vision_action)
    calibration = request.app.state.calibration
    return process(calibration, calibration.solve, session)
