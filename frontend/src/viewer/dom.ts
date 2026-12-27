/** Finds an element that viewer.html is known to contain. */
export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

export function byInput(id: string): HTMLInputElement {
  return byId<HTMLInputElement>(id);
}

export function button(id: string): HTMLButtonElement {
  return byId<HTMLButtonElement>(id);
}

/** True while the engineer is typing, so single-key shortcuts stay out of the way. */
export function isTyping(): boolean {
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName ?? '');
}
