/** Previous and Current drawn together, and which one a pin lands on. */
import type { ModelRole } from './payload';
import { setCommentStatus } from './comment-api';
import { updateCommentTargetPreview } from './comment-composer';
import { updateCommentPins } from './comment-list';
import { button, byId, byInput } from './dom';
import { updateTopbarMetrics } from './layout';
import { LABEL_A, LABEL_B, hasB } from './payload';
import { tintA, tintB } from './scene';
import { state } from './state';

export function overlayRoleVisible(role: ModelRole) {
  if (!hasB) return false;
  const model = role === 'b' ? state.overlayModelB : state.overlayModelA;
  const checkbox = byInput(role === 'b' ? 'visible-b' : 'visible-a');
  const slider = byInput(role === 'b' ? 'opacity-b' : 'opacity-a');
  const opacity = slider ? Number(slider.value) : 70;
  return Boolean(model && checkbox && checkbox.checked && opacity > 0);
}

export function resolveOverlayPinTarget(): { role: ModelRole | null; reason?: string; aVis: boolean; bVis: boolean } {
  const aVis = overlayRoleVisible('a');
  const bVis = overlayRoleVisible('b');
  if (!aVis && !bVis) return { role: null, aVis, bVis, reason: 'overlay_hidden' };
  if (aVis && !bVis) {
    state.overlayPinTarget = 'a';
    return { role: 'a', aVis, bVis };
  }
  if (bVis && !aVis) {
    state.overlayPinTarget = 'b';
    return { role: 'b', aVis, bVis };
  }
  if (state.overlayPinTarget !== 'a' && state.overlayPinTarget !== 'b') state.overlayPinTarget = 'b';
  return { role: state.overlayPinTarget, aVis, bVis };
}

export function syncOverlayPinTargetUI() {
  const group = byId('overlay-pin-target');
  const hint = byId('comment-placement-hint');
  if (!group || !hint) return;
  if (state.currentMode !== 'overlay' || !hasB) {
    group.style.display = 'none';
    hint.textContent = 'Click the surface you mean';
    updateTopbarMetrics();
    return;
  }
  const resolved = resolveOverlayPinTarget();
  group.style.display = 'inline-flex';
  const btnA = button('overlay-target-a');
  const btnB = button('overlay-target-b');
  btnA.textContent = 'Previous';
  btnA.title = `Previous · ${LABEL_A}`;
  btnA.disabled = !resolved.aVis;
  btnA.classList.toggle('active', resolved.role === 'a');
  btnA.setAttribute('aria-pressed', String(resolved.role === 'a'));
  btnB.textContent = 'Current';
  btnB.title = `Current · ${LABEL_B}`;
  btnB.disabled = !resolved.bVis;
  btnB.classList.toggle('active', resolved.role === 'b');
  btnB.setAttribute('aria-pressed', String(resolved.role === 'b'));
  if (!resolved.role) {
    hint.textContent = 'Show Previous or Current in Overlay controls to place a pin';
    if (state.commentPlacement === 'surface') {
      state.commentHoverPoint = null;
      setCommentStatus('Show Previous or Current in Overlay controls to place a pin.');
      updateCommentTargetPreview();
    }
  } else {
    const label = resolved.role === 'b' ? `Current · ${LABEL_B}` : `Previous · ${LABEL_A}`;
    hint.textContent = `Click ${resolved.role === 'b' ? 'Current' : 'Previous'} surface`;
    if (state.commentPlacement === 'surface') {
      setCommentStatus(`Pin target: ${label}. Click directly on the model.`);
    }
  }
  updateTopbarMetrics();
}

export function setupOverlay() {
  byInput('opacity-a').addEventListener('input', e => {
    tintA.opacity = Number((e.target as HTMLInputElement).value) / 100;
    if (state.currentMode === 'overlay') {
      syncOverlayPinTargetUI();
      updateCommentPins();
    }
  });
  byInput('opacity-b').addEventListener('input', e => {
    tintB.opacity = Number((e.target as HTMLInputElement).value) / 100;
    if (state.currentMode === 'overlay') {
      syncOverlayPinTargetUI();
      updateCommentPins();
    }
  });
  byInput('visible-a').addEventListener('change', e => {
    if (state.overlayModelA) state.overlayModelA.visible = (e.target as HTMLInputElement).checked;
    if (state.currentMode === 'overlay') {
      syncOverlayPinTargetUI();
      updateCommentPins();
    }
  });
  byInput('visible-b').addEventListener('change', e => {
    if (state.overlayModelB) state.overlayModelB.visible = (e.target as HTMLInputElement).checked;
    if (state.currentMode === 'overlay') {
      syncOverlayPinTargetUI();
      updateCommentPins();
    }
  });
}
