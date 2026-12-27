/** What the agent asked the engineer to look at. */
import type { ViewerConfig } from './payload';
import { byId } from './dom';
import { groupById, groupLabel, partById, partLabel } from './parts';
import { GROUPS, PARTS, PART_REVIEW, hasGroups } from './payload';

type Handoff = NonNullable<ViewerConfig['handoff']>;

export function makeAgentChip(label: string, color?: string | null) {
  const chip = document.createElement('span');
  chip.className = 'agent-chip';
  if (color) {
    const swatch = document.createElement('span');
    swatch.className = 'agent-swatch';
    swatch.style.background = color;
    chip.appendChild(swatch);
  }
  chip.appendChild(document.createTextNode(label));
  return chip;
}

export function appendAgentHandoffRow(details: HTMLElement, key: string, value: string | HTMLElement[]) {
  const keyEl = document.createElement('div');
  keyEl.className = 'agent-state-key';
  keyEl.textContent = key;
  const valueEl = document.createElement('div');
  valueEl.className = 'agent-state-value';
  if (Array.isArray(value)) {
    if (value.length) {
      for (const item of value) valueEl.appendChild(item);
    } else {
      valueEl.textContent = 'None';
    }
  } else {
    valueEl.textContent = value || 'None';
  }
  details.appendChild(keyEl);
  details.appendChild(valueEl);
}

export function formatPartChips(ids: string[] = []) {
  return (ids || []).map(id => {
    const part = partById(id);
    const group = part && part.group ? groupById(part.group) : null;
    const label = part ? `${partLabel(part)} (${part.id})` : id;
    return makeAgentChip(label, group && group.color);
  });
}

export function formatGroupChips(ids: string[] = []) {
  return (ids || []).map(id => {
    const group = groupById(id);
    const count = group ? (group.part_ids ?? []).length : 0;
    const label = group ? `${groupLabel(group)} (${count} ${count === 1 ? 'part' : 'parts'})` : id;
    return makeAgentChip(label, group && group.color);
  });
}

export function setupAgentHandoffPanel() {
  const panel = byId('panel-agent-handoff');
  if (!PART_REVIEW) {
    panel.style.display = 'none';
    return;
  }

  byId('agent-handoff-heading').textContent = PART_REVIEW.review_label || 'Agent handoff';
  byId('agent-handoff-note').textContent = (
    PART_REVIEW.note || 'Part visibility is temporary; submitted review comments are saved.'
  );

  const details = byId('agent-handoff-details');
  details.innerHTML = '';
  appendAgentHandoffRow(details, 'Focus group', formatGroupChips(PART_REVIEW.focus_group ? [PART_REVIEW.focus_group] : []));
  appendAgentHandoffRow(details, 'Focus part', formatPartChips(PART_REVIEW.focus ? [PART_REVIEW.focus] : []));
  appendAgentHandoffRow(details, 'Selected part', formatPartChips(PART_REVIEW.selected ? [PART_REVIEW.selected] : []));
  appendAgentHandoffRow(details, 'Hidden groups', formatGroupChips(PART_REVIEW.hidden_groups || []));
  appendAgentHandoffRow(details, 'Hidden parts', formatPartChips(PART_REVIEW.hidden || []));
  appendAgentHandoffRow(details, 'Isolated groups', formatGroupChips(PART_REVIEW.isolated_groups || []));
  appendAgentHandoffRow(details, 'Isolated parts', formatPartChips(PART_REVIEW.isolated || []));
  appendAgentHandoffRow(details, 'Ghost rest', PART_REVIEW.ghost_rest ? 'On' : 'Off');
  appendAgentHandoffRow(details, 'Lifecycle', PART_REVIEW.temporary ? 'Temporary, not saved' : (PART_REVIEW.persisted ? 'Persisted' : 'Not specified'));
  appendAgentHandoffRow(details, 'Inventory', hasGroups ? `${PARTS.length} parts, ${GROUPS.length} groups` : `${PARTS.length} parts`);

  panel.style.display = '';
}

export function renderAgentHandoffBanner(handoff: Handoff | null) {
  const banner = byId('agent-handoff-banner');
  const labelEl = byId('agent-handoff-banner-label');
  const noteEl = byId('agent-handoff-banner-note');
  const idsEl = byId('agent-handoff-banner-ids');
  if (!banner) return;
  const label = handoff && handoff.label ? String(handoff.label) : '';
  const note = handoff && handoff.note ? String(handoff.note) : '';
  const ids = handoff?.selected_entity_ids ?? [];
  const duplicatedByPartReview = Boolean(
    PART_REVIEW
    && !ids.length
    && label === (PART_REVIEW.review_label || '')
    && note === (PART_REVIEW.note || '')
  );
  if ((!label && !note && !ids.length) || duplicatedByPartReview) {
    banner.classList.remove('visible');
    return;
  }
  labelEl.textContent = label || 'Agent view';
  noteEl.textContent = note;
  noteEl.style.display = note ? '' : 'none';
  idsEl.textContent = '';
  for (const id of ids) {
    const pill = document.createElement('span');
    pill.className = 'id-pill';
    pill.textContent = String(id);
    idsEl.appendChild(pill);
  }
  idsEl.style.display = ids.length ? 'flex' : 'none';
  banner.classList.add('visible');
}

export function setupHandoffBanner() {
  byId('agent-handoff-dismiss-btn')?.addEventListener('click', () => {
    byId('agent-handoff-banner')?.classList.remove('visible');
  });
}
