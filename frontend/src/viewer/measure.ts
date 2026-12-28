/** Distance between two points picked on the model. */
import * as THREE from 'three';

import { publishViewerDebugState } from './debug';
import { surfaceCommentHit } from './comment-composer';
import { projectCommentPoint } from './comment-pins';
import { yUpToCad } from './comment-model';
import { byId } from './dom';
import { edgesOf } from './edges';
import { canvas } from './scene';
import { state } from './state';
import type { MeasuredPoint } from './state';

/** A click this close to a corner means the corner. */
const SNAP_PX = 12;

export function startMeasure() {
  state.commentPlacement = null;
  state.measuring = true;
  state.measured = [];
  state.tool = 'measure';
  publishViewerDebugState();
}

export function cancelMeasure() {
  state.measuring = false;
  state.measured = [];
  if (state.tool === 'measure') state.tool = null;
}

/** The corner nearest the click on the face that was hit, if one is close. */
function snapToCorner(mesh: THREE.Object3D, event: MouseEvent, role: MeasuredPoint['role'], hit: THREE.Vector3) {
  const corners = edgesOf(mesh)?.geometry.attributes.position;
  if (!corners) return hit;
  const point = new THREE.Vector3();
  let best = hit;
  let nearest = SNAP_PX;
  for (let index = 0; index < corners.count; index += 1) {
    mesh.localToWorld(point.fromBufferAttribute(corners, index));
    const screen = projectCommentPoint(point, role);
    if (!screen) continue;
    const distance = Math.hypot(screen.x - event.clientX, screen.y - event.clientY);
    // A corner on the far side of the part can line up with the click too.
    if (distance < nearest && point.distanceTo(hit) < hit.distanceTo(best) + reach(mesh)) {
      nearest = distance;
      best = point.clone();
    }
  }
  return best;
}

function reach(mesh: THREE.Object3D) {
  const size = new THREE.Box3().setFromObject(mesh).getSize(new THREE.Vector3());
  return Math.max(size.length() * 0.05, 1e-3);
}

export function onMeasureClick(event: MouseEvent) {
  if (!state.measuring) return;
  const { active, hit } = surfaceCommentHit(event);
  if (!hit || !active.model || !active.role) return;
  const world = snapToCorner(hit.object, event, active.role, hit.point.clone());
  const point = { world, cad: yUpToCad(active.model.worldToLocal(world.clone())), role: active.role };
  state.measured = state.measured.length === 1 ? [state.measured[0], point] : [point];
  publishViewerDebugState();
}

export function measurement() {
  const [from, to] = state.measured;
  if (!from || !to) return null;
  const delta = to.cad.map((value, axis) => Math.abs(value - from.cad[axis]));
  return { distance: Math.hypot(...delta), delta };
}

/** Moves the line with the model; runs once per frame. */
export function updateMeasureLine() {
  const layer = byId('measure-layer');
  layer.toggleAttribute('hidden', !state.measured.length);
  if (!state.measured.length) return;
  const rect = canvas.getBoundingClientRect();
  const ends = state.measured.map(point => projectCommentPoint(point.world, point.role));
  const dots = layer.querySelectorAll('circle');
  dots.forEach((dot, index) => {
    const end = ends[index];
    dot.style.display = end ? '' : 'none';
    if (!end) return;
    dot.setAttribute('cx', String(end.x - rect.left));
    dot.setAttribute('cy', String(end.y - rect.top));
  });
  const line = layer.querySelector('line')!;
  const [from, to] = ends;
  line.style.display = from && to ? '' : 'none';
  if (!from || !to) return;
  line.setAttribute('x1', String(from.x - rect.left));
  line.setAttribute('y1', String(from.y - rect.top));
  line.setAttribute('x2', String(to.x - rect.left));
  line.setAttribute('y2', String(to.y - rect.top));
}
