/** Loads the model files into every scene that shows them. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

import { fitCamera } from './camera';
import { refreshActiveReviewMarkers } from './check-markers';
import { renderReviewComments } from './comment-list';
import { applyViewerConfig } from './config';
import { publishViewerDebugState } from './debug';
import { tellProject } from './host';
import { applyPartState, focusPart, indexCommentPartMeshes, registerPartMeshes } from './parts';
import {
  MODEL_A_URL,
  MODEL_B_URL,
  PARTS_MODEL,
  VIEWER_CONFIG,
  hasB,
  liveProject,
} from './payload';
import {
  combinedBox,
  sceneA_single,
  sceneA_split,
  sceneB_single,
  sceneB_split,
  sceneOverlay,
  tintA,
  tintB,
} from './scene';
import { syncSectionToScenes, updateSectionControlsUI } from './section';
import { partState, state } from './state';
import { cadBoundsFromBox, isMesh } from './three-types';

interface AttachOptions {
  material?: THREE.Material;
  onMesh?: (model: THREE.Object3D) => void;
  alignToCenter?: boolean;
}

export const loader = new GLTFLoader();

export function attach(scene: THREE.Scene, url: string, { material, onMesh, alignToCenter = false }: AttachOptions) {
  return new Promise((resolve, reject) => {
    if (!url) { resolve(null); return; }
    loader.load(url, gltf => {
      const model = gltf.scene;
      const localBox = new THREE.Box3().setFromObject(model);
      if (!localBox.isEmpty()) {
        model.userData.cadBounds = cadBoundsFromBox(localBox);
      }
      if (material) {
        model.traverse(c => { if (isMesh(c)) c.material = material; });
      }
      if (alignToCenter) {
        const sourceBox = new THREE.Box3().setFromObject(model);
        const sourceCenter = sourceBox.getCenter(new THREE.Vector3());
        model.position.sub(sourceCenter);
        model.updateMatrixWorld(true);
      }
      scene.add(model);

      const box = new THREE.Box3().setFromObject(model);
      combinedBox.union(box);

      // Per-scene grid + axes
      const size = box.getSize(new THREE.Vector3());
      const maxDim = Math.max(size.x, size.y, size.z);
      const grid = new THREE.GridHelper(maxDim * 5, 80, 0xc8c8c8, 0xd8d8d8);
      grid.material.opacity = 0.5; grid.material.transparent = true;
      grid.position.y = box.min.y;
      scene.add(grid);
      const axes = new THREE.AxesHelper(maxDim * 0.8);
      axes.position.set(box.min.x - maxDim * 0.3, box.min.y + 0.02, box.min.z - maxDim * 0.3);
      scene.add(axes);

      // All scene copies get an index once, so pin updates never need to
      // traverse the assembly or match mesh names on each animation frame.
      indexCommentPartMeshes(model);
      if (onMesh) onMesh(model);
      resolve(model);
    }, undefined, reject);
  });
}


export function loadModels() {
  // Load all scenes in parallel, then fit camera
  Promise.all([
    attach(sceneA_single, MODEL_A_URL, {
      // Use one frame of reference throughout a live session, including v1.
      // Otherwise the first A/B update centers geometry underneath an unchanged
      // camera and visibly moves the model. Standalone snapshots keep their pose.
      alignToCenter: hasB || liveProject,
      onMesh: m => {
        state.reviewModelA = m;
        indexCommentPartMeshes(m, 'a');
        if (PARTS_MODEL === 'a') {
          registerPartMeshes(m);
          applyPartState();
        }
      },
    }),
    hasB ? attach(sceneB_single, MODEL_B_URL, {
      alignToCenter: true,
      onMesh: m => {
        state.reviewModelB = m;
        indexCommentPartMeshes(m, 'b');
        if (PARTS_MODEL === 'b') { registerPartMeshes(m); applyPartState(); }
      },
    }) : null,
    hasB ? attach(sceneA_split, MODEL_A_URL, {
      alignToCenter: true,
      onMesh: m => state.reviewSplitModelA = m,
    }) : null,
    hasB ? attach(sceneB_split, MODEL_B_URL, {
      alignToCenter: true,
      onMesh: m => state.reviewSplitModelB = m,
    }) : null,
    hasB ? attach(sceneOverlay, MODEL_A_URL, {
      material: tintA,
      alignToCenter: true,
      onMesh: m => state.overlayModelA = m,
    }) : null,
    hasB ? attach(sceneOverlay, MODEL_B_URL, {
      material: tintB,
      alignToCenter: true,
      onMesh: m => state.overlayModelB = m,
    }) : null,
  ].filter(Boolean)).then(() => {
    fitCamera();
    applyPartState();
    refreshActiveReviewMarkers();
    if (partState.focus) focusPart(partState.focus);
    if (VIEWER_CONFIG) applyViewerConfig(VIEWER_CONFIG);
    else updateSectionControlsUI();
    state.viewerReady = true;
    syncSectionToScenes();
    renderReviewComments();
    publishViewerDebugState();
    tellProject('agentcad:ready');
  }).catch(() => {
    tellProject('agentcad:load-error');
  });
}
