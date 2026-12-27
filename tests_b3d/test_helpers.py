"""Every pre-injected geometry helper, run through the script runner and
compared with recorded measurements.

The numbers were recorded when CadQuery and build123d scripts were checked
against each other and agreed, so a change here means a helper's output moved.
"""

import pytest

from agentcad.metrics import compute_metrics
from agentcad.runners import build123d as runner

# name, script, volume, surface area, faces, edges, (x, y, z) dimensions
CASES = [
    (
        "polygon_wire",
        "wire = polygon_wire([(0,0,0), (20,0,0), (20,15,0), (0,15,0)])\n"
        "show_object(extrude(Face(Wire(wire)), amount=5))\n",
        1500.0, 950.0, 6, 12, (20.0, 15.0, 5.0),
    ),
    (
        "spline_wire",
        "wire = spline_wire([(0,0,0), (10,5,0), (20,0,0), (15,-8,0)])\n"
        "show_object(extrude(Face(Wire(wire)), amount=5))\n",
        1330.2553, 830.4486, 3, 3, (20.9862, 16.0987, 5.0),
    ),
    (
        "rounded_rect_wire",
        "wire = rounded_rect_wire(40, 20, 3)\n"
        "show_object(extrude(Face(Wire(wire)), amount=5))\n",
        3961.3717, 2158.7964, 10, 24, (40.0, 20.0, 5.0),
    ),
    (
        "ellipse_wire",
        "wire = ellipse_wire(x_radius=12, y_radius=8)\n"
        "show_object(extrude(Face(Wire(wire)), amount=5))\n",
        1507.9645, 920.4952, 3, 3, (24.0, 16.0, 5.0),
    ),
    (
        "naca_wire",
        "show_object(Compound(loft_sections([naca_wire(y=y, le_x=0, te_x=100, thickness=12) for y in (0, 30)])))\n",
        24492.757, 7752.7936, 4, 6, (100.0005, 30.0, 12.0015),
    ),
    (
        "involute_gear_profile",
        "wire = involute_gear_profile(module=2, teeth=16)\n"
        "show_object(extrude(Face(Wire(wire)), amount=5))\n",
        691.1635, 3434.9464, 98, 288, (35.6789, 36.0, 5.0),
    ),
    (
        "loft_sections",
        "show_object(Compound(loft_sections([\n"
        "    polygon_wire([(0,0,0), (20,0,0), (20,20,0), (0,20,0)]),\n"
        "    polygon_wire([(5,5,15), (15,5,15), (15,15,15), (5,15,15)]),\n"
        "])))\n",
        3500.0, 1448.6833, 6, 12, (20.0, 20.0, 15.0),
    ),
    (
        "tapered_sweep",
        "show_object(Compound(tapered_sweep(spine=[(0,0,0), (0,0,20), (0,0,40)], radii=[10, 7, 4])))\n",
        6534.5127, 2143.3986, 3, 3, (20.0, 20.0, 40.0),
    ),
    (
        "elliptical_sweep",
        "show_object(Compound(elliptical_sweep(spine=[(0,0,0), (0,0,30)], x_radii=[10, 6], y_radii=[5, 3])))\n",
        3078.7608, 1380.8315, 3, 3, (20.0, 10.0, 30.0),
    ),
    (
        "translate",
        "show_object(Compound(translate(Box(10, 20, 5).wrapped, 30, 0, 0)))\n",
        1000.0, 700.0, 6, 12, (10.0, 20.0, 5.0),
    ),
    (
        "rotate",
        "show_object(Compound(rotate(Box(10, 20, 5).wrapped, 'Y', 30)))\n",
        1000.0, 700.0, 6, 12, (11.1603, 20.0, 9.3301),
    ),
    (
        "mirror_fuse",
        "show_object(Compound(mirror_fuse((Pos(15, 0, 0) * Box(20, 10, 5)).wrapped, 'YZ')))\n",
        2000.0, 1400.0, 12, 24, (50.0, 10.0, 5.0),
    ),
    (
        "assemble",
        "show_object(assemble(Box(10, 10, 10), Pos(20, 0, 0) * Sphere(6)))\n",
        1904.7787, 1052.3893, 7, 15, (31.0, 12.0, 12.0),
    ),
    (
        "place_at",
        "shape = Box(10, 10, 10).wrapped\n"
        "placed = place_at(shape, from_pt=bbox_point(shape, 'center', 'center', 'min'), to_pt=(50, 0, 0))\n"
        "show_object(Compound(placed))\n",
        1000.0, 600.0, 6, 12, (10.0, 10.0, 10.0),
    ),
]


@pytest.mark.parametrize(
    "source, volume, area, faces, edges, dimensions",
    [case[1:] for case in CASES],
    ids=[case[0] for case in CASES],
)
def test_helper_geometry(source, volume, area, faces, edges, dimensions):
    result = runner.execute(source)
    assert result.success, result.exception
    metrics = compute_metrics(result.topo_shape)
    assert metrics["volume"] == pytest.approx(volume, rel=1e-6)
    assert metrics["surface_area"] == pytest.approx(area, rel=1e-6)
    assert (metrics["face_count"], metrics["edge_count"]) == (faces, edges)
    assert tuple(metrics["dimensions"][axis] for axis in "xyz") == pytest.approx(
        dimensions, abs=1e-3
    )
