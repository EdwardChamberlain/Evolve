/** Keeps the canvas and floating panels clear of each other. */
import { byId } from './dom';
import { hasReview } from './payload';
import { renderer } from './scene';
import { state } from './state';

export function updateTopbarMetrics() {
  const topbar = byId('viewer-topbar');
  if (!topbar) return;
  const rect = topbar.getBoundingClientRect();
  const height = Math.max(Math.ceil(rect.bottom), topbar.offsetHeight || 0, 40);
  document.body.style.setProperty('--topbar-height', `${height}px`);
  let hudTop = height + 10;
  if (document.body.classList.contains('split-open')) {
    const labelL = byId('label-left');
    if (labelL && labelL.style.display !== 'none') {
      hudTop = Math.max(hudTop, Math.ceil(labelL.getBoundingClientRect().bottom) + 10);
    }
  }
  document.body.style.setProperty('--hud-top', `${hudTop}px`);

  let controlsTop = height + 12;
  if (document.body.classList.contains('placing-comment')) {
    const hud = byId('comment-placement-hud');
    const hudRect = hud ? hud.getBoundingClientRect() : null;
    if (hudRect && hudRect.width > 0 && hudRect.height > 0) {
      for (const id of ['part-controls', 'overlay-controls']) {
        const panel = byId(id);
        if (!panel || panel.style.display === 'none') continue;
        const panelRect = panel.getBoundingClientRect();
        if (panelRect.width > 0 && panelRect.right + 10 > hudRect.left) {
          controlsTop = Math.max(controlsTop, Math.ceil(hudRect.bottom) + 10);
        }
      }
    }
  }
  document.body.style.setProperty('--controls-top', `${controlsTop}px`);
  const banners = byId('viewer-banners');
  const bannersHeight = banners ? Math.ceil(banners.getBoundingClientRect().height) : 0;
  const bottomReserved = bannersHeight > 0 ? Math.max(80, 80 + bannersHeight + 10) : 80;
  document.body.style.setProperty('--bottom-reserved', `${bottomReserved}px`);
}

export function resize() {
  // Must NOT pass updateStyle=false here — that leaves the canvas CSS at its
  // previous size and the canvas ends up 2x the viewport on high-DPR displays,
  // pushing the model off-screen.
  const specEl = byId('spec-panel');
  const specWidth = state.currentMode === "spec" && hasReview ? (specEl?.offsetWidth || 396) : 0;
  const panel = byId('comments-panel');
  const commentWidth = panel.classList.contains('open') ? panel.offsetWidth : 0;
  const width = Math.max(1, window.innerWidth - specWidth - commentWidth);
  panel.style.right = `${specWidth}px`;
  document.body.style.setProperty('--viewer-width', `${width}px`);
  renderer.setSize(width, window.innerHeight);
  updateTopbarMetrics();
}

export function setupLayout() {
  if (typeof ResizeObserver !== 'undefined') {
    const topbarEl = byId('viewer-topbar');
    if (topbarEl) new ResizeObserver(updateTopbarMetrics).observe(topbarEl);
    const hudEl = byId('comment-placement-hud');
    if (hudEl) new ResizeObserver(updateTopbarMetrics).observe(hudEl);
    const bannersEl = byId('viewer-banners');
    if (bannersEl) new ResizeObserver(updateTopbarMetrics).observe(bannersEl);
  }
  window.addEventListener('resize', resize);
}
