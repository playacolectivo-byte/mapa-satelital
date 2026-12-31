import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {coastalGridSpacingLinks} from '../lib/coastal-spacing.ts';
import {coastalLocalDistance} from '../lib/coastal-100m-grid.ts';
import {createCoastalImageAlignment} from '../lib/coastal-image-alignment.ts';
import {tiziminReviewFrame,tiziminReviewStart,tiziminSourceLevel,tiziminStations} from '../lib/tizimin-reference.ts';
import {indexTiziminPhotos} from '../lib/tizimin-photos.ts';

const read = (path:string) => JSON.parse(readFileSync(new URL('../public/data/'+path+'.json',import.meta.url),'utf8'));
const model = read('municipalities/tizimin/scenario');
const photos = read('municipalities/tizimin/photos');
const cache = createCoastalImageAlignment(model,photos,read('shorelines/photo-alignment/revised-source-review'));
const at = indexTiziminPhotos(model,photos,read('history/esri-local-captures').items)!;
const base = tiziminReviewFrame(cache.read(2011,11019,17))!;

test('Tizimín conserva sus perfiles y espacia las estaciones en dos playas separadas por la bocana',()=>{
  assert.equal(tiziminStations.size,364);
  assert.deepEqual(new Set(base.layer.features.map(f=>f.id)),new Set(cache.read(2011,11019,17).layer.features.map(f=>f.id)));
  const links=coastalGridSpacingLinks(base.layer);
  assert.equal(links.length,362);
  for(const link of links){
    assert.ok(Math.abs(link.distance_m-100)<.001,link.from.id);
    assert.equal(tiziminStations.get(link.from.id)?.segment,tiziminStations.get(link.to.id)?.segment);
  }
  const coords=base.layer.features.map(f=>f.properties.baseline_coordinate as [number,number]);
  for(let i=1;i<coords.length;i++)assert.ok(coastalLocalDistance(coords[i-1],coords[i])>=99.999);
  assert.equal(base.summary.photoPositions,74);
  assert.equal(base.summary.spatialPositions,290);
  assert.equal([...tiziminStations.values()].filter(r=>r.cloud).length,14);
  for(const row of tiziminStations.values()){
    assert.deepEqual(row.axis.comparison_origin,row.fixed);
    if(row.source==='WV01')assert.equal(row.date,'2011-05-07');
    else {assert.ok(row.date.startsWith('2010-'));assert.ok(row.checks.length);}
  }
});

test('Los enlaces de revisión usan la referencia corregida y la foto local',()=>{
  const link=tiziminReviewStart('?review=1&profile=SC-11-0-119&year=2011&zoom=18');
  assert.deepEqual(link.center,tiziminStations.get(link.profile)?.fixed);
  assert.equal(at(link.center)?.[0].date,'2011-05-07');
  assert.equal(link.year,2011);
  assert.equal(link.zoom,18);
  assert.equal(tiziminReviewStart('?perfil=SC-9-0-150').profile,'SC-9-0-150');
  assert.equal(tiziminReviewFrame(cache.read(2011,26334,17)),null);
  assert.equal(tiziminReviewFrame(cache.read(2025,11019,17)),null);
});

test('La malla permanece fija entre años y niveles de zoom, sin cruzar huecos con guías',()=>{
  for(const year of [2010,2011,2021,2025,2026])for(const zoom of [15,17,18,19]){
    const layer=tiziminReviewFrame(cache.read(year,year<=2011?11019:26334,zoom))!.layer;
    assert.equal(layer.features.length,364);
    for(const f of layer.features){
      const row=tiziminStations.get(String(f.id))!;
      assert.ok(f.geometry.type==='LineString');
      const [a,b]=f.geometry.coordinates;
      assert.deepEqual(a,row.fixed);
      assert.equal(a[0],b[0]);
      if(f.properties.guide_date){
        assert.ok(String(f.properties.guide_date).startsWith(year+'-'));
        assert.equal(f.properties.estimated,true);
        for(const id of row.guide!.controls)assert.equal(tiziminStations.get(id)?.segment,row.segment);
      }else{
        assert.deepEqual(a,b);
        assert.equal(f.properties.delta_m,null);
      }
    }
  }
});

test('La fecha de los perfiles sigue al nivel nativo, fuera de la costa se consulta el fondo regional',()=>{
  for(const {fixed:[lng,lat]} of tiziminStations.values()){
    for(const zoom of [10,12,14,15,16,17])assert.equal(tiziminSourceLevel({lat,lng},zoom),17);
    assert.equal(tiziminSourceLevel({lat,lng},9),9);
    assert.equal(tiziminSourceLevel({lat:lat+.02,lng},14),14);
  }
});
