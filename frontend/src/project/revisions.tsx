/** The list of revisions: docked beside the model, or a drop-down on a narrow page. */
import { useEffect, useState } from 'react';
import { Icon } from '../shared/icons';
import { usePageState } from '../shared/store';
import { FeedbackToggle } from './feedback';
import { compareWith, followLatest, showRevision, showVersion, snapshotOfPage, toggleEvidence } from './session';
import type { Revision } from './session';

function age(created: string | null | undefined, now: number) {
  const minutes = Math.round((now - Date.parse(created ?? '')) / 60_000);
  if (Number.isNaN(minutes)) return '';
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)} h ago`;
  return new Date(created!).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** The corner view from the picture Claude was given of this build. */
function Thumbnail({ version }: { version: number }) {
  const [missing, setMissing] = useState(false);
  return (
    <span className="thumbnail">
      {!missing && <img src={`artifacts/${version}/preview.png`} alt="" loading="lazy" onError={() => setMissing(true)} />}
    </span>
  );
}

type Page = ReturnType<typeof snapshotOfPage>;

const closeDropDown = () => {
  const list = document.getElementById('revisions');
  if (list?.matches(':popover-open')) list.hidePopover();
};

function Build({ item, page, now }: { item: Revision; page: Page; now: number }) {
  const version = item.version!;
  const shown = page.shownVersion === version;
  const compared = page.shownVersion !== null && page.compared === version;
  return (
    <li className={shown ? 'shown' : ''} data-version={version}>
      <button type="button" className="revision" aria-current={shown || undefined}
        onClick={() => { showVersion(version); closeDropDown(); }}>
        <Thumbnail version={version} />
        <span className="revision-text">
          <strong>v{version}{item.approved && <span className="approved-mark" title="Approved"><Icon name="check" size={14} /></span>}
            {item.latest ? ' Latest' : ''}{compared ? ' Compared' : ''}</strong>
          <span>{item.label}</span>
          <span>{age(item.created, now)}</span>
        </span>
      </button>
      {page.shownVersion !== null && !shown && page.live && (page.against === version
        ? <button type="button" className="quiet-button compare reset" onClick={() => { compareWith(null); closeDropDown(); }}>Reset</button>
        : !compared && (
          <button type="button" className="quiet-button compare" aria-label={`Compare v${page.shownVersion} with v${version}`}
            onClick={() => { compareWith(version); closeDropDown(); }}>Compare</button>
        ))}
    </li>
  );
}

function Candidate({ item, page }: { item: Revision; page: Page }) {
  const shown = page.shownRevision === item.id;
  return (
    <li className={shown ? 'shown' : ''}>
      <button type="button" className="revision" aria-current={shown || undefined}
        onClick={() => { showRevision(item.id); closeDropDown(); }}>
        <span className="revision-text"><strong>Candidate</strong><span>{item.label}</span><span>{item.id.slice(0, 10)}…</span></span>
      </button>
    </li>
  );
}

function WorkingActions({ page }: { page: Page }) {
  if (!page.experimental) return null;
  return (
    <div className="working-actions">
      {page.shownRevision && !page.pinnedRevision && (
        <button id="pin" type="button" className="button" onClick={() => showRevision(page.shownRevision!)}>Pin this revision</button>
      )}
      {page.pinnedRevision && <button id="follow" type="button" className="button" onClick={followLatest}>Follow working</button>}
      {page.accepted?.revision_id && (
        <a id="accepted" className="button" href={`?revision=${page.accepted.revision_id}`}>Review accepted</a>
      )}
      {page.selected?.revision_id && (
        <button id="evidence-toggle" type="button" className="button" onClick={toggleEvidence}>Checks and diagnostics</button>
      )}
    </div>
  );
}

const narrow = matchMedia('(max-width: 900px)');

export function Revisions() {
  usePageState();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    // A popover is hidden until opened, which only a narrow page wants.
    const list = document.getElementById('revisions')!;
    const sync = () => { if (narrow.matches) list.setAttribute('popover', 'auto'); else list.removeAttribute('popover'); };
    sync();
    narrow.addEventListener('change', sync);
    return () => { clearInterval(timer); narrow.removeEventListener('change', sync); };
  }, []);
  const page = snapshotOfPage();
  const latest = page.revisions.find(item => item.latest);
  return (
    <>
      <h2>Revisions</h2>
      <WorkingActions page={page} />
      {page.building && (
        <p id="building" role="status"><i />Claude is building{page.building.label ? ` “${page.building.label}”` : ''}…</p>
      )}
      <ol>
        {page.activeView && (
          <li className={page.shownView ? 'shown' : ''}>
            <button type="button" className="revision" onClick={() => { followLatest(); closeDropDown(); }}>
              <span className="revision-text"><strong>Claude’s view</strong><span>{page.activeView}</span></span>
            </button>
          </li>
        )}
        {page.revisions.map(item => item.kind === 'candidate'
          ? <Candidate key={item.id} item={item} page={page} />
          : <Build key={item.id} item={item} page={page} now={now} />)}
      </ol>
      {!page.revisions.length && !page.activeView && <p className="muted">Builds appear here as Claude makes them.</p>}
      <footer>
        {page.pinned && !page.experimental && page.live && (
          <button id="latest-build" type="button" className="button" onClick={followLatest}>Follow the latest build</button>
        )}
        {latest?.source && <p>Claude built v{latest.version} from <strong>{latest.source}</strong></p>}
        <FeedbackToggle />
      </footer>
    </>
  );
}
