import json

from agentcad.cli import cli
from agentcad.manifest import MANIFEST_FILE


def _init_project(runner):
    runner.invoke(
        cli,
        ["init", "--name", "test_project"],
    )


def _write_script(directory, content, filename="script.py"):
    path = directory / filename
    path.write_text(content)
    return path


def test_bare_script_no_imports(runner, isolated_dir):
    """A script needs no imports: build123d names are pre-injected."""
    _init_project(runner)
    _write_script(isolated_dir, content=(
        'result = Box(10, 10, 10)\n'
        'show_object(result)\n'
    ))
    result = runner.invoke(cli, ["run", "script.py", "--output", "bare"])
    assert result.exit_code == 0
    parsed = json.loads(result.stdout)
    assert parsed["status"] == "success"


def test_helpers_available_without_import(runner, isolated_dir):
    """Helpers are pre-injected — can use loft_sections etc. without import."""
    _init_project(runner)
    # Use a helper that's easy to test — mirror_fuse on a simple box
    _write_script(isolated_dir, content=(
        'box = Box(10, 10, 10).wrapped\n'
        'result_shape = mirror_fuse(box, plane="XZ")\n'
        'show_object(result_shape)\n'
    ))
    result = runner.invoke(cli, ["run", "script.py", "--output", "helper"])
    assert result.exit_code == 0
    parsed = json.loads(result.stdout)
    assert parsed["status"] == "success"


def test_explicit_import_still_works(runner, isolated_dir):
    """Scripts with explicit imports don't conflict with preamble."""
    _init_project(runner)
    _write_script(isolated_dir, content=(
        'from build123d import *\n'
        'result = Box(10, 10, 10)\n'
        'show_object(result)\n'
    ))
    result = runner.invoke(cli, ["run", "script.py", "--output", "explicit"])
    assert result.exit_code == 0
    parsed = json.loads(result.stdout)
    assert parsed["status"] == "success"


def test_script_error_message_is_reported(runner, isolated_dir):
    """The exception raised by the script reaches the agent."""
    _init_project(runner)
    _write_script(isolated_dir, content=(
        'from build123d import *\n'
        'result = Box(10, 10, 10)\n'
        'if result.volume > 0:\n'
        '    raise ValueError("deliberate error")\n'
        'show_object(result)\n'
    ))
    result = runner.invoke(cli, ["run", "script.py", "--output", "errline"])
    assert result.exit_code == 1
    parsed = json.loads(result.stdout)
    assert "deliberate error" in parsed["error"]


def test_preamble_translate_available(runner, isolated_dir):
    _init_project(runner)
    script = "from build123d import *\nbox = Box(10, 10, 10).wrapped\nmoved = translate(box, 50, 0, 0)\nshow_object(moved)\n"
    _write_script(isolated_dir, content=script)
    result = runner.invoke(cli, ["run", "script.py", "--output", "t"])
    parsed = json.loads(result.stdout)
    assert parsed["status"] == "success"


def test_preamble_copy_shape_available(runner, isolated_dir):
    _init_project(runner)
    script = "from build123d import *\nbox = Box(10, 10, 10).wrapped\ncopied = copy_shape(box)\nassert not box.IsPartner(copied)\nshow_object(copied)\n"
    _write_script(isolated_dir, content=script)
    result = runner.invoke(cli, ["run", "script.py", "--output", "copy"])
    parsed = json.loads(result.stdout)
    assert parsed["status"] == "success"


def test_preamble_safe_boolean_helpers_available(runner, isolated_dir):
    _init_project(runner)
    script = "from build123d import *\nleft = Box(10, 10, 10).wrapped\nright = (Pos(5,0,0) * Box(10, 10, 10)).wrapped\nshared = safe_intersection(left, right)\nassert safe_cut(left, right)\nassert safe_fuse(left, right)\nshow_object(shared)\n"
    _write_script(isolated_dir, content=script)
    result = runner.invoke(cli, ["run", "script.py", "--output", "safe_boolean"])
    parsed = json.loads(result.stdout)
    assert parsed["status"] == "success"


def test_preamble_rotate_available(runner, isolated_dir):
    _init_project(runner)
    script = "from build123d import *\nbox = Box(10, 10, 10).wrapped\nspun = rotate(box, 'Z', 45)\nshow_object(spun)\n"
    _write_script(isolated_dir, content=script)
    result = runner.invoke(cli, ["run", "script.py", "--output", "r"])
    parsed = json.loads(result.stdout)
    assert parsed["status"] == "success"


def test_docs_preamble_section(runner):
    """``agentcad docs preamble`` lists the pre-injected names."""
    result = runner.invoke(cli, ["docs", "preamble"])
    assert result.exit_code == 0
    data = json.loads(result.stdout)
    content = data["content"]
    assert "build123d (the entire public API" in content
    assert "loft_sections" in content
    assert "tapered_sweep" in content
    assert "naca_wire" in content
    assert "mirror_fuse" in content
    assert "copy_shape" in content
    assert "safe_cut" in content
    assert "safe_intersection" in content
    assert "safe_fuse" in content
    assert "translate" in content
    assert "rotate" in content
