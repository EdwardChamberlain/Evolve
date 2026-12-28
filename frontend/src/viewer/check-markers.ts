/** 3D markers for the selected check. */
import { asList, isMesh } from './three-types';
import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';

import type { Axis } from './state';
import type { CheckRow, CadPoint } from './check-types';
import { REVIEW } from './payload';
import { camera, controls, reviewMarkerGroup } from './scene';
import { modeIs, state } from './state';
import { publishViewerDebugState } from './debug';
import { setMode } from './modes';

export function clearReviewMarkers() {
  reviewMarkerGroup.traverse(child => {
    if (!(isMesh(child) || child instanceof THREE.Line)) return;
    child.geometry.dispose();
    for (const material of asList(child.material)) material.dispose();
  });
  reviewMarkerGroup.clear();
}

export function cadAxisKey(axis: unknown): Axis {
  const value = String(axis || "+z").toLowerCase();
  return value.endsWith("x") ? "x" : value.endsWith("y") ? "y" : "z";
}

export function viewerAxisKey(axis: unknown): Axis {
  const key = cadAxisKey(axis);
  if (key === "z") return "y";
  if (key === "y") return "z";
  return "x";
}

export function orientMarker(marker: THREE.Object3D, axis: unknown) {
  const key = viewerAxisKey(axis);
  marker.rotation.set(0, 0, 0);
  if (key === "x") marker.rotation.y = Math.PI / 2;
  if (key === "y") marker.rotation.x = -Math.PI / 2;
}

export function cadPointToViewer(point: CadPoint) {
  const viewerPoint = new THREE.Vector3(Number(point.x), Number(point.z), -Number(point.y));
  if (state.reviewModelA) viewerPoint.add(state.reviewModelA.position);
  return viewerPoint;
}

export function reviewMetrics() {
  return (REVIEW.check_spec && REVIEW.check_spec.metrics) || (REVIEW.measure && REVIEW.measure.metrics) || {};
}

export function viewerBoundingBox() {
  const bbox = reviewMetrics().bounding_box || {};
  const x = bbox.x || null;
  const y = bbox.y || null;
  const z = bbox.z || null;
  const offset = state.reviewModelA ? state.reviewModelA.position : new THREE.Vector3();
  const shifted = (range: number[] | null, amount: number): number[] | null => (
    Array.isArray(range) && range.length === 2
      ? [Number(range[0]) + amount, Number(range[1]) + amount]
      : null
  );
  return {
    x: shifted(x, offset.x),
    y: shifted(z, offset.y),
    z: Array.isArray(y) && y.length === 2
      ? [-Number(y[1]) + offset.z, -Number(y[0]) + offset.z]
      : null,
  };
}

export function markerLift(diameter: number) {
  const markerDiameter = Number(diameter);
  return Number.isFinite(markerDiameter) ? Math.max(markerDiameter * 0.003, 0.02) : 0.02;
}

export function markerOutwardForAxis(key: Axis) {
  const bbox = viewerBoundingBox();
  const range = bbox[key] || null;
  if (!Array.isArray(range) || range.length !== 2) return null;
  const min = Number(range[0]);
  const max = Number(range[1]);
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  const midpoint = (min + max) / 2;
  return camera.position[key] >= midpoint ? 1 : -1;
}

export function surfacePositionFromModel(center: CadPoint, diameter: number, axis: unknown) {
  if (!state.reviewModelA) return null;
  const key = viewerAxisKey(axis);
  const bbox = viewerBoundingBox();
  const range = bbox[key] || null;
  if (!Array.isArray(range) || range.length !== 2) return null;
  const min = Number(range[0]);
  const max = Number(range[1]);
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;

  const outward = markerOutwardForAxis(key);
  if (outward === null) return null;

  const direction = new THREE.Vector3();
  direction[key] = -outward;
  const radialAxes: Axis[] = key === "x" ? ["y", "z"] : (key === "y" ? ["x", "z"] : ["x", "y"]);
  const radius = Math.max(Number(diameter) / 2, 0.5);
  const sampleRadius = radius * 1.05;
  const base = cadPointToViewer(center);
  const samples = [base.clone()];
  for (let i = 0; i < 8; i++) {
    const angle = (Math.PI * 2 * i) / 8;
    const sample = base.clone();
    sample[radialAxes[0]] += Math.cos(angle) * sampleRadius;
    sample[radialAxes[1]] += Math.sin(angle) * sampleRadius;
    samples.push(sample);
  }

  const hits = [];
  const rayLength = Math.abs(max - min) + 2;
  for (const sample of samples) {
    const origin = sample.clone();
    origin[key] = outward > 0 ? max + 1 : min - 1;
    const raycaster = new THREE.Raycaster(origin, direction, 0, rayLength);
    hits.push(...raycaster.intersectObject(state.reviewModelA, true));
  }
  if (!hits.length) return null;

  hits.sort((a, b) => outward * (b.point[key] - a.point[key]));

  const pos = hits[0].point.clone();
  pos[radialAxes[0]] = base[radialAxes[0]];
  pos[radialAxes[1]] = base[radialAxes[1]];
  pos[key] += outward * markerLift(diameter);
  return pos;
}

export function fallbackMarkerSurfacePosition(center: CadPoint, diameter: number, axis: unknown) {
  const pos = cadPointToViewer(center);
  const key = viewerAxisKey(axis);
  const bbox = viewerBoundingBox();
  const range = bbox[key] || null;
  if (Array.isArray(range) && range.length === 2) {
    const min = Number(range[0]);
    const max = Number(range[1]);
    if (Number.isFinite(min) && Number.isFinite(max)) {
      const outward = markerOutwardForAxis(key);
      if (outward !== null) {
        const face = outward > 0 ? max : min;
        pos[key] = face + outward * markerLift(diameter);
      }
    }
  }
  return pos;
}

export function markerSurfacePosition(center: CadPoint, diameter: number, axis: unknown) {
  return surfacePositionFromModel(center, diameter, axis)
    || fallbackMarkerSurfacePosition(center, diameter, axis);
}

export function addRingMarker(center: CadPoint, diameter: number, axis: unknown, color: number, missing = false) {
  const radius = Math.max(Number(diameter) / 2, 0.5);
  const tube = Math.max(radius * 0.04, 0.11);
  const geom = new THREE.TorusGeometry(radius, tube, 12, 64);
  const mat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: missing ? 0.58 : 0.92,
    depthTest: false,
  });
  const ring = new THREE.Mesh(geom, mat);
  ring.position.copy(markerSurfacePosition(center, diameter, axis));
  orientMarker(ring, axis);
  reviewMarkerGroup.add(ring);

  const haloGeom = new THREE.TorusGeometry(radius * 1.08, Math.max(tube * 1.6, 0.18), 12, 64);
  const haloMat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: missing ? 0.16 : 0.22,
    depthTest: false,
  });
  const halo = new THREE.Mesh(haloGeom, haloMat);
  halo.position.copy(ring.position);
  halo.rotation.copy(ring.rotation);
  reviewMarkerGroup.add(halo);
}

export function reviewCentersForRow(row: CheckRow) {
  const points = [];
  for (const marker of row.markers || []) {
    for (const center of marker.points) points.push({center, diameter: 1});
  }
  const bucket = row.bucket;
  if (bucket && bucket.representative_centers) {
    for (const center of bucket.representative_centers) {
      points.push({ center, diameter: bucket.diameter_mm, axis: bucket.axis });
    }
  }
  const missing = row.missing;
  const target = missing && missing.target;
  const centers = target && (target.representative_centers || target.centers);
  if (centers) {
    for (const center of centers) {
      points.push({ center, diameter: target.diameter_mm, axis: target.axis });
    }
  }
  return points;
}

export function focusCheckRow(row: CheckRow) {
  const points = reviewCentersForRow(row);
  if (!points.length) return;
  const viewerPoints = points.map(p => cadPointToViewer(p.center));
  const focusBox = new THREE.Box3().setFromPoints(viewerPoints);
  const center = focusBox.getCenter(new THREE.Vector3());
  const span = focusBox.getSize(new THREE.Vector3());
  const largestDiameter = Math.max(...points.map(p => Number(p.diameter) || 0), 1);
  const featureSize = Math.max(span.x, span.y, span.z, largestDiameter);
  const distance = Math.max(featureSize * 4.5, largestDiameter * 7, 12);
  const direction = camera.position.clone().sub(controls.target);
  if (direction.lengthSq() < 1e-6) direction.set(1, 0.7, 1);
  direction.normalize();
  state.cameraAimed = true;
  controls.target.copy(center);
  camera.position.copy(center).add(direction.multiplyScalar(distance));
  camera.near = Math.max(distance * 0.001, 0.01);
  camera.far = Math.max(distance * 100, 1000);
  camera.updateProjectionMatrix();
  controls.update();
}

export function selectCheck(row: CheckRow, options: { focus?: boolean } = {}) {
  state.activeCheck = row;
  clearReviewMarkers();
  for (const marker of row.markers || []) {
    const points = marker.points.map(cadPointToViewer);
    if (points.length === 1) {
      const dims = reviewMetrics().dimensions || {};
      const radius = Math.max(...Object.values(dims).filter(v => typeof v === 'number'), 1) * 0.006;
      const dot = new THREE.Mesh(new THREE.SphereGeometry(radius, 12, 8),
        new THREE.MeshBasicMaterial({color: 0xff3020, depthTest: false, depthWrite: false}));
      dot.position.copy(points[0]); dot.renderOrder = 1000;
      reviewMarkerGroup.add(dot);
    } else if (points.length > 1) {
      // Browsers draw plain lines one pixel wide, which is easy to miss.
      const line = new Line2(new LineGeometry().setPositions(points.flatMap(point => point.toArray())),
        new LineMaterial({color: 0xff3020, linewidth: 4, depthTest: false, depthWrite: false, toneMapped: false}));
      line.renderOrder = 1000;
      reviewMarkerGroup.add(line);
    }
  }
  const bucket = row.bucket;
  if (bucket && bucket.representative_centers) {
    const color = row.status === "fail" ? 0xc24a43 : 0x3f8b62;
    for (const center of bucket.representative_centers) {
      addRingMarker(center, bucket.diameter_mm, bucket.axis, color, false);
    }
  }
  const missing = row.missing;
  const target = missing && missing.target;
  const centers = target && (target.representative_centers || target.centers);
  if (centers) {
    for (const center of centers) {
      addRingMarker(center, target.diameter_mm, target.axis, 0xc2413f, true);
    }
  }
  if (options.focus) {
    // Checks are measured on this model, so show it before pointing at anything.
    if (reviewMarkerGroup.children.length && !modeIs('single-a')) setMode('single-a');
    focusCheckRow(row);
  }
  publishViewerDebugState();
}
