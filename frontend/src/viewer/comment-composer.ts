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
import { defaultTab } from './config';
import { publishViewerDebugState } from './debug';
import { cancelMeasure } from './measure';
import { openTab } from './modes';
import { resolveOverlayPinTarget } from './overlay';
import { detectPartId, meshIsGhosted, partLabel } from './parts';
import { COMMENT_PARTS, PARTS_MODEL, hasB } from './payload';
import { camera, canvas, renderFrame } from './scene';
import { activeSectionPlaneForModel } from './section';
import { partObjectsByRole, sectionState, state } from './state';
import { isMesh } from './three-types';

export function commentableModel(event: MouseEvent | null = null): ActiveModel {
  if (state.currentMode === 'single-a') return { model: state.reviewModelA, role: 'a' };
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
  renderFrame();
  const maxWidth = 360;
  const scale = Math.min(1, maxWidth / Math.max(1, canvas.width));
  const probe = document.createElement('canvas');
  probe.width = Math.max(1, Math.round(canvas.width * scale));
  probe.height = Math.max(1, Math.round(canvas.height * scale));
  probe.getContext('2d')!.drawImage(canvas, 0, 0, probe.width, probe.height);
  return probe.toDataURL('image/jpeg', 0.72);
}

export function setCommentPanel(open: boolean) {
  if (open) {
    openTab('comments');
    return;
  }
  cancelCommentPlacement();
  if (state.tab === 'comments') openTab(defaultTab());
}

export function beginCommentPlacement() {
  if (!reviewEnabled) return;
  cancelMeasure();
  setCommentPanel(true);
  state.pendingCommentAnchor = null;
  state.editingCommentId = null;
  state.commentHoverPoint = null;
  state.commentPlacement = 'surface';
  setAutoRotate(false);
  setCommentStatus('');
}

export function cancelCommentPlacement() {
  state.commentPlacement = null;
  state.pendingCommentAnchor = null;
  state.editingCommentId = null;
  state.commentHoverPoint = null;
  state.commentText = '';
  setCommentStatus('');
}

/** What a click on the model will do now. */
export function placementHint() {
  if (state.currentMode !== 'overlay') return 'Click the surface you mean';
  const { role } = resolveOverlayPinTarget();
  if (!role) return 'Show Previous or Current to place a comment';
  return `Click the ${role === 'b' ? 'current' : 'previous'} model`;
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
  publishViewerDebugState();
}

export function setPendingCommentScope(scope: Scope) {
  if (!state.pendingCommentAnchor) return;
  if (scope === 'both' && !hasB) return;
  state.pendingCommentAnchor.scope = scope;
  publishViewerDebugState();
}

export function commentPartsForRole(role: ModelRole | null) {
  if (!COMMENT_PARTS.length) return [];
  const roleIndex = role ? partObjectsByRole[role] : null;
  if (!roleIndex) return COMMENT_PARTS;
  return COMMENT_PARTS.filter(part => (roleIndex.get(part.id) || []).length > 0);
}

export function openCommentComposer(anchor: PendingAnchor) {
  state.pendingCommentAnchor = anchor;
  state.commentPlacement = null;
  state.commentHoverPoint = null;
  state.commentStatus = '';
  const parts = commentPartsForRole(anchor.role);
  setPendingCommentPart(parts.find(part => part.id === anchor.part_id)?.id ?? parts[0]?.id ?? null);
  setPendingCommentScope(anchor.scope || anchor.role);
  openTab('comments');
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
}

export function onSurfaceCommentLeave() {
  if (state.commentPlacement !== 'surface') return;
  state.commentHoverPoint = null;
}

export function onSurfaceCommentClick(event: MouseEvent) {
  if (state.commentPlacement !== 'surface') return;
  const { active, hit } = surfaceCommentHit(event);
  if (!active.model) return;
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
  const text = state.commentText.trim();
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
  state.commentText = comment.text || '';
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
}
