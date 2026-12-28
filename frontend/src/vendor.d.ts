declare module '*?raw' {
  const source: string;
  export default source;
}

declare module '*.css';

/** The part of gif.js 0.2.0 the viewer uses. */
declare module 'gif.js/dist/gif.js' {
  export default class GIF {
    constructor(options: Record<string, unknown>);
    addFrame(
      frame: CanvasRenderingContext2D | HTMLCanvasElement,
      options?: { copy?: boolean; delay?: number },
    ): void;
    on(event: 'progress', listener: (fraction: number) => void): void;
    on(event: 'finished', listener: (blob: Blob) => void): void;
    render(): void;
  }
}
