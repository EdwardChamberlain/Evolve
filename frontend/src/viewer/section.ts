/** Interactive cutaway with a filled cut face. */
import * as THREE from 'three';

import type { Axis } from './state';
import type { CadBounds } from './three-types';
import { activeSceneModelForCamera, setAutoRotate } from './camera';
import { cadToYUp, objectIsVisible } from './comment-model';
import { publishViewerDebugState } from './debug';
import { byId, byInput } from './dom';
import { updateTopbarMetrics } from './layout';
import { meshIsGhosted, meshMaterials } from './parts';
import { hasB } from './payload';
import {
  combinedBox,
  sceneA_single,
  sceneA_split,
  sceneB_single,
  sceneB_split,
  sceneOverlay,
} from './scene';
import { modeIs, sectionState, state } from './state';
import { isMesh } from './three-types';

interface SectionScene {
  scene: THREE.Scene;
  getModels: () => THREE.Object3D[];
  stencilCap: boolean;
  plane: THREE.Plane;
  extraPlanes: WeakMap<THREE.Object3D, THREE.Plane>;
  stencilGroup: THREE.Group | null;
  capMesh: THREE.Mesh | null;
  stencilPairs: { sourceMesh: THREE.Mesh; backMesh: THREE.Mesh; frontMesh: THREE.Mesh }[];
  built: boolean;
}

export interface SectionRequest {
  enabled?: boolean;
  axis?: string;
  offset_mm?: number;
  flip?: boolean;
}

export const SECTION_COPLANAR_EPS = 1e-3;
export const SECTION_CAP_LOCAL_NORMAL = new THREE.Vector3(0, 0, 1);
export const sectionCapMaterial = new THREE.MeshStandardMaterial({
  color: 0xd97706,
  metalness: 0.08,
  roughness: 0.65,
  side: THREE.FrontSide,
  polygonOffset: true,
  polygonOffsetFactor: -1,
  polygonOffsetUnits: -1,
  stencilWrite: true,
  stencilRef: 0,
  stencilFunc: THREE.NotEqualStencilFunc,
  stencilFail: THREE.ReplaceStencilOp,
  stencilZFail: THREE.ReplaceStencilOp,
  stencilZPass: THREE.ReplaceStencilOp,
});

export function createSectionSceneEntry(scene: THREE.Scene, getModels: () => THREE.Object3D[], { stencilCap = true } = {}) {
  const plane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);
  const entry: SectionScene = {
    scene,
    getModels,
    stencilCap,
    plane,
    extraPlanes: new WeakMap(),
    stencilGroup: null,
    capMesh: null,
    stencilPairs: [],
    built: false,
  };
  if (stencilCap) {
    entry.stencilGroup = new THREE.Group();
    entry.stencilGroup.visible = false;
    entry.stencilGroup.userData.isSectionHelper = true;
    scene.add(entry.stencilGroup);
    entry.capMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), sectionCapMaterial);
    entry.capMesh.renderOrder = 2;
    entry.capMesh.visible = false;
    entry.capMesh.frustumCulled = false;
    entry.capMesh.userData.isSectionHelper = true;
    scene.add(entry.capMesh);
  }
  return entry;
}

export const sectionScenes = [
  createSectionSceneEntry(sceneA_single, () => state.reviewModelA ? [state.reviewModelA] : [], { stencilCap: true }),
  createSectionSceneEntry(sceneB_single, () => state.reviewModelB ? [state.reviewModelB] : [], { stencilCap: true }),
  createSectionSceneEntry(sceneA_split, () => state.reviewSplitModelA ? [state.reviewSplitModelA] : [], { stencilCap: true }),
  createSectionSceneEntry(sceneB_split, () => state.reviewSplitModelB ? [state.reviewSplitModelB] : [], { stencilCap: true }),
  createSectionSceneEntry(sceneOverlay, () => [state.overlayModelA, state.overlayModelB].filter(model => model !== null), { stencilCap: false }),
];

export function unionCadBounds(a: CadBounds | undefined, b: CadBounds | undefined) {
  if (!a) return b;
  if (!b) return a;
  return {
    x: [Math.min(a.x[0], b.x[0]), Math.max(a.x[1], b.x[1])],
    y: [Math.min(a.y[0], b.y[0]), Math.max(a.y[1], b.y[1])],
    z: [Math.min(a.z[0], b.z[0]), Math.max(a.z[1], b.z[1])],
  };
}

export function activeCadBounds() {
  let bounds = null;
  if (hasB && (state.currentMode === 'overlay' || state.currentMode === 'side-by-side')) {
    bounds = unionCadBounds(
      state.reviewModelA?.userData?.cadBounds || state.reviewSplitModelA?.userData?.cadBounds || state.overlayModelA?.userData?.cadBounds,
      state.reviewModelB?.userData?.cadBounds || state.reviewSplitModelB?.userData?.cadBounds || state.overlayModelB?.userData?.cadBounds,
    );
  } else {
    const model = activeSceneModelForCamera();
    bounds = model?.userData?.cadBounds
      || state.reviewModelB?.userData?.cadBounds
      || state.reviewModelA?.userData?.cadBounds;
  }
  if (bounds) {
    return {
      x: [Number(bounds.x[0].toFixed(4)), Number(bounds.x[1].toFixed(4))],
      y: [Number(bounds.y[0].toFixed(4)), Number(bounds.y[1].toFixed(4))],
      z: [Number(bounds.z[0].toFixed(4)), Number(bounds.z[1].toFixed(4))],
    };
  }
  if (!combinedBox.isEmpty()) {
    return {
      x: [Number(combinedBox.min.x.toFixed(4)), Number(combinedBox.max.x.toFixed(4))],
      y: [Number((-combinedBox.max.z).toFixed(4)), Number((-combinedBox.min.z).toFixed(4))],
      z: [Number(combinedBox.min.y.toFixed(4)), Number(combinedBox.max.y.toFixed(4))],
    };
  }
  return { x: [-50, 50], y: [-50, 50], z: [-50, 50] };
}

export function sectionWorldPlaneForModel(model: THREE.Object3D | null, axis: Axis, offsetMm: number, flip: boolean, targetPlane = new THREE.Plane()) {
  const cadPoint = axis === 'x' ? [offsetMm, 0, 0] : (axis === 'y' ? [0, offsetMm, 0] : [0, 0, offsetMm]);
  const sign = flip ? 1 : -1;
  const cadNormal = axis === 'x' ? [sign, 0, 0] : (axis === 'y' ? [0, sign, 0] : [0, 0, sign]);
  const worldNormal = cadToYUp(cadNormal).normalize();
  const localPt = cadToYUp(cadPoint);
  let worldPoint = localPt;
  if (model) {
    model.updateWorldMatrix(true, false);
    worldPoint = model.localToWorld(localPt);
  }
  // Nudge the clipping plane by 1 µm into the clipped half-space so planar
  // CAD faces resting exactly on integer section coordinates (e.g. z = 0) do
  // not straddle the clipping plane and z-fight with the stencil cap.
  worldPoint = worldPoint.clone().addScaledVector(worldNormal, -SECTION_COPLANAR_EPS);
  targetPlane.setFromNormalAndCoplanarPoint(worldNormal, worldPoint);
  return { plane: targetPlane, worldPoint, worldNormal };
}

export function activeSectionPlaneForModel(model: THREE.Object3D | null) {
  if (!sectionState.enabled || !model) return null;
  return sectionWorldPlaneForModel(model, sectionState.axis, sectionState.offset_mm, sectionState.flip).plane;
}

export function ensureSectionStencilHelpers(entry: SectionScene) {
  if (!entry.stencilCap || entry.built) return;
  const models = entry.getModels();
  if (!models.length) return;
  const backMat = new THREE.MeshBasicMaterial({
    depthWrite: false,
    depthTest: false,
    colorWrite: false,
    stencilWrite: true,
    stencilFunc: THREE.AlwaysStencilFunc,
    side: THREE.BackSide,
    stencilFail: THREE.IncrementWrapStencilOp,
    stencilZFail: THREE.IncrementWrapStencilOp,
    stencilZPass: THREE.IncrementWrapStencilOp,
    clippingPlanes: [entry.plane],
  });
  const frontMat = new THREE.MeshBasicMaterial({
    depthWrite: false,
    depthTest: false,
    colorWrite: false,
    stencilWrite: true,
    stencilFunc: THREE.AlwaysStencilFunc,
    side: THREE.FrontSide,
    stencilFail: THREE.DecrementWrapStencilOp,
    stencilZFail: THREE.DecrementWrapStencilOp,
    stencilZPass: THREE.DecrementWrapStencilOp,
    clippingPlanes: [entry.plane],
  });
  for (const model of models) {
    model.updateWorldMatrix(true, true);
    model.traverse(child => {
      if (!isMesh(child) || !child.geometry || child.userData.isSectionHelper) return;
      const backMesh = new THREE.Mesh(child.geometry, backMat);
      backMesh.matrixAutoUpdate = false;
      backMesh.matrix.copy(child.matrixWorld);
      backMesh.renderOrder = 1;
      backMesh.frustumCulled = false;
      backMesh.userData.isSectionHelper = true;
      const frontMesh = new THREE.Mesh(child.geometry, frontMat);
      frontMesh.matrixAutoUpdate = false;
      frontMesh.matrix.copy(child.matrixWorld);
      frontMesh.renderOrder = 1;
      frontMesh.frustumCulled = false;
      frontMesh.userData.isSectionHelper = true;
      entry.stencilGroup!.add(backMesh, frontMesh);
      entry.stencilPairs.push({ sourceMesh: child, backMesh, frontMesh });
    });
  }
  entry.built = true;
}

export function applyClippingToModel(model: THREE.Object3D, plane: THREE.Plane, enabled: boolean) {
  if (!model) return;
  model.traverse(child => {
    if (!isMesh(child) || child.userData.isSectionHelper) return;
    const mats = [
      ...meshMaterials(child),
      ...(child.userData.originalMaterial ? (Array.isArray(child.userData.originalMaterial) ? child.userData.originalMaterial : [child.userData.originalMaterial]) : []),
      ...(child.userData.ghostMaterial ? (Array.isArray(child.userData.ghostMaterial) ? child.userData.ghostMaterial : [child.userData.ghostMaterial]) : []),
    ];
    const seen = new Set();
    for (const mat of mats) {
      if (!mat || seen.has(mat)) continue;
      seen.add(mat);
      mat.clippingPlanes = enabled ? [plane] : [];
      mat.clipShadows = true;
    }
  });
}

export function syncSectionToScenes() {
  const size = combinedBox.isEmpty() ? new THREE.Vector3(100, 100, 100) : combinedBox.getSize(new THREE.Vector3());
  const capSize = Math.max(size.x, size.y, size.z, 20) * 4;
  for (const entry of sectionScenes) {
    const models = entry.getModels();
    if (!models.length) continue;
    if (sectionState.enabled) {
      ensureSectionStencilHelpers(entry);
    }
    if (entry.stencilCap) {
      const { worldPoint, worldNormal } = sectionWorldPlaneForModel(
        models[0],
        sectionState.axis,
        sectionState.offset_mm,
        sectionState.flip,
        entry.plane,
      );
      applyClippingToModel(models[0], entry.plane, sectionState.enabled);
      if (entry.stencilGroup) {
        entry.stencilGroup.visible = sectionState.enabled;
        for (const pair of entry.stencilPairs) {
          const vis = sectionState.enabled && objectIsVisible(pair.sourceMesh) && !meshIsGhosted(pair.sourceMesh);
          pair.backMesh.visible = vis;
          pair.frontMesh.visible = vis;
        }
      }
      if (entry.capMesh) {
        entry.capMesh.visible = sectionState.enabled;
        if (sectionState.enabled) {
          entry.capMesh.scale.set(capSize, capSize, 1);
          entry.capMesh.position.copy(worldPoint);
          entry.capMesh.quaternion.setFromUnitVectors(
            SECTION_CAP_LOCAL_NORMAL,
            worldNormal.clone().negate(),
          );
        }
      }
    } else {
      for (const model of models) {
        let modelPlane = entry.extraPlanes.get(model);
        if (!modelPlane) {
          modelPlane = new THREE.Plane();
          entry.extraPlanes.set(model, modelPlane);
        }
        sectionWorldPlaneForModel(model, sectionState.axis, sectionState.offset_mm, sectionState.flip, modelPlane);
        applyClippingToModel(model, modelPlane, sectionState.enabled);
      }
    }
  }
}

export function updateSectionControlsUI() {
  const btn = byId('section-btn');
  const panel = byId('section-controls');
  const slider = byInput('section-offset');
  const valueEl = byId('section-offset-value');
  const keptEl = byId('section-kept-label');
  const flipBtn = byId('section-flip-btn');
  if (!btn || !panel || !slider) return;

  const bounds = activeCadBounds();
  const [lo, hi] = bounds[sectionState.axis] || [-50, 50];
  const span = Math.max(hi - lo, 0.1);
  const pad = Math.min(span * 0.02, 1.0);
  const minVal = Number((lo - pad).toFixed(2));
  const maxVal = Number((hi + pad).toFixed(2));
  const stepVal = span < 10 ? 0.05 : (span < 100 ? 0.1 : 0.5);
  slider.min = String(minVal);
  slider.max = String(maxVal);
  slider.step = String(stepVal);

  const hasModel = Boolean(state.reviewModelA || state.reviewModelB);
  if (hasModel && !sectionState.offsetInitialized) {
    sectionState.offset_mm = Number(((lo + hi) / 2).toFixed(2));
    sectionState.offsetInitialized = true;
  }
  slider.value = String(sectionState.offset_mm);
  valueEl.textContent = `${Number(sectionState.offset_mm).toFixed(1)} mm`;
  const op = sectionState.flip ? '≥' : '≤';
  keptEl.textContent = `${sectionState.axis.toUpperCase()} ${op} ${Number(sectionState.offset_mm).toFixed(1)} mm`;

  const spatialAvailable = !modeIs('agent-view', 'parts');
  const open = sectionState.enabled && spatialAvailable;
  btn.setAttribute('aria-pressed', String(sectionState.enabled));
  btn.setAttribute('aria-expanded', String(open));
  panel.classList.toggle('open', open);
  flipBtn.setAttribute('aria-pressed', String(sectionState.flip));
  for (const axBtn of panel.querySelectorAll<HTMLElement>('[data-section-axis]')) {
    const active = axBtn.dataset.sectionAxis === sectionState.axis;
    axBtn.classList.toggle('active', active);
    axBtn.setAttribute('aria-pressed', String(active));
  }
  updateTopbarMetrics();
}

export function setSectionState(next: SectionRequest = {}, { replace = false } = {}) {
  if (!next || typeof next !== 'object') return;
  const prevAxis = sectionState.axis;
  if (replace) {
    const nextEnabled = typeof next.enabled === 'boolean'
      ? next.enabled
      : Boolean(next.axis !== undefined || next.offset_mm !== undefined || next.flip !== undefined);
    if (!nextEnabled) {
      sectionState.enabled = false;
      sectionState.axis = 'x';
      sectionState.flip = false;
      sectionState.offsetInitialized = false;
    } else {
      sectionState.enabled = true;
      sectionState.axis = (typeof next.axis === 'string' && ['x', 'y', 'z'].includes(next.axis.toLowerCase()))
        ? next.axis.toLowerCase() as Axis
        : 'x';
      sectionState.flip = typeof next.flip === 'boolean' ? next.flip : false;
      if (typeof next.offset_mm === 'number' && Number.isFinite(next.offset_mm)) {
        sectionState.offset_mm = next.offset_mm;
        sectionState.offsetInitialized = true;
      } else {
        sectionState.offsetInitialized = false;
      }
    }
  } else {
    if (typeof next.axis === 'string' && ['x', 'y', 'z'].includes(next.axis.toLowerCase())) {
      sectionState.axis = next.axis.toLowerCase() as Axis;
    }
    if (typeof next.flip === 'boolean') {
      sectionState.flip = next.flip;
    }
    if (typeof next.offset_mm === 'number' && Number.isFinite(next.offset_mm)) {
      sectionState.offset_mm = next.offset_mm;
      sectionState.offsetInitialized = true;
    } else if (next.axis && next.axis.toLowerCase() !== prevAxis && next.offset_mm === undefined) {
      const [lo, hi] = activeCadBounds()[sectionState.axis] || [-50, 50];
      sectionState.offset_mm = Number(((lo + hi) / 2).toFixed(2));
      sectionState.offsetInitialized = true;
    }
    if (typeof next.enabled === 'boolean') {
      sectionState.enabled = next.enabled;
      if (!next.enabled && next.offset_mm === undefined) {
        sectionState.offsetInitialized = false;
      }
    }
  }
  const hasModel = Boolean(state.reviewModelA || state.reviewModelB);
  if (sectionState.enabled && hasModel && !sectionState.offsetInitialized) {
    const [lo, hi] = activeCadBounds()[sectionState.axis] || [-50, 50];
    sectionState.offset_mm = Number(((lo + hi) / 2).toFixed(2));
    sectionState.offsetInitialized = true;
  }
  updateSectionControlsUI();
  syncSectionToScenes();
  publishViewerDebugState();
}

export function setupSection() {
  byId('section-btn')?.addEventListener('click', () => {
    if (sectionState.enabled) {
      setSectionState({ enabled: false });
    } else {
      setAutoRotate(false);
      setSectionState({ enabled: true });
    }
  });
  byId('section-close-btn')?.addEventListener('click', () => {
    setSectionState({ enabled: false });
  });
  byId('section-reset-btn')?.addEventListener('click', () => {
    const [lo, hi] = activeCadBounds()[sectionState.axis] || [-50, 50];
    setSectionState({
      enabled: true,
      offset_mm: Number(((lo + hi) / 2).toFixed(2)),
      flip: false,
    });
  });
  byId('section-flip-btn')?.addEventListener('click', () => {
    setSectionState({ enabled: true, flip: !sectionState.flip });
  });
  byInput('section-offset')?.addEventListener('input', e => {
    const val = Number((e.target as HTMLInputElement).value);
    if (Number.isFinite(val)) {
      setSectionState({ enabled: true, offset_mm: val });
    }
  });
  for (const axBtn of document.querySelectorAll<HTMLElement>('#section-controls [data-section-axis]')) {
    axBtn.addEventListener('click', () => {
      setSectionState({ enabled: true, axis: axBtn.dataset.sectionAxis });
    });
  }
}
