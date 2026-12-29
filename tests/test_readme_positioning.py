from pathlib import Path


README = (Path(__file__).parents[1] / "README.md").read_text()


def test_readme_leads_with_build123d_default():
    assert "writes build123d Python scripts" in README
    assert "install.sh | sh" in README
    assert "Make me a shelf bracket" in README


def test_readme_points_cadquery_users_to_the_porting_guide():
    assert "evolve docs porting" in README
    assert "evolve[cadquery]" not in README


def test_readme_preview_claim_matches_cli_behavior():
    assert "four-view PNG + turntable GIF" not in README
    assert "on-demand turntable GIF" in README


def test_readme_organizes_capabilities_by_required_workflow():
    assert "**Inspect → Specify → Build → Validate → Deliver**" in README
    positions = [
        README.index(f"### {stage}")
        for stage in ("Inspect", "Specify", "Build", "Validate", "Deliver")
    ]
    assert positions == sorted(positions)
