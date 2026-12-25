# EV Predictions System - assignment progress and evidence

Audit date: December 24, 2026. Repository:
https://github.com/Faheem-Ahmad911/EV-Predictions-System

**Status: code, CI and a real-data baseline are on main; model-v1.0 is not released.**
This report distinguishes completed work, historical workflow mistakes and evidence
still required. It is not a claim that model-v1.0 is ready.

## Team and sources

| Member | Ownership |
| --- | --- |
| Faheem Ahmad | Dataset, Drive/OAuth sharing, data changes, reviews, repository administration |
| Muhammad Moeer (Moeer03) | Model pipeline, notebook, CI, experiments and release coordination |

The project targets cost_per_kwh_usd in Faheem's exact initial dataset.
The committed pointer is data/raw/ev_charging_stations.csv.dvc, recording
6,943,712 bytes and its MD5. The upstream dataset URL, license and sampling
procedure still need confirmation from Faheem. The starter modules originate
in afeaec4; the team must confirm any external starter-code credit.

The earlier alternative local Kaggle sample is not used by this pipeline.
Experiments on that sample do not count as results for Faheem's dataset.

## Actual PR and merge history

| PR | Author | Route | Observed outcome |
| --- | --- | --- | --- |
| [#1](https://github.com/Faheem-Ahmad911/EV-Predictions-System/pull/1) | Faheem | feat/pre-commit -> main | Merged without a recorded teammate review; wrong feature target |
| [#2](https://github.com/Faheem-Ahmad911/EV-Predictions-System/pull/2) | Faheem | data/initial-dataset -> main | Merged; no recorded independent pull/hash review; wrong data target |
| [#3](https://github.com/Faheem-Ahmad911/EV-Predictions-System/pull/3) | Moeer | feat/moeer-assignment-completion -> main | Merged; CI passed, no recorded teammate approval; bypassed dev/staging |
| [#4](https://github.com/Faheem-Ahmad911/EV-Predictions-System/pull/4) | Faheem | main -> dev | Merged despite Moeer's unresolved changes-requested review; synchronized dev |
| [#5](https://github.com/Faheem-Ahmad911/EV-Predictions-System/pull/5) | Moeer | dev -> main | Merged; CI passed, but skipped staging and independent reproduction |
| [#6](https://github.com/Faheem-Ahmad911/EV-Predictions-System/pull/6) | Moeer | feat/moeer-workflow-compliance -> dev | Merged by Moeer03 without a recorded teammate review; CI passed and target was dev, but approval requirement was not met |
| [#7](https://github.com/Faheem-Ahmad911/EV-Predictions-System/pull/7) | Moeer | feat/moeer-audit-update -> dev | Faheem approved the final commit and merged after passing CI on October 4 |
| [#8](https://github.com/Faheem-Ahmad911/EV-Predictions-System/pull/8) | Moeer | feat/moeer-protection-audit -> dev | Faheem commented, approved and merged after passing CI on October 4 |
| [#9](https://github.com/Faheem-Ahmad911/EV-Predictions-System/pull/9) | Moeer | feat/moeer-real-baseline -> dev | Squash-merged by Moeer03 on December 24 after all three CI checks passed; no teammate review |
| [#10](https://github.com/Faheem-Ahmad911/EV-Predictions-System/pull/10) | Moeer | dev -> staging | Merged by Moeer03 on December 24 after passing CI; no teammate review and no independent reproduction |
| [#11](https://github.com/Faheem-Ahmad911/EV-Predictions-System/pull/11) | Moeer | staging -> main | Merged by Moeer03 on December 24 after passing CI; no teammate review, no reproduction and no tag |
| [#12](https://github.com/Faheem-Ahmad911/EV-Predictions-System/pull/12) | Moeer | dev -> main | Opened from Moeer03 with an empty template; GitHub marked it merged when #11 brought the same commits into main. It added no commit, but its route skipped staging |

At this audit main is at 7ba2758, staging at d9bce87 and dev at e9fda0a, and
all three contain identical files. #10 and #11 followed the dev -> staging -> main
order, but they are promotions without review or reproduction, not the model-v1.0
release. No release tag exists. Later synchronizations do not retroactively make
earlier merges compliant. Keep this history visible.

Moeer's substantive [changes-requested review](https://github.com/Faheem-Ahmad911/EV-Predictions-System/pull/4#pullrequestreview-5400083470)
asked for accurate reporting and independent DVC verification. The inaccurate
report is corrected in the workflow-compliance feature branch. Dataset
verification remains unresolved; that review has not become an approval.

Numerical authored-merge counts are Faheem 3 and Moeer 9. Of these, #4 and #5
are synchronization PRs, #10 and #11 are promotions and #12 added no commit. Recorded teammate-review
coverage is Faheem 2 distinct PRs (#7, #8) and Moeer 1 PR (#4). Each member must
review at least two distinct teammate PRs; repeated reviews of the same PR do not
satisfy this requirement.

## Implementation and validation

- Faheem's original storage remote and raw pointer are preserved.
- prepare/train/evaluate use configs/params.yaml and a single seed. Imputation,
  encoding and scaling fit only on training data. Windows pointer discovery is fixed.
- Shared schema/range/null checks, deterministic splitting and verification tools
  are implemented. The raw CSV, model weights and OAuth credentials are not in Git.
- The EDA notebook is paired with a percent-format script and outputs are stripped.
  On December 24 Moeer executed all cells against the exact shared dataset without
  errors, then stripped outputs again.
- CI runs lint, format, tests, hooks, schema checks and synthetic smoke training.
  [PR #3 CI](https://github.com/Faheem-Ahmad911/EV-Predictions-System/actions/runs/37097204039)
  and [PR #4 CI](https://github.com/Faheem-Ahmad911/EV-Predictions-System/actions/runs/37099230916)
  passed. These use synthetic fixtures and do not prove Drive access or model quality.
- PR #6 adds a Branch policy job rejecting incorrect PR
  targets and missing release files. It also verifies that actual large-file and
  fake-secret commit attempts are rejected in a temporary repository.
- Existing local validation is recorded in docs/evidence/local-validation.md and
  docs/evidence/guardrails.txt. Updated CI evidence is described in
  docs/evidence/workflow-compliance.md.

## Reproducibility table

| Item | Current evidence |
| --- | --- |
| Shared remote | storage in .dvc/config; Google Drive |
| Initial dataset hash | 5ee5ca7671e292af3ace03eddfb8031d; independently pulled and verified by Moeer on December 24 (src.verify_dataset) |
| Dataset size | 6,943,712 bytes recorded by data owner |
| Environment | pyproject.toml + uv.lock; Python 3.14.4 |
| Parameters | seed 42; test_size 0.2; random forest, 100 trees, max_depth 10 |
| Pipeline source | dvc.yaml and src modules are committed |
| Real-data lock / metrics | Baseline dvc.lock and metrics.json merged through #9-#11 and present on main; outputs pushed to storage |
| Final model and commit SHA | Pending experiments on the exact shared dataset |
| Independent reproduction | Pending a different teammate's fresh clone, dvc pull and dvc repro |
| Release tag and SHA | No model-v1.0 tag; staging and main were reached by unreviewed promotions (#10, #11) |

Moeer authenticated with his own Google account through a Desktop-type OAuth
client in the team's Cloud project. A Web-type client failed with
redirect_uri_mismatch because DVC returns to http://localhost:8090/. No token or
.dvc/config.local was shared or committed.

## Real-data baseline (original dataset)

Run by Moeer on December 24, 2026 with `uv run dvc repro` at dev commit
`2a9a71c1e19dd242ef48fe8aaa17d5107def14cc`. The configuration is seed 42,
test_size 0.2, and a random forest with 100 trees and max_depth 10.
There are 40,000 training and 10,000 test rows.

| Metric | Baseline | Predict training mean |
| --- | --- | --- |
| RMSE | 0.1447 | 0.1445 |
| MAE | 0.1252 | - |
| R2 | -0.0026 | 0 |

The baseline does not beat a constant prediction. The target is spread from 0.10
to 0.60 USD/kWh (mean 0.350, std 0.145) with no detectable relationship to the
features. Every numeric Pearson correlation is between -0.011 and 0. Category
mean differences are at most 0.013 USD/kWh (country) and 0.005 (network). City
names resemble generated placeholder data. The dataset is very likely synthetic,
with a target independent of its features. Hyperparameter experiments are
therefore expected to stay near R2 = 0. The team must decide whether to keep
this dataset and report the finding, or replace it through a reviewed data-update
PR. The pipeline does not use the `city`, `connector_types` and `is_24_7`
columns.

## Dataset replacement: Open Charge Map tariffs

Because the original target carried no signal, Moeer replaced the dataset on
December 25, 2026 through the data-update branch `data/ocm-real-prices`, at the
same DVC path and remote. This is a team decision and needs Faheem's review as
data owner. The instructor should be told about the change.

- Source: the Open Charge Map export (github.com/openchargemap/ocm-export,
  April 2026), 154,722 chargers in 19 countries. 23,904 of these are CC BY 4.0
  records with a parseable per-kWh price between 0.05 and 1.50 USD. Credit:
  Open Charge Map contributors.
- Build: `scripts/build_ocm_dataset.py`, with parser tests in
  `tests/test_build_dataset.py`. Prices are converted to USD at ECB reference
  rates of 2026-12-24.
- Pointer: MD5 `38c576c2ab39d81d9129258c8579f007`, 3,840,977 bytes, pushed to
  the Drive remote before the Git push.
- Limits: these are listed tariffs, not live prices. Where several prices are
  listed, the first per-kWh one is used. Spain (12,339 rows) and the United
  Kingdom (8,051) dominate. Many operators list one tariff at all their sites,
  which makes prices easy to predict.

`uv run dvc repro` at commit `16fc5bc` (seed 42, test_size 0.2, random forest,
100 trees, max_depth 10) gives 19,106 training and 4,777 test rows:

| Metric | Baseline | Predict training mean |
| --- | --- | --- |
| RMSE | 0.0833 | 0.229 |
| MAE | 0.0474 | - |
| R2 | 0.8678 | 0 |

Five-fold cross-validation on the full set gave R2 0.884 for a deeper random
forest and 0.873 for gradient boosting (0.87 without coordinates). That leaves
room for the required experiments.

## Experiments and required evidence

| Requirement | Status / next action |
| --- | --- |
| Three experiments per member | Pending committed-code runs on the actual dataset; save dvc exp show tables |
| Winner promotion | Pending real measurements; apply the chosen experiment on a feature branch into dev |
| Abandoned exp branch | Prior local branches concern another sample; publish a relevant rejected experiment with rationale |
| Data-update PR / old-new recovery | Faheem must make a justified update and reviewer must restore both DVC versions |
| Two-person params conflict | Pending separate authors' changes to the same params line, rebase and recorded resolution |
| Guardrail evidence | Local rejection logs exist; CI now performs actual rejected commit attempts |
| Failed and passing CI evidence | PR #6 records actual red/green runs and screenshots in docs/evidence/workflow-compliance.md |
| Merge blocked by failed CI | Not yet demonstrated; verify required checks on protected dev with owner evidence |
| Teammate review counts | Faheem has reviewed 2 distinct Moeer PRs (#7, #8); Moeer needs 1 more distinct Faheem PR review |
| Instructor collaborator access | Excluded from the requested scope by Moeer on October 4; no invitation will be sent |
| Dataset/starter source citations | Team must confirm before final submission |

## Branch protection and release

The December 24 recheck reports dev and staging protected, but main unprotected.
GitHub allowed #9 and #10 to merge with no approval, so the active rules do not
require a review.
Detailed protection API requests return HTTP 404 to Moeer03; this is not proof
that protected branches lack rules. The owner must verify required approvals,
all three status checks and force-push blocking, and supply settings evidence.
Moeer03 has push/triage permissions, not admin/maintain permissions. An owner
must apply scripts/protect_branches.ps1 -Apply. The workflow is now in dev,
but PR #6 merged without the required teammate review. The script previews settings by default and refuses application without
admin permission. Required checks: Branch policy, Lint and tests, Data checks and
smoke train. Require one approval after the latest push and no force pushes.
The concrete owner/teammate handoff is in docs/FAHEEM_HANDOFF.md.

All further feature/data PRs target dev. The model-v1.0 release still needs a
reviewed dev -> staging PR in which a teammate who did not train the model clones
fresh, checks out staging, runs dvc pull and dvc repro, and posts a metrics.json
that matches exactly. That must be followed by an approved staging -> main PR.
Only then create model-v1.0. A passing synthetic
smoke test or a release-file existence check is insufficient release evidence.

## Retrospective and member contributions

Earlier feature/data merges skipped integration and staging, and a
changes-requested review did not stop a merge because branch protections were
absent. The new branch-policy check and owner protection script address recurrence;
the historical mistakes remain documented. The team must add its own retrospective
meeting conclusions and any resulting policy changes.

**Faheem:** Git history attributes the scaffold, starter modules, original tests,
guardrails, dataset pointer/Drive setup and synchronization PR to Faheem. His
personal experiments, reviews and final contribution statement remain required.

**Moeer:** Authored pipeline integration, leakage and Windows DVC fixes, EDA/CI,
verification helpers, workflow enforcement and this corrected report with assistant
support. Submitted the changes-requested review on Faheem's PR #4. His real-data
experiments, another distinct teammate review and final personal statement remain
required. These activities do not substitute for Faheem's independent work.
