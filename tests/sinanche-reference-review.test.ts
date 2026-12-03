import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createCoastalImageAlignment } from '../lib/coastal-image-alignment.ts';
import { coastalApparentDirection } from '../lib/coastal-direction.ts';
import { coastalLocalDistance } from '../lib/coastal-100m-grid.ts';
import { municipalReferenceReview } from '../lib/municipal-reference-review.ts';

const read = (path: string) =>
  JSON.parse(readFileSync(new URL('../public/data/' + path, import.meta.url), 'utf8'));
const directory = 'municipalities/sinanche/';
const reference = read(directory + 'reference-2011-20261201.json');
const comparison = read(directory + 'comparison-2025-20261201.json');
const alignment = createCoastalImageAlignment(read(directory + 'scenario.json'), read(directory + 'photos.json'),
  read('shorelines/photo-alignment/revised-source-review.json'));
const { apply, fixedReference } = municipalReferenceReview(reference, '/reference.json', comparison, '/comparison.json');
const original = alignment.read(2025, 26334, 18);
const recent = apply(original);
const history = apply(alignment.read(2011, 11019, 18));
const otherEdition = apply(alignment.read(2025, 22252, 18));
const profile = (frame: typeof original, id: string) => {
  const feature = frame.layer.features.find(candidate => candidate.id === id);
  assert.ok(feature);
  assert.equal(feature.geometry.type, 'LineString');
  return { properties: feature.properties, coordinates: feature.geometry.coordinates };
};

test('Sinanché gives each pending guide a geometric length for its own edition', () => {
  assert.notEqual(profile(original, 'SC-28-0-42').properties.delta_m, null);
  assert.equal(comparison.pending_profiles.length, 32);

  for (const pending of comparison.pending_profiles) {
    const { profile: id, reason } = pending;
    const { properties, coordinates } = profile(recent, id);
    const fixed = fixedReference(id);
    assert.deepEqual(coordinates, [profile(history, id).coordinates[0], pending.visual_guide.endpoint], id);
    assert.notDeepEqual(coordinates[0], coordinates[1], id);
    assert.equal(properties.visual_guide, true, id);
    assert.equal(properties.visual_guide_distance_m, coastalLocalDistance(
      coordinates[0] as [number, number], coordinates[1] as [number, number],
    ), id);
    const direction = ['SC-28-0-57', 'SC-28-0-63'].includes(id) ? 'toward-water' : 'toward-land';
    assert.equal(properties.visual_guide_direction, direction, id);
    const alternative = profile(otherEdition, id);
    assert.deepEqual(alternative.coordinates[0], alternative.coordinates[1], id);
    assert.equal(alternative.properties.visual_guide, undefined, id);
    assert.equal(alternative.properties.visual_guide_distance_m, undefined, id);
    assert.equal(alternative.properties.visual_guide_direction, undefined, id);
    assert.equal(properties.baseline_fixed, !!fixed, id);
    assert.equal(properties.photo_review_pending, true, id);
    assert.equal(properties.delta_m, null, id);
    assert.equal(properties.date_after, null, id);
    assert.equal(coastalApparentDirection(properties), null, id);
    assert.equal(properties.marked_pending_reason, reason, id);
    assert.equal(properties.method_url, '/comparison.json', id);
    if (fixed) {
      assert.deepEqual(coordinates[0], fixed, id);
      assert.deepEqual(profile(history, id).coordinates, [fixed, fixed], id);
    }
  }
  const mosaic = comparison.pending_profiles.filter((row: { profile: string }) =>
    [83, 84, 85, 86, 87, 88].includes(Number(row.profile.split('-').at(-1))));
  assert.equal(mosaic.length, 6);
  assert.ok(mosaic.every((row: { evidence: { metadata_at_1_and_2_m: object } }) => row.evidence.metadata_at_1_and_2_m));
  const pendingBase = comparison.pending_profiles.filter((row: { profile: string }) =>
    [93, 94, 99].includes(Number(row.profile.split('-').at(-1))));
  assert.deepEqual(pendingBase.map((row: { reference_fixed: unknown }) => row.reference_fixed), [null, null, null]);
  assert.deepEqual(pendingBase.map((row: { evidence: { metadata_dates: { axis: string[] } } }) =>
    row.evidence.metadata_dates.axis), [['2023-09-27'], ['2023-09-27'], ['2025-09-15']]);
  const olderPhotos = comparison.pending_profiles.filter((row: { profile: string }) =>
    Number(row.profile.split('-').at(-1)) >= 105);
  assert.deepEqual(olderPhotos.map((row: { reference_fixed: unknown }) => !!row.reference_fixed),
    [true, true, true, true, false, false]);
  assert.deepEqual(olderPhotos.map((row: { evidence: { metadata_dates: { axis: string[] } } }) =>
    row.evidence.metadata_dates.axis),
  [['2020-04-12'], ['2020-04-12'], ['2020-04-12'], ['2024-11-30'], ['2024-11-30'], ['2020-04-12', '2024-11-30']]);
  assert.ok(olderPhotos.every((row: { evidence: { archive_2025_dates_at_crossing: string[] } }) =>
    row.evidence.archive_2025_dates_at_crossing.length === 0));
  assert.deepEqual(profile(recent, 'SC-28-0-102'), profile(original, 'SC-28-0-102'));
});

test('confirmed Sinanché comparisons use their own 2025 capture and fixed 2011 axis', () => {
  const july = [59, 60, 61, 62, 65, 66, 67, 70, 71, 75, 76, 77, 78, 79, 80];
  const september = [81, 82, 89, 90, 91, 92, 95, 96, 97, 98, 100, 101, 103, 104];
  const profileIds = [...july, ...september].map(id => 'SC-28-0-' + id);
  const uncertain = new Set([60, 61, 62, 70, 71, 75, 76, 77, 78, 80, 81, 82, 89, 95, 96, 97, 100, 101]);
  assert.deepEqual(comparison.profiles.map((row: { profile: string }) => row.profile), profileIds);

  for (const row of comparison.profiles) {
    const id = row.profile;
    const station = Number(id.split('-').at(-1));
    const fixed = fixedReference(id);
    const { properties, coordinates } = profile(recent, id);
    assert.deepEqual(coordinates, [fixed, row.endpoint], id);
    assert.deepEqual(profile(history, id).coordinates, [fixed, fixed], id);
    assert.equal(properties.date_before, '2011-08-01', id);
    assert.equal(properties.date_after, september.includes(station) ? '2025-09-15' : '2025-07-21', id);
    assert.equal(properties.marked_shoreline_comparison, true, id);
    assert.equal(Number(properties.delta_m).toFixed(4), row.apparent_change_m.toFixed(4), id);
    assert.equal(coastalApparentDirection(properties), row.apparent_change_m < 0 ? 'toward-land' : 'toward-water', id);
    assert.equal(properties.direction_unresolved, uncertain.has(station), id);
    assert.equal(profile(otherEdition, id).properties.delta_m, null, id);
  }
});
