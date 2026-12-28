import '../shared/tokens.css';
import './styles.css';
import { StrictMode } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { setupCameraControls } from './camera';
import { setupReviewComments } from './comments';
import { defaultTab } from './config';
import { exposeViewer } from './debug';
import { byId } from './dom';
import { listenToHost } from './host';
import { setupLayout } from './layout';
import { loadModels } from './models';
import { liveProject } from './payload';
import { animate } from './render-loop';
import { setupShortcuts } from './shortcuts';
import { state } from './state';
import { CommentPins } from './ui/comment-pins';
import { Header } from './ui/header';
import { Inspector } from './ui/inspector';
import { ViewportControls } from './ui/viewport-controls';

const show = (id: string, content: ReactNode) =>
  createRoot(byId(id)).render(<StrictMode>{content}</StrictMode>);

state.tab = defaultTab();
// Inside the project page that page has the header; on its own, this one does.
if (!liveProject) show('header', <Header />);
show('viewport-controls', <ViewportControls />);
show('comment-pins', <CommentPins />);
show('inspector', <Inspector />);

exposeViewer();
listenToHost();
setupLayout();
setupCameraControls();
setupReviewComments();
setupShortcuts();
void loadModels();
animate();
