/** Small helpers for the 3D objects in a loaded model. */
import type { Box3, Mesh, Object3D } from 'three';

export function isMesh(object: Object3D): object is Mesh {
  return (object as Mesh).isMesh === true;
}

export function asList<T>(value: T | T[] | null | undefined): T[] {
  if (value === null || value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

/** Extents along the CAD axes (Z up), in mm. */
export interface CadBounds {
  x: [number, number];
  y: [number, number];
  z: [number, number];
}

/** The viewer draws Y up, so CAD Z is the scene's Y and CAD Y points backwards. */
export function cadBoundsFromBox(box: Box3): CadBounds {
  return {
    x: [box.min.x, box.max.x],
    y: [-box.max.z, -box.min.z],
    z: [box.min.y, box.max.y],
  };
}
