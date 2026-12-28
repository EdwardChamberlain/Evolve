/** Named parts and groups: lists, visibility, isolation and focus. */
import * as THREE from 'three';

import type { ModelRole, Part, PartGroup } from './payload';
import { publishViewerDebugState } from './debug';
import { setEdgesGhosted } from './edges';
import { fmtNumber } from './format';
import { COMMENT_PARTS, GROUPS, PARTS, PART_REVIEW, hasParts } from './payload';
import { camera, controls } from './scene';
import { syncSectionToScenes } from './section';
import {
  commentPartObjectsByModel,
  partObjects,
  partObjectsByRole,
  partState,
  sectionState,
  state,
} from './state';
import { isMesh } from './three-types';

export function partLabel(part: Part) {
  return part.name || part.id;
}

export function groupLabel(group: PartGroup) {
  return group.name || group.id;
}

export function groupPartIds(groupId: string) {
  const group = GROUPS.find(g => g.id === groupId);
  return group ? (group.part_ids || []) : [];
}

export function partById(partId: string) {
  return PARTS.find(p => p.id === partId) || null;
}

export function groupById(groupId: string) {
  return GROUPS.find(g => g.id === groupId) || null;
}

export function connectionSummary(part: Part) {
  const connection = part.connection;
  if (!connection) return '';
  if (connection.status === 'disconnected')
    return `Warning: touches no other part; ${fmtNumber(connection.distance_mm)} mm from ${connection.nearest_part_id}`;
  if (connection.status === 'floating') return 'Intentionally floating';
  if (connection.status === 'unavailable') return 'Contact check unavailable';
  return '';
}

export function partMatchesNameExact(partId: string, name: string) {
  if (!name) return false;
  const value = String(name);
  return value === String(partId);
}

export function partMatchesNameFuzzy(partId: string, name: string) {
  if (!name) return false;
  const value = String(name);
  return value.includes(String(partId));
}

/** Matching names against every part is slow, so it must happen once per load. */
export const matching = { count: 0 };

export function detectPartId(mesh: THREE.Object3D, parts: Part[] = PARTS) {
  matching.count += 1;
  const names = [];
  let node: THREE.Object3D | null = mesh;
  while (node) {
    if (node.name) names.push(node.name);
    node = node.parent;
  }
  for (const p of parts) {
    if (names.some(name => partMatchesNameExact(p.id, name))) return p.id;
    if (p.name && names.some(name => partMatchesNameExact(p.name!, name))) return p.id;
  }
  // Fallback for exporters that decorate node names. Longest IDs first avoids
  // assigning wheel_axle to wheel when both exist.
  const longestFirst = [...parts].sort((a, b) => String(b.id).length - String(a.id).length);
  for (const p of longestFirst) {
    if (names.some(name => partMatchesNameFuzzy(p.id, name))) return p.id;
    if (p.name && names.some(name => partMatchesNameFuzzy(p.name!, name))) return p.id;
  }
  return null;
}

export function cloneMaterialForPart(mesh: THREE.Mesh) {
  if (Array.isArray(mesh.material)) {
    mesh.userData.originalMaterial = mesh.material.map(m => m.clone());
    mesh.userData.ghostMaterial = mesh.material.map(m => {
      const g = m.clone();
      g.transparent = true;
      g.opacity = 0.16;
      g.depthWrite = false;
      return g;
    });
  } else if (mesh.material) {
    mesh.userData.originalMaterial = mesh.material.clone();
    mesh.userData.ghostMaterial = mesh.material.clone();
    mesh.userData.ghostMaterial.transparent = true;
    mesh.userData.ghostMaterial.opacity = 0.16;
    mesh.userData.ghostMaterial.depthWrite = false;
  }
}

export function registerPartMeshes(model: THREE.Object3D) {
  model.traverse(c => {
    if (!isMesh(c)) return;
    const partId = detectPartId(c);
    if (!partId) return;
    c.userData.partId = partId;
    cloneMaterialForPart(c);
    partObjects.set(partId, [...(partObjects.get(partId) || []), c]);
  });
}

export function indexCommentPartMeshes(model: THREE.Object3D, role: ModelRole | null = null) {
  let index = commentPartObjectsByModel.get(model);
  if (!index) {
    const found = new Map<string, THREE.Mesh[]>();
    model.traverse(c => {
      if (!isMesh(c)) return;
      const partId = detectPartId(c, COMMENT_PARTS);
      if (!partId) return;
      c.userData.partId = partId;
      found.set(partId, [...(found.get(partId) || []), c]);
    });
    commentPartObjectsByModel.set(model, found);
    index = found;
  }
  if (role) partObjectsByRole[role] = index;
}

export function partIsPrimary(partId: string) {
  if (partState.isolated.size > 0) return partState.isolated.has(partId);
  if (partState.selected) return partState.selected === partId;
  return false;
}

export function allMembersInSet(ids: string[], set: Set<string>) {
  return ids.length > 0 && ids.every(id => set.has(id));
}

export function allPartMeshes() {
  return Array.from(partObjects.values()).flat();
}

export function meshMaterials(mesh: THREE.Mesh) {
  if (!mesh.material) return [];
  return Array.isArray(mesh.material) ? mesh.material : [mesh.material];
}

export function meshIsGhosted(mesh: THREE.Mesh) {
  const materials = meshMaterials(mesh);
  return materials.length > 0 && materials.every(m => m.transparent && m.opacity <= 0.2);
}

export function applyPartState() {
  if (!hasParts) return;
  for (const mesh of allPartMeshes()) {
    const partId = mesh.userData.partId;
    const hidden = partState.hidden.has(partId);
    const outsideIsolation = (
      partState.isolated.size > 0
      && !partState.isolated.has(partId)
      && !partState.ghostRest
    );
    mesh.visible = !hidden && !outsideIsolation;
    if (!mesh.visible) continue;
    const shouldGhost = partState.ghostRest && !partIsPrimary(partId);
    mesh.material = shouldGhost ? mesh.userData.ghostMaterial : mesh.userData.originalMaterial;
    setEdgesGhosted(mesh, shouldGhost);
    mesh.castShadow = !shouldGhost;
  }
  if (state.viewerReady || sectionState.enabled) syncSectionToScenes();
  publishViewerDebugState();
}

/** The part's own colour, or the one its model was drawn with. */
export function partColor(part: Part) {
  if (part.color) return part.color;
  const original = partObjects.get(part.id)?.[0]?.userData.originalMaterial;
  const material = Array.isArray(original) ? original[0] : original;
  return material?.color?.getStyle?.() ?? '#c0c0c0';
}

export function toggleGhostRest() {
  partState.ghostRest = !partState.ghostRest;
  applyPartState();
}

export function showAllParts() {
  partState.hidden.clear();
  partState.isolated.clear();
  partState.ghostRest = false;
  applyPartState();
}

export function selectPart(partId: string, { focus = false } = {}) {
  partState.selected = partId;
  applyPartState();
  if (focus) focusPart(partId);
}

export function togglePartHidden(partId: string) {
  if (partState.hidden.has(partId)) partState.hidden.delete(partId);
  else partState.hidden.add(partId);
  selectPart(partId, { focus: false });
}

export function togglePartIsolated(partId: string) {
  if (partState.isolated.has(partId)) partState.isolated.delete(partId);
  else {
    partState.isolated.clear();
    partState.isolated.add(partId);
    partState.hidden.delete(partId);
  }
  selectPart(partId, { focus: true });
}

export function selectGroup(groupId: string, { focus = false } = {}) {
  const ids = groupPartIds(groupId);
  partState.selected = ids[0] || null;
  applyPartState();
  if (focus) focusGroup(groupId);
}

export function toggleGroupHidden(groupId: string) {
  const ids = groupPartIds(groupId);
  const allHidden = allMembersInSet(ids, partState.hidden);
  for (const id of ids) {
    if (allHidden) partState.hidden.delete(id);
    else partState.hidden.add(id);
  }
  selectGroup(groupId, { focus: false });
}

export function toggleGroupIsolated(groupId: string) {
  const ids = groupPartIds(groupId);
  const allIsolated = allMembersInSet(ids, partState.isolated);
  partState.isolated.clear();
  if (!allIsolated) {
    for (const id of ids) {
      partState.isolated.add(id);
      partState.hidden.delete(id);
    }
  }
  selectGroup(groupId, { focus: true });
}

export function focusPart(partId: string) {
  focusPartIds([partId]);
}

export function focusGroup(groupId: string) {
  focusPartIds(groupPartIds(groupId));
}

export function focusPartIds(partIds: string[]) {
  const meshes = partIds.flatMap(id => partObjects.get(id) || []);
  if (!meshes.length) return;
  const box = new THREE.Box3();
  for (const mesh of meshes) box.expandByObject(mesh);
  if (box.isEmpty()) return;
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z, 1);
  const direction = camera.position.clone().sub(controls.target);
  if (direction.lengthSq() < 1e-6) direction.set(1, 0.8, 1);
  direction.normalize();
  state.cameraAimed = true;
  controls.target.copy(center);
  camera.position.copy(center).add(direction.multiplyScalar(maxDim * 3.2));
  camera.near = Math.max(maxDim * 0.001, 0.01);
  camera.far = Math.max(maxDim * 100, 1000);
  camera.updateProjectionMatrix();
  controls.update();
}

export function boxForPartIds(partIds: string[]) {
  const meshes = partIds.flatMap(id => partObjects.get(id) || []);
  const box = new THREE.Box3();
  for (const mesh of meshes) box.expandByObject(mesh);
  return box;
}

export function resetBaselinePartState() {
  partState.selected = (PART_REVIEW && (PART_REVIEW.selected || PART_REVIEW.focus)) || null;
  partState.focus = (PART_REVIEW && PART_REVIEW.focus) || null;
  partState.hidden = new Set((PART_REVIEW && PART_REVIEW.hidden) || []);
  partState.isolated = new Set((PART_REVIEW && PART_REVIEW.isolated) || []);
  partState.ghostRest = Boolean(PART_REVIEW && PART_REVIEW.ghost_rest);
}
