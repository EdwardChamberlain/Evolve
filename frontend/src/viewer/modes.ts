/** Viewer modes: which panels and scene are shown. */
import type { ModelRole, ViewerMode } from './payload';
import {
  clearReviewMarkers,
  refreshActiveReviewMarkers,
  selectFirstReviewRow,
} from './check-markers';
import { setupReviewPanel } from './checks';
import { cancelCommentPlacement, updateCommentTargetPreview } from './comment-composer';
import { renderReviewComments } from './comment-list';
import { publishViewerDebugState } from './debug';
import { button, byId, isTyping } from './dom';
import { setupAgentHandoffPanel } from './handoff';
import { resize, updateTopbarMetrics } from './layout';
import { overlayRoleVisible, syncOverlayPinTargetUI } from './overlay';
import { setupPartControls, setupStaticPartsPanel } from './parts';
import {
  DIFF_OVERLAY_PNG_URL,
  DIFF_SIDE_PNG_URL,
  DIFF_VOLUME_PNG_URL,
  LABEL_A,
  LABEL_B,
  PARTS_MODEL,
  PREVIEW_PNG_URL,
  REVIEW,
  VIEWER_CONTEXT,
  hasAgentImgs,
  hasAgentView,
  hasB,
  hasParts,
  hasPartsView,
  hasReview,
  singleModelRole,
} from './payload';
import { sceneA_single, sceneB_single, sceneOverlay } from './scene';
import { syncSectionToScenes, updateSectionControlsUI } from './section';
import { state } from './state';

// Disable buttons that lack data
export function isModeButtonDisabled(button: HTMLButtonElement | null | undefined) {
  return Boolean(
    !button
    || button.disabled
    || button.getAttribute('aria-disabled') === 'true'
    || button.classList.contains('disabled')
  );
}

export function setupModeTooltips() {
  const tip = byId('mode-tooltip');
  if (!tip) return;
  let activeBtn: HTMLButtonElement | null = null;
  const hide = () => {
    if (activeBtn) activeBtn.removeAttribute('aria-describedby');
    activeBtn = null;
    tip.style.display = 'none';
  };
  const show = (btn: HTMLButtonElement) => {
    const reason = btn.dataset.disabledReason;
    if (!reason || !isModeButtonDisabled(btn)) {
      hide();
      return;
    }
    if (activeBtn && activeBtn !== btn) activeBtn.removeAttribute('aria-describedby');
    activeBtn = btn;
    btn.setAttribute('aria-describedby', 'mode-tooltip');
    tip.textContent = reason;
    tip.style.display = 'block';
    const rect = btn.getBoundingClientRect();
    const tipRect = tip.getBoundingClientRect();
    const left = Math.max(12, Math.min(rect.right - tipRect.width, window.innerWidth - tipRect.width - 12));
    const top = Math.min(rect.bottom + 8, window.innerHeight - tipRect.height - 12);
    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(top)}px`;
  };
  document.querySelectorAll<HTMLButtonElement>('#modes button').forEach(btn => {
    btn.addEventListener('mouseenter', () => show(btn));
    btn.addEventListener('focus', () => show(btn));
    btn.addEventListener('mouseleave', () => { if (activeBtn === btn) hide(); });
    btn.addEventListener('blur', () => { if (activeBtn === btn) hide(); });
    btn.addEventListener('click', () => { if (isModeButtonDisabled(btn)) show(btn); });
  });
  window.addEventListener('resize', hide);
  window.addEventListener('keydown', e => { if (e.key === 'Escape') hide(); });
}

export function setupModeButtons() {
  const disable = (id: string, reason: string) => {
    const b = byId(id);
    b.classList.add('disabled');
    b.setAttribute('aria-disabled', 'true');
    b.dataset.disabledReason = reason;
    b.removeAttribute('title');
  };
  if (!hasB) {
    disable('btn-single-b', 'Open a second model to compare Previous and Current.');
    byId('btn-single-b').style.display = 'none';
    disable('btn-side', 'Side-by-side compares two revisions in synced split viewports. Open two models to enable.');
    disable('btn-overlay', 'Overlay superimposes Previous (blue) and Current (orange) in one viewport. Open two models to enable.');
  }
  byId('btn-single-a').textContent = hasB ? 'Previous' : singleModelRole;
  byId('btn-single-a').title = hasB ? LABEL_A : `${singleModelRole} · ${LABEL_A}`;
  byId('btn-single-b').textContent = 'Current';
  if (hasB) {
    byId('btn-single-b').title = `Current · ${LABEL_B}`;
  }
  if (!hasAgentView) {
    disable('btn-agent', 'Agent view shows the rendered multi-view images and handoff notes visible to the agent. Available when previews or diff renders are embedded.');
  }
  if (!hasPartsView) {
    disable('btn-parts', 'Parts lists named assembly parts and changes between revisions. Available when parts are named with show_object().');
  }
  if (!hasReview) {
    disable('btn-spec', 'Spec check shows dimensional measurements and pass/fail checks against a design spec. Run with --measure or --spec to enable.');
  }
  setupModeTooltips();

  // Agent-view panels: show only those with data
  setupAgentHandoffPanel();
  if (!hasAgentImgs && hasAgentView) {
    byId('panel-agent-images-empty').style.display = '';
  }
  if (PREVIEW_PNG_URL) { byId('panel-preview').style.display = ''; byId<HTMLImageElement>('img-preview').src = PREVIEW_PNG_URL; }
  if (DIFF_SIDE_PNG_URL) { byId('panel-diff-side').style.display = ''; byId<HTMLImageElement>('img-diff-side').src = DIFF_SIDE_PNG_URL; }
  if (DIFF_OVERLAY_PNG_URL) { byId('panel-diff-overlay').style.display = ''; byId<HTMLImageElement>('img-diff-overlay').src = DIFF_OVERLAY_PNG_URL; }
  if (DIFF_VOLUME_PNG_URL) { byId('panel-diff-volume').style.display = ''; byId<HTMLImageElement>('img-diff-volume').src = DIFF_VOLUME_PNG_URL; }

  if (hasPartsView) {
    setupStaticPartsPanel();
  }
  if (hasParts) {
    setupPartControls();
  }
  if (hasReview) {
    setupReviewPanel();
  }

  // Populate overlay control labels
  byId('ov-label-a').textContent = LABEL_A;
  byId('ov-label-b').textContent = LABEL_B;

  document.querySelectorAll<HTMLButtonElement>('#modes button').forEach(b => {
    b.addEventListener('click', () => {
      if (isModeButtonDisabled(b)) return;
      if (b.dataset.mode === 'spec' && state.currentMode === 'spec') {
        closeSpecPanel();
        return;
      }
      setMode(b.dataset.mode as ViewerMode);
    });
  });
  byId('close-spec-btn')?.addEventListener('click', closeSpecPanel);
  byId('label-left-copy')?.addEventListener('click', async event => {
    event.stopPropagation();
    const labelL = byId('label-left');
    const text = labelL?.dataset.copyValue || labelL?.dataset.fullLabel || '';
    if (!text) return;
    const btn = event.currentTarget as HTMLElement;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement('textarea');
        area.value = text;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        area.remove();
      }
      btn.textContent = 'Copied';
      window.setTimeout(() => { btn.textContent = 'Copy'; }, 1400);
    } catch (_) {
      btn.textContent = 'Copy';
    }
  });
  document.querySelectorAll<HTMLElement>('[data-overlay-target]').forEach(btn => {
    btn.addEventListener('click', event => {
      event.stopPropagation();
      const role = btn.dataset.overlayTarget as ModelRole;
      if (!overlayRoleVisible(role)) return;
      state.overlayPinTarget = role;
      state.commentHoverPoint = null;
      syncOverlayPinTargetUI();
      updateCommentTargetPreview();
    });
  });
  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (state.commentPlacement || state.pendingCommentAnchor) {
      cancelCommentPlacement();
      return;
    }
    if (state.currentMode === 'spec' && !isTyping()) {
      closeSpecPanel();
    }
  });
}

export function setPrimaryLabel(text: string, { copyValue = '' } = {}) {
  const labelL = byId('label-left');
  const textEl = byId('label-left-text');
  const copyBtn = byId('label-left-copy');
  if (!labelL || !textEl) return;
  textEl.textContent = text;
  labelL.dataset.fullLabel = text;
  labelL.dataset.copyValue = copyValue || text;
  labelL.title = text;
  if (copyBtn) {
    const showCopy = Boolean(copyValue) || text.length > 28;
    copyBtn.style.display = showCopy ? 'inline-block' : 'none';
    copyBtn.textContent = 'Copy';
  }
  labelL.style.display = 'inline-flex';
}

export function closeSpecPanel() {
  if (state.currentMode !== 'spec') return;
  const fallbackMode = state.lastNonSpecMode && state.lastNonSpecMode !== 'spec'
    ? state.lastNonSpecMode
    : 'single-a';
  setMode(fallbackMode);
}

export function setMode(mode: ViewerMode) {
  // Validate
  if (!hasB && (mode === 'single-b' || mode === 'side-by-side' || mode === 'overlay')) return;
  if (!hasAgentView && mode === 'agent-view') return;
  if (!hasPartsView && mode === 'parts') return;
  if (!hasReview && mode === 'spec') return;

  if (['single-a', 'single-b', 'side-by-side', 'overlay'].includes(mode)) {
    state.lastNonSpecMode = mode;
  }
  state.currentMode = mode;
  const spatialCommentsAvailable = !['agent-view', 'parts'].includes(mode);
  const commentToggle = button('comment-toggle-btn');
  byId('pan-btn').style.display = spatialCommentsAvailable ? '' : 'none';
  byId('fit-view-btn').style.display = spatialCommentsAvailable ? '' : 'none';
  byId('section-btn').style.display = spatialCommentsAvailable ? '' : 'none';
  if (!spatialCommentsAvailable) {
    byId('section-controls').classList.remove('open');
    byId('comments-panel').classList.remove('open');
    commentToggle.classList.remove('active');
    commentToggle.setAttribute('aria-expanded', 'false');
    cancelCommentPlacement();
    for (const pin of document.querySelectorAll<HTMLElement>('.comment-pin')) pin.style.display = 'none';
  }
  document.body.classList.toggle('spec-open', mode === 'spec');
  document.body.classList.toggle('split-open', mode === 'side-by-side');
  document.querySelectorAll<HTMLButtonElement>('#modes button').forEach(b => {
    b.classList.toggle('active', b.dataset.mode === mode);
  });
  const btnSpec = byId('btn-spec');
  if (btnSpec) {
    btnSpec.setAttribute('aria-expanded', String(mode === 'spec'));
    btnSpec.setAttribute('aria-pressed', String(mode === 'spec'));
  }

  const agentPanel = byId('agent-view');
  const partsPanel = byId('parts-view');
  const partControls = byId('part-controls');
  const specPanel = byId('spec-panel');
  const canvasEl = byId<HTMLCanvasElement>('canvas');
  const divider = byId('divider');
  const labelL = byId('label-left');
  const labelR = byId('label-right');
  const overlayPanel = byId('overlay-controls');
  const infoEl = byId('info');
  const pauseBtnEl = byId('pause-btn');
  const exportBtnEl = button('export-gif-btn');

  // NB: these elements have `display: none` in CSS, so resetting to '' falls
  // through to the stylesheet rule and leaves them hidden. We must set an
  // explicit display value (block/flex) to show them.
  agentPanel.style.display = 'none';
  partsPanel.style.display = 'none';
  partControls.style.display = 'none';
  specPanel.style.display = 'none';
  canvasEl.style.display = 'block';
  divider.style.display = 'none';
  labelL.style.display = 'none';
  labelR.style.display = 'none';
  overlayPanel.style.display = 'none';
  infoEl.style.display = '';
  pauseBtnEl.style.display = '';
  exportBtnEl.style.display = '';

  state.splitMode = false;
  resize();

  if (mode === 'agent-view') {
    clearReviewMarkers();
    agentPanel.style.display = 'block';
    canvasEl.style.display = 'none';
    infoEl.style.display = 'none';
    pauseBtnEl.style.display = 'none';
    exportBtnEl.style.display = 'none';
    updateTopbarMetrics();
    return;
  }

  if (mode === 'parts') {
    clearReviewMarkers();
    partsPanel.style.display = 'block';
    canvasEl.style.display = 'none';
    infoEl.style.display = 'none';
    pauseBtnEl.style.display = 'none';
    exportBtnEl.style.display = 'none';
    updateTopbarMetrics();
    return;
  }

  const copyIdA = (REVIEW && REVIEW.change_receipt && REVIEW.change_receipt.candidate && REVIEW.change_receipt.candidate.revision_id)
    || (VIEWER_CONTEXT && VIEWER_CONTEXT.revision_id) || '';

  if (mode === 'single-a') {
    clearReviewMarkers();
    state.currentScene = sceneA_single;
    setPrimaryLabel(`${hasB ? 'Previous' : singleModelRole} · ${LABEL_A}`, { copyValue: copyIdA });
    if (hasParts && PARTS_MODEL === 'a') partControls.style.display = 'block';
  } else if (mode === 'single-b') {
    clearReviewMarkers();
    state.currentScene = sceneB_single;
    setPrimaryLabel(`Current · ${LABEL_B}`);
    if (hasParts && PARTS_MODEL === 'b') partControls.style.display = 'block';
  } else if (mode === 'side-by-side') {
    clearReviewMarkers();
    state.splitMode = true;
    divider.style.display = 'block';
    setPrimaryLabel('Previous · ' + LABEL_A);
    labelR.textContent = 'Current · ' + LABEL_B;
    labelR.title = 'Current · ' + LABEL_B;
    labelR.dataset.fullLabel = 'Current · ' + LABEL_B;
    labelR.style.display = 'block';
  } else if (mode === 'overlay') {
    clearReviewMarkers();
    state.currentScene = sceneOverlay;
    overlayPanel.style.display = 'block';
  } else if (mode === 'spec') {
    state.currentScene = sceneA_single;
    if (hasParts && PARTS_MODEL === 'a') partControls.style.display = 'block';
    specPanel.style.display = 'grid';
    setPrimaryLabel(`${hasB ? 'Previous' : singleModelRole} · ${LABEL_A}`, { copyValue: copyIdA });
    if (document.querySelector<HTMLElement>('#spec-panel .review-row.active')) {
      refreshActiveReviewMarkers();
    } else {
      selectFirstReviewRow();
    }
  }
  updateTopbarMetrics();
  syncOverlayPinTargetUI();
  updateSectionControlsUI();
  if (state.viewerReady) {
    syncSectionToScenes();
    renderReviewComments();
    publishViewerDebugState();
  }
}
