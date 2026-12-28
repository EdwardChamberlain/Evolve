import { restoreCommentView } from '../comment-pins';
import {
  allMembersInSet,
  connectionSummary,
  groupLabel,
  groupPartIds,
  partColor,
  partLabel,
  selectGroup,
  selectPart,
  toggleGroupHidden,
  toggleGroupIsolated,
  togglePartHidden,
  togglePartIsolated,
} from '../parts';
import { GROUPS, LABEL_A, PARTS, PREVIOUS_PARTS, hasB } from '../payload';
import type { Part } from '../payload';
import { partState, state } from '../state';
import { commentNumber } from './comment-pins';

interface RowProps {
  id: string;
  label: string;
  detail: string;
  warning?: string;
  color: string;
  kind: 'part' | 'group';
  selected: boolean;
  hidden: boolean;
  isolated: boolean;
  onFocus: () => void;
  onHide: () => void;
  onIsolate: () => void;
}

function Row({ id, label, detail, warning, color, kind, selected, hidden, isolated, ...on }: RowProps) {
  const comments = kind === 'part'
    ? state.reviewComments.filter(comment => comment.target?.part_id === id && comment.status !== 'resolved')
    : [];
  return (
    <li className={`part-row${selected ? ' selected' : ''}${hidden ? ' hidden' : ''}`} {...{ [`data-${kind}-id`]: id }}>
      <i className="swatch" style={{ background: color }} />
      <div className="part-text">
        <button type="button" className="name" title={`Look at ${label}`} onClick={on.onFocus}>{label}</button>
        {detail && <span className="muted small">{detail}</span>}
        {warning && <span className="warning small">{warning}</span>}
      </div>
      {comments.map(comment => (
        <button key={comment.id} type="button" className="part-comment-badge" title={comment.text}
          aria-label={`Comment ${commentNumber(comment)}`} onClick={() => restoreCommentView(comment)}>
          {commentNumber(comment)}
        </button>
      ))}
      <div className="row-actions">
        <button type="button" className="button" data-action="hide" aria-pressed={hidden}
          onClick={on.onHide}>{hidden ? 'Show' : 'Hide'}</button>
        <button type="button" className="button" data-action="isolate" aria-pressed={isolated}
          title="Show only this" onClick={on.onIsolate}>Isolate</button>
      </div>
    </li>
  );
}

function PartRow({ part }: { part: Part }) {
  const label = partLabel(part);
  const disconnected = part.connection?.status === 'disconnected';
  const connection = connectionSummary(part);
  const isolated = partState.isolated.has(part.id);
  return (
    <Row kind="part" id={part.id} label={label} color={partColor(part)}
      detail={[label === part.id ? '' : part.id, part.part_of, disconnected ? '' : connection].filter(Boolean).join(' · ')}
      warning={disconnected ? connection : undefined}
      selected={partState.selected === part.id || isolated} hidden={partState.hidden.has(part.id)} isolated={isolated}
      onFocus={() => selectPart(part.id, { focus: true })}
      onHide={() => togglePartHidden(part.id)} onIsolate={() => togglePartIsolated(part.id)} />
  );
}

export function PartsTab() {
  if (!PARTS.length && !PREVIOUS_PARTS.length) {
    return (
      <p className="empty">
        This model has no named parts. Claude can name them with <code>show_object(…, name="…")</code> so that you can
        hide, isolate and comment on each one.
      </p>
    );
  }
  return (
    <>
      {GROUPS.length > 0 && (
        <section>
          <h3 className="section-title">Groups</h3>
          <ul id="parts-groups" className="rows">
            {GROUPS.map(group => {
              const ids = groupPartIds(group.id);
              const isolated = allMembersInSet(ids, partState.isolated);
              return (
                <Row key={group.id} kind="group" id={group.id} label={groupLabel(group)} color={group.color || '#c0c0c0'}
                  detail={`${ids.length} ${ids.length === 1 ? 'part' : 'parts'}`}
                  selected={isolated || ids.some(id => id === partState.selected)}
                  hidden={allMembersInSet(ids, partState.hidden)} isolated={isolated}
                  onFocus={() => selectGroup(group.id, { focus: true })}
                  onHide={() => toggleGroupHidden(group.id)} onIsolate={() => toggleGroupIsolated(group.id)} />
              );
            })}
          </ul>
        </section>
      )}
      <section>
        {GROUPS.length > 0 && <h3 className="section-title">Parts</h3>}
        <ul id="parts-list" className="rows">{PARTS.map(part => <PartRow key={part.id} part={part} />)}</ul>
      </section>
      {hasB && PREVIOUS_PARTS.length > 0 && (
        <details id="parts-previous">
          <summary>{PREVIOUS_PARTS.length} {PREVIOUS_PARTS.length === 1 ? 'part' : 'parts'} in {LABEL_A}</summary>
          <ul id="parts-previous-list">
            {PREVIOUS_PARTS.map(part => (
              <li key={part.id}><i className="swatch" style={{ background: part.color || '#c0c0c0' }} />{partLabel(part)}</li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
