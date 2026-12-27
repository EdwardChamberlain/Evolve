/** Renderer, camera, lights and one scene per display mode. */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

import { byId } from './dom';
import { state } from './state';

export const canvas = byId<HTMLCanvasElement>('canvas');
// preserveDrawingBuffer keeps the canvas readable for GIF export between
// renders (without it, toDataURL / drawImage returns a blank frame).
export const renderer = new THREE.WebGLRenderer({ antialias: true, canvas, preserveDrawingBuffer: true, stencil: true });
renderer.setPixelRatio(window.devicePixelRatio);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
renderer.localClippingEnabled = true;

export const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 10000);
camera.position.set(50, 50, 50);
export const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.05;
controls.autoRotate = true;
controls.autoRotateSpeed = 0.5;

export const pmrem = new THREE.PMREMGenerator(renderer);
export const envTex = pmrem.fromScene(new RoomEnvironment()).texture;
pmrem.dispose();

// Materials
export const cadMat = new THREE.MeshStandardMaterial({ color: 0xc0c0c0, metalness: 0.45, roughness: 0.35 });
// Overlay tint materials match AgentCAD's colorblind-safe Okabe-Ito diff
// palette (render.py / solid_compare.py): blue = Previous, orange = Current.
export const tintA = new THREE.MeshStandardMaterial({ color: 0x0072b2, metalness: 0.15, roughness: 0.55, transparent: true, opacity: 0.45, depthWrite: false });
export const tintB = new THREE.MeshStandardMaterial({ color: 0xe69f00, metalness: 0.15, roughness: 0.55, transparent: true, opacity: 0.75, depthWrite: false });

export function buildScene() {
  const s = new THREE.Scene();
  s.background = new THREE.Color(0xefefef);
  s.environment = envTex;
  s.add(new THREE.HemisphereLight(0xffffff, 0xb0b0b0, 0.4));
  const k = new THREE.DirectionalLight(0xffffff, 1.0); k.position.set(50, 100, 50); s.add(k);
  const f = new THREE.DirectionalLight(0xffffff, 0.3); f.position.set(-30, 40, -50); s.add(f);
  const r = new THREE.DirectionalLight(0xffffff, 0.4); r.position.set(0, 60, -80); s.add(r);
  return s;
}

// Precreate scenes for modes that might be used
export const sceneA_single = buildScene();  // model A with embedded GLB materials
export const sceneB_single = buildScene();  // model B with embedded GLB materials (if B)
export const sceneA_split = buildScene();   // model A for side-by-side
export const sceneB_split = buildScene();   // model B for side-by-side
export const sceneOverlay = buildScene();   // both models with tinted materials
export const reviewMarkerGroup = new THREE.Group();
sceneA_single.add(reviewMarkerGroup);


// Combined bounding box used to fit the camera globally
export const combinedBox = new THREE.Box3();

state.currentScene = sceneA_single;

// Render one frame to the canvas. Shared between the rAF loop and the GIF
// export, so split-viewport rendering stays consistent.
export function renderFrame() {
  renderer.setScissorTest(state.splitMode);
  const w = renderer.domElement.clientWidth;
  const h = renderer.domElement.clientHeight;
  if (state.splitMode) {
    const halfW = Math.floor(w / 2);
    camera.aspect = halfW / h;
    camera.updateProjectionMatrix();
    renderer.setViewport(0, 0, halfW, h);
    renderer.setScissor(0, 0, halfW, h);
    renderer.render(sceneA_split, camera);
    renderer.setViewport(halfW, 0, w - halfW, h);
    renderer.setScissor(halfW, 0, w - halfW, h);
    renderer.render(sceneB_split, camera);
  } else {
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setViewport(0, 0, w, h);
    renderer.render(state.currentScene, camera);
  }
}
