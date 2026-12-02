import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createCoastalImageAlignment } from '../lib/coastal-image-alignment.ts';
import { coastalApparentDirection } from '../lib/coastal-direction.ts';
import { municipalReferenceReview } from '../lib/municipal-reference-review.ts';

const read = (path: string) =>
  JSON.parse(readFileSync(new URL('../public/data/' + path, import.meta.url), 'utf8'));
const directory = 'municipalities/sinanche/';
const reference = read(directory + 'reference-2011-20261201.json');
const comparison = read(directory + 'comparison-2025-20261201.json');
const alignment = createCoastalImageAlignment(read(directory + 'scenario.json'), read(directory + 'photos.json'),
  read('shorelines/photo-alignment/revised-source-review.json'));
const { apply, fixedReference } = municipalReferenceReview(reference, '/reference.json', comparison, '/comparison.json');

test('Sinanché marks at an incompatible capture stay pending with no measured bar', () => {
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
  assert.notEqual(profile(original, 'SC-28-0-42').properties.delta_m, null);
  assert.equal(comparison.pending_profiles.length, 11);

  for (const pending of comparison.pending_profiles) {
    const { profile: id, reason } = pending;
    const { properties, coordinates } = profile(recent, id);
    const fixed = fixedReference(id);
    assert.deepEqual(coordinates, [profile(history, id).coordinates[0], pending.visual_guide.endpoint], id);
    assert.notDeepEqual(coordinates[0], coordinates[1], id);
    assert.equal(properties.visual_guide, true, id);
    assert.equal(properties.visual_guide_direction, 'toward-land', id);
    const alternative = profile(otherEdition, id);
    assert.deepEqual(alternative.coordinates[0], alternative.coordinates[1], id);
    assert.equal(alternative.properties.visual_guide, undefined, id);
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
  assert.deepEqual(profile(recent, 'SC-28-0-63'), profile(original, 'SC-28-0-63'));
});
