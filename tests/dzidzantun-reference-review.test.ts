import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { coastalLocalDistance, coastalLocalVector } from '../lib/coastal-100m-grid.ts';
import { createCoastalImageAlignment } from '../lib/coastal-image-alignment.ts';
import { coastalGridSpacingLinks } from '../lib/coastal-spacing.ts';
import { applyDzidzantunReferenceReview, dzidzantunReferenceGrid as grid, dzidzantunReviewCapture, dzidzantunReviewLocation, readDzidzantunReviewFrame } from '../lib/dzidzantun-reference-review.ts';
import comparison from '../public/data/municipalities/dzidzantun/comparison-2025-20261210.json' with { type: 'json' };
import pilot from '../public/data/municipalities/dzidzantun/shore-proposals.json' with { type: 'json' };

type Coordinate = [number, number];
const read = (path: string) => JSON.parse(readFileSync(new URL('../public/data/' + path, import.meta.url), 'utf8'));
const alignment = createCoastalImageAlignment(
  read('municipalities/dzidzantun/scenario.json'),
  read('municipalities/dzidzantun/photos.json'),
  read('shorelines/photo-alignment/revised-source-review.json'),
  2011,
  { showTrajectoryEstimates: false },
);

function chainageOnTrace(point: Coordinate, trace: Coordinate[]) {
  let travelled = 0;
  let nearest = { chainage: 0, distance: Infinity };
  for (let i = 1; i < trace.length; i++) {
    const start = trace[i - 1];
    const [east, north] = coastalLocalVector(start, trace[i]);
    const [x, y] = coastalLocalVector(start, point);
    const length = Math.hypot(east, north);
    const fraction = Math.min(1, Math.max(0, (x * east + y * north) / length ** 2));
    const distance = Math.hypot(x - east * fraction, y - north * fraction);
    if (distance < nearest.distance) nearest = { chainage: travelled + fraction * length, distance };
    travelled += length;
  }
  return nearest;
}

test('the nominal Dzidzantún grid follows the coastal trace and stops at the inlet', () => {
  const historical = applyDzidzantunReferenceReview(alignment.read(2011, 11019));
  const features = historical.layer.features;
  const links = coastalGridSpacingLinks(historical.layer);
  assert.equal(features.length, 102);
  assert.equal(new Set(features.map(feature => feature.id)).size, 102);
  assert.equal(links.length, 100);

  for (const segment of grid.segments) {
    const trace = segment.trace as Coordinate[];
    segment.stations.forEach((station, index) => {
      const point = station.coordinate as Coordinate;
      assert.equal(station.chainage_m, index * 100);
      const projected = chainageOnTrace(point, trace);
      assert.ok(projected.distance < 0.005);
      assert.ok(Math.abs(projected.chainage - station.trace_chainage_m) < 0.005);
      if (index === 0) return;
      const previous = segment.stations[index - 1];
      const expected = previous.profile === 'SC-84-0-41' && station.profile === 'SC-84-0-42'
        ? grid.audit.original_control_distance_m
        : 100;
      assert.ok(Math.abs(station.trace_chainage_m - previous.trace_chainage_m - expected) < 0.001);
      assert.ok(links.some(link => link.from.id === previous.profile && link.to.id === station.profile));
    });
  }
  const [west, east] = grid.segments;
  assert(!links.some(link => link.from.id === west.stations.at(-1)!.profile && link.to.id === east.stations[0].profile));
  const points = grid.segments.flatMap(segment => segment.stations.map(row => row.axis.comparison_origin as Coordinate));
  for (let i = 0; i < points.length; i++) {
    assert(points.slice(i + 1).every(point => coastalLocalDistance(points[i], point) > 90));
  }
});

test('the unmarked control stays exact and the reference grid carries no 2025 measurement', () => {
  const original = alignment.read(2011, 11019);
  const historical = applyDzidzantunReferenceReview(original);
  const recent = applyDzidzantunReferenceReview(alignment.read(2025, 26334));
  const byHistoricalId = new Map(historical.layer.features.map(feature => [feature.id, feature]));
  const control = byHistoricalId.get('SC-84-0-42')!;
  const originalControl = original.layer.features.find(entry => entry.id === control.id)!;
  assert.equal(control.properties.baseline_fixed, true);
  assert.deepEqual(control.geometry, originalControl.geometry);
  assert.deepEqual(dzidzantunReviewLocation(String(control.id)), originalControl.properties.baseline_coordinate);
  const movedControl = byHistoricalId.get('SC-84-0-41')!;
  const originalMovedControl = original.layer.features.find(entry => entry.id === movedControl.id)!;
  const movedControlStation = grid.segments[0].stations.find(station => station.profile === movedControl.id)!;
  assert.equal(movedControl.properties.baseline_fixed, true);
  assert.deepEqual(movedControlStation.evidence.user_mark?.previous_coordinate, originalMovedControl.properties.baseline_coordinate);
  assert.notDeepEqual(movedControl.properties.baseline_coordinate, originalMovedControl.properties.baseline_coordinate);
  const byId = new Map(recent.layer.features.map(feature => [feature.id, feature]));
  for (const feature of historical.layer.features) {
    const current = byId.get(feature.id)!;
    assert.deepEqual(current.properties.baseline_coordinate, feature.properties.baseline_coordinate);
    assert.equal(current.properties.photo_review_pending, true);
    assert.equal(current.properties.delta_m, null);
  }
  const eastern = historical.layer.features.find(feature => feature.id === 'GRID100-dzidzantun-002-0001')!;
  assert.equal(eastern.properties.baseline_fixed, true);
  assert.equal(eastern.properties.photo_date, '2011-02-25');
  assert.equal(eastern.properties.photo_review_pending, false);
  const alternate = alignment.read(2011, 10);
  assert.equal(applyDzidzantunReferenceReview(alternate), alternate);
});

test('marked origins and redistributed neighbours use the revised coastal trace', () => {
  const historical = applyDzidzantunReferenceReview(alignment.read(2011, 11019));
  const features = new Map(historical.layer.features.map(feature => [feature.id, feature]));
  const stations = grid.segments.flatMap(segment => segment.stations);
  const marked = stations.filter(station => station.status === 'marked_2011');
  const latest = marked.filter(station => station.evidence.user_mark?.revision === 'dzidzantun-reference-2011-20261208-capturas-04');
  assert.equal(marked.length, 32);
  assert.deepEqual(latest.map(station => [station.profile, station.evidence.user_mark?.capture_number]), [
    ['GRID100-dzidzantun-001-0063', 1],
  ]);
  assert.equal(historical.layer.features.filter(feature => feature.properties.baseline_fixed === true).length, 63);
  for (const station of marked) {
    const feature = features.get(station.profile)!;
    assert.equal(feature.properties.reference_only, true);
    assert.equal(feature.properties.photo_review_pending, false);
    assert.equal(feature.properties.photo_date, '2011-08-01');
    assert.ok(station.evidence.user_mark?.previous_coordinate);
    assert.deepEqual(station.axis.comparison_origin, station.fixed);
    assert.deepEqual(feature.geometry, { type: 'LineString', coordinates: [station.fixed, station.fixed] });
    assert.deepEqual(dzidzantunReviewLocation(station.profile), station.fixed);
  }

  const revision = grid.spacing_revision;
  const trace = revision.review_trace as Coordinate[];
  const chainages = Object.entries(revision.chainage_m_by_profile);
  assert.equal(revision.redistributed_profiles.length, 30);
  let previous = 0;
  for (const [index, [profile, chainage]] of chainages.entries()) {
    const position = dzidzantunReviewLocation(profile)!;
    const projected = chainageOnTrace(position, trace);
    assert.ok(projected.distance < 0.005);
    assert.ok(Math.abs(projected.chainage - chainage) < 0.005);
    if (index > 0) assert.ok(Math.abs(chainage - previous - 100) < 2);
    previous = chainage;
  }
  for (const profile of revision.redistributed_profiles) {
    const feature = features.get(profile)!;
    const station = stations.find(station => station.profile === profile)!;
    assert.equal(feature.properties.provisional_reference, true);
    assert.equal(feature.properties.baseline_fixed, false);
    assert.notDeepEqual(dzidzantunReviewLocation(profile), station.coordinate);
    assert.deepEqual(feature.geometry, { type: 'Point', coordinates: station.adjusted_coordinate });
  }
});

test('2010 annotations survive alongside the new 2011 SPOT anchors', () => {
  const stations = grid.segments.flatMap(segment => segment.stations);
  const observed = stations.filter(station => station.evidence.other_date_mark);
  assert.deepEqual(observed.map(station => station.evidence.other_date_mark?.capture_number), [2, 3, 4, 5, 6, 7]);
  assert.equal(observed[0].evidence.other_date_mark_history?.[0].capture_number, 3);
  const [historic, recent] = [alignment.read(2011, 11019), alignment.read(2025, 26334)]
    .map(frame => applyDzidzantunReferenceReview(frame));
  for (const station of observed) {
    const observation = station.evidence.other_date_mark!;
    assert.equal(observation.capture_date, '2010-11-14');
    assert.equal(observation.release, grid.review_edition);
    assert.deepEqual(station.evidence.spot_reference?.previous_coordinate, observation.previous_coordinate);
    assert.notDeepEqual(observation.coordinate, observation.previous_coordinate);
    const historical = historic.layer.features.find(row => row.id === station.profile)!;
    const comparison = recent.layer.features.find(row => row.id === station.profile)!;
    assert.deepEqual(dzidzantunReviewLocation(station.profile), station.fixed);
    assert.equal(historical.properties.photo_date, '2011-02-25');
    assert.equal(comparison.properties.photo_review_pending, true);
    assert.match(String(comparison.properties.marked_pending_reason), /cruce.*2025/);
  }
});

test('60 pending marks remain guides on their verified edition without a measured delta', () => {
  const reference = applyDzidzantunReferenceReview(alignment.read(2011, 11019), 18);
  const recent = alignment.read(2025, 26334);
  const guides = applyDzidzantunReferenceReview(recent, 18);
  const overview = applyDzidzantunReferenceReview(recent, 14);
  const unreviewedDetail = applyDzidzantunReferenceReview(recent, 19);
  const otherEdition = applyDzidzantunReferenceReview(alignment.read(2025, 22252), 18);
  assert.equal(comparison.profiles.length, 5);
  assert.equal(comparison.pending_profiles.length, 60);
  assert.equal(new Set(comparison.pending_profiles.map(row => row.profile)).size, 60);
  assert.equal(comparison.pending_profiles.filter(row => row.observation.date === '2020-04-22').length, 11);
  assert.equal(comparison.pending_profiles.filter(row => row.observation.date === '2023-09-27').length, 42);
  const seaward = new Set(['0080', '0081'].map(id => 'GRID100-dzidzantun-001-' + id));
  for (const row of comparison.pending_profiles) {
    const start = dzidzantunReviewLocation(row.profile)!;
    const old = reference.layer.features.find(feature => feature.id === row.profile)!;
    const visible = guides.layer.features.find(feature => feature.id === row.profile)!;
    const latest = 'capture_batch' in row.observation && row.observation.capture_batch === '2026-12-17-02';
    const index = Number(row.profile.slice(-4));
    const fixed = latest && [52, 55, 57, 62, 63].includes(index);
    const anchor = fixed ? { type: 'LineString', coordinates: [start, start] } : { type: 'Point', coordinates: start };
    assert.deepEqual(old.geometry, anchor);
    assert.deepEqual(visible.geometry, { type: 'LineString', coordinates: [start, row.observation.endpoint] });
    assert.equal(visible.properties.visual_guide, true);
    assert.equal(visible.properties.visual_guide_direction, seaward.has(row.profile) ? 'toward-water' : 'toward-land');
    assert.equal(visible.properties.direction_unresolved, true);
    assert.ok(Math.abs(Number(visible.properties.visual_guide_distance_m) - row.observation.separation_m) < 0.25);
    assert.equal(visible.properties.photo_date, row.observation.date);
    assert.equal(visible.properties.photo_review_pending, true);
    assert.equal(visible.properties.photo_interpretation, false);
    assert.equal(visible.properties.delta_m, null);
    const distant = overview.layer.features.find(feature => feature.id === row.profile)!;
    assert.deepEqual(distant, visible);
    for (const frame of [unreviewedDetail, otherEdition]) {
      const hidden = frame.layer.features.find(feature => feature.id === row.profile)!;
      assert.deepEqual(hidden.geometry, anchor);
      assert.equal(hidden.properties.visual_guide, undefined);
    }
  }
});

test('the September 2023 caption only applies inside its verified Esri extent and tile levels', () => {
  const center = dzidzantunReviewLocation('GRID100-dzidzantun-001-0076')!;
  for (const level of [17, 18]) {
    assert.equal(dzidzantunReviewCapture(center, 26334, level)?.date, '2023-09-27');
    assert.equal(dzidzantunReviewCapture(center, 11019, level), undefined);
    assert.equal(dzidzantunReviewCapture([-89.056439, 21.369440], 26334, level), undefined);
  }
  for (const level of [undefined, 16, 19]) assert.equal(dzidzantunReviewCapture(center, 26334, level), undefined);
});

test('the first two December 17 batches preserve the 2011 origins and reproduce each red pixel offset', () => {
  const guides = readDzidzantunReviewFrame(alignment, 2025, 26334, 17);
  const batch = comparison.pending_profiles.filter(({observation}) =>
    observation.capture_batch === '2026-12-17' || observation.capture_batch === '2026-12-17-02');
  assert.equal(batch.length, 33);
  assert.equal(new Set(batch.map(row => row.observation.capture_sha256)).size, 21);
  const captures = [[68, 69, 70], [65, 66, 67], [63, 64], [61, 62], [59, 60], [57, 58], [55, 56], [53, 54], [51, 52], [49, 50]];
  for (const {profile, reference, observation} of batch) {
    const index = Number(profile.slice(-4));
    if (index <= 70) {
      assert.ok('capture_batch' in observation && observation.capture_batch === '2026-12-17-02');
      assert.ok(captures[observation.capture_number - 1].includes(index));
      for (const level of [17, 18]) {
        assert.equal(dzidzantunReviewCapture(reference.coordinate, 26334, level)?.date, observation.date);
        assert.equal(dzidzantunReviewCapture(observation.endpoint, 26334, level)?.date, observation.date);
      }
    } else {
      assert.equal(index, 82 - observation.capture_number);
    }
    assert.equal(profile, 'GRID100-dzidzantun-001-' + String(index).padStart(4, '0'));
    const feature = guides.layer.features.find(row => row.id === profile)!;
    assert.deepEqual(reference.coordinate, dzidzantunReviewLocation(profile));
    const fixed = index > 71 || [52, 55, 57, 62, 63].includes(index);
    assert.equal(feature.properties.baseline_fixed, fixed);
    assert.equal(feature.properties.provisional_reference === true, !fixed);
    assert.equal(feature.properties.baseline_date, index <= 71 ? '2011-08-01' : '2011-02-25');
    assert.equal(observation.date, '2023-09-27');
    const pixel = ([lon, lat]: number[]) => [
      (lon + 180) / 360 * 256 * 2 ** observation.display_zoom,
      (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) * 128 * 2 ** observation.display_zoom,
    ];
    const start = pixel(reference.coordinate);
    pixel(observation.endpoint).forEach((value, i) => {
      const offset = observation.red_center_px[i] - observation.white_center_px[i];
      assert.ok(Math.abs(value - start[i] - offset) < 0.01);
    });
  }
});

test('all Dzidzantún anchors stay fixed while zoom tiles or a different edition load', () => {
  const historical = readDzidzantunReviewFrame(alignment, 2011, null);
  const loading = readDzidzantunReviewFrame(alignment, 2025, 26334);
  const distant = readDzidzantunReviewFrame(alignment, 2025, 26334, 14);
  const detail = readDzidzantunReviewFrame(alignment, 2025, 26334, 19);
  const otherEdition = readDzidzantunReviewFrame(alignment, 2025, 22252, 17);

  assert.deepEqual(readDzidzantunReviewFrame(alignment, 2011, 11019, 19), historical);
  for (const frame of [historical, loading, distant, detail, otherEdition]) {
    assert.equal(frame.layer.features.length, 102);
    assert.equal(coastalGridSpacingLinks(frame.layer).length, 100);
    for (const feature of frame.layer.features) {
      const { geometry } = feature;
      assert.ok(geometry.type === 'Point' || geometry.type === 'LineString');
      const anchor = geometry.type === 'Point' ? geometry.coordinates : geometry.coordinates[0];
      assert.deepEqual(anchor, dzidzantunReviewLocation(String(feature.id)));
    }
  }
  for (const frame of [loading, detail, otherEdition]) {
    assert.equal(frame.layer.features.some(feature => feature.properties.visual_guide === true), false);
  }
  assert.ok(distant.layer.features.some(feature => feature.properties.visual_guide_direction === 'toward-land'));
});

test('12 manual marks replace 11 proposals and fill 0040 without moving the 2011 points', () => {
  const rows = [
    ...comparison.profiles.map(row => ({profile: row.profile, observation: row.evidence, measured: true})),
    ...comparison.pending_profiles.flatMap(({profile, observation}) =>
      'capture_batch' in observation && observation.capture_batch === '2026-12-17-03'
        ? [{profile, observation, measured: false}] : []),
  ];
  const byCapture = [['0006'], ['0007'], ['0025', 'SC-84-0-41'], ['SC-84-0-42'], ['0031'],
    ['0032'], ['0034'], ['0036'], ['0038', '0039'], ['0040']];
  assert.equal(rows.length, 12);
  assert.equal(new Set(rows.map(row => row.observation.capture_sha256)).size, 10);
  const historical = readDzidzantunReviewFrame(alignment, 2011, 11019, 17);
  for (const z of [17, 18]) {
    const current = readDzidzantunReviewFrame(alignment, 2025, 26334, z);
    assert.equal(current.summary.photoComparisons, 5);
    assert.equal(current.summary.pendingPositions, 97);
    for (const {profile, observation: obs, measured} of rows) {
      const id = profile.replace('GRID100-dzidzantun-001-', '');
      assert.ok(byCapture[obs.capture_number - 1].includes(id));
      const date = obs.capture_number < 3 ? '2025-09-14' : obs.capture_number < 9 ? '2025-06-07' : '2024-11-30';
      const start = dzidzantunReviewLocation(profile)!;
      assert.deepEqual(historical.layer.features.find(f => f.id === profile)?.properties.baseline_coordinate, start);
      assert.equal(obs.previous_coordinate === null, id === '0040');
      assert.equal(pilot.proposals.some(p => p.profile === profile), false);
      const f = current.layer.features.find(f => f.id === profile)!;
      assert.deepEqual(f.geometry, {type:'LineString', coordinates:[start, obs.endpoint]});
      assert.equal(f.properties.photo_date, date);
      assert.equal(f.properties.baseline_date, '2011-08-01');
      assert.equal(f.properties.baseline_fixed, measured);
      assert.equal(f.properties.photo_review_pending, !measured);
      assert.equal(f.properties.marked_shoreline_comparison === true, measured);
      assert.equal(dzidzantunReviewCapture(start, 26334, z)?.date, date);
      assert.equal(dzidzantunReviewCapture(obs.endpoint, 26334, z)?.date, date);
      if (measured) {
        assert.ok(Math.abs(Number(f.properties.delta_m) + obs.separation_m) < .001);
        assert.equal(f.properties.direction_unresolved, id !== '0036');
      } else {
        assert.equal(f.properties.delta_m, null);
        assert.equal(f.properties.visual_guide_direction, 'toward-land');
      }
      const pixel = ([lon, lat]: number[]) => [
        (lon + 180) / 360 * 256 * 2 ** obs.display_zoom,
        (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) * 128 * 2 ** obs.display_zoom,
      ];
      pixel(obs.endpoint).forEach((v, i) => {
        assert.ok(Math.abs(v - pixel(start)[i] - (obs.red_center_px[i] - obs.white_center_px[i])) < .01);
      });
    }
  }
  for (const [edition, zoom] of [[22252,18], [26334,19]]) {
    const hidden = readDzidzantunReviewFrame(alignment, 2025, edition, zoom, true);
    assert.ok(hidden.layer.features.every(f => !f.properties.marked_shoreline_comparison && !f.properties.visual_guide));
  }
});

test('optional shoreline proposals preserve manual guides, verified origins and measurements', () => {
  assert.equal(pilot.proposals.length, 37);
  assert.equal(pilot.proposals.filter(p => p.observation.date.startsWith('2025-')).length, 29);
  assert.deepEqual(pilot.skipped, []);
  assert.equal(pilot.calibration.compared + pilot.calibration.rejected.length, comparison.pending_profiles.length);
  for (const z of [17, 18]) {
    const plain = readDzidzantunReviewFrame(alignment, 2025, 26334, z);
    const preview = readDzidzantunReviewFrame(alignment, 2025, 26334, z, true);
    assert.deepEqual(preview.summary, plain.summary);
    assert.equal(coastalGridSpacingLinks(preview.layer).length, 100);
    assert.equal(preview.layer.features.filter(f => f.properties.automatic_shore_proposal).length, 37);
    for (const f of preview.layer.features) {
      const previous = plain.layer.features.find(g => g.id === f.id)!;
      const proposal = pilot.proposals.find(p => p.profile === f.id);
      if (!proposal) {
        assert.deepEqual(f, previous);
        continue;
      }
      const { observation, reference } = proposal;
      assert.equal(previous.properties.automatic_shore_proposal, undefined);
      assert.deepEqual(reference.coordinate, dzidzantunReviewLocation(proposal.profile));
      assert.deepEqual(f.geometry, {type:'LineString', coordinates:[reference.coordinate, observation.endpoint]});
      assert.equal(f.properties.photo_date, observation.date);
      assert.equal(f.properties.baseline_fixed, previous.properties.baseline_fixed);
      assert.equal(f.properties.delta_m, null);
      assert.equal(f.properties.photo_review_pending, true);
      assert.ok(observation.support_17 >= 13 && observation.support_18 >= 13 && observation.scale_difference_m <= 3);
      if (proposal.capture_bounds.length) {
        assert.equal(dzidzantunReviewCapture(reference.coordinate, 26334, z, true)?.date, observation.date);
      }
    }
  }
  for (const [year, release, zoom] of [[2011,11019,17],[2025,22252,18],[2025,26334,19]]) {
    assert.deepEqual(readDzidzantunReviewFrame(alignment, year, release, zoom, true),
      readDzidzantunReviewFrame(alignment, year, release, zoom));
  }
});

test('apparent colours follow each guide axis at detail and overview scales without approving measurements', () => {
  for (const z of [12, 16, 17, 18]) {
    const preview = readDzidzantunReviewFrame(alignment, 2025, 26334, z, true);
    const guides = preview.layer.features.filter(f => f.properties.visual_guide);
    assert.equal(guides.length, 97);
    assert.equal(guides.filter(f => f.properties.visual_guide_direction === 'toward-water').length, 17);
    assert.equal(guides.filter(f => f.properties.visual_guide_direction === 'toward-land').length, 79);
    for (const { geometry, properties } of guides) {
      assert.ok(geometry.type === 'LineString');
      const station = grid.segments.flatMap(s => s.stations).find(s => s.profile === properties.profile_id)!;
      const [a, b] = geometry.coordinates;
      const [east, north] = coastalLocalVector(a as Coordinate, b as Coordinate);
      const [x, y] = station.axis.seaward_unit_east_north;
      const along = x * east + y * north;
      assert.equal(properties.visual_guide_direction, along > 0 ? 'toward-water' : along < 0 ? 'toward-land' : undefined);
      assert.equal(properties.photo_review_pending, true);
      assert.equal(properties.direction_unresolved, true);
      assert.equal(properties.delta_m, null);
    }
  }
});

test('the 28 original SPOT anchors retain their 100 m stationing and source trace', () => {
  const historical = applyDzidzantunReferenceReview(alignment.read(2011, 11019));
  const links = coastalGridSpacingLinks(historical.layer);
  const byId = new Map(historical.layer.features.map(feature => [feature.id, feature]));
  const stations = grid.segments.flatMap(segment => segment.stations);
  const [west, south, east, north] = grid.spot_reference.bounds;
  const selected = grid.spot_reference.segments.flatMap(segment => segment.profiles);
  assert.equal(new Set(selected).size, 28);
  assert.equal(grid.pending_coverage_search.pending_stations, 0);
  for (const segment of grid.spot_reference.segments) {
    const trace = segment.trace as Coordinate[];
    const first = segment.spacing_start_profile === segment.profiles[0] ? 0 : 100;
    segment.profiles.forEach((profile, index) => {
      const station = stations.find(row => row.profile === profile)!;
      const feature = byId.get(profile)!;
      assert.equal(station.status, 'aligned_spot_2011');
      const point = station.fixed as Coordinate;
      assert(west < point[0] && point[0] < east && south < point[1] && point[1] < north);
      assert.deepEqual(feature.geometry, { type: 'Point', coordinates: point });
      assert.equal(feature.properties.reference_only, true);
      assert.equal(feature.properties.photo_date, '2011-02-25');
      const originalPoint = (station.evidence.spot_user_mark ?? station.evidence.spot_spacing_adjustment)
        ?.previous_coordinate as Coordinate | undefined;
      const projected = chainageOnTrace(originalPoint ?? point, trace);
      const chainage = first + index * 100;
      assert.equal(station.evidence.spot_reference?.shore_chainage_m, chainage);
      assert.ok(projected.distance < 0.005 && Math.abs(projected.chainage - chainage) < 0.005);
      if (chainage > 0) {
        const from = segment.profiles[index - 1] ?? segment.spacing_start_profile;
        const link = links.find(row => row.from.id === from && row.to.id === profile)!;
        assert.equal(link.chainage_m, 100);
      }
    });
  }
});

test('13 red marks set exact SPOT origins and keep 2025 pending', () => {
  const historical = applyDzidzantunReferenceReview(alignment.read(2011, 11019));
  const recent = applyDzidzantunReferenceReview(alignment.read(2025, 26334));
  const stations = grid.segments.flatMap(segment => segment.stations);
  const corrections = stations.filter(station => station.evidence.spot_user_mark);
  assert.equal(corrections.length, 13);
  assert.equal(new Set(corrections.map(station => station.evidence.spot_user_mark?.capture_sha256)).size, 11);

  for (const station of corrections) {
    const evidence = station.evidence.spot_user_mark!;
    assert.equal(evidence.capture_date, '2011-02-25');
    assert.notDeepEqual(evidence.previous_coordinate, evidence.fixed_coordinate);
    assert.deepEqual(station.fixed, evidence.fixed_coordinate);
    assert.deepEqual(dzidzantunReviewLocation(station.profile), evidence.fixed_coordinate);
    const earlier = historical.layer.features.find(row => row.id === station.profile)!;
    const later = recent.layer.features.find(row => row.id === station.profile)!;
    assert.deepEqual(earlier.geometry, { type: 'Point', coordinates: evidence.fixed_coordinate });
    assert.deepEqual(later.properties.baseline_coordinate, earlier.properties.baseline_coordinate);
    assert.equal(later.properties.photo_review_pending, true);
    assert.equal(later.properties.delta_m, null);
  }

});

test('the five unmarked neighbours stay on the revised shore while the spacing moves closer to 100 m', () => {
  const historical = applyDzidzantunReferenceReview(alignment.read(2011, 11019));
  const recent = applyDzidzantunReferenceReview(alignment.read(2025, 26334));
  const links = coastalGridSpacingLinks(historical.layer);
  assert.equal(links.length, 100);
  const revision = grid.spot_reference.spacing_revision;
  const stations = grid.segments.flatMap(segment => segment.stations);
  const adjusted = stations.filter(station => station.evidence.spot_spacing_adjustment);
  assert.equal(adjusted.length, 5);
  assert.deepEqual(adjusted.map(station => station.profile), revision.adjusted_profiles);
  for (const row of adjusted) {
    assert.equal(row.evidence.spot_user_mark, undefined);
    const evidence = row.evidence.spot_spacing_adjustment!;
    assert.notDeepEqual(evidence.previous_coordinate, evidence.fixed_coordinate);
    assert.deepEqual(dzidzantunReviewLocation(row.profile), evidence.fixed_coordinate);
    const historicPoint = historical.layer.features.find(feature => feature.id === row.profile)!;
    const comparison = recent.layer.features.find(feature => feature.id === row.profile)!;
    assert.deepEqual(historicPoint.geometry, { type: 'Point', coordinates: evidence.fixed_coordinate });
    assert.deepEqual(comparison.properties.baseline_coordinate, evidence.fixed_coordinate);
    assert.equal(comparison.properties.photo_review_pending, true);
  }
  for (const range of revision.ranges) {
    const trace = range.shore_trace as Coordinate[];
    const intervals = range.adjacent_distances;
    assert.deepEqual(dzidzantunReviewLocation(range.start), trace[0]);
    assert.deepEqual(dzidzantunReviewLocation(range.end), trace.at(-1));
    const largestDeviation = Math.max(...intervals.map(row => Math.abs(row.distance_m - 100)));
    assert.ok(largestDeviation < Math.max(...intervals.map(row => Math.abs(row.previous_distance_m - 100))));
    for (const interval of intervals) {
      const point = dzidzantunReviewLocation(interval.to)!;
      assert.ok(chainageOnTrace(point, trace).distance < 0.005);
      assert.ok(interval.distance_m >= 97 && interval.distance_m < 108);
      const link = links.find(link => link.from.id === interval.from && link.to.id === interval.to)!;
      assert.equal(link.display_distance_m, interval.distance_m);
      assert.equal(link.chainage_m, 100);
    }
  }
});
