/** Named parts and groups: lists, visibility, isolation and focus. */
import * as THREE from 'three';

import type { Evidence, ModelRole, Part, PartGroup } from './payload';
import { publishViewerDebugState } from './debug';
import { byId } from './dom';
import { fmtNumber } from './format';
import {
  COMMENT_PARTS,
  GROUPS,
  LABEL_A,
  LABEL_B,
  PARTS,
  PART_CHANGES,
  PART_REVIEW,
  PREVIOUS_PARTS,
  hasB,
  hasGroups,
  hasParts,
} from './payload';
import { camera, controls } from './scene';
import { syncSectionToScenes } from './section';
import {
  commentPartObjectsByModel,
  groupRows,
  partObjects,
  partObjectsByRole,
  partRows,
  partState,
  sectionState,
  state,
} from './state';
import { isMesh } from './three-types';

interface ControlRowOptions {
  id: string;
  label: string;
  sub: string;
  color?: string | null;
  isGroup: boolean;
}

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

export function setupPartHandoff() {
  const handoff = byId('part-handoff');
  if (!PART_REVIEW || (!PART_REVIEW.review_label && !PART_REVIEW.note)) {
    handoff.style.display = 'none';
    return;
  }
  const title = byId('part-handoff-title');
  const note = byId('part-handoff-note');
  title.textContent = PART_REVIEW.review_label || 'Review note';
  note.textContent = PART_REVIEW.note || 'Part visibility is temporary; submitted review comments are saved.';
  handoff.style.display = 'block';
}

export function setupStaticPartsPanel() {
  setupPartChangesPanel();
  const hasPreviousParts = Boolean(hasB && Array.isArray(PREVIOUS_PARTS) && PREVIOUS_PARTS.length > 0);
  byId('parts-heading').textContent = hasGroups
    ? `Parts ${PARTS.length} · Groups ${GROUPS.length}`
    : (hasParts ? `Parts (${PARTS.length})` : 'Parts');
  const listHeading = byId('parts-list-heading');
  if (hasPreviousParts) {
    listHeading.textContent = `Current · ${LABEL_B} (${PARTS.length})`;
    listHeading.style.display = 'block';
  } else {
    listHeading.textContent = 'Parts';
    listHeading.style.display = hasGroups ? 'block' : 'none';
  }

  const groupsSection = byId('parts-groups-section');
  const groupsList = byId('parts-groups');
  groupsList.innerHTML = '';
  groupsSection.style.display = hasGroups ? 'block' : 'none';
  if (hasGroups) {
    for (const g of GROUPS) groupsList.appendChild(makeStaticGroupRow(g));
  }

  const list = byId('parts-list');
  list.innerHTML = '';
  for (const p of PARTS) list.appendChild(makeStaticPartRow(p));

  const prevCol = byId('parts-previous-col');
  const prevList = byId('parts-previous-list');
  prevList.innerHTML = '';
  if (hasPreviousParts) {
    byId('parts-previous-heading').textContent = `Previous · ${LABEL_A} (${PREVIOUS_PARTS.length})`;
    for (const p of PREVIOUS_PARTS) prevList.appendChild(makeStaticPartRow(p));
    prevCol.style.display = 'block';
  } else {
    prevCol.style.display = 'none';
  }
}

export function setupPartChangesPanel() {
  const panel = byId('parts-changes');
  if (!PART_CHANGES) {
    panel.style.display = 'none';
    return;
  }

  panel.style.display = 'block';
  const headingEl = byId('parts-changes-heading');
  if (headingEl) {
    headingEl.textContent = PART_CHANGES.against
      ? `What changed · Current vs. Previous (${PART_CHANGES.against})`
      : 'What changed';
  }
  byId('parts-change-summary').textContent = PART_CHANGES.summary;
  const list = byId('parts-change-list');
  const empty = byId('parts-change-empty');
  list.innerHTML = '';
  const rows: [string, Evidence[]][] = [
    ['Added', PART_CHANGES.added || []],
    ['Removed', PART_CHANGES.removed || []],
    ['Renamed', PART_CHANGES.renamed || []],
    ['Changed', PART_CHANGES.changed || []],
  ];
  let rendered = 0;
  for (const [kind, items] of rows) {
    if (!items.length) continue;
    const row = document.createElement('li');
    row.className = 'change-row';
    const key = document.createElement('span');
    key.className = 'change-kind';
    key.textContent = kind;
    const value = document.createElement('span');
    value.className = 'change-items';
    value.textContent = items.map(item => {
      if (kind === 'Renamed') return `${item.from || item.id} → ${item.to || item.id} (${item.id})`;
      if (kind === 'Changed') return `${item.name || item.id} (${item.fields.join(', ')})`;
      return item.name ? `${item.name} (${item.id})` : item.id;
    }).join(', ');
    row.appendChild(key);
    row.appendChild(value);
    list.appendChild(row);
    rendered += 1;
  }
  list.style.display = rendered ? 'grid' : 'none';
  empty.style.display = rendered ? 'none' : 'block';
  empty.textContent = 'No named part changes detected.';
}

export function makeStaticGroupRow(group: PartGroup) {
  const row = document.createElement('div');
  row.className = 'group-row';
  row.dataset.groupId = group.id;

  const swatch = document.createElement('span');
  swatch.className = 'swatch';
  swatch.style.background = group.color || '#c0c0c0';
  swatch.title = group.color || 'group';
  row.appendChild(swatch);

  const name = document.createElement('span');
  name.className = 'group-name';
  name.textContent = groupLabel(group);
  row.appendChild(name);

  const count = document.createElement('span');
  count.className = 'meta';
  const partCount = (group.part_ids || []).length;
  count.textContent = `${group.id} · ${partCount} ${partCount === 1 ? 'part' : 'parts'}`;
  row.appendChild(count);
  return row;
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

export function makeStaticPartRow(part: Part) {
  const li = document.createElement('li');
  li.dataset.partId = part.id;
  if (part.color) {
    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    swatch.style.background = part.color;
    swatch.title = part.color;
    li.appendChild(swatch);
  }
  li.appendChild(document.createTextNode(partLabel(part)));
  const connection = connectionSummary(part);
  if (connection) {
    const note = document.createElement('small');
    note.textContent = ` · ${connection}`;
    if (part.connection?.status === 'disconnected') note.style.color = '#c2413f';
    li.appendChild(note);
  }
  if (part.part_of) {
    const tag = document.createElement('span');
    tag.className = 'part-group-tag';
    tag.textContent = part.part_of;
    li.appendChild(tag);
  }
  return li;
}

export function setupPartControls() {
  setupPartHandoff();
  const rows = byId('part-control-rows');
  rows.innerHTML = '';
  byId('part-controls-heading').textContent = hasGroups
    ? `Parts ${PARTS.length} · Groups ${GROUPS.length}`
    : `Part controls (${PARTS.length})`;
  if (hasGroups) {
    const heading = document.createElement('div');
    heading.className = 'section-title';
    heading.textContent = 'Groups';
    rows.appendChild(heading);
    for (const g of GROUPS) {
      rows.appendChild(makeControlRow({
        id: g.id,
        label: groupLabel(g),
        sub: `${g.id} · ${(g.part_ids || []).length} parts`,
        color: g.color,
        isGroup: true,
      }));
    }
    const partsHeading = document.createElement('div');
    partsHeading.className = 'section-title';
    partsHeading.textContent = 'Parts';
    rows.appendChild(partsHeading);
  }
  for (const p of PARTS) {
    rows.appendChild(makeControlRow({
      id: p.id,
      label: partLabel(p),
      sub: [p.part_of ? `${p.id} · ${p.part_of}` : p.id, connectionSummary(p)].filter(Boolean).join(' · '),
      color: p.color,
      isGroup: false,
    }));
  }
  byId('ghost-rest-btn').addEventListener('click', () => {
    partState.ghostRest = !partState.ghostRest;
    applyPartState();
  });
  byId('reset-parts-btn').addEventListener('click', () => {
    partState.hidden.clear();
    partState.isolated.clear();
    partState.ghostRest = false;
    applyPartState();
  });
  applyPartState();
}

export function makeControlRow({ id, label, sub, color, isGroup }: ControlRowOptions) {
    const row = document.createElement('div');
    row.className = isGroup ? 'part-row group-row' : 'part-row';
    row.dataset[isGroup ? 'groupId' : 'partId'] = id;
    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    swatch.style.background = color || '#c0c0c0';
    row.appendChild(swatch);

    const name = document.createElement('button');
    name.type = 'button';
    name.className = 'name';
    name.title = `Focus ${id}`;
    name.textContent = label;
    name.addEventListener('click', () => {
      if (isGroup) selectGroup(id, { focus: true });
      else selectPart(id, { focus: true });
    });
    const textWrap = document.createElement('div');
    textWrap.appendChild(name);
    const subEl = document.createElement('div');
    subEl.className = 'sub';
    subEl.textContent = sub;
    textWrap.appendChild(subEl);
    row.appendChild(textWrap);

    const actions = document.createElement('div');
    actions.className = 'row-actions';
    const hide = document.createElement('button');
    hide.type = 'button';
    hide.dataset.action = 'hide';
    hide.textContent = 'Hide';
    hide.title = `Hide or show ${id}`;
    hide.addEventListener('click', () => {
      if (isGroup) toggleGroupHidden(id);
      else togglePartHidden(id);
    });
    const isolate = document.createElement('button');
    isolate.type = 'button';
    isolate.dataset.action = 'isolate';
    isolate.textContent = 'Iso';
    isolate.title = `Isolate ${id}`;
    isolate.addEventListener('click', () => {
      if (isGroup) toggleGroupIsolated(id);
      else togglePartIsolated(id);
    });
    actions.appendChild(hide);
    actions.appendChild(isolate);
    row.appendChild(actions);

    if (isGroup) groupRows.set(id, row);
    else partRows.set(id, row);
    return row;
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
  for (const p of PARTS) {
    const row = partRows.get(p.id);
    if (row) {
      if (!p.color) {
        const swatch = row.querySelector<HTMLElement>('.swatch');
        if (swatch) {
          const partMesh = allPartMeshes().find(m => m.userData.partId === p.id);
          const origMat = partMesh && (Array.isArray(partMesh.userData.originalMaterial) ? partMesh.userData.originalMaterial[0] : partMesh.userData.originalMaterial);
          if (origMat && origMat.color && typeof origMat.color.getStyle === 'function') {
            swatch.style.background = origMat.color.getStyle();
          }
        }
      }
      row.classList.toggle('selected', partState.selected === p.id || partState.isolated.has(p.id));
      row.classList.toggle('hidden', partState.hidden.has(p.id));
      const hideBtn = row.querySelector<HTMLElement>('[data-action="hide"]');
      const isolateBtn = row.querySelector<HTMLElement>('[data-action="isolate"]');
      if (hideBtn) {
        hideBtn.classList.toggle('active', partState.hidden.has(p.id));
        hideBtn.textContent = partState.hidden.has(p.id) ? 'Show' : 'Hide';
      }
      if (isolateBtn) isolateBtn.classList.toggle('active', partState.isolated.has(p.id));
    }
  }
  const ghostBtn = byId('ghost-rest-btn');
  if (ghostBtn) ghostBtn.classList.toggle('active', partState.ghostRest);
  for (const g of GROUPS) {
    const row = groupRows.get(g.id);
    if (!row) continue;
    const ids = groupPartIds(g.id);
    const hidden = allMembersInSet(ids, partState.hidden);
    const isolated = allMembersInSet(ids, partState.isolated);
    row.classList.toggle('selected', isolated || ids.some(id => id === partState.selected));
    row.classList.toggle('hidden', hidden);
    const hideBtn = row.querySelector<HTMLElement>('[data-action="hide"]');
    const isolateBtn = row.querySelector<HTMLElement>('[data-action="isolate"]');
    if (hideBtn) {
      hideBtn.classList.toggle('active', hidden);
      hideBtn.textContent = hidden ? 'Show' : 'Hide';
    }
    if (isolateBtn) isolateBtn.classList.toggle('active', isolated);
  }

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
  }
  if (state.viewerReady || sectionState.enabled) syncSectionToScenes();
  publishViewerDebugState();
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
  const meshes = partObjects.get(partId) || [];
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
  controls.target.copy(center);
  camera.position.copy(center).add(direction.multiplyScalar(maxDim * 3.2));
  camera.near = Math.max(maxDim * 0.001, 0.01);
  camera.far = Math.max(maxDim * 100, 1000);
  camera.updateProjectionMatrix();
  controls.update();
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
