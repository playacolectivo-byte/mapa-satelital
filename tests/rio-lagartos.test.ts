import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {reviewedMunicipalityPages, municipalityHref} from '../lib/municipal-pages.ts';
import type {WaybackItem} from '@esri/wayback-core';
import type {CoastalScenario} from '../lib/coastal-scenario.ts';
import type {PhotoCoastData} from '../lib/photo-coast.ts';
import {indexRioLagartosPhotos, rioLagartosPairAt, rioLagartosRecentZoom, rioLagartosReview, rioLagartosYear} from '../lib/rio-lagartos.ts';

function read<T>(path: string): T {
  return JSON.parse(readFileSync(new URL('../public/data/' + path, import.meta.url), 'utf8'));
}
const model = read<CoastalScenario>('municipalities/rio-lagartos/scenario.json');
const photos = read<PhotoCoastData>('municipalities/rio-lagartos/photos.json');
const {items} = read<{items: WaybackItem[]}>('history/esri-local-captures.json');
const lookup = indexRioLagartosPhotos(model, photos, items)!;

test('La compilación de la rama incluye la ruta municipal de Río Lagartos', () => {
  const page = reviewedMunicipalityPages.find(p => p.name === 'Río Lagartos');
  assert.ok(page);
  assert.equal(municipalityHref(page.slug), '/municipio/rio-lagartos/');
});

test('Todos los perfiles de Río Lagartos ofrecen solo 2010 y la última captura que les corresponde', () => {
  const totals: Record<number, number> = {};
  for (const {p, id} of model.targets) {
    const pair = lookup(p)!;
    const readings = photos.targets.find(t => t.id === id)!.readings;
    const dates = readings.map(r => photos.captures[r.capture].date).sort();
    assert.deepEqual(pair.map(option => option.year), [2010, Number(dates.at(-1)!.slice(0, 4))], id);
    assert.deepEqual(pair.map(option => option.item.releaseNum), [11019, 26334], id);
    for (const option of pair) {
      assert.ok(readings.some(r => r.releases.includes(option.item.releaseNum) && photos.captures[r.capture].date === option.date), id);
    }
    totals[pair[1].year] = (totals[pair[1].year] ?? 0) + 1;
  }
  assert.deepEqual(totals, {2023:87, 2024:81, 2025:52, 2026:157});
});

test('Fotos de la captura al oeste, del encuadre inicial y de la vista general', () => {
  assert.deepEqual(lookup([-88.187245, 21.605996])!.map(o => o.date), ['2010-11-14','2025-07-05']);
  assert.deepEqual(lookup(rioLagartosReview.center)!.map(o => o.date), ['2010-11-14','2025-07-30']);
  const overview: [number,number] = [-88.025129,21.597867];
  const pair = lookup(overview)!;
  const point = {...pair[1].metadata, date:Date.parse('2023-12-31T00:00:00Z')};
  assert.deepEqual(rioLagartosPairAt(pair, overview, 14, point).map(o => o.year), [2010,2023]);
  assert.equal(rioLagartosPairAt(pair, overview, 14, null), pair);
});

test('Se conserva la elección entre base y reciente en ambos sentidos, incluso al pasar por un punto pendiente', () => {
  const stops = [145,146,163,164,163,146,145];
  let recent = 2025;
  const years = stops.map(n => {
    const center = model.targets.find(t => t.id === 'SC-7-0-' + n)!.p;
    const options = lookup(center)!.map(o => o.year);
    assert.equal(rioLagartosYear(2010, options), 2010);
    recent = rioLagartosYear(recent, options);
    return recent;
  });
  assert.deepEqual(years, [2024,2025,2025,2023,2025,2025,2024]);
  assert.equal(rioLagartosYear(2023, [2010,2026]), 2026);
});

test('En el límite de 2023 y 2025 se usa la escala de la foto visible, incluso en pantallas de alta densidad', () => {
  const center: [number, number] = [-88.155067,21.621040];
  const pair = lookup(center)!;
  assert.equal(pair[1].year,2025);
  const release = pair[1].item.releaseNum;
  const displayed = rioLagartosRecentZoom(19,release,{key:'esri:26334',tileZoom:18});
  assert.equal(displayed,18);
  const atCenter = {...pair[1].metadata,date:Date.parse('2023-11-25T00:00:00Z')};
  assert.deepEqual(rioLagartosPairAt(pair,center,displayed,atCenter).map(o=>o.year),[2010,2023]);
  assert.equal(rioLagartosRecentZoom(19,release,{key:'esri:11019',tileZoom:17},18),18);
  assert.equal(rioLagartosRecentZoom(16,release,null,18),16);
  assert.equal(rioLagartosRecentZoom(19,release,null),19);
});
