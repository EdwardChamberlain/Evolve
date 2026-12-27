/** Redraws the model and keeps comment pins attached to it. */
import { updateCommentPins } from './comment-list';
import { controls, renderFrame } from './scene';
import { state } from './state';

export function animate() {
  requestAnimationFrame(animate);
  controls.update();
  if (state.currentMode === 'agent-view' || state.currentMode === 'parts') return;
  renderFrame();
  updateCommentPins();
}
