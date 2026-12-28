/** Keeps the drawing the same size as the space left for it. */
import { fitCamera } from './camera';
import { byId } from './dom';
import { renderFrame, renderer } from './scene';
import { state } from './state';

export function resize() {
  const viewport = byId('viewport');
  const width = Math.max(1, viewport.clientWidth);
  const height = Math.max(1, viewport.clientHeight);
  renderer.setSize(width, height);
  if (!state.viewerReady) return;
  if (!state.cameraAimed) fitCamera();
  renderFrame();
}

export function setupLayout() {
  new ResizeObserver(resize).observe(byId('viewport'));
  resize();
}
