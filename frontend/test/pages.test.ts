import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const dist = new URL('../../src/agentcad/viewer/dist/', import.meta.url);

describe.each(['viewer.html', 'project.html', 'images.html'])('%s', name => {
  it('carries everything it needs in one file', async () => {
    const html = await readFile(new URL(name, dist), 'utf8');
    const markup = html.replace(/(<script\b[^>]*>)[\s\S]*?<\/script>/g, '$1');
    expect(markup).not.toMatch(/\b(?:src|href)="(?!data:|#)[^"]/);
    expect(html).not.toContain('%FAVICON%');
  });
});

it('leaves a place for the data of a snapshot', async () => {
  const html = await readFile(new URL('viewer.html', dist), 'utf8');
  expect(html).toContain('<script type="application/json" id="viewer-payload">null</script>');
});

it('ships the notices of the libraries it bundles', async () => {
  const notices = await readFile(new URL('THIRD_PARTY_LICENSES.txt', dist), 'utf8');
  expect(notices).toMatch(/three 0\.160\.0[\s\S]*gif\.js 0\.2\.0/);
  expect(notices.match(/Permission is hereby granted/g)).toHaveLength(2);
});
