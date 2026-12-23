from typing import Annotated, Literal

from fastapi import APIRouter, Header, HTTPException, Query, Request, Response

from .. import repositories as repo
from ..schemas import ImportResult, Task, TaskPage, TaskRecord

router = APIRouter(prefix="/api/tasks", tags=["Tasks"])
Search = Annotated[str, Query(max_length=120)]
Limit = Annotated[int, Query(ge=1, le=50)]
Offset = Annotated[int, Query(ge=0)]


def revision(value):
    if value is None:
        raise HTTPException(428, "Supply the task revision in If-Match.")
    unquoted = value.strip().removeprefix('"').removesuffix('"')
    if not unquoted.isascii() or not unquoted.isdigit() or len(unquoted) > 16:
        raise HTTPException(400, "Invalid task revision.")
    return int(unquoted)


@router.get("", response_model=TaskPage, response_model_exclude_none=True)
def tasks(request: Request, search: Search = "", sort: Literal["name", "oldest", "recent"] = "recent",
          limit: Limit = 20, offset: Offset = 0):
    with request.app.state.database.connect() as connection:
        return repo.task_list(connection, search, sort, limit, offset)


@router.post("", response_model=TaskRecord, response_model_exclude_none=True, status_code=201)
def create(request: Request, task: Task):
    with request.app.state.database.connect(write=True) as connection:
        return repo.create_task(connection, task)[0]


@router.post("/import", response_model=ImportResult, response_model_exclude_none=True)
def import_task(request: Request, task: Task, response: Response):
    with request.app.state.database.connect(write=True) as connection:
        record, created = repo.create_task(connection, task, importing=True)
        response.status_code = 201 if created else 200
        return {"status": "created" if created else "skipped", "record": record}


@router.get("/{task_id}", response_model=TaskRecord, response_model_exclude_none=True)
def get(request: Request, task_id: str):
    with request.app.state.database.connect() as connection:
        return repo.task_record(connection, repo.task_row(connection, task_id))


@router.put("/{task_id}", response_model=TaskRecord, response_model_exclude_none=True)
def update(request: Request, task_id: str, task: Task, if_match: Annotated[str | None, Header()] = None):
    version = revision(if_match)
    with request.app.state.database.connect(write=True) as connection:
        return repo.update_task(connection, task_id, task, version)


@router.delete("/{task_id}", status_code=204)
def delete(request: Request, task_id: str, if_match: Annotated[str | None, Header()] = None):
    version = revision(if_match)
    with request.app.state.database.connect(write=True) as connection:
        repo.delete_task(connection, task_id, version)
    return Response(status_code=204)


@router.post("/{task_id}/duplicate", response_model=TaskRecord, response_model_exclude_none=True, status_code=201)
def duplicate(request: Request, task_id: str):
    with request.app.state.database.connect(write=True) as connection:
        return repo.duplicate_task(connection, task_id)


@router.get("/{task_id}/export", response_model=Task, response_model_exclude_none=True)
def export_task(request: Request, task_id: str, response: Response):
    with request.app.state.database.connect() as connection:
        exported = repo.task_record(connection, repo.task_row(connection, task_id)).task
    response.headers["Content-Disposition"] = 'attachment; filename="robot-task.json"'
    return exported
