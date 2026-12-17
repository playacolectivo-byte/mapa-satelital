import test from 'node:test';
import assert from 'node:assert/strict';
import { gradeCelestun } from '../lib/celestun-color.ts';

function solid(rgb: number[]) {
  const data = new Uint8ClampedArray(256*256*4);
  for (let i = 0; i < data.length; i += 4) data.set([...rgb,255],i);
  return data;
}

test('monochrome water, shadows and sand receive colour without erasing dark detail', () => {
  const tile = {x:32667,y:57693,z:17};
  const water = solid([118,118,118]);
  gradeCelestun(water,tile,11019);
  assert.ok(water[1] > water[0] && water[2] > water[0]);
  const shadows = solid([45,45,45]);
  gradeCelestun(shadows,{...tile,y:57694},11019);
  assert.ok(shadows[0] > 15 && shadows[1] > shadows[0]);
  const beach = solid([255,255,255]);
  gradeCelestun(beach,tile,11019);
  assert.ok(beach[0] > beach[1] && beach[1] > beach[2]);
  assert.ok(beach[0] < 255);
});

test('Celestún preserves pixel registration and transparency at tile edges for all editions', () => {
  for (const release of [11019,27946,6984,22252,26334]) {
    const tile = {x:32667,y:57693,z:17};
    const pixels = solid([110,110,110]);
    const line = 4*(124*256+135);
    pixels.set([211,211,211,127],line);
    gradeCelestun(pixels,tile,release);
    assert.equal(pixels[line+3],127);
    assert.ok(pixels[line] > pixels[line-4]+50 && pixels[line] > pixels[line+4]+50);
    const next = solid([110,110,110]);
    gradeCelestun(next,{...tile,x:tile.x+1},release);
    for (let i=0;i<256;i++) for (let c=0;c<3;c++) {
      assert.ok(Math.abs(pixels[(256*i+255)*4+c]-next[256*i*4+c])<=2);
    }
  }
});
