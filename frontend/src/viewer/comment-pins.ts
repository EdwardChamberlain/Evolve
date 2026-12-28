/** Keeps comment pins attached to the model and returns to a comment's view. */
import * as THREE from 'three';

import type { ModelRole } from './payload';
import type { Comment, Scope } from './comment-types';
import {
  commentPartVisible,
  commentRoleVisible,
  commentScope,
  commentWorldPoint,
  sameViewerVersion,
} from './comment-model';
import { publishViewerDebugState } from './debug';
import { byId } from './dom';
import { openTab, setMode } from './modes';
import { setOverlay } from './overlay';
import { selectPart } from './parts';
import { PARTS_MODEL, hasB } from './payload';
import { camera, canvas, controls } from './scene';
import { partObjects, state } from './state';

export function restoreCommentView(comment: Comment) {
  state.selectedCommentId = comment.id;
  openTab('comments');
  const view = comment.view || {};
  const scope = commentScope(comment);
  const carriedMode = hasB && scope === 'a' ? 'single-a'
    : (hasB && scope === 'b' ? 'single-b' : (PARTS_MODEL === 'b' && hasB ? 'single-b' : 'single-a'));
  const mode = comment.target?.scope
    ? (view.mode === 'overlay' && hasB
        ? 'overlay'
        : (scope === 'both' && hasB ? 'side-by-side' : carriedMode))
    : (sameViewerVersion(comment) ? view.mode : carriedMode);
  if (mode && !['agent-view', 'parts', 'spec'].includes(mode)) setMode(mode);
  if (state.currentMode === 'overlay' && hasB) {
    const rolesToShow = scope === 'both' ? ['a', 'b'] : [scope];
    for (const role of rolesToShow) {
      if (role !== 'a' && role !== 'b') continue;
      setOverlay(role, {
        visible: true,
        opacity: state.overlay[role].opacity || (role === 'b' ? 75 : 45),
      });
    }
  }
  state.cameraAimed = true;
  if (Array.isArray(view.position) && Array.isArray(view.target)) {
    camera.position.fromArray(view.position);
    controls.target.fromArray(view.target);
    camera.lookAt(controls.target);
    controls.update();
  }
  const partId = (comment.target || {}).part_id;
  if (partId && partObjects.has(partId)) selectPart(partId, { focus: false });
  publishViewerDebugState();
}

export function projectCommentPoint(world: THREE.Vector3, role: Scope, rect = canvas.getBoundingClientRect()) {
  const projected = world.clone().project(camera);
  if (projected.z < -1 || projected.z > 1 || Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1) return null;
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

export function updateCommentPins() {
  updateCommentTargetPreview();
  const rect = canvas.getBoundingClientRect();
  for (const pin of document.querySelectorAll<HTMLElement>('.comment-pin')) {
    const comment = state.reviewComments.find(entry => entry.id === pin.dataset.commentId);
    if (!comment) { pin.style.display = 'none'; continue; }
    const role = pin.dataset.role as ModelRole;
    if (!commentRoleVisible(role, comment) || !commentPartVisible(comment, role)) {
      pin.style.display = 'none';
      continue;
    }
    const anchor = comment.anchor || {};
    if (anchor.kind === 'view') {
      if (!sameViewerVersion(comment) || (comment.view || {}).mode !== state.currentMode) {
        pin.style.display = 'none';
        continue;
      }
      const screen = anchor.screen || [0.5, 0.5];
      pin.style.left = `${rect.left + rect.width * screen[0]}px`;
      pin.style.top = `${rect.top + rect.height * screen[1]}px`;
      pin.style.display = 'block';
      continue;
    }
    const world = commentWorldPoint(comment, role);
    if (!world) { pin.style.display = 'none'; continue; }
    const position = projectCommentPoint(world, role, rect);
    if (!position) { pin.style.display = 'none'; continue; }
    pin.style.left = `${position.x}px`;
    pin.style.top = `${position.y}px`;
    pin.style.display = 'block';
  }
}
