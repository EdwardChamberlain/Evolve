/** State published on window.agentcadViewer for tests and diagnostics. */
import * as THREE from 'three';

import { refresh } from '../shared/store';
import { reviewEnabled } from './comment-api';
import { applyViewerConfig } from './config';
import { captureLiveState, restoreLiveState } from './host';
import { measurement } from './measure';
import { resolveOverlayPinTarget } from './overlay';
import { allMembersInSet, groupPartIds, meshIsGhosted, matching } from './parts';
import { GROUPS, PARTS, PART_REVIEW } from './payload';
import { camera, canvas, controls, reviewMarkerGroup } from './scene';
import { activeCadBounds } from './section';
import { commentsOpen, partObjects, partState, sectionState, state } from './state';

export function viewerDebugState() {
  return {
    ready: state.viewerReady,
    validation_marker_count: state.viewerReady ? reviewMarkerGroup.children.length : 0,
    mode: state.currentMode,
    tab: state.inspectorOpen ? state.tab : null,
    measurement: measurement(),
    camera: state.viewerReady ? {
      position: camera.position.toArray(),
      target: controls.target.toArray(),
    } : null,
    review: PART_REVIEW,
    parts: PARTS.map(p => {
      const meshes = partObjects.get(p.id) || [];
      const visibleMeshes = meshes.filter(m => m.visible);
      return {
        id: p.id,
        part_of: p.part_of || null,
        mesh_count: meshes.length,
        visible_mesh_count: visibleMeshes.length,
        visible: visibleMeshes.length > 0,
        hidden: partState.hidden.has(p.id),
        isolated: partState.isolated.has(p.id),
        selected: partState.selected === p.id || partState.isolated.has(p.id),
        ghosted: visibleMeshes.length > 0 && visibleMeshes.every(meshIsGhosted),
      };
    }),
    groups: GROUPS.map(g => {
      const ids = groupPartIds(g.id);
      return {
        id: g.id,
        part_ids: ids,
        hidden: allMembersInSet(ids, partState.hidden),
        isolated: allMembersInSet(ids, partState.isolated),
        selected: ids.some(id => id === partState.selected) || allMembersInSet(ids, partState.isolated),
      };
    }),
    ghost_rest: partState.ghostRest,
    section: {
      enabled: sectionState.enabled,
      axis: sectionState.axis,
      offset_mm: sectionState.offset_mm,
      flip: sectionState.flip,
      bounds: state.viewerReady ? activeCadBounds() : null,
    },
    viewer_config: state.activeViewerConfig,
    comments_open: commentsOpen(),
  };
}

declare global {
  interface Window {
    /** Read by browser tests and by people inspecting a viewer; not used by the page itself. */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    agentcadViewer?: any;
  }
}

/** Redraws the panels and tells anyone watching that the page changed. */
export function publishViewerDebugState() {
  refresh();
  if (!window.agentcadViewer) return;
  window.agentcadViewer.lastState = viewerDebugState();
  window.dispatchEvent(new CustomEvent('agentcad:viewer-state', {
    detail: window.agentcadViewer.lastState,
  }));
}

export function exposeViewer() {
  window.agentcadViewer = {
    debugState: viewerDebugState,
    captureState: captureLiveState,
    restoreState: restoreLiveState,
    applyConfig: applyViewerConfig,
    lastState: null,
  };
  window.agentcadViewer.reviewDebugState = () => ({
    enabled: reviewEnabled,
    comments: state.reviewComments,
    placement: state.commentPlacement,
    pending_anchor: state.pendingCommentAnchor,
    part_name_matches: matching.count,
    overlay_pin_target: state.currentMode === 'overlay' ? resolveOverlayPinTarget().role : null,
  });
  window.agentcadViewer.selectedPartScreenPoint = () => {
    const meshes = partState.selected ? (partObjects.get(partState.selected) || []) : [];
    if (!meshes.length) return null;
    const box = new THREE.Box3();
    for (const mesh of meshes) box.expandByObject(mesh);
    const projected = box.getCenter(new THREE.Vector3()).project(camera);
    const rect = canvas.getBoundingClientRect();
    return {
      x: rect.left + (projected.x + 1) * rect.width / 2,
      y: rect.top + (-projected.y + 1) * rect.height / 2,
    };
  };
}
