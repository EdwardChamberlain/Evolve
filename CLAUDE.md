# Evolve

Evolve is a local-first mechanical CAD application built around AI agents. It
is a fork of [agentcad](https://github.com/jdilla1277/agentcad); the Python
package and command are still named `agentcad`.

Engineers describe intent to Claude Code, review the generated model in the
local workbench, leave spatial feedback, and approve revisions.

## Project direction

- **Python is the authoritative geometry.** Models are build123d scripts:
  text, reviewable, and compatible with git. STEP, GLB and images are outputs.
- **Claude Code is the only agent interface**, through MCP and the CLI. Evolve
  has no built-in chat and runs no agent sessions.
- **The workbench never executes model code.** It shows evidence and records
  human decisions: comments, change requests, approvals.
- **Out of scope:** manual CAD modelling, PCB design, advanced simulation.

Priorities, in order: geometry stack; frontend/backend split; UI redesign;
agentic design and review; Git for CAD; CI for CAD; manufacturing intelligence.

## Repository

This repository (`EdwardChamberlain/Evolve`) is public. Never open pull
requests, push, or publish to upstream `jdilla1277/agentcad`. The inherited
publish and skill-sync workflows are guarded so they cannot run here. Keep
`LICENSE` and upstream attribution intact.

## Development

Use Python 3.12 or newer, as build123d 0.15 requires.

```bash
python3.12 -m venv .venv
source .venv/bin/activate
pip install -e ".[mcp,dev]"
npm --prefix frontend ci
npm --prefix frontend run build
pytest
```

### Frontend and backend

- `frontend/` holds the viewer pages (React and TypeScript, built by Vite). Panels
  are React; the 3D drawing is plain modules sharing one `state` object. Colours,
  type and spacing come from `src/shared/tokens.css`. Rebuild after changing it; `src/agentcad/viewer/dist/` is generated and not committed.
- `src/agentcad/viewer/` holds the data, snapshots and local service. Python
  contains no page markup, and nothing there runs model code.
- `src/agentcad/viewer/payload.schema.json` is the contract between them. After
  changing it, run `npm --prefix frontend run types`. `npm --prefix frontend run
  check` fails if the generated types are stale.
- A snapshot is one HTML file that must open without a server or a network, so
  bundle every library.

On headless Linux, run tests that render under a virtual display that does not
reset between images. Without `-noreset`, renders go missing at random:

```bash
xvfb-run -a -s "-screen 0 1280x1024x24 +extension GLX -noreset" pytest
```

## Product Contract

- Commands return structured JSON, except live `agentcad cloud docs` reads:
  those default to Markdown, with `--format json` available. Errors remain JSON.
- `agentcad run` creates versioned output directories and records metadata.
- `agentcad docs` and `agentcad --help` are part of the agent-facing API.
- Keep error messages concise and actionable for coding agents.
- Prefer local, deterministic workflows over hosted dependencies.
- The command list and the `agentcad docs` section list are pinned by
  `tests/test_public_surface.py`. Adding or removing either fails that test
  until you regenerate the snapshot with
  `AGENTCAD_UPDATE_SURFACE=1 pytest tests/test_public_surface.py`.

## Validation

For changes to agent-facing contracts, CLI workflows, docs/help output, viewer
behavior, or app-like user flows, run a narrow sub-agent friction check before
opening or finalizing the PR. Ask the sub-agent to behave like a fresh agent:
read the docs, use the feature end-to-end in a scratch project, and report
confusing behavior or mismatches between docs and reality.

When output semantics can change the agent's next action, pre-register the
expected behaviors before collecting responses. Use both a targeted
comprehension prompt and a neutral, open-ended workflow prompt when the risk
warrants it. Explicit questions can prove that the output supports a correct
interpretation; they do not prove that an agent will apply that interpretation
without prompting.

For geometry comparison or validation, pair synthetic primitive tests with at
least one real workflow artifact that preserves the topology and container
shape agents actually produce, such as compounds or multi-solid outputs. A
Boolean that works for one closed primitive may behave differently for the
same occupied geometry wrapped in a compound.

Keep friction artifacts under `.context/` unless they are intentional public
fixtures. When validating unmerged CLI behavior, avoid stale installed code and
stale daemons: use the current checkout (`PYTHONPATH=src` or editable install)
and pass `--no-daemon` for command behavior checks.

### Geometry reference

`scripts/geometry_reference.py check` compares models, the recipe and the CAD
fixtures with `tests/fixtures/geometry_reference.json`. Run it after any change
to the kernel, the runner or STEP import/export. Recapture only when a
difference is understood, and explain that difference in the pull request.

## Default changes and PR readiness

When a feature becomes the default, audit old opt-in assumptions across CLI,
MCP, browser tests, help/docs, generated recovery actions and installed-wheel
checks. Keep explicit full-response assertions separate from bounded-default
assertions; exercise copied snapshot recovery when optional fields are omitted.
If the installed-wheel check now renders images, provide its headless display
before that check runs. Do not suppress images in tests of default delivery.

After updating a PR branch, verify the current head's required checks and GitHub
merge state before calling it merge-ready. A successful push, local tests, or
`mergeable=MERGEABLE` alone does not establish readiness. If checks are absent,
inspect the Actions run and its jobs: zero jobs means dispatch has not created
the checks; queued jobs have not started, so inspect runner assignment; failed
jobs need log diagnosis.
Confirm that a retry actually creates jobs. A no-code-change commit may not
unstick dispatch. For persistently stalled dispatch with rejected cancel/rerun
requests, refreshing the same PR by closing/reopening can be tried while
preserving its branch and review history; this is an observed workaround, not
a guaranteed remedy. Keep branch protection intact and report unresolved check
states accurately.

## Explaining Your Work

When summarizing a change, bug, or design decision for the user, use simple,
concrete language. Mechanism-first jargon is the failure mode.

- Order: what the feature does for the user → what went wrong and what it
  would cause → the fix. Consequence before mechanism.
- Describe geometry and data physically before naming APIs: "two separate
  solids in one container, like LEGO pieces in a bag — not glued together"
  beats "a TopoDS_Compound with non-manifold member interfaces".
- State consequences concretely: "an agent trusting that number would revert
  a correct edit", not "produces incorrect results".
- Give the fix one line of intuition ("the comparison cares about occupied
  space, not how the model is bookkept into pieces") before any detail.
- Keep OCCT/library class names out of the explanation unless the reader
  needs them to act; plain terms ("the overlap math") carry the meaning.

## Public Repo Rules

- Do not add internal PRDs, roadmap notes, marketing drafts, feedback logs, secrets, or private operational context.
- Keep examples and docs safe for public users.
- Keep generated artifacts out of git unless they are intentional fixtures.
