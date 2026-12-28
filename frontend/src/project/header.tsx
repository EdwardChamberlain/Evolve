/** Project name, whose turn it is, and the engineer's decisions. */
import { useEffect, useRef, useState } from 'react';
import { Icon } from '../shared/icons';
import { usePageState } from '../shared/store';
import { ThemeButton } from '../shared/theme-button';
import { exportGif, setApproval, snapshotOfPage } from './session';

type Page = ReturnType<typeof snapshotOfPage>;

function ExportMenu({ page }: { page: Page }) {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !menu.current?.contains(event.target as Node)) setOpen(false);
    };
    const leave = () => setOpen(false); // A click on the model lands in the frame.
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', close);
    window.addEventListener('blur', leave);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', close);
      window.removeEventListener('blur', leave);
    };
  }, [open]);
  const name = `${page.project}-v${page.shownVersion}`.replace(/[^\w.-]+/g, '-');
  return (
    <div className="menu" ref={menu}>
      <button id="export-btn" type="button" className="button" aria-expanded={open} aria-haspopup="true"
        onClick={() => setOpen(!open)}>
        <Icon name="export" size={16} /><span>{page.exporting ? `GIF ${page.exporting}` : 'Export'}</span>
      </button>
      <div id="export-menu" className="menu-items" hidden={!open} onClick={() => setOpen(false)}>
        {page.step && <a id="export-step" href={page.step} download={`${name}.step`}>STEP file</a>}
        {page.snapshot && (
          <a id="snapshot" href={page.snapshot.href} download={page.snapshot.download}
            {...(page.snapshot.download ? {} : { target: '_blank', rel: 'noopener' })}
            title="One HTML file that shows this model anywhere, without this server">{page.snapshot.text}</a>
        )}
        <button id="export-gif-btn" type="button" disabled={Boolean(page.exporting) || !page.revisions.length && !page.snapshot}
          onClick={exportGif}>Turning GIF</button>
      </div>
    </div>
  );
}

function ApproveButton({ page }: { page: Page }) {
  const { shown, live } = page;
  if (!shown?.version || page.experimental) return null;
  const { version, approved } = shown;
  return (
    <button id="approve-btn" type="button" className={`button ${approved ? 'approved' : 'primary'}`} disabled={!live}
      title={approved ? 'You approved this version. Click to withdraw.' : 'Record that this version is accepted. Claude can see it.'}
      onClick={() => setApproval(version, !approved)}>
      {approved ? <><Icon name="check" size={16} />Approved v{version}</> : `Approve v${version}`}
    </button>
  );
}

/** Why the newest build is not the one on screen. */
export function BuildError() {
  usePageState();
  const { failure } = snapshotOfPage();
  if (!failure?.message) return null;
  return <><strong>“{failure.label}” did not build.</strong> {failure.message}</>;
}

export function Header() {
  usePageState();
  const page = snapshotOfPage();
  useEffect(() => { document.title = page.project ? `${page.project} · Evolve` : 'Evolve'; }, [page.project]);
  return (
    <>
      <strong className="wordmark">Evolve</strong>
      <span id="project-name">{page.project}</span>
      <button id="revisions-toggle" type="button" className="button" popoverTarget="revisions">
        {page.shownView ?? (page.shownVersion ? `v${page.shownVersion}` : 'Revisions')}
        {page.shownVersion && page.compared ? ` against v${page.compared}` : ''}
        <Icon name="chevron" size={14} />
      </button>
      <span id="status" role="status" title={page.help ?? page.status} className={page.warning ? 'warning' : ''}
        data-connection-state={page.connection} data-selected-revision={page.selected?.revision_id ?? ''}
        data-displayed-revision={page.shownRevision ?? ''} data-accepted-revision={page.accepted?.revision_id ?? ''}>
        {page.status}
      </span>
      <span id="turn" className={`turn ${page.turn.tone}`}><i />{page.turn.text}</span>
      <ExportMenu page={page} />
      <ThemeButton />
      <ApproveButton page={page} />
    </>
  );
}
