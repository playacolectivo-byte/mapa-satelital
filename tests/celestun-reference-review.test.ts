import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCelestunReferenceReview, applyCelestunAuxiliaryReview, celestunAuxiliaryLocation, celestunBalance, celestunReferences, celestunReviewLocation, nearestCelestunStation, celestunReviewPhotos, celestunSpotReference, inCelestunSpot } from '../lib/celestun-reference-review.ts';
import mx from '../public/data/municipalities/celestun/spot-mx-2011.json' with { type: 'json' };
import spotMarks from '../public/data/municipalities/celestun/spot-shoreline-marks.json' with { type: 'json' };
import { coastalGridSpacingLinks } from '../lib/coastal-spacing.ts';
import { celestunCloudOpacity } from '../lib/celestun-clouds.ts';
import { photoCoastDistance } from '../lib/photo-coast.ts';
import grid from '../public/data/municipalities/celestun/reference-2011-20261217.json' with { type: 'json' };
import shoreline from '../public/data/municipalities/celestun/visible-shore-review.json' with { type: 'json' };
import survey from '../public/data/municipalities/celestun/shoreline-2025.json' with { type: 'json' };
import { coastalLocalVector } from '../lib/coastal-100m-grid.ts';
import { project } from '../lib/view.ts';
import { coastalApparentDirection } from '../lib/coastal-direction.ts';
import { celestunTileParts } from '../lib/celestun-color.ts';
import type { WaybackItem } from '@esri/wayback-core';

function frame(year: number, release: number, mosaic = false, review = applyCelestunReferenceReview) {
  return review({
    year, release, layer: { type: 'FeatureCollection', features: [] },
    summary: { audited: 0, beachProfiles: 0, structures: 0, otherCoasts: 0, photoPositions: 0,
      spatialPositions: 0, pendingPositions: 0, photoComparisons: 0, modelLocators: 0 },
  }, mosaic);
}

void test('persistent dots match every 2011 origin and 2025 bar in both mosaic editions', () => {
  const dots = new Map(celestunReferences.map(p => [p.id, p.coordinate]));
  assert.equal(dots.size, 374);
  assert.equal(dots.size, celestunReferences.length);
  for (const [year, release] of [[2011,11019], [2011,27946], [2025,22252], [2025,26334]]) {
    const { layer } = frame(year, release, true);
    assert.equal(layer.features.length, dots.size);
    for (const f of layer.features) {
      const id = String(f.id);
      assert.ok(f.geometry.type === 'LineString' || f.geometry.type === 'Point', id);
      const origin = f.geometry.type === 'LineString' ? f.geometry.coordinates[0] : f.geometry.coordinates;
      assert.deepEqual(dots.get(id), origin, id);
      assert.deepEqual(dots.get(id), f.properties.baseline_coordinate, id);
    }
  }
});

test('Celestún keeps separate banks, unique ids and WGS84 spacing including provisional stations', () => {
  const { layer } = frame(2011, 27946);
  assert.equal(new Set(layer.features.map(f => f.id)).size, 374);
  for (const p of grid.excluded) assert.equal(celestunReviewLocation(p.profile), undefined);
  const links = coastalGridSpacingLinks(layer);
  assert.equal(links.length, 372);
  // Fixed manual anchors can leave a residual between neighbouring stations.
  const markedLinks = new Map<string,number>([
    ['SC-4-0-264',100.54259], ['SC-4-0-288',100.92432],
    ['SC-4-0-309',100.48524], ['SC-4-0-310',100.57092],
    ['SC-4-0-326',99.59886],
    ['SC-4-0-327',100.53097], ['SC-4-0-375',100.77946],
    ['SC-4-0-417',100.93362], ['SC-4-0-418',99.06158], ['SC-6-0-0',99.30293],
    ['SC-6-0-1',100.88554], ['SC-6-0-9',100.55171],
  ]);
  // The reviewed 314 and 317 split the bend into separate runs.
  for (let n=312;n<=314;n++) markedLinks.set('SC-4-0-'+n,100.65353);
  for (let n=315;n<=317;n++) markedLinks.set('SC-4-0-'+n,100.57894);
  markedLinks.set('SC-4-0-318',100.6538);
  // The inlet skips the excluded profile 3.
  for (const n of [2,4,5]) markedLinks.set('SC-6-0-'+n,99.47994);
  for (const link of links) {
    const distance = photoCoastDistance(link.from.coordinate, link.to.coordinate);
    const marked = markedLinks.get(link.to.id);
    if (marked) assert.ok(Math.abs(distance - marked) < 0.001, link.to.id);
    else assert.ok(Math.abs(distance - 100) < 0.36, link.to.id);
    assert.ok(Math.abs(distance - link.display_distance_m!) < 0.001);
  }
});

test('Celestún waterline corrections retain their dates and share the spacing residual between anchors', () => {
  const location = (n: number) => celestunAuxiliaryLocation('SC-4-0-' + n)!;
  for (const [start,end] of [[205,209],[277,281],[282,286],[288,290],[302,306],[306,308],[311,314],[314,317],[319,323]]) {
    const spacing = photoCoastDistance(location(start),location(start+1));
    for (let n=start+1;n<=end;n++) {
      assert.ok(Math.abs(photoCoastDistance(location(n-1),location(n))-spacing)<0.001,String(n));
    }
  }
  const profiles = [...grid.profiles,...shoreline.profiles]
    .filter(p => p.shore_review?.method === 'shore-contact');
  assert.deepEqual(profiles.map(p => Number(p.profile.split('-').at(-1))).sort((a,b)=>a-b),
    [208,278,280,283,285,306,307,314,317,320]);
  for (const p of profiles) {
    const row = survey.profiles.find(r => r.profile === p.profile)!;
    assert.deepEqual(row.reference,celestunAuxiliaryLocation(p.profile));
    if ('support_date' in p) {
      assert.ok(row.pending);
      assert.equal(p.support_date,p.profile==='SC-4-0-208'?'2013-04-11':null);
    } else {
      assert.equal(row.reference_date,p.source_date);
      assert.equal(row.pending,null);
    }
  }
});

test('Celestún follow-up keeps the original ten positions and the marked controls separate from new edge picks', () => {
  const points = [...grid.profiles,...shoreline.profiles];
  const picks = points.filter(p => p.edge_review?.method === 'visible-edge');
  assert.equal(picks.length,28);
  assert.equal(picks.filter(p => 'support_date' in p).length,16);
  for (const p of points) {
    if (p.mark || p.shore_review?.method==='shore-contact') assert.ok(!p.edge_review,p.profile);
    if (!p.edge_review) continue;
    const current = celestunAuxiliaryLocation(p.profile)!;
    const shift = photoCoastDistance(p.edge_review.previous as [number,number],current);
    assert.ok(shift <= (p.edge_review.method==='spacing' ? 0.7 : 3.2),p.profile);
    const [east,north] = coastalLocalVector(current,survey.profiles.find(s=>s.profile===p.profile)!.endpoint as [number,number]);
    const [a,b] = grid.profiles.find(s=>s.profile===p.profile)!.axis.seaward_unit_east_north;
    assert.ok(Math.abs(east*b-north*a)<0.001,p.profile);
  }
});

test('Celestún north starts at the reviewed 263 and follows the visible shore every 100 m', () => {
  const location = (n: number) => celestunReviewLocation('SC-4-0-' + n)!;
  assert.deepEqual(location(263),[-90.2708361111,21.0522484016]);
  const recent = frame(2025,26334,true);
  for (let n=262;n>=177;n--) {
    const id = 'SC-4-0-' + n;
    const f = recent.layer.features.find(row => row.id === id)!;
    const distance = photoCoastDistance(location(n+1),location(n));
    assert.ok(Math.abs(distance-100)<0.001,id);
    const pending = n===179 || (n>=188 && n<=211);
    assert.equal(f.properties.photo_review_pending,pending,id);
    assert.equal(f.properties.delta_m===null,pending,id);
    assert.equal(f.properties.baseline_date,n<258 ? '2011-04-23' : '2011-11-14',id);
  }
});

test('manual anchors and auxiliary guides reproduce the marked pixels on their own images', () => {
  const guides = shoreline.profiles.filter(p => p.mark);
  assert.equal(grid.profiles.filter(p => p.mark).length,14);
  assert.equal(guides.length,5);
  for (const p of grid.profiles) {
    const guide = guides.find(g => g.profile === p.profile);
    const mark = guide?.mark ?? p.mark;
    if (!mark) continue;
    if (guide) {
      assert.equal(guide.support_date,'2013-04-11');
      assert.equal(p.fixed,null);
    }
    const {previous, zoom, white_px, red_px} = mark;
    const pixels = ([x,y]: number[]) => [x/360, -Math.asinh(Math.tan(y*Math.PI/180))/(2*Math.PI)]
      .map(v => v * 256 * 2**zoom);
    const start = pixels(previous);
    const position = celestunAuxiliaryLocation(p.profile)!;
    pixels(position).forEach((v,i) => assert.ok(Math.abs(v-start[i]+white_px[i]-red_px[i])<0.001,p.profile));
    const [e,n] = coastalLocalVector(p.nominal as [number,number],position);
    const [a,b] = p.axis.seaward_unit_east_north;
    assert.ok(Math.abs(n*a-e*b-(guide?.lateral_m ?? p.axis.lateral_m))<0.001,p.profile);
  }
});

test('panning between editions keeps the same tiles and historical features on both sides', () => {
  const historical = frame(2011,11019,true);
  assert.deepEqual(historical.layer,frame(2011,27946,true).layer);
  for (const [i,p] of grid.profiles.entries()) {
    assert.equal(historical.layer.features[i].properties.baseline_fixed,true,p.profile);
    for (let z=11;z<=20;z++) {
      const x=(celestunReviewLocation(p.profile)![0]+180)/360*2**z;
      const tile={x:Math.floor(x),y:0,z};
      const parts=celestunTileParts(tile,11019);
      assert.deepEqual(parts,celestunTileParts(tile,27946));
      assert.deepEqual(celestunTileParts(tile,22252),celestunTileParts(tile,26334));
      const px=(x-tile.x)*256;
      const part=parts.find(t=>px>=t.left && px<t.left+t.width);
      assert.equal(part?.release,p.release,p.profile);
      if (z>=17) assert.equal(part?.blend,undefined,p.profile);
    }
  }
});

test('visible shoreline guides preserve the original SPOT estimates without inferring a historical change', () => {
  const proposed = new Map(celestunSpotReference.profiles.map(p => [p.profile, p]));
  const guides = new Map(shoreline.profiles.map(p => [p.profile, p]));
  assert.equal(proposed.size, 100);
  assert.equal(guides.size, 100);
  assert.equal(Object.keys(shoreline.spacing_m).length, 104);
  assert.equal(Object.values(shoreline.spacing_m).filter(d => Math.abs(d - 100) < 0.001).length, 81);
  const base = frame(2011, 11019, false, applyCelestunAuxiliaryReview);
  const recent = frame(2025, 26334, true, applyCelestunAuxiliaryReview);
  for (const [i, p] of grid.profiles.entries()) {
    const coordinate = celestunAuxiliaryLocation(p.profile)!;
    assert.equal(inCelestunSpot(coordinate), !p.fixed);
    if (p.fixed) {
      assert.deepEqual(coordinate, p.fixed);
      continue;
    }
    const estimate = proposed.get(p.profile)!;
    assert.deepEqual(estimate.previous, p.locator);
    const entry = guides.get(p.profile)!;
    assert.deepEqual(estimate.locator, entry.previous);
    assert.deepEqual(entry.locator, coordinate);
    const shift = photoCoastDistance(entry.previous as [number, number], coordinate);
    const residual = photoCoastDistance(entry.detected as [number, number], coordinate);
    assert.ok(Math.abs(shift - entry.shift_m) < 0.01);
    assert.ok(Math.abs(residual - entry.offset_from_edge_m) < 0.01 && residual < 6);
    for (const view of [base, recent]) {
      const f = view.layer.features[i];
      if (view === base) assert.deepEqual(f.geometry, { type: 'Point', coordinates: coordinate });
      else assert.deepEqual(f.geometry, { type: 'LineString', coordinates: [coordinate, survey.profiles[i].endpoint] });
      assert.equal(f.properties.baseline_date, undefined);
      assert.equal(f.properties.baseline_fixed, false);
      assert.equal(f.properties.photo_review_pending, true);
      assert.equal(f.properties.method_url, '/data/municipalities/celestun/' + (view === base ? 'visible-shore-review.json' : 'shoreline-2025.json'));
      if (view === base) assert.deepEqual(f.properties.photo_sources, entry.support_date ? [{ date: entry.support_date,
        provider: 'Esri Wayback', source: 'Edición ' + entry.release }] : undefined);
      assert.equal(f.properties.provisional_reference, true);
      assert.equal(f.properties.delta_m, null);
    }
  }
});

test('auxiliary imagery only masks cloud and shadow gaps and preserves all verified stations', () => {
  const obscured = [[195,221],[230,247],[294,302],[308,311],[318,320],[350,352]];
  for (const p of grid.profiles) {
    const alpha = celestunCloudOpacity(celestunAuxiliaryLocation(p.profile)!);
    const n = Number(p.profile.split('-').at(-1));
    const masked = p.profile.startsWith('SC-4-0-') && obscured.some(([a,b]) => n >= a && n <= b);
    assert.equal(alpha, masked ? 1 : 0, p.profile);
    if (p.fixed) assert.equal(alpha, 0);
  }
});

test('Celestún resolves both editions at the actual station, with no false measurement in cloud or older imagery', () => {
  const items = [11019, 27946, 22252, 26334].map(releaseNum => ({ releaseNum })) as WaybackItem[];
  const frames = new Map(items.map(i => [i.releaseNum, frame(i.releaseNum === 11019 || i.releaseNum === 27946 ? 2011 : 2025, i.releaseNum)]));
  for (const [i, p] of grid.profiles.entries()) {
    const coordinate = celestunReviewLocation(p.profile)!;
    assert.equal(nearestCelestunStation(coordinate).profile, p.profile);
    const options = celestunReviewPhotos(items, coordinate);
    const row = survey.profiles[i];
    assert.deepEqual(options.map(o => [o.year, o.date, o.item.releaseNum]), [[2011, p.source_date, p.release], [2025, row.date, p.recent_release]]);
    const base = frames.get(p.release)!.layer.features[i];
    const recent = frames.get(p.recent_release)!.layer.features[i];
    assert.deepEqual(base.properties.baseline_coordinate, coordinate);
    assert.deepEqual(recent.properties.baseline_coordinate, coordinate);
    assert.deepEqual(p.axis.comparison_origin, p.fixed);
    assert.equal(base.properties.baseline_fixed, true);
    assert.equal(recent.properties.baseline_fixed, true);
    if (p.fixed) {
      assert.match(p.source_date, /^2011-/);
      assert.deepEqual(p.fixed, coordinate);
      const other = frames.get(p.release === 11019 ? 27946 : 11019)!.layer.features[i];
      assert.equal(other.properties.photo_interpretation, false);
    } else {
      assert.ok(p.reason && p.comparison_pending);
      assert.equal(base.properties.delta_m, null);
    }
    const spot = mx.profiles.find(r=>r.profile===row.profile);
    const mark = spotMarks.profiles.find(m=>m.profile===p.profile);
    if (spot?.endpoint && !mark?.pending) {
      assert.equal(recent.properties.baseline_date, mx.date);
      assert.equal(recent.properties.photo_review_pending,false);
      assert.equal(typeof recent.properties.delta_m,'number');
    } else if (row.pending) {
      assert.equal(recent.properties.delta_m, null);
      assert.equal(recent.properties.photo_review_pending, true);
    } else {
      assert.match(row.date, /^2025-/);
      assert.deepEqual(recent.geometry, { type: 'LineString', coordinates: [p.fixed, row.endpoint] });
      assert.equal(typeof recent.properties.delta_m, 'number');
    }
  }
});

test('2025 mosaic uses the correct edition, geometry and apparent direction for every station', () => {
  const north = frame(2025,26334,true);
  const south = frame(2025,22252,true);
  const single = [frame(2025,26334),frame(2025,22252)];
  assert.deepEqual(north.layer, south.layer);
  assert.equal(north.summary.photoComparisons,348);
  assert.equal(north.summary.pendingPositions,26);
  assert.deepEqual(celestunBalance(north),{gain:160,loss:187,unchanged:1,pending:26,uncertain:244,provisional:27});
  assert.equal(new Set(spotMarks.profiles.map(m=>m.profile)).size,31);
  assert.equal(mx.profiles.filter(p=>p.review_reason).length,35);
  assert.equal(mx.profiles.filter(p=>p.review_reason && p.endpoint).length,27);
  assert.equal(survey.profiles.filter(p => p.date.startsWith('2024-')).length,24);
  for (const [i, row] of survey.profiles.entries()) {
    const f = north.layer.features[i], p = f.properties;
    assert.equal(f.id,row.profile);
    const start = celestunReviewLocation(row.profile)!;
    const spot=mx.profiles.find(r=>r.profile===row.profile);
    assert.deepEqual(start,spot?.reference??row.reference);
    assert.deepEqual(row.previous,grid.profiles[i].recent_endpoint);
    const manual = spotMarks.profiles.find(m=>m.profile===row.profile);
    const end = manual?.endpoint ?? (spot ? spot.endpoint : row.endpoint);
    assert.deepEqual(f.geometry,end ? {type:'LineString',coordinates:[start,end]} : {type:'Point',coordinates:start});
    assert.equal(p.photo_date,row.date);
    const pending=spot ? !!(spot.pending || manual?.pending) : !!row.pending;
    assert.equal(p.photo_review_pending,pending);
    assert.equal(p.photo_interpretation,!pending);
    if (spot?.review_reason) assert.equal(p.direction_unresolved,true);
    if (spot) assert.deepEqual(p.sampling_coordinate,spot.station);
    if (spot?.neighbour) {
      const neighbor = survey.profiles.find(q=>q.profile===spot.neighbour)!;
      assert.equal(neighbor.date,row.date);
      assert.equal(neighbor.release,row.release);
      assert.deepEqual(neighbor.endpoint,spot.neighbour_endpoint);
    }
    const [e,n]=coastalLocalVector(start,(end??start) as [number,number]);
    const [a,b]=row.axis;
    const lateral = Math.abs(e*b-n*a);
    if (manual) {
      assert.ok(spot);
      assert.deepEqual(manual.reference,start);
      assert.deepEqual(manual.previous_endpoint,spot.endpoint);
      assert.deepEqual(manual.axis,row.axis);
      assert.equal(manual.date,row.date);
      assert.equal(manual.release,row.release);
      const source = survey.sources.find(s=>s.release===row.release && s.date===row.date)!;
      assert.equal(!!manual.pending,!!spot.review_reason && !manual.axis_review?.spot_offsets_m || !row.date.startsWith('2025-') || lateral>source.resolution_m/2);
      if (manual.axis_review) {
        assert.ok(lateral<.001 && manual.raw_endpoint);
        assert.equal(p.spot_axis_review,true);
        assert.equal(p.spot_band_check,!!spot.review_reason);
        assert.ok(Math.abs(Number(p.delta_m)-manual.axis_review.along_m)<.001);
      }
      const origin = project(start);
      for (const mark of [manual, manual.earlier_mark]) {
        if (!mark) continue;
        const tip = project((mark===manual && manual.raw_endpoint || mark.endpoint) as [number,number]);
        for (const j of [0,1]) {
          const px = (tip[j]-origin[j])*256*2**mark.zoom + mark.white_px[j];
          assert.ok(Math.abs(px-mark.red_px[j]) < .01, row.profile);
        }
      }
      if (pending) {
        assert.equal(p.visual_guide,true);
        assert.equal(p.visual_guide_direction,undefined);
        assert.equal(p.visual_guide_distance_m,Math.hypot(e,n));
        assert.equal(p.marked_pending_reason,manual.pending);
      } else {
        assert.equal(p.spot_manual_endpoint,!manual.axis_review);
        assert.equal(p.spot_interpolated_endpoint,false);
      }
    } else if (row.mark) {
      const source = survey.sources.find(s=>s.release===row.release && s.date===row.date)!;
      if (row.axis_review) {
        assert.ok(lateral<.001 && row.mark.raw_endpoint);
        assert.ok(Math.abs(e*a+n*b-row.axis_review.along_m)<.001);
        assert.equal(pending,row.profile==='SC-6-0-0');
      } else assert.equal(pending, lateral > source.resolution_m / 2, row.profile);
      assert.equal(row.mark.reference_release, grid.profiles[i].release);
      const mark = row.mark;
      const offset = Math.hypot(...mark.red_px.map((v,j)=>v-mark.white_px[j]));
      assert.equal(!!mark.coincident, offset <= mark.registration_uncertainty_px, row.profile);
      if (mark.coincident) {
        assert.deepEqual(row.endpoint,start);
        assert.equal(p.delta_m,0);
        assert.equal(p.photo_review_pending,false);
      }
      const origin = project(start), tip = project((mark.raw_endpoint ?? row.endpoint) as [number,number]);
      for (const j of [0,1]) {
        const px = (tip[j]-origin[j])*256*2**row.mark.zoom + row.mark.white_px[j];
        assert.ok(Math.abs(px-row.mark.red_px[j]) < .01, row.profile);
      }
      if (pending) {
        assert.equal(p.automatic_shore_proposal, false);
        assert.equal(p.marked_pending_reason, row.pending);
        assert.equal(p.visual_guide_distance_m, Math.hypot(e,n));
      }
    } else assert.ok(lateral<.001,row.profile);
    const d=e*a+n*b;
    const direction=d>0?'toward-water':d<0?'toward-land':'unchanged';
    if (pending) {
      assert.equal(p.delta_m,null);
      if (spot) assert.equal(coastalApparentDirection(p),null);
      else {
        assert.equal(p.visual_guide,true);
        assert.equal(p.visual_guide_direction,direction);
      }
    } else {
      assert.equal(coastalApparentDirection(p),direction);
      const expected = row.mark || manual ? Math.sign(d)*Math.hypot(e,n) : d;
      assert.ok(Math.abs(Number(p.delta_m)-expected)<.001);
      assert.equal(p.baseline_date,spot ? mx.date : row.reference_date);
    }
    const wrong = single[row.release===22252?0:1].layer.features[i];
    assert.equal(wrong.properties.delta_m,null);
    assert.ok(!wrong.properties.visual_guide);
    for (const z of [11,15,17,18]) {
      const x=((end??start)[0]+180)/360*2**z;
      const parts=celestunTileParts({x:Math.floor(x),y:0,z},26334);
      assert.equal(parts.reduce((s,t)=>s+t.width,0),256);
      const px=(x-Math.floor(x))*256;
      const part=parts.find(t=>px>=t.left&&px<t.left+t.width);
      assert.equal(part?.release,row.release,row.profile);
      if (z>=17) assert.equal(part?.blend,undefined,row.profile);
    }
  }
});
