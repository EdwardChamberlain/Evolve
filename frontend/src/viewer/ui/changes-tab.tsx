import { useRef, useState } from 'react';
import { fmtNumber } from '../format';
import { selectPart } from '../parts';
import {
  DIFF_OVERLAY_PNG_URL,
  DIFF_SIDE_PNG_URL,
  DIFF_VOLUME_PNG_URL,
  LABEL_A,
  LABEL_B,
  PART_CHANGES,
  PREVIEW_PNG_URL,
  hasB,
} from '../payload';
import type { Evidence } from '../payload';
import { partObjects, state } from '../state';
import type { Axis } from '../state';

const KINDS = [
  ['Added', 'added'],
  ['Removed', 'removed'],
  ['Renamed', 'renamed'],
  ['Changed', 'changed'],
] as const;

const CHANGE_WORDS: Record<string, string> = {
  geometry: 'reshaped', position: 'moved', group: 'regrouped', color: 'recoloured',
};

function PartChange({ kind, item }: { kind: string; item: Evidence }) {
  const name = kind === 'Renamed' ? `${item.from || item.id} → ${item.to || item.id}` : item.name || item.id;
  return (
    <li className="change-row">
      <span className={`change-kind ${kind.toLowerCase()}`}>{kind}</span>
      <span className="change-text">
        {partObjects.has(item.id) && kind !== 'Removed'
          ? <button type="button" className="name" onClick={() => selectPart(item.id, { focus: true })}>{name}</button>
          : <span className="name">{name}</span>}
        {kind === 'Changed' && <span className="muted small">{item.fields.map((field: string) => CHANGE_WORDS[field] ?? field).join(', ')}</span>}
      </span>
    </li>
  );
}

function SizeChange() {
  const a = state.reviewModelA?.userData.cadBounds;
  const b = state.reviewModelB?.userData.cadBounds;
  if (!a || !b) return null;
  const size = (bounds: Evidence, axis: Axis) => bounds[axis][1] - bounds[axis][0];
  return (
    <table id="size-changes">
      <caption className="section-title">Overall size, mm</caption>
      <thead><tr><td /><th scope="col">Previous</th><th scope="col">Current</th></tr></thead>
      <tbody>
        {(['x', 'y', 'z'] as Axis[]).map(axis => {
          const [was, is] = [fmtNumber(size(a, axis)), fmtNumber(size(b, axis))];
          return (
            <tr key={axis} className={was === is ? '' : 'differs'}>
              <th scope="row">{axis.toUpperCase()}</th><td>{was}</td><td>{is}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const IMAGES = [
  { id: 'img-preview', src: PREVIEW_PNG_URL, title: 'Current model', about: 'Four views Claude reads after a build.' },
  { id: 'img-diff-side', src: DIFF_SIDE_PNG_URL, title: 'Previous and current', about: 'Four matched views of each version.' },
  {
    id: 'img-diff-overlay', src: DIFF_OVERLAY_PNG_URL, title: 'Outline comparison',
    about: 'Each version is centred before comparing, so a moved part can look unmoved. Grey is shared, blue only previous, orange only current.',
  },
  {
    id: 'img-diff-volume', src: DIFF_VOLUME_PNG_URL, title: 'Volume comparison',
    about: 'In true position. Grey is shared, blue only previous, orange only current.',
  },
].filter(image => image.src);

function ClaudeImages() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [shown, setShown] = useState(IMAGES[0]);
  return (
    <section id="agent-view">
      <h3 className="section-title">What Claude saw</h3>
      {!IMAGES.length && (
        <p id="panel-agent-images-empty" className="empty">Claude did not ask for pictures of this build.</p>
      )}
      {IMAGES.map(image => (
        <figure key={image.id}>
          <button type="button" title="Enlarge" onClick={() => { setShown(image); dialog.current?.showModal(); }}>
            <img id={image.id} src={image.src} alt={image.title} />
          </button>
          <figcaption><strong>{image.title}</strong> <span className="muted">{image.about}</span></figcaption>
        </figure>
      ))}
      <dialog ref={dialog} id="image-dialog" aria-label={shown?.title} onClick={() => dialog.current?.close()}>
        {shown && <img src={shown.src} alt={shown.title} />}
        <button type="button" className="button">Close</button>
      </dialog>
    </section>
  );
}

export function ChangesTab() {
  return (
    <>
      {!hasB && <p className="empty">This is the only version here, so there is nothing to compare it with yet.</p>}
      {hasB && (
        <section id="parts-changes">
          <p id="parts-changes-heading" className="tab-intro">
            What changed from <strong>{LABEL_A}</strong> to <strong>{LABEL_B}</strong>
          </p>
          {PART_CHANGES && (
            <>
              <p id="parts-change-summary" className="muted small">{PART_CHANGES.summary}</p>
              <ul id="parts-change-list">
                {KINDS.flatMap(([kind, key]) => (PART_CHANGES![key] ?? []).map((item: Evidence) => (
                  <PartChange key={`${kind}-${item.id}`} kind={kind} item={item} />
                )))}
              </ul>
            </>
          )}
          {!PART_CHANGES && <p className="muted small">Name the parts to see which of them changed.</p>}
          <SizeChange />
        </section>
      )}
      <ClaudeImages />
    </>
  );
}
