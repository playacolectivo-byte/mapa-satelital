import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createCoastalImageAlignment } from '../lib/coastal-image-alignment.ts';
import { coastalApparentDirection } from '../lib/coastal-direction.ts';
import { applyTelchacReferenceReview } from '../lib/telchac-reference-review.ts';

const read = (path: string) =>
  JSON.parse(readFileSync(new URL('../public/data/' + path, import.meta.url), 'utf8'));
const directory = 'municipalities/telchac-puerto/';
const model = read(directory + 'scenario.json');
const photos = read(directory + 'photos.json');
const sources = read('shorelines/photo-alignment/revised-source-review.json');
const alignment = createCoastalImageAlignment(model, photos, sources);

test('every Telchac comparison starts at the corresponding 2011 point', () => {
  for (const tileZoom of [17, 18]) {
    const history = applyTelchacReferenceReview(alignment.read(2011, 11019, tileZoom));
    const references = new Map(history.layer.features.map(feature => [feature.id, feature]));
    assert.equal(references.size, 107);

    for (const release of [22252, 26334, null]) {
      const recent = applyTelchacReferenceReview(alignment.read(2025, release, tileZoom));
      assert.equal(recent.layer.features.length, references.size);
      for (const feature of recent.layer.features) {
        const reference = references.get(feature.id)?.geometry;
        assert.equal(reference?.type, 'LineString', String(feature.id));
        assert.equal(feature.geometry.type, 'LineString', String(feature.id));
        assert.deepEqual(feature.geometry.coordinates[0], reference.coordinates[0], String(feature.id));
        assert.deepEqual(feature.properties.baseline_coordinate, reference.coordinates[0], String(feature.id));
      }
    }
  }
});

test('reanchored guides have no measured change and measured tips require their own edition', () => {
  const raw = alignment.read(2025, 22252, 18);
  const revised = applyTelchacReferenceReview(raw);
  const profile = (frame: typeof raw, id: string) => {
    const feature = frame.layer.features.find(candidate => candidate.id === id);
    assert.ok(feature);
    assert.equal(feature.geometry.type, 'LineString');
    return { properties: feature.properties, coordinates: feature.geometry.coordinates };
  };

  const guide = profile(revised, 'SC-28-0-25');
  const original = profile(raw, 'SC-28-0-25');
  assert.notDeepEqual(guide.coordinates[0], original.coordinates[0]);
  assert.deepEqual(guide.coordinates[1], original.coordinates[1]);
  assert.equal(guide.properties.photo_review_pending, true);
  assert.equal(guide.properties.delta_m, null);
  assert.equal(guide.properties.scenario_delta_m, null);
  assert.equal(coastalApparentDirection(guide.properties), null);

  const measured = profile(revised, 'SC-29-0-0');
  assert.equal(measured.coordinates[0][0], measured.coordinates[1][0]);
  assert.equal(Number(measured.properties.delta_m).toFixed(1), '87.4');
  assert.equal(coastalApparentDirection(measured.properties), 'toward-water');

  const otherEdition = profile(applyTelchacReferenceReview(alignment.read(2025, 26334)), 'SC-29-0-0');
  assert.deepEqual(otherEdition.coordinates[0], measured.coordinates[0]);
  assert.equal(otherEdition.properties.photo_review_pending, true);
  assert.equal(otherEdition.properties.delta_m, null);
});
