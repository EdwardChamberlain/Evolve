import '../shared/tokens.css';
import './styles.css';
import { StrictMode } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { byId, isTyping } from '../viewer/dom';
import { FeedbackPanel } from './feedback';
import { EvidencePanel } from './evidence';
import { BuildError, Header } from './header';
import { Revisions } from './revisions';
import { sendKey, startSession } from './session';

const show = (id: string, content: ReactNode) =>
  createRoot(byId(id)).render(<StrictMode>{content}</StrictMode>);

show('header', <Header />);
show('build-error', <BuildError />);
show('revisions', <Revisions />);
show('panels', <><EvidencePanel /><FeedbackPanel /></>);
startSession();

// The model is in a frame; shortcuts should work wherever the focus is.
window.addEventListener('keydown', event => {
  if (event.ctrlKey || event.metaKey || event.altKey || isTyping()) return;
  sendKey(event.key);
});
