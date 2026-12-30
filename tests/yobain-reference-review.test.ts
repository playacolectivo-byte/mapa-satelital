import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { applyCoastal100mGrid, coastalLocalDistance, coastalLocalVector } from '../lib/coastal-100m-grid.ts';
import { createCoastalImageAlignment } from '../lib/coastal-image-alignment.ts';
import { coastalGridSpacingLinks } from '../lib/coastal-spacing.ts';
import { applyYobainReferenceReview, yobainReviewLocation } from '../lib/yobain-reference-review.ts';
import reference from '../public/data/municipalities/yobain/reference-2011-20261204.json' with { type: 'json' };
import comparison from '../public/data/municipalities/yobain/comparison-2025-20261204.json' with { type: 'json' };

const read = (path: string) =>
  JSON.parse(readFileSync(new URL('../public/data/' + path, import.meta.url), 'utf8'));
const alignment = createCoastalImageAlignment(
  read('municipalities/yobain/scenario.json'),
  read('municipalities/yobain/photos.json'),
  read('shorelines/photo-alignment/revised-source-review.json'),
  2011,
);
const grid = read('shorelines/photo-alignment/coastal-100m-hunucma-yobain.json');
const griddedFrame = (year: number, release: number) => {
  const frame = alignment.read(year, release, 17);
  return { ...frame, layer: applyCoastal100mGrid(frame.layer, grid) };
};
const spacing = reference.spacing_revision;
const replaced = new Set(spacing.previous_stations.map(station => station.profile));
const visibleReferences = [
  ...reference.profiles.filter(profile => !replaced.has(profile.profile)),
  ...spacing.stations,
];

test('marked Yobaín stations keep their reviewed locations in the verified 2011 edition', () => {
  const original = griddedFrame(2011, 11019);
  const reviewed = applyYobainReferenceReview(original);
  const changed = new Map(visibleReferences.map(row => [row.profile, row]));
  const previous = new Map(original.layer.features.map(feature => [feature.id, feature]));
  const priorBatch = reference.profiles.slice(0, 10);
  assert.equal(reference.profiles.filter(row => row.status === 'referencia_corregida' && (row.evidence.batch ?? 1) < 3).length, 18);
  assert.equal(priorBatch.reduce((count, row) => count + (row.evidence.captures?.length ?? 0), 0), 11);
  assert.equal(priorBatch.find(row => row.evidence.captures?.length === 2)?.evidence.selected_capture, 4);
  assert.deepEqual(reference.profiles.filter(row => row.status === 'referencia_nueva_marca')
    .map(row => row.evidence.selected_capture), [2, 9]);
  assert.equal(reviewed.layer.features.length, 95);
  reviewed.layer.features.forEach(feature => {
    const row = changed.get(String(feature.id));
    if (!row) {
      assert.equal(feature, previous.get(feature.id));
      return;
    }
    assert.equal(feature.properties.municipality, 'Yobaín');
    assert.deepEqual(feature.properties.baseline_coordinate, row.fixed);
    assert.deepEqual(feature.geometry, { type: 'LineString', coordinates: [row.fixed, row.fixed] });
    assert.equal(feature.properties.reference_only, true);
    assert.equal(feature.properties.date_before, '2011-08-01');
    assert.equal(feature.properties.delta_m, 0);
    assert.deepEqual(yobainReviewLocation(row.profile), row.fixed);
  });
  const alternate = griddedFrame(2011, 10);
  assert.equal(applyYobainReferenceReview(alternate), alternate);
});

test('the new stations follow 100 m chainage on visible beach while keeping the photographed cuts', () => {
  const frame = applyYobainReferenceReview(griddedFrame(2011, 11019));
  const features = new Map(frame.layer.features.map(feature => [feature.id, feature]));
  const rows = new Map(reference.profiles.map(row => [row.profile, row]));
  const remaining = reference.additional_stations.filter(station => !replaced.has(station.profile));
  for (const station of remaining) {
    const feature = features.get(station.profile)!;
    const row = rows.get(station.profile)!;
    assert.deepEqual(feature.geometry, { type: 'LineString', coordinates: [row.fixed, row.fixed] });
    assert.equal(feature.properties.reference_only, true);
    assert.equal(feature.properties.grid_chainage_m, station.chainage_m);
    assert.equal(feature.properties.grid_segment, station.grid_segment);
    assert.equal(feature.properties.date_before, '2011-08-01');
  }
  const lastCapture = reference.gap_audit.sections.find(gap => gap.gap === 10)!;
  assert.equal(lastCapture.traces.length, 2);
  assert.equal(reference.additional_stations.filter(station => station.profile.includes('-gap-010-')).length, 6);
  for (const gap of reference.gap_audit.sections) {
    for (const trace of gap.traces) {
      assert.ok(trace.maximum_interval_m <= 100);
      trace.sampled_chainages_m.slice(1).forEach((metres, index) => {
        assert.ok(Math.abs(metres - trace.sampled_chainages_m[index] - 100) < 0.001);
      });
    }
  }
  const links = coastalGridSpacingLinks(frame.layer);
  assert.ok(links.some(link => link.from.id === lastCapture.left && link.to.id.startsWith('GRID100-yobain-gap-010-')));
  for (const gap of reference.gap_audit.sections.filter(section => section.break_reason)) {
    assert.ok(!links.some(link => link.from.id === gap.left && link.to.id === gap.right));
  }
});

type Coordinate = [number, number];

function projectOnShore(coordinate: Coordinate, trace: Coordinate[]) {
  let distance = 0;
  let nearest = { along: 0, crossTrack: Infinity };
  for (let i = 1; i < trace.length; i++) {
    const start = trace[i - 1];
    const [east, north] = coastalLocalVector(start, trace[i]);
    const [x, y] = coastalLocalVector(start, coordinate);
    const length = Math.hypot(east, north);
    const fraction = Math.max(0, Math.min(1, (x * east + y * north) / (length * length)));
    const crossTrack = Math.hypot(x - fraction * east, y - fraction * north);
    if (crossTrack < nearest.crossTrack) nearest = { along: distance + fraction * length, crossTrack };
    distance += length;
  }
  return nearest;
}

test('re-stationed Yobaín points form one 100 m series without the old near-duplicates', () => {
  const frame = applyYobainReferenceReview(griddedFrame(2011, 11019));
  const points = frame.layer.features.map(feature => feature.properties.baseline_coordinate as Coordinate)
    .sort((a, b) => a[0] - b[0]);
  assert.equal(spacing.stations.length, 18);
  assert.equal(new Set(frame.layer.features.map(feature => feature.id)).size, points.length);
  for (let i = 1; i < points.length; i++) {
    assert.ok(coastalLocalDistance(points[i - 1], points[i]) > 85);
  }
  const visible = new Set(frame.layer.features.map(feature => feature.id));
  assert.equal(visible.has('GRID100-yobain-gap-005-01'), true);
  assert.equal(visible.has('GRID100-yobain-gap-002-01'), false);
  assert.deepEqual(yobainReviewLocation('GRID100-yobain-gap-002-01'), yobainReviewLocation(spacing.start_station));
  const trace = spacing.trace as Coordinate[];
  const links = coastalGridSpacingLinks(frame.layer);
  let last = spacing.start_station;
  spacing.stations.forEach((station, index) => {
    const expected = (index + 1) * 100;
    const nominalCoordinate = station.axis.original_origin ?? station.fixed;
    const projection = projectOnShore(nominalCoordinate as Coordinate, trace);
    assert.ok(Math.abs(projection.along - expected) < 0.02);
    assert.ok(projection.crossTrack < 0.02);
    assert.equal(station.chainage_m, spacing.start_chainage_m + expected);
    assert.ok(links.some(link => link.from.id === last && link.to.id === station.profile && link.chainage_m === 100));
    last = station.profile;
  });
  for (const anchor of spacing.previous_stations.filter(station => station.red_mark)) {
    assert.ok(projectOnShore(anchor.previous_coordinate as Coordinate, trace).crossTrack < 0.02);
  }
});

test('the audited controls cannot replace Yobaín stations or transfer their metres to them', () => {
  const baseline = griddedFrame(2011, 11019);
  const recent = griddedFrame(2025, 26334);
  assert.deepEqual(recent.layer.features.map(f=>f.id), baseline.layer.features.map(f=>f.id));
  const controls = new Set(alignment.read(2025, 26334, 17).layer.features
    .filter(f=>f.properties.photo_audit_preserve_control).map(f=>f.properties.profile_id));
  assert.ok(controls.size);
  const slots = new Set(grid.segments.flatMap((s: {stations: {id:string, left_profile_id:string, right_profile_id:string}[]}) =>
    s.stations.filter(t=>controls.has(t.left_profile_id)||controls.has(t.right_profile_id)).map(t=>t.id)));
  assert.ok(slots.size);
  for (const f of recent.layer.features.filter(f=>slots.has(f.id))) {
    assert.equal(f.properties.delta_m,null);
    assert.equal(f.properties.photo_review_pending,true);
    assert.equal(f.geometry.type,'Point');
  }
});

test('later image marks move the existing origins and keep their grid stationing', () => {
  const frames = [griddedFrame(2011, 11019), griddedFrame(2025, 26334)].map(frame =>
    new Map(applyYobainReferenceReview(frame).layer.features.map(feature => [feature.id, feature])),
  );
  const captures = new Map<number, number[]>();
  for (const row of visibleReferences) {
    const revisions = row.evidence.reference_revisions;
    if (!revisions?.length) continue;
    revisions.forEach((revision, index) => {
      const batchCaptures = captures.get(revision.batch) ?? [];
      batchCaptures.push(revision.capture.capture_number);
      captures.set(revision.batch, batchCaptures);
      assert.deepEqual(revision.metadata_previous.coordinate, revision.previous_coordinate);
      assert.deepEqual(revision.metadata_fixed.coordinate, revision.capture.marked_coordinate);
      assert.equal(revision.metadata_fixed.date, reference.source.date);
      assert.deepEqual(revision.capture.marked_coordinate, revisions[index + 1]?.previous_coordinate ?? row.fixed);
    });
    assert.deepEqual(revisions.at(-1)!.previous_coordinate, row.previous);
    assert.deepEqual(row.axis.comparison_origin, row.fixed);
    assert.deepEqual(yobainReviewLocation(row.profile), row.fixed);
    const [baseline, comparison] = frames.map(frame => frame.get(row.profile)!);
    assert.deepEqual(baseline.properties.baseline_coordinate, row.fixed);
    assert.deepEqual(comparison.properties.baseline_coordinate, row.fixed);
    assert.equal(baseline.properties.grid_spacing_m, 100);
    assert.equal(comparison.properties.grid_chainage_m, baseline.properties.grid_chainage_m);
  }
  for (const [batch, count] of [[3, 19], [4, 7]]) {
    assert.deepEqual(captures.get(batch)?.sort((a, b) => a - b), Array.from({ length: count }, (_, i) => i + 1));
  }
});

test('2025 uses the marked endpoints only in their verified edition and keeps other origins pending', () => {
  const original = griddedFrame(2025, 26334);
  const reviewed = applyYobainReferenceReview(original);
  const rows = new Map(visibleReferences.map(row => [row.profile, row]));
  const previous = new Map(original.layer.features.map(feature => [feature.id, feature]));
  const comparisons = new Map(comparison.profiles.map(row => [row.profile, row]));
  const pending = new Map(comparison.pending_profiles.map(row => [row.profile, row]));
  const alternate = new Map(applyYobainReferenceReview(griddedFrame(2025, 22252)).layer.features.map(feature => [feature.id, feature]));
  assert.equal(reviewed.layer.features.length, 95);
  let affected = 0;
  let measured = 0;
  let awaitingReference = 0;
  reviewed.layer.features.forEach(feature => {
    const row = rows.get(String(feature.id));
    const awaiting = pending.get(String(feature.id));
    if (awaiting) {
      awaitingReference++;
      if (row) affected++;
      assert.deepEqual(awaiting.reference.coordinate, row?.fixed ?? null);
      assert.equal(feature.properties.baseline_fixed, Boolean(row));
      assert.equal(feature.properties.photo_review_pending, true);
      assert.equal(feature.properties.marked_pending_reason, awaiting.reason);
      assert.equal(feature.properties.delta_m, null);
      assert.equal(feature.properties.visual_guide, true);
      assert.equal(feature.geometry.type, 'LineString');
      const [origin, endpoint] = feature.geometry.coordinates as [Coordinate, Coordinate];
      assert.deepEqual(origin, awaiting.reference.coordinate ?? awaiting.reference.nominal_coordinate, awaiting.profile);
      assert.deepEqual(endpoint, awaiting.evidence.red_coordinate, awaiting.profile);
      const distance = coastalLocalDistance(origin, endpoint);
      const [east, north] = coastalLocalVector(origin, endpoint);
      const [axisEast, axisNorth] = awaiting.axis.seaward_unit_east_north;
      const along = east * axisEast + north * axisNorth;
      assert.ok(distance > 0 && along !== 0, awaiting.profile);
      assert.equal(feature.properties.visual_guide_distance_m, distance);
      assert.equal(feature.properties.visual_guide_direction, along < 0 ? 'toward-land' : 'toward-water');
      assert.equal(alternate.get(awaiting.profile)?.properties.visual_guide, undefined);
      return;
    }
    if (!row) {
      assert.equal(feature, previous.get(feature.id));
      return;
    }
    affected++;
    assert.equal(feature.properties.baseline_fixed, true);
    assert.equal(feature.properties.baseline_date, '2011-08-01');
    const observation = comparisons.get(row.profile);
    if (observation) {
      measured++;
      assert.deepEqual(feature.geometry, { type: 'LineString', coordinates: [row.fixed, observation.endpoint] });
      assert.equal(feature.properties.date_after, observation.source.date);
      assert.equal(feature.properties.photo_review_pending, false);
      assert.equal(feature.properties.photo_interpretation, true);
      assert.equal(feature.properties.marked_shoreline_comparison, true);
      const delta = feature.properties.delta_m as number;
      assert.ok(Math.abs(delta - observation.apparent_change_m) < 0.001);
      if (observation.evidence.endpoint_method) {
        const [east, north] = coastalLocalVector(row.fixed as Coordinate, observation.endpoint as Coordinate);
        const [axisEast, axisNorth] = row.axis.seaward_unit_east_north;
        assert.ok(Math.abs(east * axisNorth - north * axisEast) < 0.001);
      }
      assert.equal(feature.properties.grid_spacing_m, 100);
      const other = alternate.get(row.profile)!;
      assert.deepEqual(other.geometry, { type: 'LineString', coordinates: [row.fixed, row.fixed] });
      assert.equal(other.properties.photo_review_pending, true);
      assert.equal(other.properties.delta_m, null);
      return;
    }
    assert.deepEqual(feature.geometry, { type: 'LineString', coordinates: [row.fixed, row.fixed] });
    assert.equal(feature.properties.photo_review_pending, true);
    assert.equal(feature.properties.photo_interpretation, false);
    assert.equal(feature.properties.delta_m, null);
  });
  assert.equal(affected, visibleReferences.length);
  assert.equal(measured, 35);
  assert.equal(awaitingReference, 47);
  const outside2025 = comparison.pending_profiles.filter(row => row.status === 'pendiente_foto_2025');
  assert.equal(outside2025.length, 37);
  assert.equal(outside2025.filter(row => row.evidence.marked_photo?.date === '2023-09-27').length, 3);
  assert.equal(outside2025.filter(row => row.evidence.marked_photo?.date === '2024-11-30').length, 34);
  const latestGuides = outside2025.filter(row => row.evidence.batch === '2026-12-07-tanda-4');
  assert.equal(latestGuides.length, 15);
  assert.equal(new Set(latestGuides.map(row => row.evidence.screenshot_sha256)).size, 8);
  const correctedWest = outside2025.filter(row => row.evidence.batch === '2026-12-07-correccion-tramo-002');
  assert.deepEqual(correctedWest.map(row => row.profile).sort(), [
    'GRID100-yobain-002-0008', 'GRID100-yobain-002-0009', 'GRID100-yobain-002-0010',
    'GRID100-yobain-002-0011', 'GRID100-yobain-002-0012',
  ]);
  assert.equal(correctedWest.filter(row => row.evidence.previous_visual_observation).length, 4);
  for (const row of correctedWest) {
    const feature = reviewed.layer.features.find(item => item.id === row.profile);
    assert.equal(feature?.properties.visual_guide_direction, 'toward-land');
  }
  for (const row of outside2025) {
    assert.equal(row.evidence.marked_photo?.date, row.evidence.alternate_photo?.date);
    assert.equal(row.visual_guide.photo_date, row.evidence.marked_photo?.date);
    assert.equal(row.endpoint, null);
    assert.equal(row.apparent_change_m, null);
  }
  const latestComparison = comparison.profiles.filter(row => row.reference.version === reference.version);
  assert.equal(latestComparison.length, 18);
  assert.deepEqual(latestComparison.filter(row => row.source.date === '2025-09-15').map(row => row.profile), [
    'GRID100-yobain-gap-004-01',
  ]);
  assert.deepEqual(comparison.profiles.filter(row => row.apparent_change_m > 0).map(row => row.profile), [
    'GRID100-yobain-012-0007', 'GRID100-yobain-012-0008', 'GRID100-yobain-012-0006',
  ]);
});

test('the detailed km 63 marks replace three endpoints and add two on their existing stations', () => {
  const ids = ['0009', '0010', '0012', '0013', '0014'].map(suffix => 'GRID100-yobain-012-' + suffix);
  const detailed = comparison.profiles.filter(row =>
    !row.evidence.endpoint_method && row.evidence.screenshot_zoom === 20 && row.apparent_change_m < 0,
  );
  assert.deepEqual(detailed.map(row => row.profile), ids);
  for (const row of detailed) {
    assert.deepEqual(row.endpoint, row.evidence.red_coordinate);
    assert.equal(row.source.date, '2025-09-14');
    assert.equal(row.reference.date, '2011-08-01');
    const previous = row.previous_observations?.at(-1);
    if (previous) {
      assert.notDeepEqual(previous.endpoint, row.endpoint);
      assert.deepEqual(row.previous_geometry, { type: 'LineString', coordinates: [row.reference.coordinate, previous.endpoint] });
    } else {
      assert.equal(row.previous_geometry.type, 'Point');
    }
  }
  assert.deepEqual(detailed.filter(row => row.previous_observations).map(row => row.profile), ids.slice(2));
});
