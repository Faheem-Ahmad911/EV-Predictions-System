"""FastAPI application: JSON API plus the static frontend.

Run locally with:  uv run uvicorn app.main:create_app --factory --reload
"""

import os
from pathlib import Path
from typing import Annotated

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field

from app.service import ROOT, CostService

STATIC = Path(__file__).resolve().parent / "static"
SECURITY_HEADERS = {
    "Content-Security-Policy": (
        "default-src 'self'; img-src 'self' data:; style-src 'self'; "
        "script-src 'self'; connect-src 'self'; frame-ancestors 'none'; "
        "base-uri 'none'; form-action 'self'"
    ),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "geolocation=(), camera=(), microphone=()",
}


class Station(BaseModel):
    """One charging station described by the model's input features."""

    model_config = ConfigDict(extra="forbid")

    country: Annotated[str, Field(min_length=1, max_length=80)]
    operator: Annotated[str, Field(min_length=1, max_length=120)]
    usage_type: Annotated[str, Field(min_length=1, max_length=80)]
    status: Annotated[str, Field(min_length=1, max_length=80)]
    current: Annotated[str, Field(min_length=1, max_length=10)]
    max_power_kw: Annotated[float, Field(gt=0, le=1000)]
    number_of_points: Annotated[int, Field(ge=1, le=500)]
    year_listed: Annotated[int, Field(ge=1990, le=2100)]
    latitude: Annotated[float, Field(ge=-90, le=90)]
    longitude: Annotated[float, Field(ge=-180, le=180)]


def create_app(params_path: str | Path | None = None) -> FastAPI:
    params_path = params_path or os.environ.get(
        "EV_PARAMS", ROOT / "configs/params.yaml"
    )
    service = CostService.from_params(params_path)
    app = FastAPI(
        title="EV Charging Cost Estimator",
        docs_url=None,
        redoc_url=None,
        openapi_url="/api/openapi.json",
    )
    app.state.service = service
    app.add_middleware(GZipMiddleware, minimum_size=1024)

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers.update(SECURITY_HEADERS)
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.get("/api/health")
    def health() -> dict:
        return {"status": "ok"}

    @app.get("/api/options")
    def options() -> dict:
        return service.options

    @app.get("/api/insights")
    def insights() -> dict:
        return service.insights

    @app.get("/api/model")
    def model() -> dict:
        return service.model_card()

    @app.post("/api/predict")
    def predict(station: Station) -> JSONResponse:
        values = station.model_dump()
        problems = service.validate(values)
        if problems:
            raise HTTPException(status_code=422, detail=problems)
        return JSONResponse(service.predict(values))

    app.mount("/static", StaticFiles(directory=STATIC), name="static")

    @app.get("/", include_in_schema=False)
    def index() -> FileResponse:
        return FileResponse(STATIC / "index.html")

    return app
