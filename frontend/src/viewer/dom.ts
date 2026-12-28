/** Finds an element that the page is known to contain. */
export function byId<T extends Element = HTMLElement>(id: string): T {
  return document.getElementById(id) as unknown as T;
}

/** True while the engineer is typing, so single-key shortcuts stay out of the way. */
export function isTyping(): boolean {
  const active = document.activeElement;
  if (active instanceof HTMLInputElement) return !['checkbox', 'range', 'button'].includes(active.type);
  return ['TEXTAREA', 'SELECT'].includes(active?.tagName ?? '');
}
