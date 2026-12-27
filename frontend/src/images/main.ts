/** Shows a tool's preview images inside an MCP Apps host. */
import './styles.css';
import { byId } from '../viewer/dom';

interface PreviewImage {
  data: string;
  mimeType: string;
  label?: string;
}

// The host relays the tool's own response, whose shape depends on the tool.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ToolResult = any;

const image = byId<HTMLImageElement>('image'), viewport = byId('viewport');
let images: PreviewImage[] = [], entity = '', initialized = false;
function send(message: object) { window.parent.postMessage(message, '*'); }
function resize() {
  if (initialized) send({jsonrpc:'2.0',method:'ui/notifications/size-changed',params:{height:document.documentElement.scrollHeight}});
}
function select(index: number) {
  const item = images[index];
  viewport.classList.remove('actual');
  byId('size').textContent = 'Actual size';
  byId('size').setAttribute('aria-pressed','false');
  image.alt = [entity, item.label].filter(Boolean).join(' — ');
  image.src = 'data:image/png;base64,' + item.data;
  byId('caption').textContent = [entity, item.label].filter(Boolean).join(' · ');
  [...byId('views').children].forEach((button,i) => button.setAttribute('aria-pressed',String(i === index)));
}
function showResult(result: ToolResult) {
  images = [];
  image.removeAttribute('src');
  byId('figure').hidden = true; byId('size').hidden = true; byId('views').hidden = true;
  byId('views').replaceChildren();
  const payload = result && result._meta && result._meta['agentcad/imageViewer'];
  if (!payload) {
    const failed = result && (result.isError || result.structuredContent && ['error','failed'].includes(result.structuredContent.status));
    byId('notice').textContent = failed ? 'AgentCAD could not complete this request. See the tool response for details.' : 'This request returned no preview images. Measurements and other results remain in the tool response.';
    resize(); return;
  }
  byId('title').textContent = payload.title || 'AgentCAD images';
  entity = typeof payload.entity_id === 'string' ? payload.entity_id : '';
  images = (Array.isArray(payload.images) ? payload.images : []).filter((item: PreviewImage) => item && item.mimeType === 'image/png' && typeof item.data === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(item.data));
  if (!images.length) {
    byId('notice').textContent = payload.operation_status === 'error' || payload.operation_status === 'failed' ? 'AgentCAD could not complete this request. See the tool response for details.' : (payload.errors && payload.errors.length ? 'The saved images could not be prepared for this viewer. See the tool response for saved image references.' : 'This request returned no preview images. Measurements and other results remain in the tool response.');
    resize(); return;
  }
  byId('notice').textContent = payload.errors && payload.errors.length ? 'Some views could not be shown. Saved image references remain in the tool response.' : '';
  images.forEach((item,index) => {
    const button = document.createElement('button'); button.type = 'button';
    button.textContent = item.label || 'Image ' + (index + 1);
    button.addEventListener('click', () => select(index)); byId('views').append(button);
  });
  byId('views').hidden = images.length < 2;
  byId('figure').hidden = false; byId('size').hidden = false;
  select(0); resize();
}
image.addEventListener('load', resize);
image.addEventListener('error', () => {
  byId('notice').textContent = 'This image could not be displayed. See the tool response for its saved image reference.'; resize();
});
byId('size').addEventListener('click', () => {
  const actual = viewport.classList.toggle('actual');
  byId('size').textContent = actual ? 'Fit image' : 'Actual size';
  byId('size').setAttribute('aria-pressed',String(actual)); resize();
});
window.addEventListener('message', event => {
  if (event.source !== window.parent) return;
  const message = event.data;
  if (!message || message.jsonrpc !== '2.0') return;
  if (message.id === 'agentcad-images-init') {
    if (message.error) { byId('notice').textContent = 'The host could not initialize the image viewer.'; return; }
    if (message.result) {
      initialized = true;
      send({jsonrpc:'2.0',method:'ui/notifications/initialized',params:{}}); resize();
    }
  } else if (message.method === 'ui/notifications/tool-result') showResult(message.params);
  else if (message.method === 'ui/notifications/tool-cancelled') {
    showResult({isError:true});
    byId('notice').textContent = 'This request was cancelled.';
  } else if (message.method === 'ui/resource-teardown' && message.id !== undefined) {
    send({jsonrpc:'2.0',id:message.id,result:{}});
  }
});
if (window.parent !== window) {
  send({jsonrpc:'2.0',id:'agentcad-images-init',method:'ui/initialize',params:{protocolVersion:'2026-01-26',appInfo:{name:'agentcad-images',version:'1.0.0'},appCapabilities:{availableDisplayModes:['inline']}}});
} else byId('notice').textContent = 'Open this viewer through an AgentCAD tool in an MCP Apps-capable client.';
