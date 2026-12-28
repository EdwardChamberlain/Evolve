/** The dark outlines that make a CAD model readable. */
import * as THREE from 'three';

import { token } from '../shared/theme';
import { isMesh } from './three-types';

/** Faces meeting at a shallower angle are one smooth surface, so no line. */
const CREASE_DEGREES = 22;
/** Finding edges takes about a second per million triangles; skip huge models. */
const MAX_TRIANGLES = 600_000;

interface EdgeMaterials { solid: THREE.LineBasicMaterial; ghost: THREE.LineBasicMaterial }

const materials = new Set<EdgeMaterials>();
const cache = new Map<string, THREE.EdgesGeometry>();

function triangles(geometry: THREE.BufferGeometry) {
  return (geometry.index?.count ?? geometry.attributes.position?.count ?? 0) / 3;
}

export function addEdges(model: THREE.Object3D) {
  const meshes: THREE.Mesh[] = [];
  model.traverse(object => { if (isMesh(object)) meshes.push(object); });
  if (meshes.reduce((sum, mesh) => sum + triangles(mesh.geometry), 0) > MAX_TRIANGLES) return;
  // Each model is cut by its own section plane, so it needs its own materials.
  const own: EdgeMaterials = {
    solid: new THREE.LineBasicMaterial({ transparent: true, opacity: 0.85 }),
    ghost: new THREE.LineBasicMaterial({ transparent: true, opacity: 0.22 }),
  };
  materials.add(own);
  model.userData.edgeMaterials = own;
  for (const mesh of meshes) {
    let geometry = cache.get(mesh.geometry.uuid);
    if (!geometry) {
      geometry = new THREE.EdgesGeometry(mesh.geometry, CREASE_DEGREES);
      cache.set(mesh.geometry.uuid, geometry);
    }
    const lines = new THREE.LineSegments(geometry, own.solid);
    lines.userData.edgeMaterials = own;
    mesh.add(lines);
  }
  colourEdges();
}

export function edgesOf(mesh: THREE.Object3D) {
  return mesh.children.find((child): child is THREE.LineSegments => Boolean(child.userData.edgeMaterials));
}

export function setEdgesGhosted(mesh: THREE.Object3D, ghosted: boolean) {
  const lines = edgesOf(mesh);
  if (lines) lines.material = lines.userData.edgeMaterials[ghosted ? 'ghost' : 'solid'];
}

export function setEdgeOpacity(model: THREE.Object3D | null, opacity: number) {
  const own: EdgeMaterials | undefined = model?.userData.edgeMaterials;
  if (own) own.solid.opacity = opacity;
}

export function clipEdges(model: THREE.Object3D, plane: THREE.Plane, enabled: boolean) {
  const own: EdgeMaterials | undefined = model.userData.edgeMaterials;
  if (!own) return;
  for (const material of [own.solid, own.ghost]) material.clippingPlanes = enabled ? [plane] : [];
}

export function colourEdges() {
  for (const { solid, ghost } of materials) {
    solid.color.set(token('edge'));
    ghost.color.set(token('edge'));
  }
}
