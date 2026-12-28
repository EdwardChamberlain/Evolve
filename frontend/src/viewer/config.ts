/** Applies a declarative view requested by the agent. */
import * as THREE from 'three';

import type { ViewerConfig } from './payload';
import {
  CAMERA_PRESETS,
  cadCameraPointToWorld,
  fitCamera,
  setAutoRotate,
  visibleModelBox,
} from './camera';
import { reviewEnabled } from './comment-api';
import { setCommentPanel } from './comment-composer';
import { publishViewerDebugState } from './debug';
import { modeAvailable, openTab, setMode } from './modes';
import {
  applyPartState,
  boxForPartIds,
  focusPart,
  focusPartIds,
  groupPartIds,
  resetBaselinePartState,
} from './parts';
import { DEFAULT_MODE, PARTS, PART_REVIEW, hasB, hasReview } from './payload';
import { camera, combinedBox, controls } from './scene';
import { setSectionState } from './section';
import { partState, sectionState, state } from './state';
import type { Tab } from './state';

export function defaultTab(): Tab {
  if (DEFAULT_MODE === 'spec') return 'checks';
  return hasB && DEFAULT_MODE !== 'parts' ? 'changes' : 'parts';
}

function restoreDefaultMode() {
  openTab(defaultTab());
  setMode(DEFAULT_MODE);
}

export function applyViewerConfig(config: ViewerConfig | null, { reset = false } = {}) {
  const warnings: string[] = [];
  const prevConfig = state.activeViewerConfig;

  if (reset || config === null) {
    state.activeViewerConfig = null;
    restoreDefaultMode();
    resetBaselinePartState();
    applyPartState();
    setSectionState({ enabled: false }, { replace: true });
    setCommentPanel(false);
    state.handoff = null;
    fitCamera();
    if (PART_REVIEW && partState.focus) focusPart(partState.focus);
    publishViewerDebugState();
    return warnings;
  }

  if (!config || typeof config !== 'object') return warnings;
  state.activeViewerConfig = config;

  // Each configure call replaces the active ViewerConfig rather than merging:
  // restore baseline mode/parts/handoff/panel defaults for omitted fields.
  if (config.mode) {
    if (modeAvailable(config.mode)) {
      setMode(config.mode);
      state.tool = ['side-by-side', 'overlay'].includes(config.mode) ? 'compare' : null;
    } else {
      warnings.push(`Mode '${config.mode}' is unavailable in this viewer`);
    }
  } else if (prevConfig && prevConfig.mode && !(config.panels && config.panels.spec_open === true)) {
    restoreDefaultMode();
  }

  resetBaselinePartState();
  let focusIds: string[] = [];
  if (config.parts && typeof config.parts === 'object') {
    const p = config.parts;
    const knownParts = new Set(PARTS.map(item => item.id));
    if (Array.isArray(p.isolated) || Array.isArray(p.isolated_groups)) {
      const nextIsolated = new Set<string>();
      for (const id of p.isolated || []) {
        if (knownParts.has(id)) nextIsolated.add(id);
      }
      for (const gid of p.isolated_groups || []) {
        for (const id of groupPartIds(gid)) nextIsolated.add(id);
      }
      partState.isolated = nextIsolated;
    }
    if (Array.isArray(p.hidden) || Array.isArray(p.hidden_groups)) {
      const nextHidden = new Set<string>();
      for (const id of p.hidden || []) {
        if (knownParts.has(id)) nextHidden.add(id);
      }
      for (const gid of p.hidden_groups || []) {
        for (const id of groupPartIds(gid)) nextHidden.add(id);
      }
      partState.hidden = nextHidden;
    }
    if ('ghost_rest' in p && typeof p.ghost_rest === 'boolean') {
      partState.ghostRest = p.ghost_rest;
    }
    if ('selected' in p) {
      partState.selected = p.selected && knownParts.has(p.selected) ? p.selected : null;
    }
    if (p.focus && knownParts.has(p.focus)) {
      partState.focus = p.focus;
      partState.selected = p.focus;
      focusIds = [p.focus];
    } else if (p.focus_group) {
      const ids = groupPartIds(p.focus_group);
      if (ids.length) {
        partState.focus = ids[0];
        partState.selected = ids[0];
        focusIds = ids;
      }
    }
  }
  applyPartState();

  if (config.camera && typeof config.camera === 'object') {
    setAutoRotate(false);
    state.cameraAimed = true;
    const cam = config.camera;
    if (cam.preset && CAMERA_PRESETS[cam.preset]) {
      const dir = new THREE.Vector3(...CAMERA_PRESETS[cam.preset]).normalize();
      const targetBox = focusIds.length ? boxForPartIds(focusIds) : visibleModelBox();
      fitCamera(targetBox.isEmpty() ? combinedBox : targetBox, false, dir);
    } else if (
      Array.isArray(cam.position) && cam.position.length === 3 && cam.position.every(Number.isFinite)
      && Array.isArray(cam.target) && cam.target.length === 3 && cam.target.every(Number.isFinite)
    ) {
      const worldPos = cadCameraPointToWorld(cam.position);
      const worldTarget = cadCameraPointToWorld(cam.target);
      const dist = Math.max(worldPos.distanceTo(worldTarget), 0.1);
      const sceneBox = visibleModelBox();
      const radius = sceneBox.isEmpty() ? dist : Math.max(sceneBox.getBoundingSphere(new THREE.Sphere()).radius, 0.01);
      controls.enableDamping = false;
      controls.update();
      camera.position.copy(worldPos);
      controls.target.copy(worldTarget);
      camera.near = Math.max(Math.min(radius, dist) * 0.001, 0.01);
      camera.far = Math.max(radius * 100, dist + radius * 4, 1000);
      camera.lookAt(controls.target);
      camera.updateProjectionMatrix();
      controls.update();
      controls.enableDamping = true;
    }
  } else if (focusIds.length) {
    focusPartIds(focusIds);
  } else if (prevConfig && (prevConfig.camera || prevConfig.parts?.focus || prevConfig.parts?.focus_group)) {
    fitCamera();
    if (PART_REVIEW && partState.focus) focusPart(partState.focus);
  }

  const prevPanels = prevConfig && prevConfig.panels ? prevConfig.panels : {};
  const nextPanels = config.panels && typeof config.panels === 'object' ? config.panels : {};
  if (config.section && typeof config.section === 'object') {
    setSectionState(config.section, { replace: true });
  } else if (sectionState.enabled) {
    setSectionState({ enabled: false }, { replace: true });
  }
  if (typeof nextPanels.spec_open === 'boolean') {
    if (nextPanels.spec_open) {
      if (hasReview) setMode('spec');
      else warnings.push('Spec/validation panel is unavailable in this viewer');
    } else if (state.tab === 'checks') {
      openTab(defaultTab());
    }
  } else if (prevPanels.spec_open === true && !config.mode && state.tab === 'checks' && DEFAULT_MODE !== 'spec') {
    restoreDefaultMode();
  }
  if (typeof nextPanels.comments_open === 'boolean') {
    if (!nextPanels.comments_open) {
      setCommentPanel(false);
    } else if (reviewEnabled) {
      setCommentPanel(true);
    } else {
      warnings.push('Comments require the live HTTP viewer');
    }
  } else if (prevPanels.comments_open === true) {
    setCommentPanel(false);
  }

  state.handoff = config.handoff || null;
  if (state.handoff?.note || state.handoff?.label) state.inspectorOpen = true; // It is shown there.

  publishViewerDebugState();
  return warnings;
}
