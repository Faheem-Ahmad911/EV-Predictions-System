# ⚡ EV Predictions System: Git-Based MLOps & Collaboration

[![Python Version](https://img.shields.io/badge/python-3.13-blue.svg)](https://www.python.org/)
[![Package Manager](https://img.shields.io/badge/uv-fast%20packaging-green.svg)](https://github.com/astral-sh/uv)
[![Code Style](https://img.shields.io/badge/code%20style-ruff-black.svg)](https://github.com/astral-sh/ruff)
[![Testing](https://img.shields.io/badge/tests-pytest-yellow.svg)](https://pytest.org/)

A collaborative Machine Learning assignment repository built to predict **Electric Vehicle (EV) charging costs per kWh (`cost_per_kwh_usd`)** from real listed tariffs of public chargers in 19 countries. Release readiness and outstanding team evidence are recorded in [REPORT.md](REPORT.md).

This project demonstrates rigorous Git collaboration, reproducible experiment tracking with **DVC**, automated code hygiene with **pre-commit hooks**, continuous integration with **GitHub Actions**, and a strict multi-tier release lifecycle (`dev` → `staging` → `main`).

---

## 🎯 Project Overview & Objective

The primary objective is that **every result is 100% reproducible by any team member or external auditor**.
* **Target Variable:** `cost_per_kwh_usd` (Continuous regression target)
* **Key Features:** Country, operator, usage type (access), status, AC/DC current, maximum power (kW), number of charge points, year listed, latitude and longitude.
* **Data:** 23,904 public chargers from [Open Charge Map](https://openchargemap.org) whose listed price includes a per-kWh tariff. Records © Open Charge Map contributors, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Prices are converted to USD at fixed ECB reference rates of 2026-12-24. See [Rebuilding the dataset](#rebuilding-the-dataset-from-open-charge-map).
* **Evaluation Metrics:**
  * **RMSE** (Root Mean Squared Error)
  * **MAE** (Mean Absolute Error)
  * **$R^2$ Score** (Coefficient of Determination)

---

## 👥 Team & Ownership Roles (2-Member Team)

| Role | Primary Responsibilities | Team Member |
| :--- | :--- | :--- |
| **Data & Hygiene Owner** | DVC setup, remote storage, data validation checks, data updates, pre-commit hooks & environment pinning | Faheem Ahmad |
| **Model & Operations Owner** | Pipeline architecture, `params.yaml`, hyperparameter experiments (`dvc exp`), metrics, CI workflow & release tags | Moeer |

---

## 📁 Repository Architecture

```text
.
├── .github/
│   ├── workflows/             # GitHub Actions CI automation (Phase 8)
│   └── pull_request_template.md # PR review checklist template
├── configs/
│   └── params.yaml            # Single source of truth for hyperparameters & paths
├── data/                      # Data storage (git-ignored, tracked via DVC)
│   ├── raw/                   # Raw CSV datasets
│   └── processed/             # Cleaned train/test splits
├── models/                    # Serialized model artifacts (.joblib, tracked via DVC)
├── notebooks/                 # Jupyter notebooks paired with Jupytext (.py:percent)
├── src/                       # Reusable, tested Python modules
│   ├── __init__.py
│   ├── utils.py               # Config loader and Git commit SHA logger
│   ├── data.py                # Data ingestion, cleaning, split without leakage
│   ├── train.py               # Model pipeline training & artifact serialization
│   └── evaluate.py            # Evaluation against test split & metrics.json output
├── tests/                     # Automated unit and integration test suite
│   ├── test_data.py
│   └── test_train.py
├── Dockerfile                 # Web app container; pulls DVC artifacts at build time
├── render.yaml                # Render Blueprint for the hosted web app
├── .dockerignore              # Allowlist of files sent to the Docker build
├── .gitignore                 # Excludes data, models, caches, and secrets
├── .pre-commit-config.yaml    # Pre-commit hooks for linting, security, and formatting
├── CONTRIBUTING.md            # Git branching rules, Conventional Commits, merge strategy
├── pyproject.toml             # Pinned project dependencies and tool configurations
├── uv.lock                    # Cryptographically locked dependency graph
├── metrics.json               # Recorded experiment metrics & git commit SHA
└── README.md                  # Project documentation & execution guide
```

---

## ⚙️ Quick Start & Developer Guide

### 1. Environment Installation
This project uses [uv](https://github.com/astral-sh/uv) for fast, deterministic dependency management.

```bash
# Clone the repository
git clone https://github.com/Faheem-Ahmad911/EV-Predictions-System.git
cd EV-Predictions-System

# Sync locked dependencies into virtual environment (.venv)
uv sync
```

### 2. Running Code Quality Checks & Tests
```bash
# Run Ruff linting check
uv run ruff check .

# Run Ruff code formatting check
uv run ruff format --check .

# Run Pytest suite
uv run pytest
```

### 3. Running the Machine Learning Pipeline
Each component is modular and can be run independently from the command line:

```bash
# 1. Prepare and split data (train/test split with fixed seed)
uv run python -m src.data

# 2. Train the model pipeline on training split only
uv run python -m src.train

# 3. Evaluate on test split and generate metrics.json
uv run python -m src.evaluate
```

### 4. Running the web app
`app/` is a public web interface for the trained model. A FastAPI service serves a
static frontend (plain HTML, CSS and JavaScript, with no build step and no external
CDNs) and a small JSON API.

```bash
uv run dvc pull        # or: uv run dvc repro
uv run uvicorn app.main:create_app --factory --host 127.0.0.1 --port 8000
```

Then open http://127.0.0.1:8000. The app has three sections:

* **Estimate**: describe a charger (country, operator, AC/DC, power, access) and
  get its predicted price per kWh, also in local currency. Choosing an operator
  fills in its most common real charger (AC/DC, power, access, charge points,
  year listed), which you can then change. The listed price range of comparable
  real chargers and a charge-cost calculator are shown alongside.
* **Explore prices**: the price distribution, and median prices by country,
  operator, AC/DC, access and status.
* **How it works**: a model card with test metrics, dataset hash and training
  commit, plus a plain statement of the model's limitations.

| Endpoint | Purpose |
| :--- | :--- |
| `GET /api/options` | Categories known to the fitted encoder, operators and currency per country, each operator's typical charger, numeric defaults |
| `POST /api/predict` | Validated charger → estimate, local-currency estimate, comparable chargers' range, comparison with the median |
| `GET /api/insights` | Training-split price summaries used by the Explore view |
| `GET /api/model` | metrics.json, dataset MD5 and training row count |

The API rejects unknown fields and out-of-range values. The model predicts single-threaded (faster for one charger at a time) and responses over 1 KB are gzip-compressed. Every response carries a
strict Content-Security-Policy. Inputs are not stored. Set `EV_PARAMS` to point
the app at another params file. `tests/test_app.py` exercises the API with a model
trained on the synthetic CI fixture.

### 5. Deploying to Render
The app ships as one Docker container (`Dockerfile`), described for Render by
`render.yaml`. The model and processed data stay in DVC: the image build runs
`dvc pull` with a Google service account, so no artifact is ever committed.
The runtime image installs only the runtime dependencies; DVC, Jupyter and the
test tooling live in the `dvc` and `dev` dependency groups.

One-time setup:

1. **Service account.** In Google Cloud, create a project, enable the
   *Google Drive API*, create a service account and download a JSON key for it.
   Keep the key outside this repository.
2. **Share the DVC folder.** The Drive folder owner shares the remote folder
   (`gdrive://15P-9kWt_zyalNFjY6WxZaM2S2kVc2COr`) with the service account's
   e-mail address as **Viewer**.
3. **Create the service.** In Render choose *New → Blueprint*, connect this
   GitHub repository and apply `render.yaml`. It creates the free web service
   `ev-charging-cost`, deployed from `main`, with `/api/health` as its health
   check.
4. **Add the key.** In the service's *Environment → Secret Files*, add a file
   named exactly `gdrive_sa_json` containing the JSON key, then trigger
   *Manual Deploy*. The Dockerfile mounts it only for the `dvc pull` step; it is
   not copied into the image, and `.dockerignore` keeps it out of the build.

Every merge to `main` then redeploys automatically. On the free plan the service
sleeps after about 15 idle minutes, so the first request afterwards takes longer.

Build and run the same image locally, using artifacts you already pulled:

```bash
docker build --build-arg ARTIFACTS=local -t ev-cost .
docker run --rm -p 8000:8000 ev-cost
```

To test the DVC path locally instead, pass the key as a build secret:
`docker build --secret id=gdrive_sa_json,src=/path/outside/repo/key.json -t ev-cost .`

---

## 🌿 Git Branching Workflow

Work flows strictly in one direction:
$$\text{feat / data / exp} \longrightarrow \text{dev} \longrightarrow \text{staging} \longrightarrow \text{main}$$

* **Never push directly to `dev`, `staging`, or `main`.**
* All changes must arrive via reviewed Pull Requests with passing CI status checks.
* For more details, see [CONTRIBUTING.md](CONTRIBUTING.md).

---

## Current Collaboration Handoff

This section records the work completed by **Faheem** and the exact checks that
**Moeer** must perform before reviewing the data pull request. It is intended to
make the repository state and ownership visible to both team members.

### Work completed by Faheem

Faheem prepared the initial project foundation, including:

- the standard ML repository structure;
- reusable data preparation, training, evaluation, and utility modules in
  `src/`;
- unit tests for data preparation and model training;
- centralized model and split parameters in `configs/params.yaml`;
- a pinned `uv` environment using `pyproject.toml` and `uv.lock`;
- project documentation, contribution rules, branch naming, Conventional
  Commits, and the pull-request checklist;
- pre-commit guard rails for Ruff linting/formatting, notebook output removal,
  YAML/JSON checks, files larger than 1 MB, and secret detection.

### Initial dataset versioning completed by Faheem

The initial EV charging dataset was versioned on the
`data/initial-dataset` branch.

The following work was completed:

1. DVC and its Google Drive extension were added to the locked project
   environment.
2. DVC was initialized in the Git repository.
3. A shared Google Drive folder was configured as the default DVC remote named
   `storage`.
4. The raw dataset was added to DVC at:

   ```text
   data/raw/ev_charging_stations.csv
   ```

5. Git tracks only the pointer file:

   ```text
   data/raw/ev_charging_stations.csv.dvc
   ```

6. The raw CSV remains ignored by Git and is therefore not stored in GitHub
   history.
7. The pointer records this verified dataset metadata:

   ```text
   MD5: 5ee5ca7671e292af3ace03eddfb8031d
   Size: 6,943,712 bytes
   ```

8. The dataset object was uploaded successfully to the shared Google Drive
   remote (`1 file pushed`).
9. The Google Drive authentication dependency was updated to a current
   `pyOpenSSL` release compatible with the locked `cryptography` package.
10. OAuth credentials were saved only in `.dvc/config.local`. This file is
    ignored by Git; no client secret, access token, or user credential is
    committed to the repository.

### Commits on the data branch

The data branch contains these Faheem-authored commits:

```text
690b630 data: version initial dataset with DVC and Google Drive
c7a611f fix: update Google Drive authentication dependency
```

### Required review by Moeer

Moeer must not approve the data pull request from the GitHub diff alone. He
must verify the remote from a fresh checkout.

1. Update or clone the repository and check out the data branch:

   ```bash
   git fetch origin
   git switch --track origin/data/initial-dataset
   ```

   If the local branch already exists:

   ```bash
   git switch data/initial-dataset
   git pull origin data/initial-dataset
   ```

2. Install the exact locked environment:

   ```bash
   uv sync
   ```

3. Confirm the raw CSV is not present before pulling, if testing from a clean
   clone.
4. Run:

   ```bash
   uv run dvc pull
   ```

5. Complete Google authorization using Moeer's own Google account. Moeer must
   have access to the shared Drive folder and must never receive Faheem's local
   OAuth token or `.dvc/config.local` file.
6. Verify the downloaded file:

   ```powershell
   Test-Path data/raw/ev_charging_stations.csv
   Get-FileHash -Algorithm MD5 data/raw/ev_charging_stations.csv
   ```

7. The expected results are:

   ```text
   File exists: True
   MD5: 5EE5CA7671E292AF3ACE03EDDFB8031D
   ```

8. Run the existing tests:

   ```bash
   uv run pytest
   ```

9. Confirm that the CSV is not tracked by Git:

   ```bash
   git check-ignore data/raw/ev_charging_stations.csv
   git ls-files data/raw/ev_charging_stations.csv
   ```

   The first command should report the ignored CSV path. The second command
   should print nothing.
10. Post the DVC pull result, hash verification, and test result in the pull
    request review before approving it.

### Security rules for both members

- Never commit `.dvc/config.local`, OAuth JSON files, Google access tokens, or
  downloaded client-secret files.
- Never add the raw CSV using `git add`.
- Run `uv run dvc push` before `git push` whenever DVC-tracked data or models
  change.
- Each member must authenticate using their own Google account.
- Both members must preserve their own commits, pull requests, and review
  history because individual contribution is part of the assignment grade.

### Current next action

The dataset PR [#2](https://github.com/Faheem-Ahmad911/EV-Predictions-System/pull/2)
is merged. It targeted `main`, which skipped the required integration route.
Future feature/data PRs must target `dev`. The independent Drive pull/hash check
remains pending; see REPORT.md for the current history and completion status.

## Rebuilding the dataset from Open Charge Map

The original 50,000-row dataset (MD5 `5ee5ca7671e292af3ace03eddfb8031d`) had a
target that was independent of every feature, so no model could beat predicting
the mean (R² -0.003). It was replaced at the same DVC path by real tariffs. The
old version stays in the remote: check out an earlier pointer and run
`uv run dvc checkout`.

`scripts/build_ocm_dataset.py` rebuilds the CSV from the
[ocm-export](https://github.com/openchargemap/ocm-export) repository (export of
April 2026). It keeps only CC BY 4.0 records, takes the first per-kWh price from
each charger's free-text cost and drops prices outside 0.05–1.50 USD/kWh.
Session, per-minute and parking fees are not included.

```bash
git clone --depth 1 --filter=blob:none --sparse https://github.com/openchargemap/ocm-export.git ../ocm-export
git -C ../ocm-export sparse-checkout set --no-cone /data/referencedata.json /data/AT/ /data/AU/ /data/BE/ /data/CA/ /data/CH/ /data/DE/ /data/DK/ /data/ES/ /data/FI/ /data/FR/ /data/GB/ /data/IE/ /data/IT/ /data/NL/ /data/NO/ /data/NZ/ /data/PL/ /data/PT/ /data/SE/
uv run python scripts/build_ocm_dataset.py ../ocm-export/data
uv run dvc add data/raw/ev_charging_stations.csv
```

## Complete setup using Faheem's DVC remote

Run from the repository root. The raw pointer and Drive remote are unchanged;
only the dataset version they point to was updated.

```powershell
uv sync --locked
uv run pre-commit install
# Use the client JSON Faheem sends securely. Keep the file outside this repo.
uv run python -m src.configure_drive "C:/path/outside-repo/client.json"
# Authorize with your own Google account, shared-folder access and OAuth test-user access.
uv run dvc pull
uv run python -m src.verify_dataset
uv run dvc dag
uv run dvc repro
uv run pytest
uv run pre-commit run --all-files
```

`src.configure_drive` writes the client ID and secret only to ignored
`.dvc/config.local`, without printing them. Never copy another member's token or
local config. `src.verify_dataset` checks the pointer's MD5 and size, schema,
ranges, null counts and Git ignore/tracking status. The DVC graph must show
`data/raw/ev_charging_stations.csv.dvc -> prepare -> train -> evaluate`.

All learned imputation/encoding/scaling fits after the split, inside the model
pipeline. `configs/params.yaml` controls the paths, seed, split and model settings.
The notebook pair is `notebooks/01-eda.ipynb` and `notebooks/01-eda.py`.

```powershell
# After the exact dataset is available, restart and execute all notebook cells.
uv run jupyter nbconvert --to notebook --execute --inplace notebooks/01-eda.ipynb
uv run nbstripout notebooks/01-eda.ipynb
uv run jupytext --sync notebooks/01-eda.ipynb
# After a real-data reproduction, preserve and upload all resulting artifacts.
uv run dvc push
git add dvc.yaml dvc.lock configs/params.yaml metrics.json
git commit -m "feat: record verified EV dataset baseline"
# Push only a feature branch, then open a reviewed PR into dev.
```

The CI jobs `Branch policy`, `Lint and tests`, and `Data checks and smoke train` run on PRs into
`dev`, `staging` and `main`. CI uses a deterministic synthetic fixture, without
Google credentials. `uv run python -m src.smoke` runs the same isolated smoke test
locally. Its scores are not dataset or release metrics. The Branch policy check
rejects incorrect PR targets and requires DVC lock/metrics files for staging/main.
An administrator must make these checks required; CONTRIBUTING.md includes the
branch-protection command. A file check does not prove independent reproduction.

See [the completion runbook](docs/COMPLETION.md) for experiments, required
collaboration evidence and the reviewed release sequence. Do not commit scores
or a DVC lock from a substitute dataset to satisfy missing release evidence.
