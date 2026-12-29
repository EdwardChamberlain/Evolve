# Evolve

**Agentic CAD.** Describe a part to Claude Code, review it in your browser, and approve it.

Your agent writes build123d Python scripts. Evolve handles execution, STEP export, PNG rendering, mesh export (STL/GLB/OBJ), geometric metrics, validation, diffing, and browser preview. Each command's final response is structured JSON on stdout.

> **Reading the output:** the JSON response is written to **stdout**; human-readable progress and diagnostics go to **stderr**. Parse stdout as JSON and treat stderr as plain text — don't merge the streams with `2>&1` before a JSON parser, or the progress lines will break parsing. If you need both, capture them separately.

Evolve is open source under the Apache License 2.0. It runs locally and requires no signup.

Evolve is a fork of [agentcad](https://github.com/jdilla1277/agentcad).

## Install

On a Mac (or Linux), with [Claude Code](https://claude.com/claude-code) installed:

```bash
curl -fsSL https://raw.githubusercontent.com/EdwardChamberlain/Evolve/main/install.sh | sh
```

It installs Evolve with its own Python, then runs `evolve setup`, which shows
each change to your Claude Code settings and asks before making it:

1. add the Evolve tools for every folder;
2. teach Claude how to use Evolve;
3. let Claude read and edit your parts, and wait for your comments, without
   asking each time. Building a part still asks, because it runs the model's
   Python code.

`evolve setup --remove` undoes those changes. Your parts are kept. To upgrade,
run the install line again.

## Make a part

Start Claude Code anywhere and say:

```
Make me a shelf bracket, 120 mm deep, to take two M5 screws.
```

Claude creates the part, builds it, gives you a link to review it in your
browser and waits for your comments. Click the model to leave one; approve the
version when you are happy.

Or start from the browser:

```bash
evolve open
```

The page lists your parts with their latest version, open comments and
approval. **New part** creates one and gives you a line to paste into Claude.

Each part is a folder of plain text files in `~/EvolveParts/`, so it can be
kept in git. To keep them elsewhere, set `parts_dir = "/path"` in
`~/.evolve/config.toml` and run `evolve setup` again.

## Coming from agentcad

Run `evolve migrate` in each part folder. Versions, comments and approvals are
kept, and `from agentcad…` imports in your scripts are updated. An MCP server
entry for the old name is not edited: `migrate` tells you to change it.

## A part inside your own project

To keep a model beside other code, run `evolve init` in that folder instead,
and `evolve skill install` for a project-local guide.

### Keep generated files in a build directory

Create `evolve.toml` in your source project before initialization:

```toml
build_dir = "./build"
```

Then run `evolve init`. Version directories, the generated manifest, viewers,
exports, and logs go under `build/`; authored scripts and installed guidance
stay in the source project. Add the build directory to your own `.gitignore`.

For CI, initialize and select an independent root with
`evolve init --build-dir /tmp/cad-build` and
`evolve run model.py --label first --build-dir /tmp/cad-build`.
Overrides do not edit project configuration. Relative build paths resolve from
the project root, not the caller's working directory. Existing projects keep
their current layout unless configured. `--output` remains a deprecated version
label, never a destination. See `evolve docs artifacts` for the full contract.

## Required agent workflow

`evolve init` installs a guide that requires the same workflow for new models
and edits:

> **Inspect → Specify → Build → Validate → Deliver**

- **Inspect:** understand drawings, requirements, orientation, dimensions, and
  any source geometry before writing a model.
- **Specify:** record measurable requirements and assumptions. For edits, also
  identify the target, expected change, and geometry that must remain stable.
- **Build:** create the simplest geometry that can satisfy the specification;
  use the smallest bounded operation for an edit.
- **Validate:** inspect visual, dimensional, difference, and structural evidence.
  If a check fails, return to the earliest incorrect stage and iterate.
- **Deliver:** hand off only the exact STEP and requested exports that passed.

## Capabilities by workflow stage

### Inspect

- **`evolve import supplier.step --init`** — import a versioned baseline with
  a bounded inspection report, geometry IDs, and sampled four-view images.
  Retrieve the complete inventory or saved artifacts through `inspect`; no
  experimental flag is required. See the [artifact retrieval guide](docs/inspection-artifacts.md).
- **`evolve inspect output.step`** — bounded topology, orientation, addressable
  IDs, edit risk, and structural evidence
- **`evolve measure output.step`** — dimensions, edge lengths, face areas, and
  circular/cylindrical feature measurements
- **`evolve views output.step`** — front, back, left, right, top, bottom and
  two angled views on one sheet, to check a part against a drawing
- **`evolve section output.step x`** — cut the part and look square at the cut
  face: walls, bores, ribs and depths
- **`evolve render output.step --view top,front,right,iso`** — single, zoomed
  or custom-angle views
- **`evolve parts list REF` / `parts show REF ID`** — inspect named parts and
  isolate one versioned part

### Specify

- **`spec.json`** — records supported cylindrical-feature and structure
  requirements before modeling
- **`evolve check-spec output.step spec.json`** — evaluates that contract
  during validation

### Build

- **`evolve run script.py --label label`** — execute a build123d script,
  producing a versioned STEP file and geometric metrics
- **Pre-injected helpers** — build primitives, import existing STEP geometry,
  select features, and perform bounded or validated editing operations
- **[CAD recipes](recipes/)** — reusable features and models to copy and adapt,
  starting with a PCB enclosure with board supports and connector openings
- **`sketch_regions(...)` + `show_regions(...)`** — Fusion-style profile picking: overlapping 2D shapes and lines become numbered enclosed regions on a labeled PNG map; extrude the ones you pick with `extrude([regions[0], regions[2]], amount=5)`, or select by a point inside with `regions.at((x, y))` so parameter changes don't renumber your picks

### Validate

- **`evolve run ... --preview`** — six-view PNG for visual verification; the
  browser viewer can export an on-demand turntable GIF
- **`evolve diff 1 2`** — compare versions, including actual
  shared/reference-only/candidate-only source-frame volume for valid closed solids
- **`evolve view old.step new.step`** — open a synchronized A/B comparison
  with separate centered projection and source-frame 3D volume artifacts
- **Live project viewer** — successful runs open one stable local project URL
  and refresh it after subsequent completed builds. Leave the tab open while
  iterating; camera and compatible review settings survive updates. Failed
  builds leave the last successful model visible. Versioned `viewer.html`
  snapshots remain available; from v2,
  the previous model is preloaded for side-by-side and overlay comparison,
  with a Changes tab (`--no-view` opts out)
- **Spatial review comments** — pin human feedback to a surface and named part;
  comments persist locally for the agent's next revision
- **`evolve review list --status open`** — read shared review threads; humans
  and agents can reply, resolve, and reopen with an auditable history
- **`evolve parts view REF`** — hand off an isolated, focused, or grouped part review viewer

### Deliver

- **`evolve run ... --export stl,glb`** or **`evolve export`** — write mesh
  deliverables and report validation for each written format
- **`evolve viewer [open|status|stop]`** — open the live project or manage its
  lightweight local service; `open` is the default
- **`evolve docs [section]`** — runtime-aware built-in documentation and worked examples

## Spatial review comments

Live project viewers opened after a run or with `evolve viewer open` use the existing service bound to
`127.0.0.1`. Choose **Comment** above the model (or press `C`), then click the
place you mean. Confirm the inferred named part and revision scope, then choose
**Send to Claude**. To hold feedback back, choose **Save draft** instead; unsent
drafts can be edited, deleted, sent individually, or sent together with the
button below the list.

Comments are plain local JSON under the selected build root's `.evolve/reviews`—there is no database or
hosted account. After showing you a build, Claude can leave `evolve review wait`
running in the background; sending a comment or approving then wakes it. If nothing
is waiting, the workbench says so, and Claude reads your feedback on its next turn:

```bash
evolve context
evolve review list --status open
evolve review comment --message "Could this rib be thinner?" --part support_rib --version current
evolve review reply C1 --message "Increased the clearance to 4 mm." --version current
evolve review resolve C1 --message "Implemented in the current revision." --version current
evolve review wait   # blocks until the person sends something
```

Agents can also initiate an immediately-open thread on a named part. Add
`--scope previous|both` to target comparison sides or `--point-mm X,Y,Z` to
place its pin more precisely. Humans and agents can both reply, resolve, or
reopen. Every action records its
actor, timestamp, optional message, and associated revision. The older
`mark-addressed` command remains available for compatibility.

New builds wait while you write or send a comment or reply, then update the
model once you send, save, or cancel. Current/Previous/Both follow the displayed
revision sides; the original source version stays in the thread. If a part
disappears, its comment remains in the list as unplaced. Hiding a part hides its
comment pins in the 3D view; its threads stay in the sidebar. Showing the part
restores its pins.
File viewers and temporary part/diff viewers remain read-only.

Drag to orbit, scroll to zoom, and hold **Shift** while dragging to pan. Click
**Drag to orbit** below the model to swap orbiting and panning. **Fit** centres
the visible model, and the view cube looks straight at one side.

`--label` names the version; the JSON response returns the actual file under
`outputs.step`. The older `--output LABEL` spelling remains a deprecated
compatibility alias and never denotes a destination path.

### The workbench

The live page lists every version on the left, the model in the middle and an
inspector on the right.

| Where | What it does |
|---|---|
| Revisions | Click a version to look at it, or **Compare** to put it beside the one shown |
| Above the model | Compare (`V`), Section (`S`), Measure (`M`), Ghost (`G`), Fit (`F`), Comment (`C`) |
| Inspector | Parts (`1`), Changes (`2`), Checks (`3`), Comments (`4`) |
| Header | Whose turn it is, Export (STEP, one-file HTML, turning GIF), light or dark theme, Approve |

**Approve** records your decision about a version beside the comments. Claude can
read it but cannot give it, and you can withdraw it. On half a screen the
revisions become a drop-down and the inspector moves below the model.

### Keep one preview open

After a normal `run` or `import`, give the human `project_viewer.url` from the
JSON response. That URL tracks the latest completed viewer; `viewer` still
points to this version's snapshot. An active page prevents another browser tab
opening. Updates are checked about once a second (less often in background
tabs). A new model replaces the previous one only after it loads successfully.

`--no-view` never launches a browser or starts the viewer service. If it still
generates viewer artifacts, an already-open project page can receive them.
The core-only `--no-preview --no-diff --no-view` combination generates no viewer;
the page retains the older model and reports that the new preview is unavailable.

The service binds to `127.0.0.1` and serves only registered viewer snapshots at
private project URLs. These are local bookmarks, not public share links. URLs
survive service restarts and builds, but moving the project folder changes its
identity. Viewer state lives in `~/.cache/evolve/viewer` (override with
`EVOLVE_VIEWER_HOME` for isolated automation). Keep that directory to preserve
the saved port and private URLs. If the port is occupied, Evolve reports the
problem without silently changing the URL. Use `evolve viewer status` and
`evolve viewer stop` for diagnostics; `evolve viewer open` restarts it.
For incompatible viewer protocols, the new installation can authenticate and
stop the old service with `evolve viewer stop`, then start its replacement with
`evolve viewer open`. The saved port and project bookmarks are preserved.

## No boilerplate

Scripts need zero imports. build123d primitives, `show_object`, and evolve edit helpers are pre-injected:

```python
box = Box(10, 20, 5)
show_object(box)
```

For editor completion or explicit dependencies, the same Evolve-owned
callables are available from the stable authoring module:

```python
from evolve.api import load_step, safe_cut, translate, show_object
```

Import build123d primitives such as `Box` or `Vector` from `build123d` itself.
Do not import STEP writers: `show_object` hands the result back to Evolve,
which writes and tracks the canonical STEP file.

In build123d scripts, capture each shape object once, including across
`show_object()`, `show_assembly()`, and `show_compound()` calls and within
assembly iterables. Capturing an assembly also captures all its descendants;
do not capture a child separately or reuse it in another captured assembly.
Repeated references fail with `error_kind: "duplicate_capture"`;
changing the name or ID does not create another instance. For intentional
instances, use `from copy import deepcopy`, then copy the shape before positioning
and capturing it. See `evolve docs parts` for an example.

CadQuery scripts are not supported. `evolve docs porting` shows the same
shapes in both APIs; existing STEP files and version histories stay readable.

Before delivering a run's STEP, check `delivery_readiness.ready` in its response
or saved `meta.json`. A successful kernel-profile run saves an intermediate
artifact with `ready: false` and names the unchecked gates in `blocking_reasons`.
Saved readiness includes the STEP's SHA-256; changed bytes require new validation.
Readiness covers deliverable geometry checks; verify task requirements and edit
preservation separately.

## MCP integration

`evolve setup` connects Claude Code. Other hosts can run the server with
`evolve mcp` (stdio) in their own configuration format. From a source checkout,
install the `mcp` extra first.

For local STEP/STP/BREP files, call `import_cad` with `file`, `cwd`, and
`initialize=True` to start a project. Imports prepare typed geometry IDs,
measurements and a compact inspection report by default. No Inspect opt-in is
required. The default response includes the import
JSON and up to nine inspection PNG attachments. Use `report_images=False` for
an image-free report or `report=False` to keep the bundle on disk. Image
attachments are delivered to the MCP client; how they appear to the user depends
on the client. Follow the
returned IDs and paths with `inspect` and `run`. Local paths refer to the MCP
execution filesystem. See `evolve docs mcp` for controls.

For retry-safe imports, pass `idempotency_key="supplier-001"` (CLI:
`evolve import supplier.step --init --idempotency-key supplier-001`). Preserve
the key and identical source/options after a lost response: retries return the
original version without importing or opening the viewer again. A different
source, label, runtime request, validation profile, report/image limits or
viewer/diff options conflicts with that key. Explicit checks JSON content and
`--defer-checks` must also match. Use a new key for an intentional
new import. Keys are scoped to the selected build directory; the original file
must remain readable with identical bytes.

A contended retry waits up to ten seconds, then reports `in_progress` if the
original process still owns execution; retry the same request later. A stopped
process releases ownership automatically. Retrying recovers a committed version
and marks unfinished artifacts interrupted, or explicitly reports that execution
stopped before commit. Optional analysis is not automatically resumed. Saved
responses describe the original attempt; use `inspect` for fresh inspection.
When retrying from another project subdirectory, returned actions target the
selected baseline from that caller directory. Inline detail/media may be trimmed
further to keep the final report within its text budget; saved analysis and IDs
stay unchanged. If required references cannot fit, `inspection_delivery` reports
the omission and provides a retrieval action with a larger allowance.
Deleting `.evolve/import_requests` deletes retry protection for those keys.

Imports return a durable `inspection_job` and wait for inspection by
default. Use `--inspection-background` or `--inspection-wait-timeout SECONDS`
to return before analysis finishes. A wait deadline leaves the worker running;
follow the returned status/wait/resume/cancel actions. These wait controls do
not change import retry identity. See [inspection jobs](docs/inspection-jobs.md)
for CLI/MCP examples, checkpoints and cancellation behavior.

Import and `inspect --report` default to a 2,000-estimated-token limit for the
complete JSON response, with bounded image samples and a full-response retrieval
action. `--full-response` opts out of whole-response compaction. Agents can supply `--context-window`, `--response-budget`,
`--response-text-budget`, `--image-budget` and a caller-estimated
`--vision-profile` to bound complete inspection delivery. Limited responses
include a full saved response and an executable retrieval action. See
[inspection budgets](docs/inspection-budgets.md) for estimates, CLI/MCP parity
and the distinction between whole-response limits and report preparation.
Saved response snapshots default to 30 days and 64 MiB per build root, with
configurable limits and explicit expiry/eviction responses. Cleanup preserves
geometry, issued IDs, import retry records and resumable jobs.
Analysis, image sheets and completed job results also have shared
[cache limits](docs/inspection-cache.md), defaulting to 30 days/512 MiB per build
root. Resumable checkpoints remain protected; a full quota stops enrichment
with a resume action while preserving the imported model.

To retrieve the complete inventory without opening server-side files, call
`inspect(artifact="manifest", file=..., cwd=...)` (CLI: `inspect FILE --artifact
manifest`). Saved report/image paths and `artifact="baseline"` use the same
bounded byte transfer, with checksums and copyable continuations. See
[inspection artifacts](docs/inspection-artifacts.md).

## Requirements

- Python 3.12 or newer

## Work on Evolve from source

The viewer's pages are written in TypeScript in `frontend/` and built into the
Python package, so a source checkout also needs Node 22.19 or newer:

```bash
npm --prefix frontend ci
npm --prefix frontend run build
pip install -e '.[mcp,dev]'
```

Node is not needed to use an installed wheel.

## License

Apache License 2.0. See [LICENSE](LICENSE).

## Experimental local geometry search

Local CLI and MCP can opt in to exact filters over a saved version's parts,
placements, faces and edges. Use `inspect --experimental-geometry-search
--query '{"kind":"face","where":{"surface_type":"plane"}}'` or MCP
`inspect(..., experimental_geometry_search=True, query={...})`.
Search is WIP and requires opt-in on each call. Results include retained
pagination and complete candidate-manifest retrieval; named-feature recognition
and shape similarity remain unavailable. See [geometry search](docs/geometry-search.md)
and `evolve docs inspect` for the query contract and limits.
