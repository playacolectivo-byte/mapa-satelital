import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import type {WaybackItem} from '@esri/wayback-core';
import type {CoastalScenario} from '../lib/coastal-scenario.ts';
import type {PhotoCoastData} from '../lib/photo-coast.ts';
import {indexTiziminPhotos, tiziminPhotoAt, tiziminYear} from '../lib/tizimin-photos.ts';

const read = (file: string) => JSON.parse(readFileSync(new URL('../public/data/' + file, import.meta.url), 'utf8'));
const model: CoastalScenario = read('municipalities/tizimin/scenario.json');
const photos: PhotoCoastData = read('municipalities/tizimin/photos.json');
const items: WaybackItem[] = read('history/esri-local-captures.json').items;
const at = indexTiziminPhotos(model, photos, items);
function profilesAt(id: string) {
  const profile = model.targets.find(t => t.id === id);
  assert.ok(profile, id);
  const pair = at?.(profile.p);
  assert.ok(pair, id);
  return pair;
}

test('Cada perfil ofrece solo la primera foto y la más reciente fechadas allí', () => {
  const counts: Record<string, number> = {};
  for (const {id, readings} of photos.targets) {
    const pair = profilesAt(id);
    const dates = readings.map(r => photos.captures[r.capture].date).sort();
    assert.deepEqual(pair.map(p => p.date), [dates[0], dates.at(-1)], id);
    assert.deepEqual(pair.map(p => p.item.releaseNum), [11019, 26334], id);
    const key = pair.map(p => p.year).join('/');
    counts[key] = (counts[key] ?? 0) + 1;
  }
  assert.deepEqual(counts, {'2010/2026':220, '2010/2021':42, '2010/2025':37, '2011/2025':74});
});

test('Fechas de ambos extremos y cambios de mosaico en Tizimín', () => {
  for (const [id, base, recent] of [
    ['SC-9-0-138','2010-11-16','2026-01-23'],
    ['SC-11-0-9','2010-12-25','2026-01-22'],
    ['SC-11-0-10','2010-12-25','2021-04-15'],
    ['SC-11-0-51','2010-12-25','2021-04-15'],
    ['SC-11-0-52','2010-12-25','2025-06-25'],
    ['SC-11-0-88','2010-12-25','2025-09-09'],
    ['SC-11-0-89','2011-05-07','2025-09-09'],
    ['SC-611-0-33','2011-05-07','2025-06-25'],
  ]) {
    const pair = profilesAt(id);
    assert.deepEqual(pair.map(p => p.date), [base, recent], id);
    for (const year of [2010, 2011]) assert.equal(tiziminYear(year, pair), pair[0].year);
    for (const year of [2021, 2025, 2026]) assert.equal(tiziminYear(year, pair), pair[1].year);
  }
});

test('La fecha del centro puede afinar la referencia sin cambiar la edición ni mezclar años', () => {
  const [base, recent] = profilesAt('SC-11-0-10');
  const center = base.reference.coordinates;
  const otherDate = {...recent.metadata, tileZoom: 18, date: Date.parse('2026-01-22')};
  const refined = tiziminPhotoAt(recent, center, otherDate);
  assert.equal(refined.year, 2026);
  assert.equal(refined.item, recent.item);
  assert.equal(tiziminPhotoAt(base, center, otherDate), base);
  assert.equal(tiziminPhotoAt(recent, center, null), recent);
  assert.equal(tiziminPhotoAt(base, center, {...otherDate, date: Date.parse('2011-05-07')}).year, 2011);
  assert.equal(indexTiziminPhotos(model, photos, items.filter(i=>i.releaseNum!==26334)), null);
});
