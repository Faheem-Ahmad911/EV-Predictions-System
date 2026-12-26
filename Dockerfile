# syntax=docker/dockerfile:1.7
#
# Container for the EV charging cost web app (FastAPI API + static frontend).
#
# The model and processed data are versioned with DVC, not Git, so the image
# gets them one of two ways (ARTIFACTS build arg):
#   dvc   (default, used on Render) - `dvc pull` from the Google Drive remote,
#         authenticated by a service-account key passed as the build secret
#         `gdrive_sa_json`. The key never reaches the final image.
#   local - copy models/ and data/processed/ from the build context, for a
#         quick local build after you have run `uv run dvc pull` yourself.

ARG PYTHON_VERSION=3.14.4
ARG ARTIFACTS=dvc

FROM ghcr.io/astral-sh/uv:0.12.22 AS uv

# ---------------------------------------------------------------- artifacts
FROM python:${PYTHON_VERSION}-slim AS artifacts-dvc
COPY --from=uv /uv /usr/local/bin/uv
ENV UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never UV_PROJECT_ENVIRONMENT=/opt/dvc
WORKDIR /src
COPY pyproject.toml uv.lock .python-version ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked --no-install-project --only-group dvc \
 # oauth2client signs service-account tokens with pyOpenSSL when it is
 # importable, but pyOpenSSL >= 24.3 removed crypto.sign. Without it,
 # oauth2client falls back to its pure-Python RSA signer. Only this
 # throwaway stage is affected; your own OAuth dvc pull never signs anything.
 && uv pip uninstall --python /opt/dvc/bin/python pyopenssl
COPY .dvc/config .dvc/config
COPY dvc.yaml dvc.lock ./
COPY configs/params.yaml configs/params.yaml
RUN --mount=type=secret,id=gdrive_sa_json,required=true \
    /opt/dvc/bin/dvc config --local core.no_scm true \
 && /opt/dvc/bin/dvc remote modify --local storage gdrive_use_service_account true \
 && /opt/dvc/bin/dvc remote modify --local storage \
      gdrive_service_account_json_file_path /run/secrets/gdrive_sa_json \
 && /opt/dvc/bin/dvc pull models/model.joblib data/processed \
 && rm -rf .dvc/cache .dvc/tmp .dvc/config.local

FROM scratch AS artifacts-local
COPY models/model.joblib /src/models/model.joblib
COPY data/processed/train.csv data/processed/test.csv /src/data/processed/

FROM artifacts-${ARTIFACTS} AS artifacts

# ------------------------------------------------------------------ runtime
FROM python:${PYTHON_VERSION}-slim AS runtime
COPY --from=uv /uv /usr/local/bin/uv
ENV UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never UV_COMPILE_BYTECODE=1 \
    UV_PROJECT_ENVIRONMENT=/app/.venv \
    PATH=/app/.venv/bin:$PATH \
    PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app

# Runtime dependencies only (no DVC, Jupyter or test tooling).
COPY pyproject.toml uv.lock .python-version ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked --no-install-project --no-default-groups

COPY app/ app/
COPY src/__init__.py src/utils.py src/validate.py src/
COPY configs/params.yaml configs/params.yaml
COPY metrics.json ./
# The model card reads the dataset hash from the raw data's DVC pointer.
COPY data/raw/ev_charging_stations.csv.dvc data/raw/
COPY --from=artifacts /src/models/model.joblib models/model.joblib
COPY --from=artifacts /src/data/processed/train.csv /src/data/processed/test.csv data/processed/

RUN useradd --uid 10001 --no-create-home appuser
USER appuser

# Render injects PORT (10000 by default); 8000 is the local fallback.
ENV PORT=8000
EXPOSE 8000
CMD ["sh", "-c", "exec uvicorn app.main:create_app --factory --host 0.0.0.0 --port ${PORT} --proxy-headers --forwarded-allow-ips='*'"]
