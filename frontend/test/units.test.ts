import { Box3, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { fmtNumber } from '../src/viewer/format';
import { asList, cadBoundsFromBox } from '../src/viewer/three-types';

it('shows measurements to a tenth of a millimetre', () => {
  expect(fmtNumber(12)).toBe('12');
  expect(fmtNumber(12.34)).toBe('12.3');
  expect(fmtNumber(11.99)).toBe('12');
  expect(fmtNumber(null)).toBe('—');
});

it('reports bounds in CAD axes, with Z up', () => {
  const box = new Box3(new Vector3(-1, 0, -5), new Vector3(1, 10, 3));
  expect(cadBoundsFromBox(box)).toEqual({ x: [-1, 1], y: [-3, 5], z: [0, 10] });
});

it('treats one material, several or none alike', () => {
  expect(asList(undefined)).toEqual([]);
  expect(asList('a')).toEqual(['a']);
  expect(asList(['a', 'b'])).toEqual(['a', 'b']);
});
