"""The few places where agentcad works around the OpenCascade binding.

OpenCascade 8 dropped the old collection typedefs (``TopTools_ListOfShape`` and
friends), so nanocct exposes only the templates behind them. They are spelled
out once here, beside the bounding-box helpers; the next binding change then
touches one file.
"""

import math

import nanocct.TopoDS as TopoDS
from nanocct.Bnd import Bnd_Box
from nanocct.BRep import BRep_Tool
from nanocct.BRepBndLib import BRepBndLib
from nanocct.BRepTools import BRepTools
from nanocct.Geom import Geom_RectangularTrimmedSurface, Geom_SurfaceOfRevolution
from nanocct.gp import gp_Pnt
from nanocct.NCollection import (
    NCollection_Array1,
    NCollection_IndexedDataMap,
    NCollection_IndexedMap,
    NCollection_List,
    NCollection_Sequence,
)
from nanocct.TCollection import TCollection_AsciiString
from nanocct.TDF import TDF_Label
from nanocct.TopAbs import TopAbs_ShapeEnum
from nanocct.TopExp import TopExp_Explorer
from nanocct.TopoDS import TopoDS_Shape
from nanocct.TopTools import TopTools_ShapeMapHasher

# The hasher treats a shared edge as one entry, whichever way round it is used.
TopTools_ListOfShape = NCollection_List[TopoDS_Shape]
TopTools_IndexedMapOfShape = NCollection_IndexedMap[TopoDS_Shape, TopTools_ShapeMapHasher]
TopTools_IndexedDataMapOfShapeListOfShape = NCollection_IndexedDataMap[
    TopoDS_Shape, TopTools_ListOfShape, TopTools_ShapeMapHasher
]
TColgp_Array1OfPnt = NCollection_Array1[gp_Pnt]
TDF_LabelSequence = NCollection_Sequence[TDF_Label]
TColStd_SequenceOfAsciiString = NCollection_Sequence[TCollection_AsciiString]
TColStd_IndexedDataMapOfStringString = NCollection_IndexedDataMap[
    TCollection_AsciiString, TCollection_AsciiString
]


def box_limits(box) -> tuple[float, float, float, float, float, float]:
    """Return a ``Bnd_Box`` as ``(xmin, ymin, zmin, xmax, ymax, zmax)``."""
    limits = box.Get()
    return limits.Xmin, limits.Ymin, limits.Zmin, limits.Xmax, limits.Ymax, limits.Zmax


def add_exact_bounds(shape, box, use_triangulation: bool = True) -> None:
    """Add a tight box around ``shape`` to ``box``.

    ``BRepBndLib.AddOptimal_s`` is tight except, since OpenCascade 8, on part
    turns of a revolved profile such as a swept bend. There it returned 18.86
    for a part 17.87 long, so those faces are measured from their profile.
    """
    revolved, other = [], []
    explorer = TopExp_Explorer(shape, TopAbs_ShapeEnum.TopAbs_FACE)
    while explorer.More():
        face = TopoDS.Face(explorer.Current())
        surface = BRep_Tool.Surface_s(face)
        if isinstance(surface, Geom_RectangularTrimmedSurface):
            surface = surface.BasisSurface()
        if isinstance(surface, Geom_SurfaceOfRevolution):
            revolved.append((face, surface))
        else:
            other.append(face)
        explorer.Next()
    if not revolved:
        BRepBndLib.AddOptimal_s(shape, box, use_triangulation, False)
        return
    for face in other:
        BRepBndLib.AddOptimal_s(face, box, use_triangulation, False)
    for kind, inside in (
        (TopAbs_ShapeEnum.TopAbs_EDGE, TopAbs_ShapeEnum.TopAbs_FACE),
        (TopAbs_ShapeEnum.TopAbs_VERTEX, TopAbs_ShapeEnum.TopAbs_EDGE),
    ):
        explorer = TopExp_Explorer(shape, kind, inside)  # Loose wires and points.
        while explorer.More():
            BRepBndLib.AddOptimal_s(explorer.Current(), box, use_triangulation, False)
            explorer.Next()
    for face, surface in revolved:
        loose = Bnd_Box()
        BRepBndLib.AddOptimal_s(face, loose, use_triangulation, False)
        tight = _revolved_face_bounds(face, surface)
        if tight is not None:
            outer, inner = box_limits(loose), box_limits(tight)
            loose = Bnd_Box(
                gp_Pnt(*map(max, outer[:3], inner[:3])),
                gp_Pnt(*map(min, outer[3:], inner[3:])),
            )
        box.Add(loose)


def _revolved_face_bounds(face, surface):
    """Bound a revolved face by its edges and by each point's widest swing.

    Turning a profile point around the axis moves it in a circle, and it
    reaches furthest in a direction when it faces that way. If the face covers
    that angle, the point counts; otherwise an edge of the face reaches further.
    """
    axis = surface.Axis()
    start, turn = axis.Location(), axis.Direction()
    origin = (start.X(), start.Y(), start.Z())
    along = (turn.X(), turn.Y(), turn.Z())
    u_min, u_max, v_min, v_max = BRepTools.UVBounds_s(face)
    if max(abs(v_min), abs(v_max)) > 1e50:
        return None

    def dot(a, b):
        return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

    def reach(v, direction, across, spread):
        """Distance reached along ``direction``, or None if never facing it."""
        point = surface.Value(0.0, v)
        offset = (point.X() - origin[0], point.Y() - origin[1], point.Z() - origin[2])
        height = dot(offset, along)
        radial = tuple(o - height * a for o, a in zip(offset, along))
        if spread > 1e-12:
            cross = (
                radial[1] * across[2] - radial[2] * across[1],
                radial[2] * across[0] - radial[0] * across[2],
                radial[0] * across[1] - radial[1] * across[0],
            )
            facing = math.atan2(dot(along, cross), dot(radial, across))
            facing += math.ceil((u_min - 1e-9 - facing) / math.tau) * math.tau
            if facing > u_max + 1e-9:
                return None
        return (
            dot(origin, direction) + height * dot(along, direction)
            + math.sqrt(dot(radial, radial)) * spread
        )

    bounds = Bnd_Box()
    explorer = TopExp_Explorer(face, TopAbs_ShapeEnum.TopAbs_EDGE)
    while explorer.More():
        BRepBndLib.AddOptimal_s(explorer.Current(), bounds, False, False)
        explorer.Next()
    limits = list(box_limits(bounds))
    samples = 64
    step = (v_max - v_min) / samples
    for index, sign in enumerate((-1, -1, -1, 1, 1, 1)):
        direction = tuple(float(sign) if n == index % 3 else 0.0 for n in range(3))
        height = dot(direction, along)
        across = tuple(d - height * a for d, a in zip(direction, along))
        spread = math.sqrt(dot(across, across))

        def measure(v):
            found = reach(v, direction, across, spread)
            return -math.inf if found is None else found

        furthest, best = max((measure(v_min + step * n), n) for n in range(samples + 1))
        if furthest == -math.inf:
            continue
        low = max(v_min, v_min + step * (best - 1))
        high = min(v_max, v_min + step * (best + 1))
        for _ in range(50):  # Golden-section search between the neighbours.
            left = high - (high - low) * 0.6180339887498949
            right = low + (high - low) * 0.6180339887498949
            if measure(left) < measure(right):
                low = left
            else:
                high = right
        furthest = max(furthest, measure((low + high) / 2))
        limits[index] = (max if sign > 0 else min)(limits[index], sign * furthest)
    return Bnd_Box(gp_Pnt(*limits[:3]), gp_Pnt(*limits[3:]))
