/** Review comments as the local service stores them (see agentcad/reviews.py). */
import type { Vector3 } from 'three';
import type { ModelRole, ViewerMode } from './payload';

export type Vec3 = number[];
/** Which revision a comment applies to; `previous` is one this page does not show. */
export type Scope = ModelRole | 'both' | 'previous';

export interface Anchor {
  kind?: 'surface' | 'part' | 'view';
  point_mm?: Vec3;
  normal?: Vec3;
  part_relative?: Vec3 | null;
  /** The part's extent in the scene's axes when the comment was written. */
  part_size?: Vec3 | null;
  screen?: [number, number];
}

export interface Reply {
  actor: string;
  text: string;
  action?: string;
  version?: number | string;
}

export interface Comment {
  id: string;
  status: 'draft' | 'open' | 'addressed' | 'resolved';
  /** Whether Claude has received the engineer's latest message in this thread. */
  seen?: boolean;
  text: string;
  author?: string;
  source_version?: number | string | null;
  source_revision?: string | null;
  source_path?: string | null;
  source_label?: string | null;
  target?: {
    model?: string;
    scope?: 'current' | 'previous' | 'both';
    source_model?: ModelRole;
    part_id?: string | null;
  };
  anchor?: Anchor;
  view?: { mode?: ViewerMode; position?: Vec3; target?: Vec3 };
  replies?: Reply[];
  events?: { actor?: string }[];
}

/** A comment being written: where it points, before it is saved. */
export interface PendingAnchor extends Anchor {
  role: ModelRole;
  scope?: Scope;
  part_id?: string | null;
  display_point?: Vec3 | null;
}

export interface HoverPoint {
  point: Vector3;
  role: ModelRole;
}
