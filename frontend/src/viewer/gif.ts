/** Animated GIF export of the current view. */
import GIF from 'gif.js/dist/gif.js';
import workerSource from 'gif.js/dist/gif.worker.js?raw';
import { distanceForTurning, setAutoRotate } from './camera';
import { publishViewerDebugState } from './debug';
import { reportActivity } from './host';
import { camera, controls, renderFrame, renderer } from './scene';
import { state } from './state';


// A page opened from disk may only start a worker from a script it made itself,
// so the encoder's worker travels inside the bundle and becomes a blob URL here.
let cachedWorkerUrl: string | null = null;
function getGifWorkerUrl() {
  cachedWorkerUrl ??= URL.createObjectURL(new Blob([workerSource], { type: 'application/javascript' }));
  return cachedWorkerUrl;
}

export async function exportGif() {
  if (state.exporting) return;
  const report = (progress: string | null) => {
    state.exporting = progress;
    publishViewerDebugState();
    reportActivity();
  };
  report('preparing…');

  const workerUrl = getGifWorkerUrl();

  const wasRotating = controls.autoRotate;
  setAutoRotate(false);

  const startPosition = camera.position.clone();
  const startTarget = controls.target.clone();
  const offset = camera.position.clone().sub(controls.target);
  // A long part framed end-on would swing out of view, unless zoomed in on purpose.
  const radius = state.cameraAimed ? offset.length() : Math.max(offset.length(), distanceForTurning());
  const startAzimuth = Math.atan2(offset.x, offset.z);
  const elevation = Math.asin(offset.y / offset.length());

  // Downsample to a bounded edge so file size stays sane. The live canvas
  // can be 2000+px on high-DPI displays — a raw capture produces 10+MB GIFs.
  const maxEdge = 720;
  const srcW = renderer.domElement.width;
  const srcH = renderer.domElement.height;
  const scale = Math.min(1, maxEdge / Math.max(srcW, srcH));
  const w = Math.max(1, Math.round(srcW * scale));
  const h = Math.max(1, Math.round(srcH * scale));
  const wmCanvas = document.createElement('canvas');
  wmCanvas.width = w;
  wmCanvas.height = h;
  const wmCtx = wmCanvas.getContext('2d', { willReadFrequently: true })!;

  const gif = new GIF({
    workers: 2,
    quality: 10,
    width: w,
    height: h,
    workerScript: workerUrl,
  });

  const totalFrames = 60;
  for (let i = 0; i < totalFrames; i++) {
    const az = startAzimuth + (i / totalFrames) * Math.PI * 2;
    camera.position.set(
      startTarget.x + radius * Math.cos(elevation) * Math.sin(az),
      startTarget.y + radius * Math.sin(elevation),
      startTarget.z + radius * Math.cos(elevation) * Math.cos(az),
    );
    camera.lookAt(startTarget);
    renderFrame();

    wmCtx.drawImage(renderer.domElement, 0, 0, w, h);
    wmCtx.fillStyle = 'rgba(30, 30, 30, 0.7)';
    wmCtx.font = '600 14px sans-serif';
    wmCtx.textAlign = 'right';
    wmCtx.textBaseline = 'bottom';
    wmCtx.fillText('Evolve', w - 10, h - 10);

    gif.addFrame(wmCanvas, { copy: true, delay: 50 });
    report(`capturing ${Math.round(((i + 1) / totalFrames) * 100)}%`);
    await new Promise(r => setTimeout(r, 0));
  }

  gif.on('progress', p => {
    report(`encoding ${Math.round(p * 100)}%`);
  });
  gif.on('finished', blob => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'evolve-export.gif';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    camera.position.copy(startPosition);
    controls.target.copy(startTarget);
    camera.lookAt(startTarget);
    setAutoRotate(wasRotating);
    report(null);
  });
  gif.render();
}
