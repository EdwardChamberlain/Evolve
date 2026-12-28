/** Which view the viewport draws and which tab the inspector shows. */
import { fitCamera } from './camera';
import { publishViewerDebugState } from './debug';
import { clearReviewMarkers, selectCheck } from './check-markers';
import { checkReport } from './checks';
import { cancelCommentPlacement } from './comment-composer';
import { cancelMeasure } from './measure';
import {
  LABEL_A,
  LABEL_B,
  REVIEW,
  VIEWER_CONTEXT,
  hasAgentView,
  hasB,
  hasPartsView,
  hasReview,
  singleModelRole,
} from './payload';
import type { ViewerMode } from './payload';
import { sceneA_single, sceneB_single, sceneOverlay } from './scene';
import { syncSectionToScenes } from './section';
import { state } from './state';
import type { Tab, View } from './state';

/** Requests that name a tab instead of a view. */
const TAB_FOR: Partial<Record<ViewerMode, Tab>> = {
  'agent-view': 'changes',
  parts: 'parts',
  spec: 'checks',
};

/** Whether this page has the data a requested mode needs. */
export function modeAvailable(mode: ViewerMode | null | undefined) {
  if (mode === 'agent-view') return hasAgentView;
  if (mode === 'parts') return hasPartsView;
  if (mode === 'spec') return hasReview;
  return mode === 'single-a' || (hasB && ['single-b', 'side-by-side', 'overlay'].includes(mode ?? ''));
}

export function openTab(tab: Tab) {
  state.tab = tab;
  state.inspectorOpen = true;
  if (tab === 'checks' && hasReview) {
    const { requirements, findings } = checkReport();
    const row = state.activeCheck ?? requirements.rows[0] ?? findings.rows[0];
    if (row) selectCheck(row);
  } else {
    state.activeCheck = null;
    clearReviewMarkers();
  }
  publishViewerDebugState();
}

export function setMode(mode: ViewerMode) {
  if (!modeAvailable(mode)) return;
  const tab = TAB_FOR[mode];
  // Spec evidence is measured on model A, so it is shown with that model.
  const view = (mode === 'spec' ? 'single-a' : tab ? state.currentMode : mode) as View;
  if (view !== state.currentMode) cancelMeasure();
  state.currentMode = view;
  // The options say which colour is which model, so a comparison opens with them.
  if (view === 'overlay' || view === 'side-by-side') state.tool ??= 'compare';
  const widthChanged = state.splitMode !== (view === 'side-by-side');
  state.splitMode = view === 'side-by-side';
  state.currentScene = view === 'overlay' ? sceneOverlay : view === 'single-b' ? sceneB_single : sceneA_single;
  if (tab) openTab(tab);
  if (state.viewerReady) {
    syncSectionToScenes();
    if (widthChanged && !state.cameraAimed) fitCamera();
  }
  publishViewerDebugState();
}

/** The names shown on the model, and the full identity worth copying. */
export function modelLabels() {
  const first = `${hasB ? 'Previous' : singleModelRole} · ${LABEL_A}`;
  const second = `Current · ${LABEL_B}`;
  const copy: string = REVIEW?.change_receipt?.candidate?.revision_id || VIEWER_CONTEXT.revision_id || '';
  if (state.currentMode === 'overlay') return { left: '', right: '', copy: '' };
  if (state.currentMode === 'single-b') return { left: second, right: '', copy: '' };
  return { left: first, right: state.currentMode === 'side-by-side' ? second : '', copy };
}

/** Leaves whatever is in progress; true if something was. */
export function cancelCurrent() {
  if (state.commentPlacement || state.pendingCommentAnchor) cancelCommentPlacement();
  else if (state.measuring) cancelMeasure();
  else if (state.tool === 'compare') state.tool = null;
  else return false;
  publishViewerDebugState();
  return true;
}
