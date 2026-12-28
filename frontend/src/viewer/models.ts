/** Loads the model files into every scene that shows them. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

import { fitCamera } from './camera';
import { applyViewerConfig } from './config';
import { publishViewerDebugState } from './debug';
import { addEdges } from './edges';
import { reportActivity, tellProject } from './host';
import { setMode } from './modes';
import { applyPartState, focusPart, indexCommentPartMeshes, registerPartMeshes } from './parts';
import { DEFAULT_MODE, MODEL_A_URL, MODEL_B_URL, PARTS_MODEL, VIEWER_CONFIG, hasB } from './payload';
import type { ModelRole } from './payload';
import {
  combinedBox,
  groundScene,
  sceneA_single,
  sceneA_split,
  sceneB_single,
  sceneB_split,
  sceneOverlay,
  tintA,
  tintB,
} from './scene';
import { syncSectionToScenes } from './section';
import { partState, state } from './state';
import { cadBoundsFromBox, isMesh } from './three-types';

/**
 * Another copy for another scene. It shares the shape, but has its own
 * materials: each scene cuts and fades its model separately.
 */
function copyOf(source: THREE.Object3D, tint?: THREE.Material) {
  const model = source.clone(true);
  model.traverse(object => {
    if (!isMesh(object)) return;
    object.material = tint ?? (Array.isArray(object.material)
      ? object.material.map(material => material.clone())
      : object.material.clone());
    object.userData.tinted = Boolean(tint);
    object.castShadow = !tint;
    object.receiveShadow = !tint;
  });
  addEdges(model);
  indexCommentPartMeshes(model);
  return model;
}

function showParts(role: ModelRole, model: THREE.Object3D) {
  indexCommentPartMeshes(model, role);
  if (PARTS_MODEL === role) registerPartMeshes(model);
}

async function placeModels() {
  // Models stay where their CAD coordinates put them, so a part that did not
  // change does not move between revisions, in an overlay or after a rebuild.
  const loader = new GLTFLoader();
  const [a, b] = await Promise.all(
    [MODEL_A_URL, MODEL_B_URL].map(url => url ? loader.loadAsync(url).then(file => file.scene) : null),
  );
  const boxes = [a, b].map(model => model ? new THREE.Box3().setFromObject(model) : new THREE.Box3());
  for (const [index, model] of [a, b].entries()) {
    if (!model || boxes[index].isEmpty()) continue;
    model.userData.cadBounds = cadBoundsFromBox(boxes[index]);
    combinedBox.union(boxes[index]);
  }
  if (a) {
    state.reviewModelA = copyOf(a);
    sceneA_single.add(state.reviewModelA);
    groundScene(sceneA_single, boxes[0]);
    showParts('a', state.reviewModelA);
  }
  if (a && b) {
    state.reviewModelB = copyOf(b);
    sceneB_single.add(state.reviewModelB);
    groundScene(sceneB_single, boxes[1]);
    showParts('b', state.reviewModelB);
    state.reviewSplitModelA = copyOf(a);
    sceneA_split.add(state.reviewSplitModelA);
    groundScene(sceneA_split, boxes[0]);
    state.reviewSplitModelB = copyOf(b);
    sceneB_split.add(state.reviewSplitModelB);
    groundScene(sceneB_split, boxes[1]);
    state.overlayModelA = copyOf(a, tintA);
    state.overlayModelB = copyOf(b, tintB);
    sceneOverlay.add(state.overlayModelA, state.overlayModelB);
    groundScene(sceneOverlay, combinedBox);
  }
}

export async function loadModels() {
  try {
    await placeModels();
  } catch {
    tellProject('agentcad:load-error');
    state.loadFailed = true;
    publishViewerDebugState();
    return;
  }
  fitCamera();
  setMode(DEFAULT_MODE);
  applyPartState();
  if (partState.focus) focusPart(partState.focus);
  if (hasB && DEFAULT_MODE === 'side-by-side') state.tool = 'compare';
  if (VIEWER_CONFIG) applyViewerConfig(VIEWER_CONFIG);
  state.viewerReady = true;
  syncSectionToScenes();
  publishViewerDebugState();
  tellProject('agentcad:ready');
  reportActivity();
}
