import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { coastalLocalDistance, coastalLocalVector } from '../lib/coastal-100m-grid.ts';
import { createCoastalImageAlignment } from '../lib/coastal-image-alignment.ts';
import { coastalGridSpacingLinks } from '../lib/coastal-spacing.ts';
import { applyDzidzantunReferenceReview, dzidzantunReferenceGrid as grid, dzidzantunReviewLocation, readDzidzantunReviewFrame } from '../lib/dzidzantun-reference-review.ts';
import comparison from '../public/data/municipalities/dzidzantun/comparison-2025-20261210.json' with { type: 'json' };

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
  const [historic, recent] = [alignment.read(2011, 11019), alignment.read(2025, 26334)].map(applyDzidzantunReferenceReview);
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

test('the 20 marked shorelines are guides on their verified edition and are never 2025 measurements', () => {
  const reference = applyDzidzantunReferenceReview(alignment.read(2011, 11019), 18);
  const recent = alignment.read(2025, 26334);
  const guides = applyDzidzantunReferenceReview(recent, 18);
  const overview = applyDzidzantunReferenceReview(recent, 14);
  const unreviewedDetail = applyDzidzantunReferenceReview(recent, 19);
  const otherEdition = applyDzidzantunReferenceReview(alignment.read(2025, 22252), 18);
  assert.equal(comparison.profiles.length, 0);
  assert.equal(comparison.pending_profiles.length, 20);
  assert.equal(comparison.pending_profiles.filter(row => row.observation.date === '2020-04-22').length, 11);
  assert.equal(comparison.pending_profiles.filter(row => row.observation.date === '2023-09-27').length, 9);
  for (const row of comparison.pending_profiles) {
    const start = dzidzantunReviewLocation(row.profile)!;
    const old = reference.layer.features.find(feature => feature.id === row.profile)!;
    const visible = guides.layer.features.find(feature => feature.id === row.profile)!;
    assert.deepEqual(old.geometry, { type: 'Point', coordinates: start });
    assert.deepEqual(visible.geometry, { type: 'LineString', coordinates: [start, row.observation.endpoint] });
    assert.equal(visible.properties.visual_guide, true);
    assert.equal(visible.properties.visual_guide_direction, 'toward-land');
    assert.equal(visible.properties.photo_date, row.observation.date);
    assert.equal(visible.properties.photo_review_pending, true);
    assert.equal(visible.properties.photo_interpretation, false);
    assert.equal(visible.properties.delta_m, null);
    const distant = overview.layer.features.find(feature => feature.id === row.profile)!;
    assert.deepEqual(distant, visible);
    for (const frame of [unreviewedDetail, otherEdition]) {
      const hidden = frame.layer.features.find(feature => feature.id === row.profile)!;
      assert.deepEqual(hidden.geometry, { type: 'Point', coordinates: start });
      assert.equal(hidden.properties.visual_guide, undefined);
    }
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
