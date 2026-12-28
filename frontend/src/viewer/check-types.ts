import type { Evidence } from './payload';

/** A point in CAD coordinates (Z up), in mm. */
export interface CadPoint {
  x: number;
  y: number;
  z: number;
}

export type Tone = 'pass' | 'fail' | 'info';

/** One result in the Checks tab, with the evidence its 3D markers are drawn from. */
export interface CheckRow {
  label: string;
  status: Tone;
  badge: string;
  summary: string;
  bucket?: Evidence;
  missing?: Evidence;
  markers?: { points: CadPoint[] }[];
}

/** Everything the Checks tab shows. */
export interface CheckReport {
  title: string;
  verdict: string;
  tone: Tone;
  subtitle: string;
  stats: { id: string; label: string; value: string }[];
  /** Spec requirements or change checks. */
  requirements: { title: string; rows: CheckRow[] };
  /** Measured features or validation findings. */
  findings: { title: string; rows: CheckRow[] };
  repairs: CheckRow[];
  dimensions: { axis: string; value: string }[];
}
