/** Your parts, and a way to start another. Claude does the designing. */
import '../shared/tokens.css';
import './styles.css';
import { StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { ThemeButton } from '../shared/theme-button';

interface Part {
  name: string;
  path: string;
  prompt: string;
  version: number | null;
  comments: number;
  approved: boolean;
  preview: boolean;
  problem: string | null;
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, body === undefined ? { cache: 'no-store' } : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message ?? 'That did not work.');
  return result as T;
}

function CopyLine({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
  };
  return (
    <div className="copy-line">
      <code>{text}</code>
      <button type="button" className="button" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy'}</button>
    </div>
  );
}

function NewPart({ onCreated, onClose }: { onCreated: () => void; onClose: () => void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [created, setCreated] = useState<{ name: string; prompt: string } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    try {
      setCreated(await call('parts', { name: name.trim() }));
      setError('');
      onCreated();
    } catch (problem) {
      setError((problem as Error).message);
    }
  };
  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="new-title">
      <h2 id="new-title">{created ? `${created.name} is ready` : 'New part'}</h2>
      {created ? (
        <>
          <p>Paste this into Claude Code, and finish the sentence with what you want.</p>
          <CopyLine text={created.prompt} />
          <div className="actions"><button type="button" className="button primary" onClick={onClose}>Done</button></div>
        </>
      ) : (
        <form onSubmit={submit}>
          <label htmlFor="part-name">Name</label>
          <input id="part-name" value={name} onChange={event => setName(event.target.value)} autoFocus
            placeholder="shelf-bracket" maxLength={64} required />
          {error && <p className="error" role="alert">{error}</p>}
          <div className="actions">
            <button type="button" className="button" onClick={onClose}>Cancel</button>
            <button type="submit" className="button primary">Create</button>
          </div>
        </form>
      )}
    </dialog>
  );
}

function state(part: Part): { text: string; tone: string } {
  if (part.problem) return { text: 'Needs attention', tone: 'you' };
  if (part.version === null) return { text: 'Nothing built yet', tone: '' };
  if (part.comments) return { text: `${part.comments} open ${part.comments === 1 ? 'comment' : 'comments'}`, tone: 'you' };
  if (part.approved) return { text: `v${part.version} approved`, tone: 'good' };
  return { text: `v${part.version} to review`, tone: 'you' };
}

function Card({ part, onError }: { part: Part; onError: (message: string) => void }) {
  const open = async () => {
    try {
      const { url } = await call<{ url: string }>('open', { name: part.name });
      window.location.assign(url);
    } catch (problem) {
      onError((problem as Error).message);
    }
  };
  const { text, tone } = state(part);
  return (
    <li className="card">
      <button type="button" className="card-open" onClick={() => void open()} disabled={Boolean(part.problem)}>
        <span className="picture">
          {part.preview
            ? <img src={`preview/${encodeURIComponent(part.name)}?v=${part.version}`} alt="" />
            : <span className="muted">No picture yet</span>}
        </span>
        <strong>{part.name}</strong>
        <span className={`badge ${tone}`}>{text}</span>
      </button>
      {part.problem && <p className="error">{part.problem}</p>}
      {!part.problem && part.version === null && <CopyLine text={part.prompt} />}
    </li>
  );
}

function Home() {
  const [parts, setParts] = useState<Part[] | null>(null);
  const [folder, setFolder] = useState('');
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const load = useCallback(async () => {
    try {
      const result = await call<{ folder: string; parts: Part[] }>('parts');
      setParts(result.parts);
      setFolder(result.folder);
      setError('');
    } catch (problem) {
      setError((problem as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
    // Claude builds and the engineer comments elsewhere; keep the list current.
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 4000);
    return () => window.clearInterval(timer);
  }, [load]);
  return (
    <>
      <header>
        <strong className="wordmark">Evolve</strong>
        <span className="muted folder">{folder}</span>
        <button type="button" className="button primary" onClick={() => setAdding(true)}>New part</button>
        <ThemeButton />
      </header>
      <main>
        {error && <p className="error" role="alert">{error}</p>}
        {parts?.length === 0 && (
          <p className="empty">No parts yet. Choose <strong>New part</strong>, or ask Claude Code to make one.</p>
        )}
        <ul className="grid">{parts?.map(part => <Card key={part.name} part={part} onError={setError} />)}</ul>
      </main>
      {adding && <NewPart onCreated={() => void load()} onClose={() => setAdding(false)} />}
    </>
  );
}

createRoot(document.getElementById('home')!).render(<StrictMode><Home /></StrictMode>);
