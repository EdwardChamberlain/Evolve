/** Placing a new comment on the model and writing it. */
import type { ActiveModel } from './comment-model';
import * as THREE from 'three';

import type { ModelRole } from './payload';
import type { Comment, PendingAnchor, Scope } from './comment-types';
import { setAutoRotate } from './camera';
import { reviewEnabled, setCommentStatus } from './comment-api';
import {
  cameraSnapshot,
  closestVisiblePartId,
  commentScope,
  commentScopeLabel,
  commentSourceRole,
  commentWorldPoint,
  objectIsVisible,
  partRelativeAtWorldPoint,
  placementModelForRole,
  sourceForRole,
  yUpToCad,
} from './comment-model';
import { button, byId } from './dom';
import { resize, updateTopbarMetrics } from './layout';
import { setMode } from './modes';
import { resolveOverlayPinTarget, syncOverlayPinTargetUI } from './overlay';
import { detectPartId, meshIsGhosted, partLabel } from './parts';
import { COMMENT_PARTS, LABEL_A, LABEL_B, PARTS_MODEL, hasB, singleModelRole } from './payload';
import { camera, canvas, controls, renderFrame } from './scene';
import { activeSectionPlaneForModel } from './section';
import { modeIs, partObjectsByRole, sectionState, state } from './state';
import { isMesh } from './three-types';

export function commentableModel(event: MouseEvent | null = null): ActiveModel {
  if (state.currentMode === 'single-a' || state.currentMode === 'spec') return { model: state.reviewModelA, role: 'a' };
  if (state.currentMode === 'single-b') return { model: state.reviewModelB, role: 'b' };
  if (state.currentMode === 'overlay') {
    const resolved = resolveOverlayPinTarget();
    if (!resolved.role) return { model: null, role: null, reason: 'overlay_hidden' };
    return {
      model: resolved.role === 'b' ? state.overlayModelB : state.overlayModelA,
      role: resolved.role,
    };
  }
  if (state.currentMode === 'side-by-side' && event) {
    const rect = canvas.getBoundingClientRect();
    const halfWidth = rect.width / 2;
    const isRight = event.clientX >= rect.left + halfWidth;
    return {
      model: isRight ? state.reviewSplitModelB : state.reviewSplitModelA,
      role: isRight ? 'b' : 'a',
      viewport: {
        left: rect.left + (isRight ? halfWidth : 0),
        top: rect.top,
        width: halfWidth,
        height: rect.height,
      },
    };
  }
  return { model: null, role: null };
}

export function captureCommentScreenshot() {
  if (canvas.style.display === 'none') return null;
  renderFrame();
  const maxWidth = 360;
  const scale = Math.min(1, maxWidth / Math.max(1, canvas.width));
  const probe = document.createElement('canvas');
  probe.width = Math.max(1, Math.round(canvas.width * scale));
  probe.height = Math.max(1, Math.round(canvas.height * scale));
  probe.getContext('2d')!.drawImage(canvas, 0, 0, probe.width, probe.height);
  return probe.toDataURL('image/jpeg', 0.72);
}

export function setCommentPanel(open: boolean, { preserveCamera = false } = {}) {
  const oldWidth = canvas.clientWidth;
  byId('comments-panel').classList.toggle('open', open);
  button('comment-toggle-btn').classList.toggle('active', open);
  button('comment-toggle-btn').setAttribute('aria-expanded', String(open));
  resize();
  if (!preserveCamera && oldWidth !== canvas.clientWidth) {
    camera.position.sub(controls.target).multiplyScalar(oldWidth / canvas.clientWidth).add(controls.target);
    controls.update();
  }
  if (!open) cancelCommentPlacement();
}

export function beginCommentPlacement() {
  if (!reviewEnabled) return;
  if (modeIs('agent-view', 'parts')) setMode(hasB ? 'single-b' : 'single-a');
  setCommentPanel(true);
  state.pendingCommentAnchor = null;
  state.editingCommentId = null;
  state.commentHoverPoint = null;
  state.commentPlacement = 'surface';
  document.body.classList.add('placing-comment');
  setAutoRotate(false);
  if (state.currentMode === 'overlay') {
    syncOverlayPinTargetUI();
  } else {
    setCommentStatus('Click the exact place you mean. The nearest visible part will be selected.');
  }
  updateTopbarMetrics();
  updateCommentTargetPreview();
}

export function cancelCommentPlacement() {
  state.commentPlacement = null;
  state.pendingCommentAnchor = null;
  state.editingCommentId = null;
  state.commentHoverPoint = null;
  document.body.classList.remove('placing-comment');
  byId('comment-composer').classList.remove('open');
  byId('comment-part-field').classList.remove('visible');
  byId('comment-scope-field').classList.remove('visible');
  byId<HTMLTextAreaElement>('comment-text').value = '';
  updateTopbarMetrics();
  updateCommentTargetPreview();
  setCommentStatus('');
}

export function pendingAnchorLabel(anchor: PendingAnchor) {
  const part = COMMENT_PARTS.find(p => p.id === anchor.part_id);
  const partSuffix = part ? ` · ${partLabel(part)}` : '';
  return `Pinned comment${partSuffix} · ${commentScopeLabel(anchor.scope || anchor.role)}`;
}

export function setPendingCommentPart(partId: string | null) {
  if (!state.pendingCommentAnchor) return;
  state.pendingCommentAnchor.part_id = partId || null;
  if (state.pendingCommentAnchor.kind === 'surface' && state.pendingCommentAnchor.display_point) {
    const model = placementModelForRole(state.pendingCommentAnchor.role);
    state.pendingCommentAnchor.part_relative = partId
      ? partRelativeAtWorldPoint(partId, new THREE.Vector3(...state.pendingCommentAnchor.display_point), model)
      : null;
  }
  byId('comment-anchor-summary').textContent = pendingAnchorLabel(state.pendingCommentAnchor);
}

export function setPendingCommentScope(scope: Scope) {
  if (!state.pendingCommentAnchor) return;
  if (scope === 'both' && !hasB) return;
  state.pendingCommentAnchor.scope = scope;
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-comment-scope]')) {
    button.classList.toggle('active', button.dataset.commentScope === scope);
  }
  byId('comment-anchor-summary').textContent = pendingAnchorLabel(state.pendingCommentAnchor);
}

export function setupCommentScopeSelector(anchor: PendingAnchor) {
  const field = byId('comment-scope-field');
  if (!hasB) {
    field.classList.remove('visible');
    setPendingCommentScope(anchor.role || 'a');
    return;
  }
  field.classList.add('visible');
  setPendingCommentScope(anchor.scope || anchor.role || PARTS_MODEL);
  const labels: Partial<Record<Scope, string>> = {
    a: `Previous · ${LABEL_A}`,
    b: `Current · ${LABEL_B}`,
    both: `Both · ${LABEL_A} + ${LABEL_B}`,
  };
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-comment-scope]')) {
    const scope = button.dataset.commentScope as Scope;
    button.textContent = commentScopeLabel(scope);
    button.title = labels[scope] || '';
  }
  byId('comment-scope-hint').textContent = `Previous = ${LABEL_A} · Current = ${LABEL_B}`;
}

export function commentPartsForRole(role: ModelRole | null) {
  if (!COMMENT_PARTS.length) return [];
  const roleIndex = role ? partObjectsByRole[role] : null;
  if (!roleIndex) return COMMENT_PARTS;
  return COMMENT_PARTS.filter(part => (roleIndex.get(part.id) || []).length > 0);
}

export function setupCommentPartSelector(anchor: PendingAnchor) {
  const field = byId('comment-part-field');
  const select = byId<HTMLSelectElement>('comment-part-select');
  select.innerHTML = '';
  const availableParts = commentPartsForRole(anchor.role);
  if (!availableParts.length) {
    field.classList.remove('visible');
    setPendingCommentPart(null);
    return;
  }
  for (const part of availableParts) {
    const option = document.createElement('option');
    option.value = part.id;
    option.textContent = `${partLabel(part)} · ${part.id}`;
    select.appendChild(option);
  }
  const suggested = availableParts.find(part => part.id === anchor.part_id)?.id ?? availableParts[0].id;
  select.value = suggested;
  field.classList.add('visible');
  setPendingCommentPart(suggested);
}

export function openCommentComposer(anchor: PendingAnchor) {
  state.pendingCommentAnchor = anchor;
  state.commentPlacement = null;
  state.commentHoverPoint = null;
  document.body.classList.remove('placing-comment');
  updateTopbarMetrics();
  byId('comment-anchor-summary').textContent = pendingAnchorLabel(anchor);
  setupCommentPartSelector(anchor);
  setupCommentScopeSelector(anchor);
  byId('comment-composer').classList.add('open');
  byId('save-comment-btn').textContent = state.editingCommentId ? 'Save changes' : 'Save draft';
  byId<HTMLTextAreaElement>('comment-text').focus();
  updateCommentTargetPreview();
  setCommentStatus('');
}

export function surfaceCommentHit(event: MouseEvent) {
  const active = commentableModel(event);
  if (!active.model) {
    return { active, hit: null };
  }
  const rect = canvas.getBoundingClientRect();
  const viewport = active.viewport || { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  const pointer = new THREE.Vector2(
    ((event.clientX - viewport.left) / viewport.width) * 2 - 1,
    -((event.clientY - viewport.top) / viewport.height) * 2 + 1,
  );
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(pointer, camera);
  const activePlane = sectionState.enabled ? activeSectionPlaneForModel(active.model) : null;
  const rawHits = raycaster.intersectObject(active.model, true)
    .filter(entry => isMesh(entry.object) && !entry.object.userData.isSectionHelper && objectIsVisible(entry.object));
  if (!activePlane) {
    return { active, hit: rawHits[0] || null };
  }
  const keptHits = rawHits.filter(entry => activePlane.distanceToPoint(entry.point) >= -1e-4);
  if (state.currentMode !== 'overlay') {
    const capPoint = new THREE.Vector3();
    if (raycaster.ray.intersectPlane(activePlane, capPoint)) {
      const tPlane = raycaster.ray.origin.distanceTo(capPoint);
      const firstKeptByMesh = new Map();
      for (const entry of keptHits) {
        if (!firstKeptByMesh.has(entry.object)) firstKeptByMesh.set(entry.object, entry);
      }
      let capMeshSource = null;
      for (const [mesh, entry] of firstKeptByMesh.entries()) {
        if (meshIsGhosted(mesh) || !entry.face) continue;
        const worldFaceNormal = entry.face.normal.clone().transformDirection(mesh.matrixWorld).normalize();
        if (worldFaceNormal.dot(raycaster.ray.direction) > 0) {
          capMeshSource = mesh;
          break;
        }
      }
      const firstFront = keptHits.find(entry => {
        if (!entry.face) return true;
        const worldFaceNormal = entry.face.normal.clone().transformDirection(entry.object.matrixWorld).normalize();
        return worldFaceNormal.dot(raycaster.ray.direction) <= 0;
      }) || null;
      if (capMeshSource && (!firstFront || tPlane <= firstFront.distance + 1e-4)) {
        return {
          active,
          hit: {
            point: capPoint,
            object: capMeshSource,
            distance: tPlane,
            face: null,
            worldNormal: activePlane.normal.clone().negate(),
          },
        };
      }
    }
  }
  return { active, hit: keptHits[0] || null };
}

export function onSurfaceCommentMove(event: MouseEvent) {
  if (state.commentPlacement !== 'surface') return;
  const { active, hit } = surfaceCommentHit(event);
  state.commentHoverPoint = hit && active.role ? { point: hit.point.clone(), role: active.role } : null;
  updateCommentTargetPreview();
}

export function onSurfaceCommentLeave() {
  if (state.commentPlacement !== 'surface') return;
  state.commentHoverPoint = null;
  updateCommentTargetPreview();
}

export function onSurfaceCommentClick(event: MouseEvent) {
  if (state.commentPlacement !== 'surface') return;
  const { active, hit } = surfaceCommentHit(event);
  if (!active.model) {
    if (active.reason === 'overlay_hidden') {
      setCommentStatus('Show Previous or Current in Overlay controls to place a pin.');
    } else {
      setCommentStatus(
        `Switch to ${hasB ? 'Previous, Current, Side-by-side, or Overlay' : singleModelRole} mode to place a surface pin.`
      );
    }
    return;
  }
  if (!hit) {
    setCommentStatus('No surface found there. Click directly on the model.');
    return;
  }
  const local = active.model.worldToLocal(hit.point.clone());
  const worldNormal = 'worldNormal' in hit
    ? hit.worldNormal.clone()
    : (hit.face
      ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld)
      : new THREE.Vector3(0, 1, 0));
  const roleParts = commentPartsForRole(active.role);
  const rawPartId = hit.object.userData.partId || detectPartId(hit.object, roleParts)
    || closestVisiblePartId(event.clientX, event.clientY, active);
  const partId = roleParts.some(part => part.id === rawPartId) ? rawPartId : null;
  openCommentComposer({
    kind: 'surface',
    point_mm: yUpToCad(local),
    normal: yUpToCad(worldNormal),
    part_relative: partRelativeAtWorldPoint(partId, hit.point, active.model),
    display_point: hit.point.toArray(),
    role: active.role ?? PARTS_MODEL,
    part_id: partId,
  });
}

export function pendingCommentPayload() {
  const text = byId<HTMLTextAreaElement>('comment-text').value.trim();
  if (!text || !state.pendingCommentAnchor) {
    setCommentStatus('Write a comment before saving.');
    return null;
  }
  const anchor: Partial<PendingAnchor> = { ...state.pendingCommentAnchor };
  delete anchor.role;
  delete anchor.scope;
  delete anchor.part_id;
  delete anchor.display_point;
  const source = sourceForRole(state.pendingCommentAnchor.role);
  return {
    text,
    source_version: source.version ?? null,
    source_revision: source.revision_id ?? null,
    source_receipt_sha256: source.receipt_sha256 ?? null,
    source_path: source.source ?? null,
    source_label: source.label ?? null,
    target: {
      model: state.pendingCommentAnchor.scope || state.pendingCommentAnchor.role,
      scope: (state.pendingCommentAnchor.scope === 'both') ? 'both'
        : (hasB && (state.pendingCommentAnchor.scope || state.pendingCommentAnchor.role) === 'a' ? 'previous' : 'current'),
      source_model: state.pendingCommentAnchor.role,
      part_id: state.pendingCommentAnchor.part_id || null,
    },
    anchor,
    view: cameraSnapshot(),
    screenshot: captureCommentScreenshot(),
  };
}

export function editDraftComment(comment: Comment) {
  if (comment.status !== 'draft') return;
  state.editingCommentId = comment.id;
  const role = commentSourceRole(comment);
  const world = commentWorldPoint(comment, role);
  openCommentComposer({
    ...(comment.anchor || {}),
    // A draft about a revision this page does not show keeps that scope when saved.
    role: role as ModelRole,
    scope: commentScope(comment),
    part_id: (comment.target || {}).part_id || null,
    display_point: world ? world.toArray() : null,
  });
  byId<HTMLTextAreaElement>('comment-text').value = comment.text || '';
  byId<HTMLTextAreaElement>('comment-text').focus();
}

export function projectCommentPoint(world: THREE.Vector3, role: Scope, rect = canvas.getBoundingClientRect()) {
  const projected = world.clone().project(camera);
  if (projected.z < -1 || projected.z > 1) return null;
  if (state.currentMode === 'side-by-side') {
    const halfWidth = rect.width / 2;
    const left = rect.left + (role === 'b' ? halfWidth : 0);
    return {
      x: left + (projected.x + 1) * halfWidth / 2,
      y: rect.top + (-projected.y + 1) * rect.height / 2,
    };
  }
  return {
    x: rect.left + (projected.x + 1) * rect.width / 2,
    y: rect.top + (-projected.y + 1) * rect.height / 2,
  };
}

export function updateCommentTargetPreview() {
  const marker = byId('comment-target-preview');
  marker.classList.toggle('locked', Boolean(state.pendingCommentAnchor));
  if (canvas.style.display === 'none') {
    marker.style.display = 'none';
    return;
  }
  const rect = canvas.getBoundingClientRect();
  if (state.pendingCommentAnchor?.kind === 'view') {
    const screen = state.pendingCommentAnchor.screen || [0.5, 0.5];
    marker.style.left = `${rect.left + rect.width * screen[0]}px`;
    marker.style.top = `${rect.top + rect.height * screen[1]}px`;
    marker.style.display = 'block';
    return;
  }
  const rawPoint = state.pendingCommentAnchor?.display_point || (state.commentHoverPoint && state.commentHoverPoint.point.toArray());
  if (!rawPoint) {
    marker.style.display = 'none';
    return;
  }
  const role = state.pendingCommentAnchor?.role || state.commentHoverPoint?.role || PARTS_MODEL;
  marker.dataset.targetRole = state.currentMode === 'overlay' ? role : '';
  const position = projectCommentPoint(new THREE.Vector3(...rawPoint), role, rect);
  if (!position) {
    marker.style.display = 'none';
    return;
  }
  marker.style.left = `${position.x}px`;
  marker.style.top = `${position.y}px`;
  marker.style.display = 'block';
}
