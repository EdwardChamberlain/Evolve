/** Conversation with the live project page that frames this viewer. */
import * as THREE from 'three';

import { setAutoRotate, setPanMode } from './camera';
import { loadReviewComments, reviewBusy, reviewEnabled } from './comment-api';
import { setCommentPanel } from './comment-composer';
import { renderReviewComments } from './comment-list';
import { currentModelRole, sourceForRole } from './comment-model';
import { applyViewerConfig } from './config';
import { publishViewerDebugState } from './debug';
import { byId, byInput } from './dom';
import { exportBtn } from './gif';
import { isModeButtonDisabled, setMode } from './modes';
import { applyPartState, focusPart } from './parts';
import { PARTS, PART_REVIEW, hasB } from './payload';
import { camera, controls, renderFrame } from './scene';
import { setSectionState } from './section';
import { modeIs, partState, sectionState, state } from './state';

/** The view carried from one build to the next, so a rebuild does not move the camera. */
type SavedView = Partial<ReturnType<typeof captureLiveState>>;

// The project shell swaps complete snapshots only after the next model has
// loaded. Standalone file viewers keep working without a parent or server.
export function currentModelIdentityKey() {
  const src = sourceForRole(currentModelRole());
  if (src.revision_id) return `rev:${src.revision_id}`;
  if (src.version !== null && src.version !== undefined) return `ver:${src.version}`;
  if (src.source) return `src:${src.source}`;
  return null;
}
export function captureLiveState() {
  return {
    commentsOpen: byId('comments-panel').classList.contains('open'),
    selectedCommentId: state.selectedCommentId,
    modelKey: currentModelIdentityKey(),
    mode: state.currentMode, hasB,
    position: camera.position.toArray(), target: controls.target.toArray(),
    autoRotate: controls.autoRotate,
    panEnabled: controls.mouseButtons.LEFT === THREE.MOUSE.PAN,
    hidden: [...partState.hidden], isolated: [...partState.isolated],
    selected: partState.selected, ghostRest: partState.ghostRest,
    overlay: ['opacity-a', 'opacity-b', 'visible-a', 'visible-b'].map(id => {
      const el = byInput(id);
      return {id, value:el.value, checked:el.checked};
    }),
    section: {
      enabled: sectionState.enabled,
      axis: sectionState.axis,
      offset_mm: sectionState.offset_mm,
      flip: sectionState.flip,
    },
  };
}
export function restoreLiveState(saved: SavedView | null, { handoff = false } = {}) {
  if (!saved) return false;
  if (handoff) {
    // Explicit view_id handoffs (diff --visual [--overlay], view <a> <b>,
    // view --validation/--spec/--measure, parts view, view other.step) carry
    // their own requested mode, auto-fit/focused camera, and PART_REVIEW state.
    // Preserve only the comment drawer when staying on the same model.
    const curKey = currentModelIdentityKey();
    const sameModel = Boolean(saved.modelKey && curKey && saved.modelKey === curKey);
    if (sameModel && saved.commentsOpen && !modeIs('parts', 'agent-view', 'spec')) {
      state.selectedCommentId = saved.selectedCommentId || null;
      setCommentPanel(true, { preserveCamera: true });
    }
    renderReviewComments();
    publishViewerDebugState();
    return false;
  }
  let mode = saved.mode;
  // First-run A represents current. In a subsequent A/B snapshot current is B.
  if (!saved.hasB && hasB && mode === 'single-a') mode = 'single-b';
  if (saved.hasB && !hasB && mode === 'single-b') mode = 'single-a';
  const button = [...document.querySelectorAll<HTMLButtonElement>('#modes button')].find(b => b.dataset.mode === mode);
  const fallback = !button || isModeButtonDisabled(button);
  setMode(fallback || !mode ? (hasB ? 'single-b' : 'single-a') : mode);
  setAutoRotate(false);
  setPanMode(Boolean(saved.panEnabled));
  const vector = (v: unknown): v is [number, number, number] =>
    Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
  if (vector(saved.position) && vector(saved.target)) {
    controls.enableDamping = false;
    controls.update();
    camera.position.fromArray(saved.position);
    controls.target.fromArray(saved.target);
    camera.lookAt(controls.target);
    controls.update();
    controls.enableDamping = true;
  }
  if (!PART_REVIEW) {
    const ids = new Set(PARTS.map(p => p.id));
    partState.hidden = new Set((saved.hidden || []).filter(id => ids.has(id)));
    partState.isolated = new Set((saved.isolated || []).filter(id => ids.has(id)));
    partState.selected = saved.selected && ids.has(saved.selected) ? saved.selected : null;
    partState.ghostRest = Boolean(saved.ghostRest);
  }
  applyPartState();
  if (PART_REVIEW && partState.focus) focusPart(partState.focus);
  for (const item of saved.overlay || []) {
    if (!['opacity-a', 'opacity-b', 'visible-a', 'visible-b'].includes(item.id)) continue;
    const el = byInput(item.id);
    el.value = item.value; el.checked = item.checked;
    el.dispatchEvent(new Event(item.id.startsWith('opacity') ? 'input' : 'change'));
  }
  setAutoRotate(Boolean(saved.autoRotate));
  if (saved.section && typeof saved.section === 'object') {
    setSectionState(saved.section);
  }
  state.selectedCommentId = saved.selectedCommentId || null;
  if (saved.commentsOpen && !modeIs('parts', 'agent-view')) setCommentPanel(true, { preserveCamera: true });
  renderReviewComments();
  publishViewerDebugState();
  return fallback;
}
export function tellProject(type: string, extra: object = {}) {
  if (parent !== window && location.protocol !== 'file:') {
    parent.postMessage({type, ...extra}, location.origin);
  }
}

export function listenToHost() {
  window.addEventListener('message', event => {
    if (event.source !== parent || parent === window || event.origin !== location.origin) return;
    if (event.data?.type === 'agentcad:connection') {
      const prev = state.hostConnectionState;
      state.hostConnectionState = event.data.state || 'live';
      if (state.hostConnectionState === 'live' && prev !== 'live' && state.viewerReady && reviewEnabled) {
        loadReviewComments({ onlyIfChanged: true });
      }
      return;
    }
    if (!state.viewerReady) return;
    if (event.data?.type === 'agentcad:capture') {
      const commentBusy = reviewBusy();
      tellProject('agentcad:state', {state:captureLiveState(), busy:exportBtn.disabled || commentBusy,
        busyReason: commentBusy ? 'Finish or save your comment to show the latest build' : 'Waiting for GIF export'});
    } else if (event.data?.type === 'agentcad:restore') {
      const fallback = restoreLiveState(event.data.state, { handoff: Boolean(event.data.handoff) });
      renderFrame();
      tellProject('agentcad:restored', {fallback});
    } else if (event.data?.type === 'agentcad:configure') {
      const commentBusy = reviewBusy();
      if (exportBtn.disabled || commentBusy) {
        tellProject('agentcad:configured', {
          applied: false,
          busy: true,
          busyReason: commentBusy ? 'Finish or save your comment to apply viewer update' : 'Waiting for GIF export',
        });
        return;
      }
      const isReset = Boolean(event.data.reset) || event.data.config === null;
      const warnings = applyViewerConfig(event.data.config, { reset: isReset });
      renderFrame();
      tellProject('agentcad:configured', {
        applied: true,
        reset: isReset,
        nonce: isReset ? null : (event.data.config?.config_nonce || null),
        warnings,
      });
    }
  });
}
