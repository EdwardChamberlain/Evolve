/** Renderer, camera, lights and one scene per view. */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

import { subscribe } from '../shared/store';
import { onThemeChange, token } from '../shared/theme';
import { byId } from './dom';
import { colourEdges } from './edges';
import { state } from './state';

export const canvas = byId<HTMLCanvasElement>('canvas');
// preserveDrawingBuffer keeps the canvas readable for GIF export between
// renders (without it, toDataURL / drawImage returns a blank frame).
export const renderer = new THREE.WebGLRenderer({ antialias: true, canvas, preserveDrawingBuffer: true, stencil: true });
renderer.setPixelRatio(window.devicePixelRatio);
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 0.95;
renderer.localClippingEnabled = true;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false;

// Shadows change only with the model or what is shown, never with the camera.
let shadowsStale = true;
subscribe(() => { shadowsStale = true; });

export const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 10000);
camera.position.set(50, 50, 50);
export const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.autoRotate = false;
controls.autoRotateSpeed = 1;

const pmrem = new THREE.PMREMGenerator(renderer);
const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
pmrem.dispose();

// Overlay tint materials match AgentCAD's colorblind-safe Okabe-Ito diff
// palette (render.py / solid_compare.py): blue = Previous, orange = Current.
export const tintA = new THREE.MeshStandardMaterial({ color: 0x0072b2, metalness: 0.15, roughness: 0.55, transparent: true, opacity: 0.45, depthWrite: false });
export const tintB = new THREE.MeshStandardMaterial({ color: 0xe69f00, metalness: 0.15, roughness: 0.55, transparent: true, opacity: 0.75, depthWrite: false });

const scenes: THREE.Scene[] = [];

function buildScene() {
  const scene = new THREE.Scene();
  scene.environment = envTex;
  scene.environmentIntensity = 0.5;
  const key = new THREE.DirectionalLight(0xffffff, 1.7);
  key.name = 'key';
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.radius = 5;
  scene.add(key, key.target);
  scenes.push(scene);
  return scene;
}

export const sceneA_single = buildScene();  // model A with embedded GLB materials
export const sceneB_single = buildScene();  // model B with embedded GLB materials (if B)
export const sceneA_split = buildScene();   // model A for side-by-side
export const sceneB_split = buildScene();   // model B for side-by-side
export const sceneOverlay = buildScene();   // both models with tinted materials
export const reviewMarkerGroup = new THREE.Group();
sceneA_single.add(reviewMarkerGroup);

/** Aims the light at the model and gives it a floor to cast a shadow on. */
export function groundScene(scene: THREE.Scene, box: THREE.Box3) {
  if (box.isEmpty()) return;
  const { center, radius } = box.getBoundingSphere(new THREE.Sphere());
  const key = scene.getObjectByName('key') as THREE.DirectionalLight;
  key.position.copy(center).add(new THREE.Vector3(0.75, 1.6, 0.35).setLength(radius * 4));
  key.target.position.copy(center);
  const frame = key.shadow.camera;
  frame.left = frame.bottom = -radius * 1.8;
  frame.right = frame.top = radius * 1.8;
  frame.near = radius * 0.5;
  frame.far = radius * 9;
  key.shadow.normalBias = radius * 0.004;
  frame.updateProjectionMatrix();
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(radius * 12, radius * 12).rotateX(-Math.PI / 2),
    new THREE.ShadowMaterial({ opacity: 0.2 }),
  );
  floor.position.set(center.x, box.min.y - radius * 0.002, center.z);
  floor.receiveShadow = true;
  scene.add(floor);
  shadowsStale = true;
}

function paintBackground() {
  const colour = new THREE.Color(token('viewport'));
  for (const scene of scenes) scene.background = colour;
  colourEdges();
}
onThemeChange(paintBackground);
paintBackground();

// Combined bounding box used to fit the camera globally
export const combinedBox = new THREE.Box3();

state.currentScene = sceneA_single;

function draw(scene: THREE.Scene) {
  renderer.shadowMap.needsUpdate = shadowsStale;
  renderer.render(scene, camera);
}

// Render one frame to the canvas. Shared between the rAF loop and the GIF
// export, so split-viewport rendering stays consistent.
export function renderFrame() {
  renderer.setScissorTest(state.splitMode);
  const w = renderer.domElement.clientWidth;
  const h = renderer.domElement.clientHeight;
  if (!w || !h) return;
  if (state.splitMode) {
    const halfW = Math.floor(w / 2);
    camera.aspect = halfW / h;
    camera.updateProjectionMatrix();
    renderer.setViewport(0, 0, halfW, h);
    renderer.setScissor(0, 0, halfW, h);
    draw(sceneA_split);
    renderer.setViewport(halfW, 0, w - halfW, h);
    renderer.setScissor(halfW, 0, w - halfW, h);
    draw(sceneB_split);
  } else {
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setViewport(0, 0, w, h);
    draw(state.currentScene);
  }
  shadowsStale = false;
}
