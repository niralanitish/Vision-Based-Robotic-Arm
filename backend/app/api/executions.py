from typing import Literal

from fastapi import APIRouter, HTTPException, Request, Response

from .. import repositories as repo
from ..schemas import Execution, ExecutionPage, ExecutionStatus, SimulationSummary
from .tasks import Limit, Offset, Search

router = APIRouter(prefix="/api", tags=["Simulation executions"])


@router.get("/executions", response_model=ExecutionPage)
def executions(request: Request, search: Search = "", status: ExecutionStatus | None = None,
               sort: Literal["recent", "oldest"] = "recent", limit: Limit = 20, offset: Offset = 0):
    with request.app.state.database.connect() as connection:
        return repo.execution_list(connection, search, status, sort, limit, offset)


@router.get("/executions/{execution_id}", response_model=Execution)
def get(request: Request, execution_id: str):
    with request.app.state.database.connect() as connection:
        return repo.get_execution(connection, execution_id)


def persist(request, entry, response):
    with request.app.state.database.connect(write=True) as connection:
        result, created = repo.write_execution(connection, entry)
        response.status_code = 201 if created else 200
        return result


@router.post("/executions", response_model=Execution)
def create(request: Request, entry: Execution, response: Response):
    return persist(request, entry, response)


@router.patch("/executions/{execution_id}", response_model=Execution)
@router.put("/executions/{execution_id}", response_model=Execution)
def update(request: Request, execution_id: str, entry: Execution, response: Response):
    if execution_id != entry.id:
        raise HTTPException(422, "Execution ID does not match the URL.")
    return persist(request, entry, response)


@router.get("/simulation-summary", response_model=SimulationSummary)
def summary(request: Request):
    with request.app.state.database.connect() as connection:
        return repo.summary(connection)
