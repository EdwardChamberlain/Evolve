/** The docked panel beside the model. */
import type { ComponentType } from 'react';
import { useLayoutEffect } from 'react';
import { Icon } from '../../shared/icons';
import { usePageState } from '../../shared/store';
import { failedChecks } from '../checks';
import { publishViewerDebugState } from '../debug';
import { byId } from '../dom';
import { handoffDetails, handoffNote } from '../handoff';
import { openTab } from '../modes';
import { PART_CHANGES } from '../payload';
import { state } from '../state';
import type { Tab } from '../state';
import { ChangesTab } from './changes-tab';
import { ChecksTab } from './checks-tab';
import { CommentsTab } from './comments-tab';
import { PartsTab } from './parts-tab';

const changeCount = PART_CHANGES
  ? [PART_CHANGES.added, PART_CHANGES.removed, PART_CHANGES.renamed, PART_CHANGES.changed]
    .reduce((sum, items) => sum + (items?.length ?? 0), 0)
  : 0;

const TABS: { tab: Tab; label: string; Panel: ComponentType; count: () => number; about: string }[] = [
  { tab: 'parts', label: 'Parts', Panel: PartsTab, count: () => 0, about: '' },
  { tab: 'changes', label: 'Changes', Panel: ChangesTab, count: () => changeCount, about: 'changed parts' },
  { tab: 'checks', label: 'Checks', Panel: ChecksTab, count: failedChecks, about: 'failed' },
  {
    tab: 'comments', label: 'Comments', Panel: CommentsTab, about: 'unresolved',
    count: () => state.reviewComments.filter(comment => comment.status !== 'resolved').length,
  },
];

let dismissed = '';

function HandoffBanner() {
  const handoff = handoffNote();
  const key = JSON.stringify(handoff);
  if (!handoff || key === dismissed) return null;
  const details = handoffDetails();
  return (
    <div id="agent-handoff-banner" role="status">
      <div>
        <strong id="agent-handoff-banner-label">{handoff.label}</strong>
        {handoff.note && <p id="agent-handoff-banner-note">{handoff.note}</p>}
        {handoff.ids.length > 0 && (
          <div id="agent-handoff-banner-ids">{handoff.ids.map(id => <code key={id}>{id}</code>)}</div>
        )}
        {details.length > 0 && (
          <details>
            <summary>What Claude set up</summary>
            <dl id="agent-handoff-details">
              {details.map(([key_, value]) => <div key={key_}><dt>{key_}</dt><dd>{value}</dd></div>)}
            </dl>
          </details>
        )}
      </div>
      <button id="agent-handoff-dismiss-btn" type="button" className="button icon-button" aria-label="Dismiss note"
        onClick={() => { dismissed = key; publishViewerDebugState(); }}><Icon name="close" size={16} /></button>
    </div>
  );
}

function onTabKeys(event: React.KeyboardEvent) {
  const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
  if (!step) return;
  event.preventDefault();
  const index = TABS.findIndex(({ tab }) => tab === state.tab);
  const next = TABS[(index + step + TABS.length) % TABS.length].tab;
  openTab(next);
  byId(`tab-${next}`).focus();
}

export function Inspector() {
  usePageState();
  const open = state.inspectorOpen;
  useLayoutEffect(() => { byId('inspector').hidden = !open; }, [open]);
  return (
    <>
      <div id="tabs">
        <div role="tablist" aria-label="Inspector" onKeyDown={onTabKeys}>
          {TABS.map(({ tab, label, count, about }) => {
            const number = count();
            return (
              <button key={tab} id={`tab-${tab}`} type="button" role="tab" aria-selected={state.tab === tab}
                aria-controls={`panel-${tab}`} tabIndex={state.tab === tab ? 0 : -1} onClick={() => openTab(tab)}>
                {label}
                {number > 0 && <span className={`count${tab === 'checks' ? ' bad' : ''}`} title={`${number} ${about}`}>{number}</span>}
              </button>
            );
          })}
        </div>
        <button id="close-inspector-btn" type="button" className="button icon-button" aria-label="Hide the inspector"
          title="Hide the inspector" onClick={() => {
            state.inspectorOpen = false;
            publishViewerDebugState();
          }}><Icon name="collapse" size={16} /></button>
      </div>
      <HandoffBanner />
      {TABS.map(({ tab, Panel }) => (
        <div key={tab} id={`panel-${tab}`} className="panel" role="tabpanel" aria-labelledby={`tab-${tab}`}
          hidden={state.tab !== tab}><Panel /></div>
      ))}
    </>
  );
}
