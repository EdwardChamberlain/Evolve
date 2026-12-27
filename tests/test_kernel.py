"""Bounding boxes that stay tight on every surface OpenCascade can produce."""

import pytest
from build123d import (
    Axis, Box, Circle, CenterArc, Compound, Plane, Pos, Rectangle, Rot, Sphere, Torus, revolve, sweep,
)
from nanocct.Bnd import Bnd_Box

from agentcad.kernel import add_exact_bounds, box_limits


def _bounds(shape):
    box = Bnd_Box()
    add_exact_bounds(shape.wrapped, box)
    return box_limits(box)


def _mesh_bounds(shape, tolerance=0.01):
    points = shape.tessellate(tolerance, 0.1)[0]
    axes = list(zip(*(tuple(point) for point in points)))
    return [min(axis) for axis in axes] + [max(axis) for axis in axes]


def _bend(profile):
    path = CenterArc((0, 0, 0), 12, 20, 50)
    return sweep(profile, path=path)


@pytest.mark.parametrize("shape", [
    pytest.param(_bend(Plane(origin=CenterArc((0, 0, 0), 12, 20, 50) @ 0,
                             z_dir=CenterArc((0, 0, 0), 12, 20, 50) % 0) * Circle(3)), id="round bend"),
    pytest.param(revolve(Plane.XZ * Pos(10, 0) * Rot(0, 0, 25) * Rectangle(4, 6), Axis.Z, 70), id="part turn"),
    pytest.param(Rot(20, 35, 10) * revolve(Plane.XZ * Pos(10, 0) * Circle(3), Axis.Z, 110), id="tilted part turn"),
    pytest.param(Rot(15, 25, 35) * Torus(10, 2), id="torus"),
    pytest.param(Compound([Box(4, 5, 6), Pos(20, 0, 0) * Sphere(3)]), id="two solids"),
])
def test_exact_bounds_match_a_fine_mesh(shape):
    # A mesh lies on or just inside a convex surface, so it can fall short by
    # its tolerance but never exceed the true box.
    assert _bounds(shape) == pytest.approx(_mesh_bounds(shape), abs=0.02)


def test_swept_bend_bounds_are_not_inflated():
    """OpenCascade 8's own tight box is about 1 mm too long on this kind of part."""
    arc = CenterArc((0, 0, 0), 12, 20, 50)
    bend = sweep(Plane(origin=arc @ 0, z_dir=arc % 0) * Circle(3), path=arc)
    limits = _bounds(bend)
    assert limits[5] - limits[2] == pytest.approx(6, abs=1e-5)
