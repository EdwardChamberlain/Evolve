/* Generated from src/agentcad/viewer/payload.schema.json by `npm run types`. Do not edit. */

/**
 * What the viewer shows. Model a is Previous when there are two models, otherwise Current.
 */
export type ViewerMode =
  'single-a' | 'single-b' | 'side-by-side' | 'overlay' | 'agent-view' | 'parts' | 'spec';
export type ModelRole = 'a' | 'b';

/**
 * Everything the viewer page needs to show one build, comparison or revision.
 */
export interface ViewerPayload {
  schema_version: 1;
  default_mode: ViewerMode;
  models: {
    a: Model;
    b: Model | null;
  };
  images: Images;
  parts_model: ModelRole;
  parts: Part[];
  previous_parts: Part[];
  part_changes: PartChanges | null;
  groups: PartGroup[];
  review: ReviewEvidence | null;
  part_review: PartReview | null;
  context: ViewerContext;
  config: ViewerConfig | null;
}
export interface Model {
  /**
   * GLB location: a data URI in a snapshot, a relative URL from the live service.
   */
  url: string;
  label: string;
}
/**
 * Rendered images the agent sees, or null.
 */
export interface Images {
  preview: string | null;
  diff_side: string | null;
  diff_overlay: string | null;
  diff_volume: string | null;
}
export interface Part {
  id: string;
  id_source?: string | null;
  name?: string | null;
  color?: string | null;
  part_of?: string | null;
  group?: string | null;
  connection?: PartConnection | null;
}
export interface PartConnection {
  status: string;
  distance_mm?: number | null;
  nearest_part_id?: string | null;
  [k: string]: unknown;
}
export interface PartChanges {
  against: string | null;
  summary: string;
  added: PartReference[];
  removed: PartReference[];
  renamed: {
    id: string;
    from: string;
    to: string;
  }[];
  changed: {
    id: string;
    name: string;
    fields: string[];
  }[];
}
export interface PartReference {
  id: string;
  name?: string;
}
export interface PartGroup {
  id: string;
  name?: string | null;
  color?: string | null;
  part_ids?: string[];
}
/**
 * Saved measurement and check evidence. Each value is the JSON of the command that produced it.
 */
export interface ReviewEvidence {
  measure?: {
    [k: string]: unknown;
  };
  check_spec?: {
    [k: string]: unknown;
  };
  validation?: {
    [k: string]: unknown;
  };
  validation_markers?: {
    [k: string]: unknown;
  }[];
  change_receipt?: {
    [k: string]: unknown;
  };
  check_policy?: {
    [k: string]: unknown;
  };
}
/**
 * Part visibility an agent asked for with `agentcad parts view`.
 */
export interface PartReview {
  review_label?: string | null;
  note?: string | null;
  selected?: string | null;
  focus?: string | null;
  focus_group?: string | null;
  isolated?: string[];
  hidden?: string[];
  isolated_groups?: string[];
  hidden_groups?: string[];
  ghost_rest?: boolean;
  temporary?: boolean;
  persisted?: boolean;
  [k: string]: unknown;
}
/**
 * Which revision each model is, so comments attach to the right one.
 */
export interface ViewerContext {
  kind?: string;
  version?: number | string | null;
  revision_id?: string | null;
  receipt_sha256?: string | null;
  source?: string | null;
  label?: string | null;
  project_root?: string;
  live_url?: string;
  models?: {
    a?: ModelIdentity;
    b?: ModelIdentity;
  };
  [k: string]: unknown;
}
export interface ModelIdentity {
  version?: number | string | null;
  revision_id?: string | null;
  receipt_sha256?: string | null;
  source?: string | null;
  label?: string | null;
  [k: string]: unknown;
}
/**
 * View requested by an agent; validated by agentcad.viewer.config.
 */
export interface ViewerConfig {
  schema_version: 1;
  config_nonce?: string;
  mode?: ViewerMode;
  camera?: {
    preset?: 'iso' | 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' | 'lower_iso';
    /**
     * @minItems 3
     * @maxItems 3
     */
    position?: [number, number, number];
    /**
     * @minItems 3
     * @maxItems 3
     */
    target?: [number, number, number];
  };
  parts?: {
    selected?: string | null;
    focus?: string | null;
    focus_group?: string | null;
    isolated?: string[];
    hidden?: string[];
    isolated_groups?: string[];
    hidden_groups?: string[];
    ghost_rest?: boolean;
  };
  section?: {
    enabled?: boolean;
    axis?: 'x' | 'y' | 'z';
    offset_mm?: number;
    flip?: boolean;
  };
  panels?: {
    spec_open?: boolean;
    comments_open?: boolean;
  };
  handoff?: {
    label?: string;
    note?: string;
    selected_entity_ids?: string[];
  };
}
