import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createCoastalImageAlignment } from '../lib/coastal-image-alignment.ts';
import { coastalApparentDirection } from '../lib/coastal-direction.ts';
import { applyTelchacReferenceReview, telchacReviewedPhoto } from '../lib/telchac-reference-review.ts';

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

test('the eastern Telchac profiles select their verified 2025 edition and the mosaic seam stays pending', () => {
  const { items } = read('history/esri-local-captures.json');
  for (const [longitude, release, date] of [
    [-89.26711608, 22252, '2025-04-10'],
    [-89.26614678, 26334, '2025-09-15'],
    [-89.25271265, 26334, '2025-07-21'],
  ] as const) {
    const photo = telchacReviewedPhoto(items, longitude);
    assert.equal(photo?.item.releaseNum, release);
    assert.equal(photo?.date, date);
  }

  const byProfile = (release: number, id: string) =>
    applyTelchacReferenceReview(alignment.read(2025, release, 18)).layer.features
      .find(feature => feature.id === id);
  const old = byProfile(22252, 'SC-29-0-46');
  const measured = byProfile(26334, 'SC-29-0-46');
  assert.equal(old?.properties.delta_m, null);
  assert.equal(measured?.properties.photo_date, '2025-09-15');
  assert.equal(coastalApparentDirection(measured.properties), 'toward-land');
  assert.equal(coastalApparentDirection(byProfile(26334, 'SC-28-0-6')!.properties), 'toward-water');

  const seam = byProfile(26334, 'SC-28-0-5');
  assert.equal(seam?.geometry.type, 'LineString');
  assert.deepEqual(seam.geometry.coordinates[0], seam.geometry.coordinates[1]);
  assert.equal(seam.properties.delta_m, null);
  assert.equal(seam.properties.photo_review_pending, true);
  assert.match(String(seam.properties.marked_pending_reason), /21 de julio.*15 de septiembre/);
});
