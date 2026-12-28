// Builds each page into one self-contained HTML file inside the Python package.
//
// A page carries its own scripts, styles and libraries, because a snapshot is a
// single file that must open from disk with no network.
import { readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const outDir = fileURLToPath(new URL('../../src/evolve/viewer/dist', import.meta.url));

/** Moves the page's bundled script and styles into the HTML itself. */
function inlineAssets() {
  return {
    name: 'inline-assets',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const page = Object.values(bundle).find(file => file.fileName.endsWith('.html'));
      let html = String(page.source);
      for (const file of Object.values(bundle)) {
        if (file === page) continue;
        const name = file.fileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (file.type === 'chunk') {
          // "</script" inside a string would end the element early.
          const code = file.code.replaceAll('</script', '<\\/script');
          html = html.replace(new RegExp(`\\s*<script[^>]*src="[^"]*${name}"[^>]*></script>`), '');
          html = html.replace('</body>', () => `<script type="module">${code}</script>\n</body>`);
        } else if (file.fileName.endsWith('.css')) {
          html = html.replace(
            new RegExp(`<link[^>]*href="[^"]*${name}"[^>]*>`),
            () => `<style>${file.source}</style>`,
          );
        } else {
          this.error(`Unexpected separate asset ${file.fileName}`);
        }
        delete bundle[file.fileName];
      }
      page.source = html;
    },
  };
}

/** Gives every page the same icon without a second request. */
function inlineFavicon() {
  return {
    name: 'inline-favicon',
    async transformIndexHtml(html) {
      const svg = await readFile(new URL('../src/favicon.svg', import.meta.url));
      return html.replace('%FAVICON%', `data:image/svg+xml;base64,${svg.toString('base64')}`);
    },
  };
}

await rm(outDir, { recursive: true, force: true });
for (const page of ['viewer', 'project', 'images', 'home']) {
  await build({
    root,
    configFile: false,
    logLevel: 'warn',
    plugins: [inlineFavicon(), inlineAssets()],
    build: {
      outDir,
      emptyOutDir: false,
      target: 'es2022',
      assetsInlineLimit: Number.MAX_SAFE_INTEGER,
      modulePreload: false,
      cssCodeSplit: false,
      chunkSizeWarningLimit: 4000,
      rollupOptions: { input: `${root}${page}.html` },
    },
  });
}

await writeFile(`${outDir}/favicon.svg`, await readFile(new URL('../src/favicon.svg', import.meta.url)));

// The bundled libraries are MIT licensed and the typeface is under the Open Font
// License. Both ask that their notice travels with every copy.
const notices = [];
for (const name of ['three', 'gif.js', 'react', 'react-dom', 'scheduler', '@fontsource-variable/ibm-plex-sans']) {
  const base = new URL(`../node_modules/${name}/`, import.meta.url);
  const { version } = JSON.parse(await readFile(new URL('package.json', base), 'utf8'));
  // gif.js publishes its notice in the README only.
  const text = name === 'gif.js'
    ? (await readFile(new URL('README.md', base), 'utf8')).split('## License')[1]
    : await readFile(new URL('LICENSE', base), 'utf8');
  notices.push(`${name} ${version}\n\n${text.trim()}\n`);
}
await writeFile(`${outDir}/THIRD_PARTY_LICENSES.txt`, notices.join('\n----\n\n'));
