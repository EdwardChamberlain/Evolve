import type { Evidence } from './payload';

/** A point in CAD coordinates (Z up), in mm. */
export interface CadPoint {
  x: number;
  y: number;
  z: number;
}

export interface ReviewRowOptions {
  label: string;
  status: 'pass' | 'fail' | 'info';
  badge: string;
  summary: string;
  bucket?: Evidence;
  missing?: Evidence;
}

/** A check in the panel, with the evidence its 3D markers are drawn from. */
export interface ReviewRow extends HTMLButtonElement {
  _reviewStatus: string;
  _reviewBucket: Evidence;
  _reviewMissing: Evidence;
  _validationMarkers?: { points: CadPoint[] }[];
}
