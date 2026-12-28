/** Redraws the model and keeps pins, measurements and the view cube with it. */
import { updateCommentPins } from './comment-pins';
import { updateMeasureLine } from './measure';
import { controls, renderFrame } from './scene';
import { updateViewCube } from './view-cube';

export function animate() {
  requestAnimationFrame(animate);
  controls.update();
  renderFrame();
  updateCommentPins();
  updateMeasureLine();
  updateViewCube();
}
