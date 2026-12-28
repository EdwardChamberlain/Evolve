/** Conversation with the live project page that frames this viewer. */
import * as THREE from 'three';

import { fitCamera, setAutoRotate, setPanMode, visibleModelBox } from './camera';
import { loadReviewComments, reviewBusy, reviewEnabled } from './comment-api';
import { setCommentPanel } from './comment-composer';
import { currentModelRole, sourceForRole, waitsForEngineer } from './comment-model';
import { applyViewerConfig } from './config';
import { publishViewerDebugState } from './debug';
import { exportGif } from './gif';
import { modeAvailable, openTab, setMode } from './modes';
import { setOverlay } from './overlay';
import { onKey } from './shortcuts';
import { applyPartState, focusPart } from './parts';
import { PARTS, PART_REVIEW, hasB } from './payload';
import { camera, controls, renderFrame } from './scene';
import { setSectionState } from './section';
import { commentsOpen, partState, sectionState, state } from './state';

/** The view carried from one build to the next, so a rebuild does not move the camera. */
type SavedView = Partial<ReturnType<typeof captureLiveState>> & { refit?: boolean };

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
    tab: state.tab,
    inspectorOpen: state.inspectorOpen,
    commentsOpen: commentsOpen(),
    cameraAimed: state.cameraAimed,
    tool: state.tool,
    selectedCommentId: state.selectedCommentId,
    modelKey: currentModelIdentityKey(),
    mode: state.currentMode, hasB,
    position: camera.position.toArray(), target: controls.target.toArray(),
    autoRotate: controls.autoRotate,
    panEnabled: controls.mouseButtons.LEFT === THREE.MOUSE.PAN,
    hidden: [...partState.hidden], isolated: [...partState.isolated],
    selected: partState.selected, ghostRest: partState.ghostRest,
    overlay: structuredClone(state.overlay),
    section: {
      enabled: sectionState.enabled,
      axis: sectionState.axis,
      offset_mm: sectionState.offset_mm,
      flip: sectionState.flip,
    },
  };
}
/**
 * Whether the last view still frames this model. Keeping it shows a change in
 * place; a model that has outgrown it is framed afresh.
 */
function framesAlike(position: [number, number, number], target: [number, number, number]) {
  const distance = camera.position.distanceTo(controls.target);
  const saved = new THREE.Vector3(...position).distanceTo(new THREE.Vector3(...target));
  const zoom = saved / distance;
  return zoom > 0.9 && // A fitted model leaves a sixth of the view free.
    zoom < 1.3
    && controls.target.distanceTo(new THREE.Vector3(...target)) < distance * 0.06;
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
    if (sameModel && saved.commentsOpen && state.tab !== 'checks') {
      state.selectedCommentId = saved.selectedCommentId || null;
      setCommentPanel(true);
    }
    publishViewerDebugState();
    return false;
  }
  let mode = saved.mode;
  // First-run A represents current. In a subsequent A/B snapshot current is B.
  if (!saved.hasB && hasB && mode === 'single-a') mode = 'single-b';
  if (saved.hasB && !hasB && mode === 'single-b') mode = 'single-a';
  const fallback = !modeAvailable(mode);
  setMode(fallback || !mode ? (hasB ? 'single-b' : 'single-a') : mode);
  if (saved.tab) openTab(saved.tab);
  state.inspectorOpen = saved.inspectorOpen ?? true;
  state.tool = saved.tool === 'compare' ? 'compare' : null;
  state.cameraAimed = Boolean(saved.cameraAimed);
  setAutoRotate(false);
  setPanMode(Boolean(saved.panEnabled));
  const vector = (v: unknown): v is [number, number, number] =>
    Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
  if (vector(saved.position) && vector(saved.target) && (state.cameraAimed || framesAlike(saved.position, saved.target))) {
    controls.enableDamping = false;
    controls.update();
    camera.position.fromArray(saved.position);
    controls.target.fromArray(saved.target);
    camera.lookAt(controls.target);
    controls.update();
    controls.enableDamping = true;
    // Half the width needs a camera further back.
    if (saved.refit) fitCamera(visibleModelBox(), true);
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
  for (const role of ['a', 'b'] as const) {
    if (saved.overlay?.[role]) setOverlay(role, saved.overlay[role]);
  }
  setAutoRotate(Boolean(saved.autoRotate));
  if (saved.section && typeof saved.section === 'object') {
    setSectionState(saved.section);
  }
  state.selectedCommentId = saved.selectedCommentId || null;
  publishViewerDebugState();
  return fallback;
}
export function tellProject(type: string, extra: object = {}) {
  if (parent !== window && location.protocol !== 'file:') {
    parent.postMessage({type, ...extra}, location.origin);
  }
}

/** Tells the project page whose turn it is, from the state of the comments. */
export function reportActivity() {
  const open = state.reviewComments.filter(comment => comment.status !== 'resolved');
  const drafts = open.filter(comment => comment.status === 'draft').length;
  const forEngineer = open.filter(waitsForEngineer).length;
  tellProject('agentcad:activity', {
    drafts, forEngineer, forClaude: open.length - drafts - forEngineer, exporting: state.exporting,
    unseen: state.reviewListening ? 0 : open.filter(comment => comment.status === 'open' && comment.seen === false).length,
    comparedVersion: hasB ? sourceForRole('a').version : null,
  });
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
      publishViewerDebugState();
      return;
    }
    if (!state.viewerReady) return;
    if (event.data?.type === 'agentcad:export-gif') { exportGif(); return; }
    if (event.data?.type === 'agentcad:key') { onKey(event.data.key); return; }
    if (event.data?.type === 'agentcad:capture') {
      const commentBusy = reviewBusy();
      tellProject('agentcad:state', {state:captureLiveState(), busy:Boolean(state.exporting) || commentBusy,
        busyReason: commentBusy ? 'Finish or save your comment to show the latest build' : 'Waiting for GIF export'});
    } else if (event.data?.type === 'agentcad:restore') {
      const fallback = restoreLiveState(event.data.state, { handoff: Boolean(event.data.handoff) });
      renderFrame();
      tellProject('agentcad:restored', {fallback});
    } else if (event.data?.type === 'agentcad:configure') {
      const commentBusy = reviewBusy();
      if (Boolean(state.exporting) || commentBusy) {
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
