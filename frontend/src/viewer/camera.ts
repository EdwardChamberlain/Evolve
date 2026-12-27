/** Framing, presets, rotation and panning. */
import * as THREE from 'three';

import type { Vec3 } from './comment-types';
import { cadToYUp } from './comment-model';
import { byId } from './dom';
import { camera, canvas, combinedBox, controls, renderer } from './scene';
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
  const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
  const limitingHalfFov = Math.min(halfFov, Math.atan(Math.tan(halfFov) * aspect));
  const distance = radius / Math.sin(limitingHalfFov) * 1.12;
  controls.target.copy(center);
  camera.position.copy(center).addScaledVector(direction, distance);
  camera.near = radius * 0.001;
  camera.far = Math.max(radius * 100, distance + radius * 2);
  camera.updateProjectionMatrix();
  controls.update();
  controls.enableDamping = damping;
  controls.autoRotate = autoRotate;
}

export function fitVisibleModels() {
  const models = state.splitMode ? [state.reviewSplitModelA, state.reviewSplitModelB]
    : state.currentMode === 'overlay' ? [state.overlayModelA, state.overlayModelB]
    : [state.currentMode === 'single-b' ? state.reviewModelB : state.reviewModelA];
  const box = new THREE.Box3();
  for (const model of models) {
    model?.traverseVisible(mesh => {
      if (isMesh(mesh)) box.expandByObject(mesh);
    });
  }
  pauseAutoRotate();
  fitCamera(box, true);
}

// Pause/play
export const pauseBtn = byId('pause-btn');
export function setAutoRotate(enabled: boolean) {
  controls.autoRotate = enabled;
  if (!enabled && controls.enableDamping) {
    // Flush OrbitControls' residual spherical delta. Otherwise damping keeps
    // moving the shared camera for a few frames after pause, which makes an
    // immediate A/B toggle look like it changed orientation.
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = true;
  }
  pauseBtn.innerHTML = controls.autoRotate ? '&#9646;&#9646;' : '&#9654;';
}
export function pauseAutoRotate() {
  setAutoRotate(false);
}

export function setPanMode(enabled: boolean) {
  controls.mouseButtons.LEFT = enabled ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
  controls.touches.ONE = enabled ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
  canvas.classList.toggle('pan-mode', enabled);
  byId('pan-btn').setAttribute('aria-pressed', String(enabled));
  byId('info').textContent = enabled
    ? 'drag to pan · Shift + drag to orbit · scroll to zoom'
    : 'drag to orbit · Shift + drag to pan · scroll to zoom';
}

export function setupCameraControls() {
  pauseBtn.addEventListener('click', () => {
    setAutoRotate(!controls.autoRotate);
  });
  controls.addEventListener('start', pauseAutoRotate);
  byId('pan-btn').addEventListener('click', () => {
    setPanMode(controls.mouseButtons.LEFT !== THREE.MOUSE.PAN);
  });
  byId('fit-view-btn').addEventListener('click', fitVisibleModels);
}
