/** Wires review comments to the model. */
import { loadReviewComments, reviewBusy, reviewEnabled } from './comment-api';
import { onSurfaceCommentClick, onSurfaceCommentLeave, onSurfaceCommentMove } from './comment-composer';
import { isTyping } from './dom';
import { onMeasureClick } from './measure';
import { VIEWER_CONTEXT } from './payload';
import { canvas } from './scene';
import { state } from './state';

/** Where a snapshot's project can be opened live, if it says so. */
export function liveUrl() {
  const url = VIEWER_CONTEXT.live_url;
  return typeof url === 'string' && /^http:\/\/127\.0\.0\.1:\d+\/projects\/[a-f0-9]{64}\//.test(url) ? url : '';
}

export const isOfflineFile = location.protocol === 'file:';

/** A drag that turns the model must not count as a click on it. */
const CLICK_SLOP_PX = 5;

export function setupReviewComments() {
  let pressed: PointerEvent | null = null;
  canvas.addEventListener('pointerdown', event => { pressed = event; });
  canvas.addEventListener('click', event => {
    const moved = pressed ? Math.hypot(event.clientX - pressed.clientX, event.clientY - pressed.clientY) : 0;
    if (moved > CLICK_SLOP_PX) return;
    onMeasureClick(event);
    onSurfaceCommentClick(event);
  });
  if (!reviewEnabled) return;
  canvas.addEventListener('pointermove', onSurfaceCommentMove);
  canvas.addEventListener('pointerleave', onSurfaceCommentLeave);
  loadReviewComments();
  window.setInterval(() => {
    if (state.hostConnectionState !== 'live' || reviewBusy() || isTyping()) return;
    loadReviewComments({ onlyIfChanged: true });
  }, 3_000);
}
