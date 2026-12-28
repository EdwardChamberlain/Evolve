/** The toolbar over the model, the options of the active tool, and the view cube. */
import type { ReactNode } from 'react';
import { Icon } from '../../shared/icons';
import type { IconName } from '../../shared/icons';
import { usePageState } from '../../shared/store';
import { fitVisibleModels, lookFrom, setAutoRotate, setPanMode } from '../camera';
import { reviewEnabled } from '../comment-api';
import { beginCommentPlacement, cancelCommentPlacement, placementHint } from '../comment-composer';
import { isOfflineFile } from '../comments';
import { publishViewerDebugState } from '../debug';
import { fmtNumber } from '../format';
import { measurement } from '../measure';
import { modelLabels, setMode } from '../modes';
import { resolveOverlayPinTarget, setOverlay, setOverlayPinTarget } from '../overlay';
import { showAllParts, toggleGhostRest } from '../parts';
import { LABEL_A, LABEL_B, hasB, hasParts } from '../payload';
import type { ModelRole } from '../payload';
import { activeCadBounds, cutTowardsCamera, resetSection, sectionRange, setSectionState } from '../section';
import { toggleCompare, toggleMeasure, toggleSection } from '../shortcuts';
import { partState, sectionState, state } from '../state';
import type { Axis, View } from '../state';
import type { CadBounds } from '../three-types';

interface ToolProps {
  id: string;
  icon: IconName;
  label: string;
  shortcut: string;
  active?: boolean;
  disabled?: boolean;
  hint?: string;
  onClick: () => void;
}

function ToolButton({ id, icon, label, shortcut, active = false, disabled = false, hint, onClick }: ToolProps) {
  return (
    <button id={id} type="button" className="tool" aria-label={label} aria-pressed={active} disabled={disabled}
      title={hint ?? `${label} (${shortcut})`} onClick={onClick}>
      <Icon name={icon} /><span>{label}</span>
    </button>
  );
}

const VIEWS: { view: View; id: string; label: string }[] = [
  { view: 'single-a', id: 'btn-single-a', label: 'Previous' },
  { view: 'single-b', id: 'btn-single-b', label: 'Current' },
  { view: 'side-by-side', id: 'btn-side', label: 'Side by side' },
  { view: 'overlay', id: 'btn-overlay', label: 'Overlay' },
];

function CompareOptions() {
  if (!hasB) {
    return (
      <div className="tool-options" id="compare-options">
        <span>There is only one version here. Compare becomes available when Claude builds the next one.</span>
      </div>
    );
  }
  return (
    <div className="tool-options" id="compare-options" role="group" aria-label="Compare">
      <div className="segments">
        {VIEWS.map(({ view, id, label }) => (
          <button key={view} id={id} type="button" aria-pressed={state.currentMode === view}
            title={view === 'single-a' ? LABEL_A : view === 'single-b' ? LABEL_B : undefined}
            onClick={() => setMode(view)}>{label}</button>
        ))}
      </div>
      {state.currentMode === 'overlay' && <OverlayLayers />}
    </div>
  );
}

function OverlayLayers() {
  return (
    <div id="overlay-controls">
      {(['a', 'b'] as ModelRole[]).map(role => (
        <div key={role} className="overlay-layer">
          <label title={role === 'a' ? LABEL_A : LABEL_B}>
            <input type="checkbox" id={`visible-${role}`} checked={state.overlay[role].visible}
              onChange={event => setOverlay(role, { visible: event.target.checked })} />
            <i className={`swatch ${role === 'a' ? 'previous' : 'current'}`} />
            {role === 'a' ? 'Previous' : 'Current'}
          </label>
          <input type="range" id={`opacity-${role}`} min="0" max="100" value={state.overlay[role].opacity}
            aria-label={`${role === 'a' ? 'Previous' : 'Current'} opacity`}
            onChange={event => setOverlay(role, { opacity: Number(event.target.value) })} />
        </div>
      ))}
    </div>
  );
}

function SectionOptions() {
  const { min, max, step } = sectionRange();
  const offset = sectionState.offset_mm.toFixed(1);
  return (
    <div className="tool-options" id="section-controls" role="group" aria-label="Section">
      <div className="segments" aria-label="Section axis">
        {(['x', 'y', 'z'] as Axis[]).map(axis => (
          <button key={axis} type="button" data-section-axis={axis} aria-pressed={sectionState.axis === axis}
            onClick={() => cutTowardsCamera(axis)}>{axis.toUpperCase()}</button>
        ))}
      </div>
      <input type="range" id="section-offset" min={min} max={max} step={step} value={sectionState.offset_mm}
        aria-label="Section position in mm"
        onChange={event => setSectionState({ enabled: true, offset_mm: Number(event.target.value) })} />
      <span id="section-kept-label" title="The side that is kept">
        {sectionState.axis.toUpperCase()} {sectionState.flip ? '≥' : '≤'} {offset} mm
      </span>
      <button id="section-flip-btn" type="button" className="button" aria-pressed={sectionState.flip}
        onClick={() => setSectionState({ enabled: true, flip: !sectionState.flip })}>Flip</button>
      <button id="section-reset-btn" type="button" className="button" onClick={resetSection}>Reset</button>
    </div>
  );
}

function MeasureOptions() {
  const result = measurement();
  return (
    <div className="tool-options" id="measure-options" role="status">
      {result ? (
        <>
          <strong id="measure-distance">{result.distance.toFixed(2)} mm</strong>
          {result.delta.map((value, axis) => (
            <span key={axis}><span className="muted">{'XYZ'[axis]}</span> {value.toFixed(2)}</span>
          ))}
          <span className="muted">Click again to start over</span>
        </>
      ) : (
        <span>{state.measured.length
          ? 'Click the second point'
          : 'Click the first point. Clicks near a corner snap to it.'}</span>
      )}
    </div>
  );
}

function PlacementOptions() {
  const target = state.currentMode === 'overlay' ? resolveOverlayPinTarget() : null;
  return (
    <div className="tool-options" id="comment-placement-hud" role="status">
      <span id="comment-placement-hint">{state.commentStatus || placementHint()}</span>
      {target && (
        <div className="segments" id="overlay-pin-target" role="group" aria-label="Comment on">
          {(['a', 'b'] as ModelRole[]).map(role => (
            <button key={role} type="button" id={`overlay-target-${role}`} aria-pressed={target.role === role}
              disabled={role === 'a' ? !target.aVis : !target.bVis}
              onClick={() => setOverlayPinTarget(role)}>{role === 'a' ? 'Previous' : 'Current'}</button>
          ))}
        </div>
      )}
      <button type="button" className="button" onClick={cancelCommentPlacement}>Cancel <kbd>Esc</kbd></button>
    </div>
  );
}

const FACES = [
  { name: 'Front', preset: 'front', turn: '' },
  { name: 'Right', preset: 'right', turn: 'rotateY(90deg)' },
  { name: 'Back', preset: 'back', turn: 'rotateY(180deg)' },
  { name: 'Left', preset: 'left', turn: 'rotateY(-90deg)' },
  { name: 'Top', preset: 'top', turn: 'rotateX(90deg)' },
  { name: 'Bottom', preset: 'bottom', turn: 'rotateX(-90deg)' },
] as const;

function ViewCube() {
  return (
    <div id="view-cube" role="group" aria-label="View from">
      <div id="view-cube-faces">
        {FACES.map(({ name, preset, turn }) => (
          <button key={name} type="button" style={{ transform: `${turn} translateZ(23px)` }}
            aria-label={`${name} view`} title={`${name} view`} onClick={() => lookFrom(preset)}>{name}</button>
        ))}
      </div>
      <button type="button" id="view-home-btn" className="button" title="Corner view" onClick={() => lookFrom('iso')}>
        Corner
      </button>
    </div>
  );
}

function ModelLabel({ id, text, copy = '' }: { id: string; text: string; copy?: string }) {
  if (!text) return null;
  return (
    <span className="model-label" id={id} data-full-label={text} title={text}>
      <span id={`${id}-text`}>{text}</span>
      {copy && (
        <button type="button" id={`${id}-copy`} className="link-button" title={copy}
          onClick={() => navigator.clipboard.writeText(copy)}>Copy ID</button>
      )}
    </span>
  );
}

function ViewportFooter() {
  const labels = modelLabels();
  const size = (role: ModelRole) => {
    const own = role === 'b' ? state.reviewModelB : state.reviewModelA;
    const bounds: CadBounds = (state.splitMode && own?.userData.cadBounds) || activeCadBounds();
    return (['x', 'y', 'z'] as Axis[]).map(axis => fmtNumber(bounds[axis][1] - bounds[axis][0])).join(' × ');
  };
  const wide = state.splitMode;
  const how = state.panning ? 'Drag to pan' : 'Drag to orbit';
  return (
    <div id="viewport-footer" className={wide ? 'split' : ''}>
      <div className="footer-side">
        <ModelLabel id="label-left" text={labels.left} copy={labels.copy} />
        {state.viewerReady && <span id="model-size" title="Overall size, X × Y × Z">{size('a')} mm</span>}
        <button type="button" id="pan-btn" className="link-button" aria-pressed={state.panning}
          title="Switch between turning and moving the model. Shift-drag always does the other; scroll to zoom."
          onClick={() => setPanMode(!state.panning)}>{how}</button>
        <button type="button" id="pause-btn" className="link-button" aria-pressed={state.rotating}
          aria-label={state.rotating ? 'Stop turning the model' : 'Turn the model slowly'}
          title={state.rotating ? 'Stop turning the model' : 'Turn the model slowly'}
          onClick={() => setAutoRotate(!state.rotating)}>
          <Icon name={state.rotating ? 'pause' : 'play'} size={14} />
        </button>
      </div>
      {labels.right && (
        <div className="footer-side">
          <ModelLabel id="label-right" text={labels.right} />
          {state.viewerReady && <span title="Overall size, X × Y × Z">{size('b')} mm</span>}
        </div>
      )}
    </div>
  );
}

function openOptions(): ReactNode {
  if (state.commentPlacement) return <PlacementOptions />;
  if (state.tool === 'compare') return <CompareOptions />;
  if (state.tool === 'section') return <SectionOptions />;
  if (state.tool === 'measure') return <MeasureOptions />;
  return null;
}

export function ViewportControls() {
  usePageState();
  const comparing = ['side-by-side', 'overlay'].includes(state.currentMode);
  const partsAltered = partState.hidden.size > 0 || partState.isolated.size > 0 || partState.ghostRest;
  return (
    <>
      <div id="tools">
        <div id="viewer-tools" role="toolbar" aria-label="Model tools">
          <ToolButton id="compare-btn" icon="compare" label="Compare" shortcut="V"
            active={comparing || state.tool === 'compare'} onClick={toggleCompare} />
          <ToolButton id="section-btn" icon="section" label="Section" shortcut="S" active={sectionState.enabled}
            onClick={() => {
              // With another tool's options open, the first press brings these back.
              if (sectionState.enabled && state.tool !== 'section') {
                state.tool = 'section';
                publishViewerDebugState();
              } else toggleSection();
            }} />
          <ToolButton id="measure-btn" icon="measure" label="Measure" shortcut="M" active={state.measuring}
            onClick={toggleMeasure} />
          <ToolButton id="ghost-rest-btn" icon="ghost" label="Ghost" shortcut="G" active={partState.ghostRest}
            disabled={!hasParts} onClick={toggleGhostRest}
            hint={hasParts ? 'Fade every part except the selected one (G)' : 'Needs named parts'} />
          <ToolButton id="fit-view-btn" icon="fit" label="Fit" shortcut="F" onClick={fitVisibleModels} />
          <ToolButton id="new-comment-btn" icon="comment" label="Comment" shortcut="C"
            active={Boolean(state.commentPlacement)} disabled={!reviewEnabled} onClick={beginCommentPlacement}
            hint={reviewEnabled ? undefined : isOfflineFile
              ? 'Offline snapshot (read-only). Open the live workbench to comment.'
              : 'Open this model from the live workbench to comment.'} />
        </div>
        {openOptions()}
        {partsAltered && (
          <button id="show-all-btn" type="button" className="button" onClick={showAllParts}>Show every part normally</button>
        )}
      </div>
      <ViewCube />
      <ViewportFooter />
      {!state.inspectorOpen && (
        <button id="open-inspector-btn" type="button" className="button" title="Show the inspector" onClick={() => {
          state.inspectorOpen = true;
          publishViewerDebugState();
        }}><Icon name="expand" size={16} />Inspector</button>
      )}
      {state.loadFailed && (
        <p id="load-failed" role="alert">This model could not be loaded. Reopen it with <code>agentcad viewer open</code>.</p>
      )}
    </>
  );
}
