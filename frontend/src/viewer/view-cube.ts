/** Turns the view cube with the camera. */
import { camera } from './scene';
import * as THREE from 'three';

const turn = new THREE.Matrix4();

export function updateViewCube() {
  const cube = document.getElementById('view-cube-faces');
  if (!cube) return;
  camera.updateMatrixWorld();
  const m = turn.extractRotation(camera.matrixWorldInverse).elements;
  // The same rotation in CSS, where Y points down.
  const css = [m[0], -m[1], m[2], 0, -m[4], m[5], -m[6], 0, m[8], -m[9], m[10], 0, 0, 0, 0, 1];
  cube.style.transform = `matrix3d(${css.map(value => value.toFixed(5)).join(',')})`;
}
