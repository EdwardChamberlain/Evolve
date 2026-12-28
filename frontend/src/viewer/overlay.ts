/** Previous and Current drawn together, and which one a pin lands on. */
import type { ModelRole } from './payload';
import { publishViewerDebugState } from './debug';
import { setEdgeOpacity } from './edges';
import { hasB } from './payload';
import { tintA, tintB } from './scene';
import { state } from './state';

function overlayModel(role: ModelRole) {
  return role === 'b' ? state.overlayModelB : state.overlayModelA;
}

export function overlayRoleVisible(role: ModelRole) {
  const { visible, opacity } = state.overlay[role];
  return Boolean(hasB && overlayModel(role) && visible && opacity > 0);
}

export function setOverlay(role: ModelRole, next: Partial<{ visible: boolean; opacity: number }>) {
  const layer = Object.assign(state.overlay[role], next);
  const model = overlayModel(role);
  if (model) model.visible = layer.visible;
  (role === 'b' ? tintB : tintA).opacity = layer.opacity / 100;
  setEdgeOpacity(model, layer.opacity / 100);
  if (state.commentPlacement && !resolveOverlayPinTarget().role) state.commentHoverPoint = null;
  publishViewerDebugState();
}

export function resolveOverlayPinTarget(): { role: ModelRole | null; aVis: boolean; bVis: boolean } {
  const aVis = overlayRoleVisible('a');
  const bVis = overlayRoleVisible('b');
  if (!aVis && !bVis) return { role: null, aVis, bVis };
  if (aVis !== bVis) state.overlayPinTarget = aVis ? 'a' : 'b';
  return { role: state.overlayPinTarget, aVis, bVis };
}

export function setOverlayPinTarget(role: ModelRole) {
  if (!overlayRoleVisible(role)) return;
  state.overlayPinTarget = role;
  state.commentHoverPoint = null;
  publishViewerDebugState();
}
