/** Framing, presets, rotation and panning. */
import * as THREE from 'three';

import type { Vec3 } from './comment-types';
import { cadToYUp } from './comment-model';
import { publishViewerDebugState } from './debug';
import { camera, combinedBox, controls, renderer } from './scene';
import { state } from './state';
import { isMesh } from './three-types';

export const CAMERA_PRESETS = {
  iso: [1.2, 0.8, 1.2],
  lower_iso: [1.2, -0.8, 1.2],
  top: [0, 1, 0.001],
  bottom: [0, -1, 0.001],
  front: [0, 0, 1],
  back: [0, 0, -1],
  right: [1, 0, 0],
  left: [-1, 0, 0],
};

export function visibleModelBox() {
  const models = state.splitMode ? [state.reviewSplitModelA, state.reviewSplitModelB]
    : state.currentMode === 'overlay' ? [state.overlayModelA, state.overlayModelB]
    : [state.currentMode === 'single-b' ? state.reviewModelB : state.reviewModelA];
  const box = new THREE.Box3();
  for (const model of models) {
    model?.traverseVisible(mesh => {
      if (isMesh(mesh)) box.expandByObject(mesh);
    });
  }
  return box.isEmpty() ? combinedBox : box;
}

export function activeSceneModelForCamera() {
  if (state.currentMode === 'single-b') return state.reviewModelB || state.reviewModelA;
  if (state.currentMode === 'overlay') return state.overlayModelB || state.overlayModelA || state.reviewModelA;
  if (state.currentMode === 'side-by-side') return state.reviewSplitModelB || state.reviewSplitModelA || state.reviewModelA;
  return state.reviewModelA || state.reviewModelB;
}

export function cadCameraPointToWorld(point: Vec3) {
  const local = cadToYUp(point);
  const model = activeSceneModelForCamera();
  if (model) {
    model.updateWorldMatrix(true, false);
    return model.localToWorld(local);
  }
  return local;
}

export function fitCamera(box = combinedBox, preserveDirection = false, directionOverride: THREE.Vector3 | null = null) {
  if (box.isEmpty()) return;
  // Clear any pending pan/rotation before positioning the camera, so damping
  // cannot pull the model off center again after Fit view.
  const damping = controls.enableDamping;
  const autoRotate = controls.autoRotate;
  controls.enableDamping = false;
  controls.autoRotate = false;
  controls.update();
  const direction = directionOverride ? directionOverride.clone().normalize()
    : preserveDirection ? camera.position.clone().sub(controls.target).normalize()
    : new THREE.Vector3(1.2, 0.8, 1.2).normalize();
  const center = box.getCenter(new THREE.Vector3());
  const radius = Math.max(box.getBoundingSphere(new THREE.Sphere()).radius, 0.01);
  // Parts and Agent views hide the canvas, making its client size zero even
  // when model loading is still in progress. The renderer retains its size.
  const viewport = renderer.getSize(new THREE.Vector2());
  const aspect = viewport.x / viewport.y / (state.splitMode ? 2 : 1);
  // Bring every corner of the box just inside the view from this direction.
  const slopeY = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / 1.2;
  const slopeX = slopeY * aspect;
  const side = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), direction);
  if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
  side.normalize();
  const up = new THREE.Vector3().crossVectors(direction, side);
  let distance = radius * 1.05;
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
    const corner = new THREE.Vector3(x, y, z).sub(center);
    distance = Math.max(distance, corner.dot(direction)
      + Math.max(Math.abs(corner.dot(side)) / slopeX, Math.abs(corner.dot(up)) / slopeY));
  }
  controls.target.copy(center);
  camera.position.copy(center).addScaledVector(direction, distance);
  camera.near = radius * 0.001;
  camera.far = Math.max(radius * 100, distance + radius * 2);
  camera.updateProjectionMatrix();
  controls.update();
  controls.enableDamping = damping;
  controls.autoRotate = autoRotate;
}

/** How far the camera must stay for the model to fit from every direction. */
export function distanceForTurning() {
  const slope = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.min(1, camera.aspect);
  return visibleModelBox().getBoundingSphere(new THREE.Sphere()).radius / Math.sin(Math.atan(slope)) * 1.05;
}

export function fitVisibleModels() {
  setAutoRotate(false);
  fitCamera(visibleModelBox(), true);
}

/** Looks straight at one side of the model, or back at the corner view. */
export function lookFrom(preset: keyof typeof CAMERA_PRESETS) {
  setAutoRotate(false);
  state.cameraAimed = true;
  fitCamera(visibleModelBox(), false, new THREE.Vector3(...CAMERA_PRESETS[preset]));
}

export function setAutoRotate(enabled: boolean) {
  const changed = controls.autoRotate !== enabled;
  controls.autoRotate = enabled;
  state.rotating = enabled;
  if (enabled) state.cameraAimed = true;
  if (!enabled && controls.enableDamping) {
    // Flush OrbitControls' residual spherical delta. Otherwise damping keeps
    // moving the shared camera for a few frames after pause, which makes an
    // immediate A/B toggle look like it changed orientation.
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = true;
  }
  if (changed) publishViewerDebugState();
}

export function setPanMode(enabled: boolean) {
  controls.mouseButtons.LEFT = enabled ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
  controls.touches.ONE = enabled ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
  state.panning = enabled;
  publishViewerDebugState();
}

export function setupCameraControls() {
  controls.addEventListener('start', () => {
    state.cameraAimed = true;
    setAutoRotate(false);
  });
}
