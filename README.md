# Evolve

Evolve is a local-first mechanical CAD application built around AI agents. You
describe what you want to Claude Code, review the model in a local workbench,
leave comments on it and approve revisions.

Claude Code writes build123d Python scripts, which are the authoritative
geometry. STEP, mesh files and images are generated from them. The workbench
never runs model code.

Evolve is a fork of [agentcad](https://github.com/jdilla1277/agentcad), and the
Python package and command are still named `agentcad`. It is not for manual CAD
modelling, PCB design or advanced simulation.

## Install

Install from source: `pip install agentcad` gets the upstream project, not
Evolve. You need Python 3.12 or newer and Node 22.19 or newer.

```bash
git clone https://github.com/EdwardChamberlain/Evolve.git
cd Evolve
python3.12 -m venv .venv
source .venv/bin/activate
npm --prefix frontend ci
npm --prefix frontend run build
pip install -e ".[mcp]"
```

## Start a project

With the virtual environment active, in a new folder outside the Evolve checkout:

```bash
agentcad init --name phone-stand
```

This installs the guide that tells Claude Code how to work. To add the MCP tools,
create `.mcp.json` in the project folder, using the absolute path to the Python
in your virtual environment:

```json
{"mcpServers": {"agentcad": {"command": "/absolute/path/to/Evolve/.venv/bin/python", "args": ["-m", "agentcad.mcp"]}}}
```

## Design and review

1. Ask Claude Code, for example: "Design a phone stand that holds a phone at 60
   degrees, about 80 mm wide, with a 5 mm lip." To change an existing part, give
   it the STEP file.
2. Claude follows **Inspect → Specify → Build → Validate → Deliver**. Each
   successful build is saved as a new version.
3. Open the workbench from the link Claude gives you, or with
   `agentcad viewer open`. You can section, measure and compare versions.
4. Press `C`, click the model, write a comment and choose **Send to Claude**.
   This does not start Claude: ask it to read your comments.
5. Choose **Approve** when a version is right. Export STEP, a one-file HTML
   snapshot or an on-demand turntable GIF. Claude can also export STL, GLB and
   OBJ.

## More

- `agentcad docs` and `agentcad --help`: the full command reference
- `agentcad docs porting`: moving CadQuery scripts to build123d
- [Recipes](recipes/): parts to copy and adapt
- [Setup guides](docs/setup/README.md): inherited from agentcad; where they say
  to install from PyPI, use the source install above

## Development

```bash
pip install -e ".[mcp,dev]"
pytest
```

On headless Linux, run tests under a virtual display:

```bash
xvfb-run -a -s "-screen 0 1280x1024x24 +extension GLX -noreset" pytest
```

After changing `frontend/`, rebuild it. See [CLAUDE.md](CLAUDE.md) for the
project's direction and contributor rules.

## Licence

Apache License 2.0; see [LICENSE](LICENSE). Evolve is built on agentcad by its
original authors.
