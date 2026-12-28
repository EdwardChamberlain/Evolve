/** Single-key shortcuts. The project page forwards keys pressed outside the model. */
import { fitVisibleModels } from './camera';
import { beginCommentPlacement } from './comment-composer';
import { publishViewerDebugState } from './debug';
import { isTyping } from './dom';
import { startMeasure, cancelMeasure } from './measure';
import { cancelCurrent, openTab, setMode } from './modes';
import { toggleGhostRest } from './parts';
import { hasB } from './payload';
import { cutTowardsCamera, setSectionState } from './section';
import { sectionState, state } from './state';
import type { Tab } from './state';

const TABS: Tab[] = ['parts', 'changes', 'checks', 'comments'];

export function toggleMeasure() {
  if (state.measuring) cancelMeasure();
  else startMeasure();
  publishViewerDebugState();
}

export function toggleSection() {
  if (sectionState.enabled) setSectionState({ enabled: false });
  else cutTowardsCamera();
}

export function toggleCompare() {
  const comparing = ['side-by-side', 'overlay'].includes(state.currentMode);
  if (state.tool === 'compare') {
    state.tool = null;
    if (comparing) setMode('single-b');
  } else {
    state.tool = 'compare';
    if (hasB && !comparing) setMode('side-by-side');
  }
  publishViewerDebugState();
}

export function onKey(key: string) {
  const action = {
    '1': () => openTab(TABS[0]),
    '2': () => openTab(TABS[1]),
    '3': () => openTab(TABS[2]),
    '4': () => openTab(TABS[3]),
    c: beginCommentPlacement,
    f: fitVisibleModels,
    g: toggleGhostRest,
    m: toggleMeasure,
    s: toggleSection,
    v: toggleCompare,
    escape: cancelCurrent,
  }[key.toLowerCase()];
  action?.();
  return Boolean(action);
}

export function setupShortcuts() {
  window.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (isTyping() && event.key !== 'Escape') return;
    if (onKey(event.key)) event.preventDefault();
  });
}
