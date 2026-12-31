import assert from 'node:assert/strict';
import test from 'node:test';
import { celestunMosaic, celestunBalance, celestunSentinelInset, inCelestunSentinel } from '../lib/celestun-reference-review.ts';
import { coastalLocalVector } from '../lib/coastal-100m-grid.ts';
import { CelestunTiles, gradeCelestun } from '../lib/celestun-color.ts';
import { coastalBarPixels, coastalDotRadius } from '../lib/fixed-coastal-references.ts';

void test('a resolution or edition change preserves the same mosaic, never the other year', () => {
  for (const [year, first, second, wrong] of [[2011,11019,27946,26334],[2025,22252,26334,11019]]) {
    const initial = celestunMosaic(year, 'esri:' + first)!;
    assert.equal(initial.layer.features.length, 374);
    for (const release of [second, first, second]) {
      const frame = celestunMosaic(year, 'esri:' + release)!;
      assert.equal(frame.release, release);
      assert.equal(initial.layer, frame.layer);
      assert.deepEqual(celestunBalance(frame), celestunBalance(initial));
    }
    for (const key of [null, 'esri:' + wrong, 'archive:2011']) {
      assert.equal(celestunMosaic(year, key), null);
    }
    assert.equal(initial.summary.photoComparisons, year === 2011 ? 0 : 348);
  }
});

void test('the loaded March 2025 image covers the cloud and all 24 out-of-year profiles on their fixed axes', () => {
  const base = celestunMosaic(2011,'esri:11019')!;
  const fallback = celestunMosaic(2025,'esri:26334')!;
  const frame = celestunMosaic(2025,'esri:26334',true)!;
  const rows = new Map(celestunSentinelInset.profiles.map(p=>[p.profile,p]));
  assert.equal(rows.size,25);
  assert.equal(frame.layer.features.filter(f=>f.properties.sentinel_shoreline).length,25);
  assert.equal(frame.summary.photoComparisons,373);
  assert.deepEqual(celestunBalance(frame),{gain:165,loss:207,unchanged:1,pending:1,uncertain:269,provisional:35});
  assert.deepEqual(frame.layer.features.filter(f=>f.properties.photo_review_pending).map(f=>f.id),['SC-6-0-0']);
  frame.layer.features.forEach((f,i)=>{
    const prev = fallback.layer.features[i];
    const row = rows.get(String(f.id));
    if (!row) {
      assert.deepEqual(f,prev);
      return;
    }
    assert.equal(prev.properties.photo_date,f.id==='SC-4-0-179'?'2025-01-13':'2024-03-30');
    assert.equal(prev.properties.delta_m,null);
    assert.equal(f.properties.date_after,'2025-03-12');
    assert.equal(f.properties.direction_unresolved,true);
    assert.equal(f.properties.estimated,true);
    assert.equal(f.properties.grid_spacing_m,100);
    assert.ok(f.geometry.type==='LineString');
    const baseline=base.layer.features[i].geometry;
    assert.ok(baseline.type==='Point');
    assert.deepEqual(f.geometry.coordinates,[row.reference,row.endpoint]);
    assert.deepEqual(baseline.coordinates,row.reference);
    const [origin,tip] = f.geometry.coordinates as [[number,number],[number,number]];
    const [e,n] = coastalLocalVector(origin,tip);
    const [a,b] = row.axis;
    assert.ok(Math.abs(e*b-n*a)<.001);
    assert.ok(Math.abs(Number(f.properties.delta_m)-row.b08_m)<.001);
    assert.ok(Math.abs(row.b08_m-row.b11_m)<5);
    assert.ok(inCelestunSentinel(origin) && inCelestunSentinel(tip));
  });
  for(const k of [178,180,187,212]){
    const f=base.layer.features.find(f=>f.id==='SC-4-0-'+k)!;
    assert.ok(f.geometry.type==='Point');
    assert.equal(inCelestunSentinel(f.geometry.coordinates as [number,number]),false);
  }
  assert.equal(celestunMosaic(2011,'esri:11019',true)?.layer,base.layer);
  assert.equal(celestunMosaic(2025,'esri:22252',true)?.layer,frame.layer);
  assert.equal(celestunMosaic(2025,'esri:22252',false)?.layer,fallback.layer);
  assert.equal(celestunMosaic(2025,'esri:11019',true),null);
});

void test('overview scales the symbols and differentiates short bars without changing detail', () => {
  for (let z = 8; z <= 20; z++) {
    assert.equal(coastalBarPixels(0,z), 0);
    assert.equal(coastalBarPixels(35,z), 35);
    assert.ok(coastalBarPixels(1,z) < coastalBarPixels(3,z));
    if (z <= 16) assert.ok(coastalBarPixels(.2,z) > coastalDotRadius(z));
    else assert.equal(coastalBarPixels(1,z), 1);
  }
  assert.ok(coastalDotRadius(14) < coastalDotRadius(17));
});

void test('grading skips stale tiles and bounds the cache by source edition and resolution', () => {
  let sent = 0, finished = 0;
  const worker = {postMessage(){sent++;}, terminate(){}} as unknown as Worker;
  const tiles = new CelestunTiles(() => worker);
  const pixels = {} as ImageData;
  const source = {x:32649,y:57693,z:17};
  const job = {pixels, source, edition:26334, finish:()=>{finished++;}};
  const a = {} as HTMLImageElement, b = {} as HTMLImageElement;
  tiles.grade(a, job);
  tiles.grade(b, job);
  tiles.cancel(a);
  tiles.cancel(b);
  worker.onmessage!({data:pixels} as MessageEvent);
  assert.equal(sent, 1);
  assert.equal(finished, 0);
  assert.equal(tiles.read(source, job.edition), undefined);
  for(let i=0;i<=128;i++){
    tiles.grade(a, {...job, source:{...source,x:source.x+i}});
    worker.onmessage!({data:pixels} as MessageEvent);
  }
  assert.equal(finished, 129);
  assert.equal(tiles.read(source, job.edition), undefined);
  const next = {...source,x:source.x+1};
  assert.equal(tiles.read(next, job.edition), pixels);
  assert.equal(tiles.read(next, 11019), undefined);
  assert.equal(tiles.read({...next,z:18}, job.edition), undefined);
  tiles.dispose();
  assert.equal(tiles.read(next, job.edition), undefined);
});

void test('worker startup failure still produces the same registered colour pixels', () => {
  const worker = {postMessage(){}, terminate(){}} as unknown as Worker;
  const tiles = new CelestunTiles(() => worker);
  const data = new Uint8ClampedArray(256*256*4).fill(85);
  const source = {x:32649,y:57693,z:17};
  const expected = data.slice();
  gradeCelestun(expected,source,11019);
  tiles.grade({} as HTMLImageElement,{pixels:{data} as ImageData,source,edition:11019,finish:()=>{}});
  worker.onerror!(new Event('error') as ErrorEvent);
  assert.deepEqual(tiles.read(source,11019)?.data,expected);
  tiles.dispose();
});
