/** What Claude asked the engineer to look at. */
import { groupById, groupLabel, partById, partLabel } from './parts';
import { GROUPS, PARTS, PART_REVIEW } from './payload';
import { state } from './state';

export interface HandoffNote {
  label: string;
  note: string;
  ids: string[];
}

/** The note shown above the inspector: from a configured view, or a part review. */
export function handoffNote(): HandoffNote | null {
  const { label = '', note = '', selected_entity_ids: ids = [] } = state.handoff ?? {};
  if (label || note || ids?.length) return { label: label || 'Note from Claude', note: note ?? '', ids: ids ?? [] };
  if (PART_REVIEW?.review_label || PART_REVIEW?.note) {
    return { label: PART_REVIEW.review_label || 'Note from Claude', note: PART_REVIEW.note || '', ids: [] };
  }
  return null;
}

/** How Claude set the parts up, for an engineer who wants to check. */
export function handoffDetails(): [string, string][] {
  if (!PART_REVIEW) return [];
  const parts = (ids: (string | null | undefined)[] | undefined) => (ids ?? []).filter(id => id != null).map(id => {
    const part = partById(id);
    return part ? `${partLabel(part)} (${part.id})` : id;
  }).join(', ');
  const groups = (ids: (string | null | undefined)[] | undefined) => (ids ?? []).filter(id => id != null).map(id => {
    const group = groupById(id);
    const count = group?.part_ids?.length ?? 0;
    return group ? `${groupLabel(group)} (${count} ${count === 1 ? 'part' : 'parts'})` : id;
  }).join(', ');
  const rows: [string, string][] = [
    ['Focus group', groups([PART_REVIEW.focus_group])],
    ['Focus part', parts([PART_REVIEW.focus])],
    ['Selected part', parts([PART_REVIEW.selected])],
    ['Hidden groups', groups(PART_REVIEW.hidden_groups)],
    ['Hidden parts', parts(PART_REVIEW.hidden)],
    ['Isolated groups', groups(PART_REVIEW.isolated_groups)],
    ['Isolated parts', parts(PART_REVIEW.isolated)],
    ['Ghost rest', PART_REVIEW.ghost_rest ? 'On' : ''],
    ['Lifecycle', PART_REVIEW.temporary ? 'Temporary, not saved' : PART_REVIEW.persisted ? 'Saved' : ''],
    ['Inventory', `${PARTS.length} parts${GROUPS.length ? `, ${GROUPS.length} groups` : ''}`],
  ];
  return rows.filter(([, value]) => value);
}
