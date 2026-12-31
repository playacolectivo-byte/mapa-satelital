import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {coastalLocalVector} from '../lib/coastal-100m-grid.ts';
import {coastalApparentDirection} from '../lib/coastal-direction.ts';
import {createCoastalImageAlignment} from '../lib/coastal-image-alignment.ts';
import {tiziminMarkedTip} from '../lib/tizimin-shoreline.ts';
import review from '../public/data/shorelines/photo-alignment/tizimin-marcas-2026.json' with {type:'json'};
import east from '../public/data/shorelines/photo-alignment/tizimin-marcas-oriente.json' with {type:'json'};

const read = (name: string) => JSON.parse(readFileSync(new URL('../public/data/' + name + '.json', import.meta.url), 'utf8'));
const model = read('municipalities/tizimin/scenario');
const photos = read('municipalities/tizimin/photos');
const source = read('shorelines/photo-alignment/revised-source-review');
const original = createCoastalImageAlignment(model, photos, source);
const revised = createCoastalImageAlignment(model, photos, source, tiziminMarkedTip);
const marks = new Map(review.profiles.map(row => [row.id, row]));
const eastern = new Map(east.profiles.map(row => [row.id, row]));
const mercator = (lat: number) => Math.asinh(Math.tan(lat * Math.PI / 180));

test('Las 135 puntas revisadas de enero de 2026 conservan sus puntos blancos y la escala de las capturas', () => {
  assert.equal(marks.size, 135);
  assert.equal(review.profiles.length, marks.size);
  const firstBatch = [...review.profiles, ...review.superseded].filter(r => r.shot <= 37);
  assert.equal(new Set(firstBatch.map(r => r.shot)).size, 37);
  assert.equal(new Set(firstBatch.map(r => r.id)).size, 127);
  assert.ok(marks.has('SC-C9-0-1'));
  for (const zoom of [17, 18, 19, 20]) {
    const old = original.read(2026, 26334, zoom).layer.features;
    const {layer, summary} = revised.read(2026, 26334, zoom);
    assert.equal(layer.features.length, 364);
    assert.equal(summary.photoComparisons + summary.modelLocators, 364);
    let estimated = 0, paired = 0;
    for (const [i, feature] of layer.features.entries()) {
      const id = String(feature.id), mark = marks.get(id), prev = old[i];
      if (!mark) continue;
      assert.equal(feature.id, prev.id);
      assert.ok(prev.geometry.type === 'LineString' && feature.geometry.type === 'LineString');
      const [start, end] = feature.geometry.coordinates as [[number, number], [number, number]];
      assert.deepEqual(start, prev.geometry.coordinates[0]);
      assert.equal(start[0], end[0]);
      const dy = (mercator(end[1]) - mercator(start[1])) * 256 * 2**review.zoom * review.pixel_ratio / (2*Math.PI);
      assert.ok(Math.abs(dy - (mark.white_px[1] - mark.red_px[1])) < .001, id);
      const p = feature.properties;
      assert.equal(p.delta_m, coastalLocalVector(start, end)[1]);
      assert.equal(p.scenario_delta_m, p.delta_m);
      assert.equal(p.shoreline_mark_capture, mark.shot);
      assert.equal(p.photo_date, mark.date);
      assert.equal(p.baseline_date, mark.baseline_date);
      assert.deepEqual(p.image_anchor_coordinate, end);
      assert.deepEqual(p.image_alignment_donors, []);
      assert.equal(p.estimated, !mark.baseline_date);
      assert.equal(p.spacing_eligible, prev.properties.spacing_eligible);
      if (mark.baseline_date) {
        paired++;
        assert.equal(p.photo_interpretation, true);
        assert.equal(p.baseline_year, 2010);
        assert.ok(typeof p.registration_proxy_m === 'number');
        assert.deepEqual(p.photo_source_releases, [11019,26334]);
      } else {
        estimated++;
        assert.equal(p.photo_interpretation, false);
        assert.equal(p.baseline_year, 2011);
        assert.equal(p.trajectory_reference_kind, 'model');
        assert.equal(p.direction_unresolved, true);
        assert.deepEqual(p.photo_source_releases, [26334]);
      }
    }
    assert.equal(paired, 51);
    assert.equal(estimated, 84);
  }
});

test('Conserva el sentido aparente, las coincidencias y la fecha local al cruzar el mosaico', () => {
  const features = revised.read(2026,26334,18).layer.features;
  const at = (id: number) => features.find(f => f.id === 'SC-9-0-' + id)!.properties;
  assert.equal(at(223).photo_date, '2026-01-23');
  assert.equal(at(224).photo_date, '2026-01-13');
  assert.equal(coastalApparentDirection(at(222)), 'toward-land');
  assert.equal(coastalApparentDirection(at(223)), 'toward-water');
  assert.equal(coastalApparentDirection(at(181)), 'toward-land');
  assert.equal(coastalApparentDirection(at(240)), 'unchanged');
  assert.equal(at(251).shoreline_mark_capture, 27);
});

test('En las capturas 27 a 37 prevalece la última marca de cada perfil y se conservan las lecturas previas', () => {
  const batch = review.profiles.filter(row => row.shot >= 27 && row.shot <= 37);
  assert.equal(batch.length, 31);
  assert.ok(batch.every(r => r.date === '2026-01-13'));
  assert.equal(batch.filter(r => r.baseline_date === '2010-11-14').length, 6);
  assert.equal(batch.filter(r => r.baseline_date === null).length, 25);
  const key = (id: number) => 'SC-9-0-' + id;
  const overlaps = [[249,26,27,20], [250,26,27,3], [251,26,27,26], [267,31,33,13],
    [268,32,33,29], [272,34,35,-40], [274,34,35,-1]];
  assert.equal(review.superseded.filter(row => row.shot <= 37 && marks.get(row.id)!.shot <= 37).length, overlaps.length);
  for (const [id, earlier, later, dy] of overlaps) {
    const old = review.superseded.find(r => r.id === key(id))!;
    const current = marks.get(key(id))!;
    assert.equal(old.shot, earlier);
    assert.equal(current.shot, later);
    assert.equal(current.longitude, old.longitude);
    assert.equal(current.latitude_base, old.latitude_base);
    assert.equal(current.white_px[1] - current.red_px[1], dy);
  }
  for (const id of [269,271,276,279,281,284,285]) assert.ok(!marks.has(key(id)));
  assert.equal(marks.get(key(248))?.shot, 27);
  assert.equal(marks.get(key(283))?.shot, 37);
});

test('Las marcas no pasan a otras fechas, ediciones, fuentes ni a una base desplazada', () => {
  for (const [year,release] of [[2010,11019],[2011,11019],[2021,11019],[2025,11019],[2026,11019],[2026,null]] as const) {
    assert.deepEqual(revised.read(year,release,18), original.read(year,release,18));
  }
  const target = model.targets.find((t: {id: string}) => t.id === 'SC-9-0-138');
  const mark = marks.get(target.id)!;
  const capture = review.captures.find(c => c.date === mark.date)!;
  const input: Parameters<typeof tiziminMarkedTip>[0] = {target,year:2026,release:26334,capture,
    start:[mark.longitude,mark.latitude_base],reference:{year:2011,kind:'model',date:null,captures:[],error:null},common:{}};
  assert.ok(tiziminMarkedTip(input));
  assert.equal(tiziminMarkedTip({...input,capture:{...capture,source:'LG03'}}), undefined);
  assert.equal(tiziminMarkedTip({...input,target:{...target,m:'Río Lagartos'}}), undefined);
  assert.equal(tiziminMarkedTip({...input,start:[mark.longitude,mark.latitude_base+.00001]}), undefined);
});

test('Las capturas de oriente solo modifican la punta en su año y edición, con la escala de cada recorte', () => {
  assert.equal(east.profiles.length, 204);
  assert.equal(eastern.size, 204);
  assert.equal(east.profiles.filter(m => marks.has(m.id)).length, 0);
  assert.equal(east.profiles.filter(m => m.date !== m.catalog_date).length, 14);
  for (const [year, count] of [[2021,40],[2025,107],[2026,57]]) {
    for (const zoom of [16,17,18,19,20]) {
      const prior = original.read(year,26334,zoom).layer.features;
      const {layer,summary} = revised.read(year,26334,zoom);
      assert.equal(layer.features.length,364);
      assert.equal(summary.photoComparisons + summary.modelLocators,364);
      let changed = 0;
      for (const [index, feature] of layer.features.entries()) {
        const id = String(feature.id), prev = prior[index], mark = eastern.get(id);
        assert.equal(prev.id,id);
        if (year === review.year && marks.has(id)) continue;
        if (!mark || Number(mark.date.slice(0,4)) !== year) {
          assert.deepEqual(feature,prev,id);
          continue;
        }
        changed++;
        assert.ok(prev.geometry.type === 'LineString' && feature.geometry.type === 'LineString');
        const [a,b] = feature.geometry.coordinates as [[number,number],[number,number]];
        assert.deepEqual(a,prev.geometry.coordinates[0]);
        // Serialized latitude and the reconstructed value may differ by up to two ULPs.
        assert.equal(a[0],mark.longitude);
        assert.ok(Math.abs(a[1]-mark.latitude_base)<=2*Number.EPSILON*Math.abs(a[1]),id);
        assert.deepEqual(b,[a[0],mark.latitude_recent]);
        const dy = (mercator(b[1])-mercator(a[1]))*256*2**mark.zoom*east.pixel_ratio/(2*Math.PI);
        assert.ok(Math.abs(dy-(mark.white_px[1]-mark.red_px[1])) < .001,id);
        const p = feature.properties;
        assert.equal(p.delta_m,coastalLocalVector(a,b)[1]);
        assert.equal(p.scenario_delta_m,p.delta_m);
        assert.equal(p.shoreline_mark_capture,mark.shot,id);
        assert.equal(p.baseline_year,2011);
        assert.equal(p.baseline_date,null);
        assert.equal(p.trajectory_reference_kind,'model');
        assert.equal(p.estimated,true);
        assert.equal(p.photo_interpretation,false);
        assert.equal(p.direction_unresolved,true);
        assert.equal(p.spacing_eligible,prev.properties.spacing_eligible);
        assert.equal(p.photo_date,mark.date);
        assert.equal(p.image_alignment_date,mark.date);
        assert.equal(prev.properties.image_alignment_date,mark.catalog_date);
        assert.deepEqual(p.image_alignment_donors,[]);
        assert.deepEqual(p.photo_metadata_points,[{release:26334,date:mark.date,tile_zoom:mark.tile_zoom,coordinate:b}]);
        assert.deepEqual(p.photo_source_releases,[26334]);
        assert.equal(p.method_url,'/data/shorelines/photo-alignment/tizimin-marcas-oriente.json');
        const expected = dy===0?'unchanged':dy>0?'toward-water':'toward-land';
        assert.equal(coastalApparentDirection(p),expected);
      }
      assert.equal(changed,count);
    }
  }
});

test('En los empalmes de oriente prevalece la última marca y se separan los años del mosaico', () => {
  const records = [...east.profiles,...east.superseded];
  assert.equal(new Set(records.map(r=>r.shot)).size,46);
  assert.equal(east.superseded.length,56);
  for (const old of east.superseded) {
    const active = eastern.get(old.id)!;
    assert.ok(old.shot < active.shot);
    assert.equal(old.longitude,active.longitude);
    assert.equal(old.latitude_base,active.latitude_base);
  }
  for (const id of ['SC-9-0-294','SC-9-0-302','SC-11-0-99','SC-611-0-3','SC-611-0-4']) {
    assert.ok(!eastern.has(id));
  }
  const at = (n:number) => eastern.get('SC-11-0-'+n)!;
  assert.equal(at(13).latitude_recent,at(13).latitude_base);
  assert.equal(at(47).shot,81);
  assert.deepEqual(at(47).red_px,[1048,681]);
  assert.equal(at(51).date,'2021-04-15');
  assert.equal(at(52).date,'2025-06-25');
  assert.equal(at(53).shot,80);
  assert.equal(at(60).shot,79);
  assert.equal(at(62).catalog_date,'2025-09-09');
  assert.equal(at(62).date,'2025-06-25');
  const mark = at(62), target = model.targets.find((t:{id:string})=>t.id===mark.id);
  const capture = east.captures.find(c=>c.date===mark.catalog_date)!;
  const input: Parameters<typeof tiziminMarkedTip>[0] = {target,year:2025,release:26334,capture,
    start:[mark.longitude,mark.latitude_base],reference:{year:2011,kind:'model',date:null,captures:[],error:null},common:{}};
  assert.ok(tiziminMarkedTip(input));
  assert.equal(tiziminMarkedTip({...input,year:2021}),undefined);
  assert.equal(tiziminMarkedTip({...input,capture:{...capture,date:mark.date}}),undefined);
  assert.equal(tiziminMarkedTip({...input,capture:{...capture,source:'WV02'}}),undefined);
  assert.equal(tiziminMarkedTip({...input,start:[mark.longitude+.00001,mark.latitude_base]}),undefined);
});

test('La captura 83 conserva las bases del tramo 21–36, incorpora 27 y 32 y deja una coincidencia en 22', () => {
  const rows = east.profiles.filter(r => r.shot === 83);
  assert.equal(rows.length, 16);
  const offsets = [3,0,-2,-2,-7,-7,-12,-14,-13,-3,-2,-5,-4,-8,-5,-6];
  for (const [i, r] of rows.entries()) {
    const n = 21 + i;
    assert.equal(r.id, 'SC-11-0-' + n);
    assert.equal(r.zoom, 16);
    assert.equal(r.date, '2021-04-15');
    assert.equal(r.white_px[1] - r.red_px[1], offsets[i]);
    const previous = east.superseded.filter(old => old.id === r.id);
    assert.equal(previous.length > 0, n !== 27 && n !== 32);
    if (n === 22) assert.equal(r.latitude_recent, r.latitude_base);
  }
  assert.equal(eastern.get('SC-11-0-20')?.shot, 56);
  assert.equal(eastern.get('SC-11-0-37')?.shot, 82);
});

test('Las capturas 84 a 100 actualizan 48 lecturas y añaden ocho sin mover bases ni perfiles sin marca', () => {
  const batch = review.profiles.filter(row => row.shot >= 84 && row.shot <= 100);
  const expected = new Map<number, number[]>([
    [84, [2, 41, 46, 50]], [85, [19, -13, 48, 38]], [86, [74, 48]], [87, []],
    [88, [33, 24, -24]], [89, [24, -9, 19, -21]], [90, [-7, 12, 3, 36]],
    [91, [-18, 30, 34, -24]], [92, [-6, -1, 10, 4]], [93, [-2, -3, 6, 4]],
    [94, [21, 9, 26]], [95, [16, 29, 19, 7]], [96, [61, 48, 19]],
    [97, [-4, 79, 37, 14]], [98, [-9, -1, -27, 89]], [99, [56, 31, 20, -10]], [100, [58]],
  ]);
  assert.equal(batch.length, 56);
  assert.equal(batch.filter(row => row.baseline_date).length, 23);
  assert.ok(batch.every(row => row.date === '2026-01-23'));
  for (const [shot, offsets] of expected) {
    const rows = batch.filter(row => row.shot === shot).sort((a,b) => a.longitude - b.longitude);
    assert.deepEqual(rows.map(r => r.white_px[1] - r.red_px[1]), offsets, 'captura ' + shot);
  }
  const firstReadings = new Set([152,156,157,161,186,190,199,200].map(n => 'SC-9-0-' + n));
  let confirmed = 0;
  for (const row of batch) {
    const prior = review.superseded.filter(old => old.id === row.id);
    assert.equal(prior.length, firstReadings.has(row.id) ? 0 : 1, row.id);
    for (const old of prior) {
      assert.ok(old.shot < row.shot);
      assert.equal(row.longitude, old.longitude);
      assert.equal(row.latitude_base, old.latitude_base);
      assert.equal(row.baseline_date, old.baseline_date);
      if (old.latitude_recent === row.latitude_recent) confirmed++;
    }
  }
  assert.equal(confirmed, 6);
  assert.equal(marks.get('SC-C9-0-1')?.shot, 89);
  assert.equal(marks.get('SC-9-0-144')?.shot, 100);
  assert.equal(marks.get('SC-9-0-205')?.shot, 88);
  for (const n of [142,143,145,166,177,184,201,204,206,207,208,211,212]) {
    const id = 'SC-9-0-' + n;
    assert.ok(!batch.some(row => row.id === id), id);
  }
});
