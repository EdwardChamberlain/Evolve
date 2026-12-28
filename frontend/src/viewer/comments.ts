/** Wires up review comments, or explains why they are read-only. */
import type { Scope } from './comment-types';
import {
  loadReviewComments,
  reviewBusy,
  reviewEnabled,
  savePendingComment,
  submitReviewDrafts,
} from './comment-api';
import {
  beginCommentPlacement,
  cancelCommentPlacement,
  onSurfaceCommentClick,
  onSurfaceCommentLeave,
  onSurfaceCommentMove,
  setCommentPanel,
  setPendingCommentPart,
  setPendingCommentScope,
} from './comment-composer';
import { button, byId, isTyping } from './dom';
import { setMode } from './modes';
import { VIEWER_CONTEXT, hasB } from './payload';
import { canvas } from './scene';
import { modeIs, state } from './state';

export function setupOfflineSnapshotBanner() {
  const banner = byId('offline-snapshot-banner');
  if (!banner || location.protocol !== 'file:') return;
  const text = byId('offline-snapshot-text');
  const link = byId<HTMLAnchorElement>('offline-live-link');
  const liveUrl = typeof VIEWER_CONTEXT.live_url === 'string' && /^http:\/\/127\.0\.0\.1:\d+\/projects\/[a-f0-9]{64}\//.test(VIEWER_CONTEXT.live_url)
    ? VIEWER_CONTEXT.live_url
    : '';
  if (liveUrl) {
    link.href = liveUrl;
    link.style.display = 'inline-block';
    text.textContent = 'Read-only file preview. Open the live viewer to leave persistent comments (if stopped, run `agentcad viewer open`).';
  } else {
    link.style.display = 'none';
    text.textContent = 'Read-only file preview. Run `agentcad viewer open` (or `agentcad view`) in your project to open the live comments-capable viewer.';
  }
  banner.classList.add('visible');
}

export function setupReviewComments() {
  const toggle = button('comment-toggle-btn');
  setupOfflineSnapshotBanner();
  if (!reviewEnabled) {
    toggle.disabled = true;
    toggle.title = location.protocol === 'file:'
      ? 'Offline snapshot (read-only). Open the live viewer to add persistent comments.'
      : 'Comments are unavailable on this URL route. Reopen this model from the live project viewer.';
    return;
  }
  toggle.addEventListener('click', () => {
    if (modeIs('agent-view', 'parts')) setMode(hasB ? 'single-b' : 'single-a');
    setCommentPanel(!byId('comments-panel').classList.contains('open'));
  });
  byId('close-comments-btn').addEventListener('click', () => setCommentPanel(false));
  byId('new-comment-btn').addEventListener('click', beginCommentPlacement);
  byId('cancel-comment-btn').addEventListener('click', cancelCommentPlacement);
  byId('save-comment-btn').addEventListener('click', () => savePendingComment());
  byId('send-comment-btn').addEventListener('click', () => savePendingComment({ send: true }));
  byId<HTMLSelectElement>('comment-part-select').addEventListener('change', event => {
    setPendingCommentPart((event.target as HTMLInputElement).value);
  });
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-comment-scope]')) {
    button.addEventListener('click', () => setPendingCommentScope(button.dataset.commentScope as Scope));
  }
  byId('submit-review-btn').addEventListener('click', submitReviewDrafts);
  canvas.addEventListener('click', onSurfaceCommentClick);
  canvas.addEventListener('pointermove', onSurfaceCommentMove);
  canvas.addEventListener('pointerleave', onSurfaceCommentLeave);
  window.addEventListener('keydown', event => {
    if (event.key.toLowerCase() === 'c' && !isTyping()) {
      beginCommentPlacement();
    }
  });
  loadReviewComments();
  window.setInterval(() => {
    if (state.hostConnectionState !== 'live') return;
    if (reviewBusy()) return;
    if (isTyping()) return;
    loadReviewComments({ onlyIfChanged: true });
  }, 3_000);
}
