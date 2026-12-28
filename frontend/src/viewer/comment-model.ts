/** Where a comment belongs: revision, part, and position on the model. */
import * as THREE from 'three';

import type { ModelRole } from './payload';
import type { Comment, Scope, Vec3, Anchor } from './comment-types';
import { overlayRoleVisible } from './overlay';
import { detectPartId } from './parts';
import {
  COMMENT_PARTS,
  LABEL_A,
  LABEL_B,
  PARTS_MODEL,
  VIEWER_CONTEXT,
  hasB,
  singleModelRole,
} from './payload';
import { camera, canvas, controls } from './scene';
import { commentPartObjectsByModel, partObjects, partObjectsByRole, state } from './state';
import { isMesh } from './three-types';

export type ModelSource = ReturnType<typeof sourceForRole>;

/** The model a click or pin refers to, and the part of the screen it is drawn in. */
export interface ActiveModel {
  model: THREE.Object3D | null;
  role: ModelRole | null;
  reason?: string;
  viewport?: { left: number; top: number; width: number; height: number };
}

export function currentModelRole() {
  if (state.currentMode === 'single-b') return 'b';
  if (state.currentMode === 'side-by-side' || state.currentMode === 'overlay') return PARTS_MODEL;
  return 'a';
}

export function sourceForRole(role: Scope) {
  const models = VIEWER_CONTEXT.models || {};
  const entry = (role === 'a' || role === 'b' ? models[role] : undefined) || {};
  return {
    version: entry.version ?? VIEWER_CONTEXT.version ?? null,
    revision_id: entry.revision_id ?? VIEWER_CONTEXT.revision_id ?? null,
    receipt_sha256: entry.receipt_sha256 ?? VIEWER_CONTEXT.receipt_sha256 ?? null,
    source: entry.source ?? VIEWER_CONTEXT.source ?? null,
    label: entry.label ?? VIEWER_CONTEXT.label ?? null,
  };
}

export function sameModelIdentity(source: ModelSource, comment: Comment) {
  if (!source || !comment) return false;
  if (comment.source_revision) {
    return Boolean(source.revision_id) && String(source.revision_id) === String(comment.source_revision);
  }
  if (comment.source_version !== null && comment.source_version !== undefined) {
    return source.version !== null && source.version !== undefined
      && String(source.version) === String(comment.source_version);
  }
  if (comment.source_path) {
    return Boolean(source.source) && String(source.source) === String(comment.source_path);
  }
  return false;
}

export function modelForRole(role: Scope) {
  return role === 'b' ? state.reviewModelB : state.reviewModelA;
}

export function placementModelForRole(role: ModelRole) {
  if (state.currentMode === 'side-by-side') return role === 'b' ? state.reviewSplitModelB : state.reviewSplitModelA;
  if (state.currentMode === 'overlay') return role === 'b' ? state.overlayModelB : state.overlayModelA;
  return modelForRole(role);
}

export function yUpToCad(point: THREE.Vector3) {
  return [point.x, -point.z, point.y];
}

export function cadToYUp(point: Vec3) {
  return new THREE.Vector3(Number(point[0]), Number(point[2]), -Number(point[1]));
}

/** Where a point lies within its part's extent, and how big that part is. */
export function placeInPart(partId: string | null, point: THREE.Vector3, model: THREE.Object3D | null = null) {
  let meshes = partId ? (partObjects.get(partId) || []) : [];
  if (model) {
    meshes = [];
    model.traverse(object => {
      if (isMesh(object) && detectPartId(object, COMMENT_PARTS) === partId) meshes.push(object);
    });
  }
  if (!meshes.length) return { part_relative: null, part_size: null };
  const box = new THREE.Box3();
  for (const mesh of meshes) box.expandByObject(mesh);
  const size = box.getSize(new THREE.Vector3());
  return {
    part_relative: [
      size.x > 1e-9 ? (point.x - box.min.x) / size.x : 0.5,
      size.y > 1e-9 ? (point.y - box.min.y) / size.y : 0.5,
      size.z > 1e-9 ? (point.z - box.min.z) / size.z : 0.5,
    ] as Vec3,
    part_size: size.toArray() as Vec3,
  };
}

export function objectIsVisible(object: THREE.Object3D) {
  let current: THREE.Object3D | null = object;
  while (current) {
    if (!current.visible) return false;
    current = current.parent;
  }
  return true;
}

export function closestVisiblePartId(clientX: number, clientY: number, active: ActiveModel) {
  if (!active?.model) return null;
  const rect = canvas.getBoundingClientRect();
  const viewport = active.viewport || { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  const boxes = new Map();
  active.model.traverse(mesh => {
    if (!isMesh(mesh) || !objectIsVisible(mesh)) return;
    const partId = mesh.userData.partId || detectPartId(mesh, COMMENT_PARTS);
    if (!partId) return;
    if (!boxes.has(partId)) boxes.set(partId, new THREE.Box3());
    boxes.get(partId).expandByObject(mesh);
  });
  let closest = null;
  let closestDistance = Infinity;
  for (const [partId, box] of boxes) {
    if (box.isEmpty()) continue;
    const projected = box.getCenter(new THREE.Vector3()).project(camera);
    if (projected.z < -1 || projected.z > 1) continue;
    const x = viewport.left + (projected.x + 1) * viewport.width / 2;
    const y = viewport.top + (-projected.y + 1) * viewport.height / 2;
    const distance = Math.hypot(x - clientX, y - clientY);
    if (distance < closestDistance) {
      closest = partId;
      closestDistance = distance;
    }
  }
  return closest;
}

export function cameraSnapshot() {
  return {
    mode: state.currentMode,
    position: camera.position.toArray(),
    target: controls.target.toArray(),
  };
}

export function commentScopeLabel(scope: Scope) {
  if (scope === 'previous') return 'Previous';
  if (scope === 'both') return 'Both';
  if (!hasB) return singleModelRole;
  return scope === 'b' ? 'Current' : 'Previous';
}

export function commentScopeDescription(scope: Scope) {
  if (scope === 'previous') return 'Previous revision is not displayed in this viewer';
  if (scope === 'both') return `Both · ${LABEL_A} + ${LABEL_B}`;
  if (!hasB) return `${singleModelRole} · ${LABEL_A}`;
  return scope === 'b' ? `Current · ${LABEL_B}` : `Previous · ${LABEL_A}`;
}

export function sameViewerVersion(comment: Comment) {
  const roles = Object.keys(VIEWER_CONTEXT.models || {}) as ModelRole[];
  if (roles.length) {
    return roles.some(role => sameModelIdentity(sourceForRole(role), comment));
  }
  return sameModelIdentity(sourceForRole('a'), comment);
}

export function commentScope(comment: Comment): Scope {
  const scope = (comment.target || {}).scope;
  if (scope === 'current') return hasB ? 'b' : 'a';
  if (scope === 'previous') return hasB ? 'a' : 'previous';
  if (scope === 'both') return 'both';
  const value = (comment.target || {}).model || PARTS_MODEL;
  return value === 'a' || value === 'b' || value === 'both' ? value : PARTS_MODEL;
}

export function commentSourceRole(comment: Comment): Scope {
  const scope = commentScope(comment);
  return comment.target?.source_model || (scope === 'both' ? PARTS_MODEL : scope);
}

export function commentPinRoles(comment: Comment): ModelRole[] {
  const scope = commentScope(comment);
  if (scope === 'previous') return [];
  if (!hasB) return ['a'];
  if (scope === 'both') return ['a', 'b'];
  return [scope];
}

export function commentRoleVisible(role: Scope, comment: Comment) {
  if (state.currentMode === 'single-a') return role === 'a';
  if (state.currentMode === 'single-b') return role === 'b';
  if (state.currentMode === 'side-by-side') return true;
  if (state.currentMode === 'overlay') {
    return commentScope(comment) !== 'both' || role === commentSourceRole(comment);
  }
  return false;
}

export function commentPartMeshes(partId: string, role: Scope) {
  const roleIndex = partObjectsByRole[role === 'a' || role === 'b' ? role : PARTS_MODEL];
  return roleIndex.get(partId) || [];
}

export function commentPartVisible(comment: Comment, role: ModelRole) {
  // Check the model actually drawn in this viewport. Split and overlay views
  // have their own copies, whose visibility can differ from the single view.
  if (state.currentMode === 'overlay' && !overlayRoleVisible(role)) return false;
  const model = state.currentMode === 'side-by-side'
    ? (role === 'b' ? state.reviewSplitModelB : state.reviewSplitModelA)
    : state.currentMode === 'overlay' ? (role === 'b' ? state.overlayModelB : state.overlayModelA)
    : modelForRole(role);
  if (!model || !objectIsVisible(model)) return false;
  const partId = comment.target?.part_id;
  if (!partId) return true;
  const meshes = commentPartObjectsByModel.get(model)?.get(partId) || [];
  return meshes.some(objectIsVisible);
}

/**
 * Finds a comment's place on another version of its part, or null if that place
 * is gone. A pin on the wrong feature would send Claude to change the wrong thing.
 */
export function pointOnOtherVersion(anchor: Anchor, partId: string | null | undefined, role: Scope) {
  if (!partId || !Array.isArray(anchor.part_relative) || !Array.isArray(anchor.point_mm)) return null;
  const meshes = commentPartMeshes(partId, role);
  if (!meshes.length) return null;
  const box = new THREE.Box3();
  for (const mesh of meshes) box.expandByObject(mesh);
  const size = box.getSize(new THREE.Vector3());
  const relative = anchor.part_relative;
  // A part that kept its size may have moved, and its comments move with it.
  // One that changed size has not stretched: what was at X = 100 still is.
  const keptSize = Array.isArray(anchor.part_size)
    && anchor.part_size.every((was, axis) => Math.abs(was - size.getComponent(axis)) < Math.max(0.01, was * 1e-3));
  const start = keptSize
    ? new THREE.Vector3(...relative).multiply(size).add(box.min)
    : cadToYUp(anchor.point_mm);
  if (!Array.isArray(anchor.normal)) {
    return keptSize || box.clone().expandByScalar(0.01).containsPoint(start) ? start : null;
  }
  const normal = cadToYUp(anchor.normal).normalize();
  const reach = Math.max(size.length() * 2, 1) + start.distanceTo(box.getCenter(new THREE.Vector3()));
  const raycaster = new THREE.Raycaster(start.clone().addScaledVector(normal, reach), normal.clone().negate(), 0, reach * 2);
  const facing = raycaster.intersectObjects(meshes, false)
    .filter(hit => hit.face && hit.face.normal.clone().transformDirection(hit.object.matrixWorld).dot(normal) > 0.7);
  // An outer face is followed however far it moved; anything else must still be close by.
  const axis = [0, 1, 2].reduce((best, i) => Math.abs(normal.getComponent(i)) > Math.abs(normal.getComponent(best)) ? i : best);
  const outer = normal.getComponent(axis) > 0 ? relative[axis] > 0.999 : relative[axis] < 0.001;
  const nearest = outer ? facing[0]
    : facing.filter(hit => hit.point.distanceTo(start) < size.length() * 0.05)
      .sort((a, b) => a.point.distanceTo(start) - b.point.distanceTo(start))[0];
  return nearest?.point ?? (keptSize ? start : null);
}

export function commentWorldPoint(comment: Comment, requestedRole: Scope | null = null) {
  const anchor = comment.anchor || {};
  const partId = (comment.target || {}).part_id;
  const sameVersion = sameViewerVersion(comment);
  const scope = commentScope(comment);
  const role = requestedRole || (scope === 'both' ? commentSourceRole(comment) : scope);
  if (role === 'previous') return null;
  if (partId && !commentPartMeshes(partId, role).length) return null;
  if (!sameVersion && !partId) return null;
  if (anchor.kind === 'part' && partId) {
    const meshes = commentPartMeshes(partId, role);
    if (!meshes.length) return null;
    const box = new THREE.Box3();
    for (const mesh of meshes) box.expandByObject(mesh);
    return box.getCenter(new THREE.Vector3());
  }
  if (anchor.kind !== 'surface' || !Array.isArray(anchor.point_mm)) return null;
  const sameModelVersion = sameModelIdentity(sourceForRole(role), comment);
  if (!sameModelVersion) return pointOnOtherVersion(anchor, partId, role);
  const model = modelForRole(role);
  if (!model) return null;
  return model.localToWorld(cadToYUp(anchor.point_mm));
}

/** True when Claude has answered and the engineer has not. */
export function waitsForEngineer(comment: Comment) {
  if (comment.status === 'draft' || comment.status === 'resolved') return false;
  const latest = comment.events?.at(-1)?.actor || comment.replies?.at(-1)?.actor || comment.author || 'human';
  return latest === 'agent' || comment.status === 'addressed';
}
