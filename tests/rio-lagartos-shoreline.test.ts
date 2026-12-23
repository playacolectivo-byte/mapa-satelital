import coast from '../public/data/shorelines/photo-alignment/rio-lagartos-tramos.json' with {type:'json'};
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {createCoastalImageAlignment} from '../lib/coastal-image-alignment.ts';
import {coastalApparentDirection} from '../lib/coastal-direction.ts';
import {coastalSpacingLinks} from '../lib/coastal-spacing.ts';
import {photoCoastDistance} from '../lib/photo-coast.ts';
import {rioLagartosMark} from '../lib/rio-lagartos-shoreline.ts';

const read = (path:string) => JSON.parse(readFileSync(new URL('../public/data/'+path+'.json',import.meta.url),'utf8'));
const model = read('municipalities/rio-lagartos/scenario');
const photos = read('municipalities/rio-lagartos/photos');
const sources = read('shorelines/photo-alignment/revised-source-review');
const original = createCoastalImageAlignment(model,photos,sources);
const reviewed = createCoastalImageAlignment(model,photos,sources,rioLagartosMark);
const ids = [52,53,54,55,56].map(n=>'SC-264-0-'+n);
const px = [[242.7,1025.7],[588.8,954.8],[924.5,742.6],[1268.2,676.9],[1619.7,569.3]];
const rad = Math.PI/180;
const mercator = (lat:number)=>Math.asinh(Math.tan(lat*rad))/rad;
type Point = [number,number];

test('Cada barra de Río Lagartos va de su base visible de 2010 a la marca de 2025',()=>{
  const base = reviewed.read(2010,11019,17).layer.features;
  const recent = reviewed.read(2025,26334,18).layer.features;
  const stations = ids.map((id,i)=>{
    const before=base.find(f=>f.id===id)!, after=recent.find(f=>f.id===id)!;
    assert.equal(after.geometry.type,'LineString');
    const [a,b]=after.geometry.coordinates as Point[];
    assert.deepEqual(before.geometry,{type:'LineString',coordinates:[a,a]});
    assert.equal(before.properties.reference_only,true);
    assert.equal(before.properties.photo_date,'2010-11-14');
    assert.equal(coastalApparentDirection(before.properties),'unchanged');
    const p=after.properties;
    assert.equal(p.baseline_year,2010);
    assert.equal(p.baseline_date,before.properties.photo_date);
    assert.equal(p.date_after,'2025-07-05');
    assert.equal(p.trajectory_estimate,undefined);
    assert.equal(p.spacing_eligible,true);
    assert.equal(a[0],b[0]);
    assert.equal(coastalApparentDirection(p),'toward-land');
    assert.ok(Math.abs(Number(p.delta_m)+photoCoastDistance(a,b))<0.001);
    assert.equal(p.scenario_delta_m,p.delta_m);
    assert.deepEqual(p.photo_metadata_points,[
      {date:'2010-11-14',release:11019,tile_zoom:17,coordinate:a},
      {date:'2025-07-05',release:26334,tile_zoom:18,coordinate:b},
    ]);
    const x=919.91528+(b[0]+88.186862)*2**27/360;
    const y=720.63415+(mercator(21.604213)-mercator(b[1]))*2**27/360;
    assert.ok(Math.hypot(x-px[i][0],y-px[i][1])<1,id);
    return {id,coordinate:a};
  });
  const links=coastalSpacingLinks(stations,150);
  assert.equal(links.length,4);
  assert.ok(links.every(s=>s.distance_m>95 && s.distance_m<105));
});

const reference = reviewed.read(2010,11019,17);
const mosaic = reviewed.read(2025,26334,18);
const recentFeatures = mosaic.layer.features;
const byId = new Map(recentFeatures.map(f=>[f.id,f]));

test('Cada playa de Río Lagartos mantiene su identificador, sus dos fotos y el signo de su desplazamiento',()=>{
  const beaches = model.targets.filter((t:{type:string})=>t.type.startsWith('Playa'));
  assert.deepEqual(recentFeatures.map(f=>f.id),beaches.map((t:{id:string})=>t.id));
  assert.equal(new Set([...ids,...coast.profiles.map(row=>row.id)]).size,348);
  assert.equal(coast.profiles.length,343);
  assert.equal(byId.size,348);
  assert.deepEqual(mosaic.summary,{audited:377,beachProfiles:348,structures:9,otherCoasts:20,
    photoPositions:325,spatialPositions:0,pendingPositions:23,photoComparisons:325,modelLocators:0});
  assert.equal(reference.summary.photoPositions,326);
  assert.equal(reference.summary.pendingPositions,22);
  assert.equal(reference.summary.photoComparisons,0);
  const bases = new Map(reference.layer.features.map(f=>[f.id,f]));
  for (const row of coast.profiles) {
    const {id,longitude,latitude_base,latitude_latest}=row;
    const before=bases.get(id)!, after=byId.get(id)!, p=after.properties;
    const base=coast.captures[row.base],latest=coast.captures[row.latest];
    const start:Point|null=latitude_base===null ? null : [longitude,latitude_base];
    const end:Point|null=latitude_latest===null ? null : [longitude,latitude_latest];
    assert.equal(before.properties.photo_date,base.date,id);
    assert.equal(before.properties.reference_only,!!start,id);
    assert.deepEqual(p.baseline_coordinate,start,id);
    assert.equal(p.photo_date,latest.date,id);
    assert.equal(p.date_after,latest.date,id);
    assert.equal(p.year,Number(latest.date.slice(0,4)),id);
    assert.deepEqual(p.photo_sources,[base,latest],id);
    assert.equal(p.trajectory_estimate,undefined,id);
    assert.equal(p.field_validated,false,id);
    if (start) assert.deepEqual(before.geometry,{type:'LineString',coordinates:[start,start]},id);
    else {
      assert.equal(before.geometry.type,'Point');
      assert.equal(before.properties.delta_m,null);
      assert.equal(coastalApparentDirection(before.properties),null);
    }
    if (!start || !end) {
      assert.ok(row.reason);
      assert.equal(p.marked_pending_reason,row.reason);
      assert.equal(p.photo_review_pending,true);
      assert.deepEqual(after.geometry,{type:'Point',coordinates:end??start});
      assert.equal(p.delta_m,null);
      assert.equal(p.scenario_delta_m,null);
      assert.equal(p.spacing_eligible,false);
      assert.equal(coastalApparentDirection(p),null);
      continue;
    }
    assert.equal(row.reason,null,id);
    assert.deepEqual(after.geometry,{type:'LineString',coordinates:[start,end]},id);
    assert.deepEqual(p.photo_metadata_points,[
      {date:base.date,release:11019,tile_zoom:17,coordinate:start},
      {date:latest.date,release:26334,tile_zoom:18,coordinate:end},
    ]);
    const delta=Math.sign(end[1]-start[1])*photoCoastDistance(start,end);
    assert.ok(Math.abs(Number(p.delta_m)-delta)<0.001,id);
    assert.equal(p.scenario_delta_m,p.delta_m);
    assert.equal(coastalApparentDirection(p),delta<0?'toward-land':delta>0?'toward-water':'unchanged');
    assert.equal(p.direction_unresolved,Math.abs(delta)<=Math.hypot(base.accuracy_m,3,latest.accuracy_m,3));
  }
});

test('La lectura por perfil conserva la orilla de cada tramo y distingue un extremo sin pareja',()=>{
  const cases = [
    ['SC-264-0-57','2025-07-05',-17],
    ['SC-7-0-99','2024-02-24',13.23],
    ['SC-7-0-164','2023-12-31',2],
    ['SC-C9-0-0','2026-01-06',26.56],
  ] as const;
  for (const [id,date,metres] of cases) {
    const p=byId.get(id)!.properties;
    assert.equal(p.photo_date,date,id);
    assert.ok(Math.abs(Number(p.delta_m)-metres)<0.01,id);
  }
  const pending=byId.get('SC-7-0-101')!;
  assert.deepEqual(pending.geometry,{type:'Point',coordinates:[-88.08276688,21.61529735]});
  assert.equal(pending.properties.baseline_coordinate,null);
  assert.equal(pending.properties.delta_m,null);
});

test('Las coincidencias conservan cero y las separaciones no cruzan puntos pendientes',()=>{
  assert.deepEqual(recentFeatures.filter(f=>f.properties.delta_m===0).map(f=>f.id),
    ['SC-7-0-7','SC-9-0-56']);
  const stations=recentFeatures.flatMap(f=>f.properties.spacing_eligible===true && f.geometry.type==='LineString'
    ? [{id:String(f.id),coordinate:f.geometry.coordinates[0] as Point}] : []);
  assert.equal(stations.length,325);
  const links=coastalSpacingLinks(stations,150);
  assert.equal(links.length,313);
  for (const link of links) {
    assert.ok(link.distance_m>0 && link.distance_m<=150);
    assert.ok(!byId.get(link.from.id)!.properties.photo_review_pending);
    assert.ok(!byId.get(link.to.id)!.properties.photo_review_pending);
  }
});

test('Se respeta la toma real de cada extremo al cruzar una unión del mosaico',()=>{
  for (const year of [2023,2024,2025,2026]) {
    const frame=reviewed.read(year,26334,19);
    assert.deepEqual(frame.layer.features,recentFeatures);
  }
  assert.deepEqual(coast.profiles.filter(r=>r.axis_latest!==r.latest).map(r=>r.id),['SC-9-0-74','SC-9-0-75']);
  for (const id of ['SC-9-0-74','SC-9-0-75']) {
    const row=coast.profiles.find(r=>r.id===id)!;
    assert.equal(coast.captures[row.axis_latest].date,'2026-01-22');
    const p=byId.get(id)!.properties;
    assert.equal(p.photo_date,'2026-01-06');
    assert.equal(p.image_alignment_date,'2026-01-06');
    assert.equal(p.photo_interpretation,true);
    const target=model.targets.find((t:{id:string})=>t.id===id);
    const incompatible=rioLagartosMark(target,2026,26334,{...coast.captures[row.axis_latest],source:'sin verificar'})!;
    assert.equal(incompatible.properties.photo_review_pending,true);
    assert.equal(incompatible.properties.delta_m,null);
  }
});

test('No se sustituyen fotos de otras ediciones, otros municipios ni las cinco marcas originales',()=>{
  for(const [year,release] of [[2010,27946],[2024,22252],[2025,11019],[2010,26334],[2022,26334]]) {
    const expected=original.read(year,release,18).layer.features;
    const found=reviewed.read(year,release,18).layer.features;
    assert.deepEqual(found,expected);
  }
  const t=model.targets.find((t:{id:string})=>t.id===ids[0]);
  const photo=photos.captures.find((c:{date:string})=>c.date==='2025-07-05');
  assert.ok(rioLagartosMark(t,2025,26334,photo));
  assert.equal(rioLagartosMark(t,2025,26334,{...photo,date:'2025-07-30'}),undefined);
  assert.equal(rioLagartosMark({...t,m:'Ixil'},2025,26334,photo),undefined);
});

test('Las nueve capturas anteriores conservan 34 marcas vigentes en 33 perfiles',()=>{
  // Cada origen se registró con los puntos de control previos al ajuste. Capturas a doble resolución.
  const shots:{origin:Point;pixel:Point;zoom:number;marks:[string,number,number][]}[]=[
    {"origin":[-88.17949272,21.60646867],"pixel":[147.2541,1175.9955],"zoom":19,"marks":[["SC-264-0-63",789.24,873.25],["SC-264-0-64",1464.35,596.17]]},
    {"origin":[-88.17685106,21.60786325],"pixel":[232.3753,873.5235],"zoom":18,"marks":[["SC-264-0-65",291.15,956.06],["SC-264-0-66",516.36,783.92],["SC-264-0-67",798.1,513.17]]},
    {"origin":[-88.17687255,21.61311149],"pixel":[186.6732,848.513],"zoom":18,"marks":[["SC-7-0-1",544.79,730.25],["SC-7-0-2",902.11,680.57],["SC-7-0-3",1251.87,612.66],["SC-7-0-4",1598.36,495.23]]},
    {"origin":[-88.1721647,21.61422096],"pixel":[135.0119,1069.6637],"zoom":18,"marks":[["SC-7-0-6",479.38,970.7],["SC-7-0-7",819.75,825.73],["SC-7-0-8",1149.65,681.05]]},
    {"origin":[-88.16856649,21.61547066],"pixel":[253.05,958.687],"zoom":18,"marks":[["SC-7-0-9",253.42,936.54],["SC-7-0-10",587.44,801.74],["SC-7-0-11",915.49,665.95],["SC-7-0-12",1234.65,511.4]]},
    {"origin":[-88.16430724,21.61730285],"pixel":[157.0352,1477.9215],"zoom":18,"marks":[["SC-7-0-15",468.99,1175.06],["SC-7-0-17",1111.03,859.92],["SC-7-0-18",1439.86,715.01]]},
    {"origin":[-88.16087397,21.61886272],"pixel":[174.6585,1008.3892],"zoom":18,"marks":[["SC-7-0-18",175.77,871.91],["SC-7-0-19",508.79,748.39],["SC-7-0-20",851.65,641.15],["SC-7-0-21",1191.27,535.97],["SC-7-0-22",1532.07,422.28]]},
    {"origin":[-88.15629839,21.62048513],"pixel":[198.6673,422.232],"zoom":18,"marks":[["SC-7-0-23",197.53,368.88]]},
    {"origin":[-88.0627291,21.61243235],"pixel":[60.6846,927.79731],"zoom":17,"marks":[["SC-7-0-122",60.4,906.9],["SC-7-0-123",238.6,923],["SC-7-0-124",418.25,939.58],["SC-7-0-125",599.08,947.1],["SC-7-0-126",777.05,960.02],["SC-7-0-127",954.56,978.47],["SC-7-0-128",1134.27,995.34],["SC-7-0-129",1313.23,1013.82],["SC-7-0-130",1493.83,1035.86]]},
  ];
  const seen=new Set<string>();
  let count=0;
  for(const {origin,pixel,zoom,marks} of shots){
    const scale=2**(zoom+9)/360;
    for(const [id,sx,sy] of marks){
      const f=byId.get(id)!;
      assert.ok(f.geometry.type==='Point' || f.geometry.type==='LineString',id);
      const end=(f.geometry.type==='LineString' ? f.geometry.coordinates[1] : f.geometry.coordinates) as Point;
      const x=pixel[0]+(end[0]-origin[0])*scale;
      const y=pixel[1]+(mercator(origin[1])-mercator(end[1]))*scale;
      if (zoom===17) {
        // Se conserva el eje de medición y se lee la altura de la marca sobre él.
        assert.ok(Math.abs(x-sx)<1.5 && Math.abs(y-sy)<0.01,id);
      } else {
        assert.ok(Math.hypot(x-sx,y-sy)<1.2,id);
      }
      if(seen.has(id))assert.equal(id,'SC-7-0-18');
      seen.add(id);
      count++;
    }
  }
  assert.equal(count,34);
  assert.equal(seen.size,33);
  assert.deepEqual([...seen],coast.marked_review.profiles.slice(0,38).filter(id=>id!=='SC-7-0-0'&&!/^SC-7-0-15[0-3]$/.test(id)));
  assert.deepEqual([...seen].filter(id=>byId.get(id)!.properties.delta_m===null),['SC-7-0-20','SC-7-0-21']);
  assert.deepEqual([...seen].filter(id=>byId.get(id)!.properties.delta_m===0),['SC-7-0-7']);
  assert.equal(byId.get('SC-7-0-23')!.properties.photo_date,'2025-12-13');
  assert.equal(byId.get('SC-7-0-18')!.properties.photo_date,'2024-02-24');
  assert.equal(coastalApparentDirection(byId.get('SC-264-0-64')!.properties),'toward-water');
  assert.equal(byId.get('SC-264-0-64')!.properties.direction_unresolved,true);
});

test('Las marcas del 30 de julio conservan la base de 2010 y el margen de la comparación',()=>{
  const changes = [
    ['SC-7-0-150',21.61012901,-9.90],
    ['SC-7-0-151',21.61007934,-4.25],
    ['SC-7-0-152',21.61004785,-6.15],
    ['SC-7-0-153',21.60997054,-7.71],
  ] as const;
  for (const [id,latitude,metres] of changes) {
    const f=byId.get(id)!;
    assert.equal(f.geometry.type,'LineString');
    const [a,b]=f.geometry.coordinates as Point[];
    assert.equal(a[0],b[0]);
    assert.equal(a[1],latitude);
    assert.equal(f.properties.baseline_date,'2010-11-14');
    assert.equal(f.properties.photo_date,'2025-07-30');
    assert.ok(Math.abs(Number(f.properties.delta_m)-metres)<0.01,id);
    assert.equal(f.properties.direction_unresolved,true);
  }
  assert.deepEqual(byId.get('SC-7-0-149')!.geometry,{type:'LineString',coordinates:[
    [-88.03680648,21.61018978],[-88.03680648,21.61006857],
  ]});
});

test('SC-7-0-122 a 130 conservan su base y la fecha de la playa aunque el centro esté en 2025',()=>{
  const cases = [
    ['SC-7-0-122',-88.0627291,21.61243235,11.54,true],
    ['SC-7-0-123',-88.06176692,21.61238996,7.34,true],
    ['SC-7-0-124',-88.06080588,21.61225266,13.39,false],
    ['SC-7-0-125',-88.05984435,21.61216502,18.94,false],
    ['SC-7-0-126',-88.05888814,21.61207216,22.09,false],
    ['SC-7-0-127',-88.0579284,21.61199359,20.60,false],
    ['SC-7-0-128',-88.0569695,21.61193866,17.37,false],
    ['SC-7-0-129',-88.05601124,21.61180244,22.24,false],
    ['SC-7-0-130',-88.05504816,21.61171569,19.68,false],
  ] as const;
  for(const [id,longitude,latitude,metres,uncertain] of cases){
    const f=byId.get(id)!;
    assert.equal(f.geometry.type,'LineString');
    const [start,end]=f.geometry.coordinates as Point[];
    assert.deepEqual(start,[longitude,latitude]);
    assert.equal(end[0],longitude);
    assert.equal(f.properties.baseline_date,'2010-11-14');
    assert.equal(f.properties.photo_date,'2024-02-24');
    assert.ok(Math.abs(Number(f.properties.delta_m)-metres)<0.01,id);
    assert.equal(f.properties.direction_unresolved,uncertain);
  }
});

test('La revisión de Río Lagartos distingue las lecturas individuales, las marcas y los puntos sin pareja',()=>{
  const c=coast.coast_review;
  assert.equal(c.protected,ids.length+coast.marked_review.profiles.length);
  assert.equal(c.protected+c.checked,recentFeatures.length);
  assert.equal(c.checked,c.adjusted+c.unchanged);
  assert.equal(c.base_adjustments,0);
  assert.equal(c.protected,209);
  assert.equal(c.recent_adjustments,102);
  assert.equal(c.adjusted,c.recent_adjustments);
  assert.equal(c.bars,recentFeatures.filter(f=>Number(f.properties.delta_m)!==0).length);
  assert.equal(c.coincident,recentFeatures.filter(f=>f.properties.delta_m===0).length);
  assert.equal(c.pending,recentFeatures.filter(f=>f.properties.delta_m===null).length);
  assert.equal(c.comparisons,c.bars+c.coincident);
  assert.equal(c.comparisons+c.pending,348);
  assert.equal(coast.field_validated,false);
  const cases = [
    ['SC-7-0-131',21.61177389,13.72,false],
    ['SC-7-0-132',21.61169035,12.79,false],
    ['SC-7-0-135',21.61138439,16.44,false],
    ['SC-9-0-42',21.60533786,-1,true],
    ['SC-9-0-57',21.60057453,-10.45,true],
    ['SC-9-0-104',21.58486538,20,false],
  ] as const;
  for(const [id,lat,metres,uncertain] of cases){
    const f=byId.get(id)!;
    assert.equal(f.geometry.type,'LineString',id);
    assert.equal((f.geometry.coordinates as Point[])[1][1],lat,id);
    assert.ok(Math.abs(Number(f.properties.delta_m)-metres)<0.01,id);
    assert.equal(f.properties.direction_unresolved,uncertain,id);
  }
});

test('Las capturas previas conservan 39 marcas en 37 ejes y mantienen la barra sin punto rojo',()=>{
  const shots:{origin:Point;pixel:Point;date:string;marks:[string,number,number][]}[]=[
    {"origin":[-88.03969139,21.61039605],"pixel":[139.03536,707.34084],"date":"2025-07-30","marks":[["SC-7-0-147",495.5,767.2]]},
    {"origin":[-88.03584732,21.61012901],"pixel":[202.51546,984.49669],"date":"2025-07-30","marks":[["SC-7-0-152",924.5,1039.3]]},
    {"origin":[-88.03199384,21.60988964],"pixel":[198.5599,1004.88668],"date":"2025-07-30","marks":[["SC-7-0-155",554.9,1045.3],["SC-7-0-156",917.1,1070.1],["SC-7-0-157",1277.6,1092.1]]},
    {"origin":[-88.02813795,21.60972053],"pixel":[216.44018,874.56524],"date":"2025-07-30","marks":[["SC-7-0-158",214.6,901.7],["SC-7-0-159",573.1,914.4],["SC-7-0-160",932.9,929.8],["SC-7-0-161",1290.7,950]]},
    {"origin":[-88.02524947,21.60966732],"pixel":[269.02129,419.87978],"date":"2025-07-30","marks":[["SC-7-0-161",267.4,471.6],["SC-7-0-162",625.5,488.9],["SC-7-0-163",987,509.1]]},
    {"origin":[-88.00982583,21.6095436],"pixel":[137.51184,511.45018],"date":"2023-12-31","marks":[["SC-7-0-177",136.4,510.8],["SC-7-0-178",496.5,496.7],["SC-7-0-179",856,495.1],["SC-7-0-180",1214,479.1]]},
    {"origin":[-88.00693166,21.60954909],"pixel":[277.1236,385.3697],"date":"2023-12-31","marks":[["SC-7-0-180",276.1,372.2],["SC-39-0-0",636.5,378.2],["SC-39-0-1",986.6,384.1],["SC-39-0-2",1347.5,391.2]]},
    {"origin":[-88.00311956,21.60950252],"pixel":[257.88948,387.86571],"date":"2026-01-06","marks":[["SC-39-0-3",256.5,339.9],["SC-39-0-5",965.4,296],["SC-39-0-6",1316.5,279]]},
    {"origin":[-87.99933495,21.60963987],"pixel":[278.89146,892.37011],"date":"2026-01-06","marks":[["SC-39-0-7",278.8,813.7],["SC-39-0-8",631.5,776.9],["SC-39-0-9",981.7,740.8],["SC-39-0-10",1334.9,708.3]]},
    {"origin":[-87.9955588,21.60979762],"pixel":[151,662],"date":"2026-01-06","marks":[["SC-39-0-11",151.6,502.8]]},
    {"origin":[-87.9831712,21.61018261],"pixel":[157.46088,705.60368],"date":"2026-01-06","marks":[["SC-9-0-3",157.7,606.3],["SC-9-0-4",519.1,621.5],["SC-9-0-6",1238.5,644.4]]},
    {"origin":[-87.97542888,21.61019335],"pixel":[147.46689,560.25966],"date":"2026-01-06","marks":[["SC-9-0-11",146.7,522.2],["SC-9-0-12",508.6,532.8],["SC-9-0-13",867.4,545.1],["SC-9-0-14",1231.8,547.3]]},
    {"origin":[-87.97155526,21.6101757],"pixel":[320.20922,489.86782],"date":"2026-01-06","marks":[["SC-9-0-16",680.9,471.9],["SC-9-0-17",1040.6,489.2],["SC-9-0-18",1403.9,483.6]]},
    {"origin":[-87.96768307,21.61011448],"pixel":[73.28535,768.11969],"date":"2026-01-06","marks":[["SC-9-0-19",72.6,728.8]]},
  ];
  const scale=2**27/360;
  const offsets=new Map<string,number[]>();
  for(const {origin,pixel,date,marks} of shots){
    for(const [id,x,y] of marks){
      const f=byId.get(id)!;
      assert.equal(f.geometry.type,'LineString',id);
      const [a,b]=f.geometry.coordinates as Point[];
      assert.equal(b[0],a[0],id);
      assert.equal(f.properties.photo_date,date,id);
      assert.ok(coast.marked_review.profiles.includes(id));
      // La marca puede estar a un lado de la barra. Se conserva la longitud de su eje.
      assert.ok(Math.abs(pixel[0]+(a[0]-origin[0])*scale-x)<4.6,id);
      const error=pixel[1]+(mercator(origin[1])-mercator(b[1]))*scale-y;
      offsets.set(id,[...offsets.get(id)??[],error]);
    }
  }
  assert.equal(offsets.size,37);
  assert.equal([...offsets.values()].flat().length,39);
  assert.deepEqual([...offsets].filter(([,v])=>v.length>1).map(([id])=>id),['SC-7-0-161','SC-7-0-180']);
  for(const [id,errors] of offsets){
    assert.ok(Math.abs(errors.reduce((a,b)=>a+b,0)/errors.length)<0.01,id);
    assert.ok(Math.max(...errors.map(Math.abs))<9,id);
  }
  assert.equal(new Set(coast.marked_review.profiles).size,204);
  assert.equal(coast.marked_review.profiles.length,204);
  assert.ok(!coast.marked_review.profiles.includes('SC-9-0-5'));
  assert.deepEqual(byId.get('SC-9-0-5')!.geometry,{type:'LineString',coordinates:[
    [-87.98123568,21.61018252],[-87.98123568,21.6104083],
  ]});
});

test('Las marcas aceptadas de las capturas a zoom 18 y 19 respetan la base, el eje y la fecha de cada extremo',()=>{
  const shots:{origin:Point;pixel:Point;zoom:number;date:string;marks:[string,number,number][]}[]=[
    {"origin":[-87.96098674,21.60923631],"pixel":[148.11576,694.18096],"zoom":18,"date":"2026-01-06","marks":[["SC-9-0-27",502.6,697.4]]},
    {"origin":[-87.9628847,21.60960742],"pixel":[308.6228,801.47434],"zoom":18,"date":"2026-01-06","marks":[["SC-9-0-24",310.5,739.8],["SC-9-0-25",663.8,823.3],["SC-9-0-26",1015.9,889.3],["SC-9-0-27",1368.3,951.8]]},
    {"origin":[-87.96671696,21.61009398],"pixel":[183.41315,830.64634],"zoom":18,"date":"2026-01-06","marks":[["SC-9-0-20",183,793.2],["SC-9-0-21",540.4,822.5],["SC-9-0-22",902.5,869.5],["SC-9-0-23",1259.2,926.4]]},
    {"origin":[-87.97155526,21.6101757],"pixel":[651,904],"zoom":19,"date":"2026-01-06","marks":[["SC-9-0-15",652,876.9]]},
    {"origin":[-87.98655771,21.61030881],"pixel":[648.49953,589.70302],"zoom":19,"date":"2026-01-06","marks":[["SC-C9-0-0",647.7,397.3],["SC-9-0-0",1009.7,411.1]]},
    {"origin":[-88.00311956,21.60950252],"pixel":[438.77913,697.83176],"zoom":19,"date":"2026-01-06","marks":[["SC-39-0-4",1140.7,543.9]]},
    {"origin":[-88.01465012,21.6095947],"pixel":[499.22938,801.68277],"zoom":19,"date":"2023-12-31","marks":[["SC-7-0-172",495.3,870.7],["SC-7-0-173",1221.4,884.2]]},
    {"origin":[-88.01754003,21.6096361],"pixel":[306.29194,640.79907],"zoom":19,"date":"2023-12-31","marks":[["SC-7-0-170",1026.7,692.2]]},
    {"origin":[-88.02235781,21.60957256],"pixel":[335.58357,482.22519],"zoom":19,"date":"2023-12-31","marks":[["SC-7-0-165",1054.6,522.2]]},
    {"origin":[-88.03295295,21.60997054],"pixel":[298.41787,522.55803],"zoom":19,"date":"2025-07-30","marks":[["SC-7-0-153",297.9,578.4],["SC-7-0-154",1012.2,625.5]]},
    {"origin":[-88.03584732,21.61012901],"pixel":[328.09971,510.08165],"zoom":19,"date":"2025-07-30","marks":[["SC-7-0-150",326.2,581.8],["SC-7-0-151",1049.5,580.7]]},
    {"origin":[-88.03776879,21.6102486],"pixel":[356.22483,685.41236],"zoom":19,"date":"2025-07-30","marks":[["SC-7-0-148",354.1,777.9],["SC-7-0-149",1075.2,829.8]]},
    {"origin":[-88.0406515,21.61042196],"pixel":[218.04505,666.60971],"zoom":19,"date":"2025-07-30","marks":[["SC-7-0-146",933.6,758.1]]},
    {"origin":[-88.04449963,21.61069716],"pixel":[298.02268,553.5596],"zoom":19,"date":"2024-02-24","marks":[["SC-7-0-142",1017.4,513]]},
    {"origin":[-88.04641698,21.61082974],"pixel":[457.22028,749.62267],"zoom":19,"date":"2024-02-24","marks":[["SC-7-0-139",456.9,650.1],["SC-7-0-140",1171.5,730]]},
    {"origin":[-88.04833551,21.61102052],"pixel":[356.45143,428.39485],"zoom":19,"date":"2024-02-24","marks":[["SC-7-0-137",356,319.5],["SC-7-0-138",1072.9,415.6]]},
    {"origin":[-88.05025573,21.61123589],"pixel":[300.58647,658.31793],"zoom":19,"date":"2024-02-24","marks":[["SC-7-0-136",1020.4,630.7]]},
    {"origin":[-88.05217104,21.6114427],"pixel":[426.00321,809.47242],"zoom":19,"date":"2024-02-24","marks":[["SC-7-0-133",425.7,696.4]]},
    {"origin":[-88.05408736,21.61165002],"pixel":[489.49617,703.84747],"zoom":19,"date":"2024-02-24","marks":[["SC-7-0-131",488.2,604.5],["SC-7-0-132",1194.9,671.5]]},
    {"origin":[-88.08087295,21.61480069],"pixel":[452.08649,450.77948],"zoom":19,"date":"2024-02-24","marks":[["SC-7-0-103",452.3,330.5],["SC-7-0-104",1158.2,458.3]]},
    {"origin":[-88.081819,21.61496253],"pixel":[884,892],"zoom":19,"date":"2024-02-24","marks":[["SC-7-0-102",881.1,778.5]]},
    {"origin":[-88.08464285,21.61553456],"pixel":[417.89887,579.56203],"zoom":19,"date":"2024-02-24","marks":[["SC-7-0-99",418.4,483.7],["SC-7-0-100",1128.9,660.5]]},
    {"origin":[-88.08652021,21.61594218],"pixel":[441.64907,645.51594],"zoom":19,"date":"2024-02-24","marks":[["SC-7-0-97",439.9,505.4],["SC-7-0-98",1137.1,681]]},
    {"origin":[-88.08839733,21.61637773],"pixel":[457.67018,669.85344],"zoom":19,"date":"2024-02-24","marks":[["SC-7-0-95",448.8,548.9],["SC-7-0-96",1165.5,714.9]]},
    {"origin":[-88.09026679,21.61678626],"pixel":[469.72281,828.26855],"zoom":19,"date":"2024-02-24","marks":[["SC-7-0-93",465.5,704.1],["SC-7-0-94",1162.6,882]]},
    {"origin":[-88.09212196,21.61729376],"pixel":[268.30399,702.85942],"zoom":19,"date":"2024-02-24","marks":[["SC-7-0-91",269.9,568.3],["SC-7-0-92",969.3,769.6]]},
    {"origin":[-88.09397751,21.61785258],"pixel":[471.5041,714.80108],"zoom":19,"date":"2024-02-24","marks":[["SC-7-0-89",471,639.6],["SC-7-0-90",1160.4,833.9]]},
    {"origin":[-88.09581377,21.61836796],"pixel":[421.74479,607.74663],"zoom":19,"date":"2024-02-24","marks":[["SC-7-0-87",423.3,554.7]]},
    {"origin":[-88.0976339,21.6188897],"pixel":[518.37986,650.06473],"zoom":19,"date":"2024-02-24","marks":[["SC-7-0-85",516.2,596.2],["SC-7-0-86",1195.3,819.4]]},
    {"origin":[-88.09945386,21.61941535],"pixel":[340.34422,555.57106],"zoom":19,"date":"2024-02-24","marks":[["SC-7-0-83",340.4,446.1],["SC-7-0-84",1021.3,674.8]]},
    {"origin":[-88.10130625,21.61993295],"pixel":[590.2837,825.99533],"zoom":19,"date":"2024-02-24","marks":[["SC-7-0-81",590.4,754.1],["SC-7-0-82",1287.5,932.5]]},
    {"origin":[-88.10318799,21.62040279],"pixel":[493.50324,391.92198],"zoom":19,"date":"2023-11-25","marks":[["SC-7-0-79",494.8,404.2]]},
    {"origin":[-88.1050585,21.62077556],"pixel":[410.13167,770.03344],"zoom":19,"date":"2023-11-25","marks":[["SC-7-0-77",408,748.7],["SC-7-0-78",1109.8,915.2]]},
    {"origin":[-88.10692554,21.62119458],"pixel":[300.70955,368.15873],"zoom":19,"date":"2023-11-25","marks":[["SC-7-0-75",302.6,322.9],["SC-7-0-76",999.5,524.2]]},
    {"origin":[-88.10879768,21.62161575],"pixel":[428.2195,630.31734],"zoom":19,"date":"2023-11-25","marks":[["SC-7-0-74",1123.1,768.5]]},
    {"origin":[-88.11068452,21.62196778],"pixel":[154.05957,619.56092],"zoom":19,"date":"2023-11-25","marks":[["SC-7-0-71",149.7,497.3],["SC-7-0-72",860.9,665.2]]},
    {"origin":[-88.11450394,21.62257091],"pixel":[257.98665,482.61388],"zoom":19,"date":"2023-11-25","marks":[["SC-7-0-67",257,474.5],["SC-7-0-68",969.7,543.2]]},
    {"origin":[-88.11640608,21.62284987],"pixel":[105.38103,596.44255],"zoom":19,"date":"2023-11-25","marks":[["SC-7-0-66",810.6,707.4]]},
    {"origin":[-88.11927302,21.62311657],"pixel":[337.51689,794.58683],"zoom":19,"date":"2023-11-25","marks":[["SC-7-0-62",337.2,694],["SC-7-0-63",1045.4,811.5]]},
    {"origin":[-88.12119202,21.62341061],"pixel":[163.92657,850.66322],"zoom":19,"date":"2023-11-25","marks":[["SC-7-0-60",163.1,807.4],["SC-7-0-61",881.9,872.5]]},
    {"origin":[-88.12310723,21.62365482],"pixel":[194.08524,748.05822],"zoom":19,"date":"2023-11-25","marks":[["SC-7-0-58",194.8,742.4],["SC-7-0-59",907,829.3]]},
    {"origin":[-88.12500848,21.62386691],"pixel":[381.99329,484.093],"zoom":19,"date":"2023-11-25","marks":[["SC-7-0-56",379.9,397.7],["SC-7-0-57",1089.3,513.4]]},
    {"origin":[-88.12692629,21.62405564],"pixel":[220.76916,721.47729],"zoom":19,"date":"2023-11-25","marks":[["SC-7-0-55",937.2,699.7]]},
  ];
  const offsets=new Map<string,number[]>();
  for(const {origin,pixel,zoom,date,marks} of shots){
    const scale=2**(zoom+9)/360;
    for(const [id,x,y] of marks){
      const f=byId.get(id)!;
      assert.equal(f.geometry.type,'LineString',id);
      const [a,b]=f.geometry.coordinates as Point[];
      assert.equal(b[0],a[0],id);
      assert.equal(f.properties.photo_date,date,id);
      assert.ok(coast.marked_review.profiles.includes(id));
      // Un punto lateral aporta solo su altura. La longitud permanece sobre el eje de 2010.
      assert.ok(Math.abs(pixel[0]+(a[0]-origin[0])*scale-x)<15,id);
      const error=pixel[1]+(mercator(origin[1])-mercator(b[1]))*scale-y;
      offsets.set(id,[...offsets.get(id)??[],error]);
    }
  }
  assert.equal(offsets.size,74);
  assert.equal([...offsets.values()].flat().length,75);
  assert.deepEqual([...offsets].filter(([,v])=>v.length>1).map(([id])=>id),['SC-9-0-27']);
  for(const [id,errors] of offsets){
    assert.ok(Math.abs(errors.reduce((a,b)=>a+b,0)/errors.length)<0.01,id);
    assert.ok(Math.max(...errors.map(Math.abs))<0.9,id);
  }
  for(const id of ['SC-7-0-66','SC-7-0-79']){
    const p=byId.get(id)!.properties;
    assert.equal(coastalApparentDirection(p),'toward-land');
    assert.equal(p.direction_unresolved,true);
  }
});

test('Las puntas de SC-7-0-69 y 70 en revisión y las diez barras sin marca conservan sus dos coordenadas',()=>{
  const unchanged:[string,number,number,number][]=[
    ["SC-7-0-69",-88.1125941,21.62229494,21.622313],
    ["SC-7-0-70",-88.11164005,21.62214937,21.62220356],
    ["SC-9-0-28",-87.9590887,21.60883349,21.60907733],
    ["SC-9-0-29",-87.9581373,21.6086229,21.60887578],
    ["SC-39-0-3",-88.00311956,21.60950252,21.60962213],
    ["SC-7-0-169",-88.01754003,21.6096361,21.60955482],
    ["SC-7-0-164",-88.02235781,21.60957256,21.60959062],
    ["SC-7-0-145",-88.0406515,21.61042196,21.61056646],
    ["SC-7-0-141",-88.04449963,21.61069716,21.61080554],
    ["SC-7-0-134",-88.0512135,21.6113566,21.61151013],
    ["SC-7-0-88",-88.09489577,21.618108,21.61820734],
    ["SC-7-0-73",-88.10879768,21.62161575,21.62168801],
  ];
  for(const [id,x,a,b] of unchanged){
    assert.deepEqual(byId.get(id)!.geometry,{type:'LineString',coordinates:[[x,a],[x,b]]},id);
  }
  for(const id of ['SC-7-0-69','SC-7-0-70'])assert.ok(!coast.marked_review.profiles.includes(id));
});

test('Las 10 marcas vigentes del primer recorrido de poniente conservan la base y coinciden con la altura anotada en cada foto',()=>{
  // Fecha, altura y latitud del origen de cada captura, perfil y altura de cada punto.
  const shots:[string,number,number,[string,number][]][]=[
    ["2023-11-25",852.077708,21.62423336,[["SC-7-0-52",813.3]]],
    ["2023-11-25",594.059235,21.62441371,[["SC-7-0-50",558.1],["SC-7-0-51",638]]],
    ["2023-11-25",709.781817,21.62451479,[["SC-7-0-48",630.4],["SC-7-0-49",681.7]]],
    ["2023-11-25",769.995085,21.6245723,[["SC-7-0-46",682.4],["SC-7-0-47",694.1]]],
    ["2023-11-25",631.55804,21.62360343,[["SC-7-0-37",562.6]]],
    ["2023-11-25",863.952135,21.62347389,[["SC-7-0-35",930]]],
    ["2025-12-13",658,21.61311149,[["SC-7-0-0",570.9]]],
  ];
  const scale=2**28/360; // Zoom 19, captura a doble resolución.
  const seen=new Set<string>();
  for(const [date,originY,lat,marks] of shots){
    for(const [id,y] of marks){
      const f=byId.get(id)!;
      assert.equal(f.geometry.type,'LineString',id);
      const [a,b]=f.geometry.coordinates as Point[];
      assert.equal(b[0],a[0],id);
      assert.equal(f.properties.baseline_date,'2010-11-14',id);
      assert.equal(f.properties.photo_date,date,id);
      assert.ok(coast.marked_review.profiles.includes(id));
      assert.ok(Math.abs(originY+(mercator(lat)-mercator(b[1]))*scale-y)<0.01,id);
      assert.equal(f.properties.direction_unresolved,id!=='SC-7-0-47',id);
      seen.add(id);
    }
  }
  assert.equal(seen.size,10);
  assert.deepEqual([...seen].filter(id=>Number(byId.get(id)!.properties.delta_m)<0),
    ['SC-7-0-37','SC-7-0-35']);
  assert.equal(coast.coast_review.bars,323);
  assert.equal(coast.coast_review.coincident,2);
  const unchanged:[string,number,number,number][]=[
    ["SC-7-0-36",-88.14417781,21.62360343,21.62356731],
  ];
  for(const [id,x,a,b] of unchanged){
    assert.deepEqual(byId.get(id)!.geometry,{type:'LineString',coordinates:[[x,a],[x,b]]},id);
  }
});

test('Las 50 marcas de las 23 capturas coinciden con la punta del perfil a su escala y fecha locales',()=>{
  // Zoom, origen vertical en la captura, latitud de origen y marcas con su base fija de 2010.
  type Mark = [id:string, y:number, date:string, lon:number, base:number];
  const shots:[number,number,number,Mark[]][]=[
    [20,378,21.62313369,[["SC-7-0-33",515.4,"2023-11-25",-88.14701905,21.62313369]]],
    [20,330,21.62409261,[["SC-7-0-40",330.6,"2023-11-25",-88.14036516,21.62409261]]],
    [20,396,21.62420683,[["SC-7-0-41",370.3,"2023-11-25",-88.13941215,21.62420683]]],
    [20,593.680276,21.62430314,[["SC-7-0-42",491.5,"2023-11-25",-88.13845796,21.62430314],["SC-7-0-43",262.3,"2023-11-25",-88.1375061,21.6244324]]],
    [20,457.909263,21.62445667,[["SC-7-0-44",250.5,"2023-11-25",-88.13654322,21.62445667],["SC-7-0-45",111.8,"2023-11-25",-88.13558337,21.6245351]]],
    [20,238,21.62414379,[["SC-7-0-53",96.2,"2023-11-25",-88.12788895,21.62414379],["SC-7-0-54",187,"2023-11-25",-88.12692629,21.62405564]]],
    [20,272,21.62294399,[["SC-7-0-64",274.7,"2023-11-25",-88.1173633,21.62294399]]],
    [20,127.885105,21.62284987,[["SC-7-0-65",128.5,"2023-11-25",-88.11640608,21.62284987]]],
    [19,142,21.62017818,[["SC-7-0-80",114,"2023-11-25",-88.10224252,21.62017818]]],
    [18,163.773133,21.61386248,[["SC-7-0-109",92.1,"2024-02-24",-88.07517003,21.61386248],["SC-7-0-110",153.5,"2024-02-24",-88.07421654,21.61371399],["SC-7-0-111",217.6,"2024-02-24",-88.0732617,21.61357704],["SC-7-0-112",270.2,"2024-02-24",-88.07230894,21.61343821],["SC-7-0-113",323.1,"2024-02-24",-88.07135371,21.61331145]]],
    [18,122.345404,21.6113566,[["SC-7-0-135",111.2,"2024-02-24",-88.05025573,21.61123589]]],
    [19,122.847537,21.605035,[["SC-9-0-43",112.7,"2026-01-06",-87.94520587,21.605035],["SC-9-0-44",319.9,"2026-01-06",-87.94429194,21.60477994],["SC-9-0-45",543.7,"2026-01-06",-87.94337369,21.60449158]]],
    [19,434.589281,21.60384838,[["SC-9-0-47",375.2,"2026-01-06",-87.94154605,21.60384838],["SC-9-0-48",588.6,"2026-01-06",-87.94062251,21.60351246],["SC-9-0-49",831.9,"2026-01-06",-87.93969649,21.60315158]]],
    [18,623.774464,21.60289492,[["SC-9-0-50",554.7,"2026-01-06",-87.9387776,21.60289492],["SC-9-0-51",688.6,"2026-01-06",-87.93786829,21.60258406],["SC-9-0-52",821.8,"2026-01-06",-87.93695221,21.60226467],["SC-9-0-53",950.1,"2026-01-06",-87.93607665,21.60198836]]],
    [18,335.954103,21.60066891,[["SC-9-0-57",373.8,"2026-01-06",-87.93252422,21.60066891]]],
    [18,206.587204,21.59555224,[["SC-9-0-69",174.1,"2026-01-06",-87.92223921,21.59555224],["SC-9-0-70",324,"2026-01-06",-87.92135917,21.59517538]]],
    [19,458.445008,21.59315935,[["SC-9-0-76",437.4,"2026-01-22",-87.91596764,21.59315935],["SC-9-0-77",701.9,"2026-01-22",-87.91505518,21.59284659],["SC-9-0-78",966.2,"2026-01-22",-87.9141258,21.59249355],["SC-9-0-79",1256.3,"2026-01-22",-87.91323153,21.59215991]]],
    [19,448.306266,21.59185749,[["SC-9-0-80",440.1,"2026-01-22",-87.91232933,21.59185749],["SC-9-0-81",665.9,"2026-01-22",-87.91141923,21.59154188],["SC-9-0-82",870.4,"2026-01-22",-87.91049498,21.59129137]]],
    [19,542,21.59028506,[["SC-9-0-86",581.6,"2026-01-22",-87.90683376,21.59028506]]],
    [18,502.120035,21.57788381,[["SC-9-0-121",426.9,"2026-01-22",-87.87564771,21.57788381],["SC-9-0-122",613.7,"2026-01-22",-87.87478448,21.57755542]]],
    [18,271.888322,21.57715554,[["SC-9-0-123",262.6,"2026-01-22",-87.87393835,21.57715554],["SC-9-0-124",429.4,"2026-01-23",-87.87307661,21.5767648],["SC-9-0-125",595.2,"2026-01-23",-87.87221351,21.57637214]]],
    [18,62.519709,21.57518416,[["SC-9-0-129",197.3,"2026-01-23",-87.8687283,21.57487038],["SC-9-0-132",658.5,"2026-01-23",-87.86609633,21.57367596],["SC-9-0-133",810,"2026-01-23",-87.86518867,21.57331347],["SC-9-0-134",954.2,"2026-01-23",-87.86432594,21.57297541]]],
    [18,511.741581,21.5725233,[["SC-9-0-135",489.3,"2026-01-23",-87.86347136,21.5725233],["SC-9-0-136",646.9,"2026-01-23",-87.86261067,21.57210845]]],
  ];
  const seen=new Set<string>();
  const counts:Record<string,number>={};
  let unresolved=0;
  assert.equal(shots.length,23);
  for(const [zoom,originY,lat,marks] of shots){
    const scale=2**(zoom+9)/360;
    for(const [id,y,date,lon,base] of marks){
      assert.ok(!seen.has(id),id);
      seen.add(id);
      const f=byId.get(id)!;
      assert.equal(f.geometry.type,'LineString',id);
      const [a,b]=f.geometry.coordinates as Point[];
      assert.deepEqual(a,[lon,base],id);
      assert.equal(b[0],lon,id);
      assert.equal(f.properties.baseline_date,id.startsWith('SC-7-')?'2010-11-14':'2010-11-16',id);
      assert.equal(f.properties.photo_date,date,id);
      assert.ok(coast.marked_review.profiles.includes(id),id);
      assert.ok(Math.abs(originY+(mercator(lat)-mercator(b[1]))*scale-y)<0.01,id);
      if(f.properties.direction_unresolved)unresolved++;
      counts[date]=(counts[date]??0)+1;
    }
  }
  assert.equal(seen.size,50);
  assert.deepEqual(counts,{'2023-11-25':12,'2024-02-24':6,'2026-01-06':13,'2026-01-22':11,'2026-01-23':8});
  assert.equal(unresolved,35);
  assert.equal(coast.coast_review.bars,323);
  assert.equal(coast.coast_review.coincident,2);
});

test('Las cuatro marcas sobre el círculo de base conservan su lectura y la incertidumbre fotográfica',()=>{
  for(const id of ['SC-7-0-40','SC-7-0-64','SC-7-0-65','SC-9-0-124']){
    const p=byId.get(id)!.properties;
    assert.ok(typeof p.delta_m==='number' && p.delta_m<0 && p.delta_m>-.25,id);
    assert.equal(p.direction_unresolved,true,id);
    assert.equal(p.photo_interpretation,true,id);
  }
  assert.equal(byId.get('SC-9-0-123')!.properties.photo_date,'2026-01-22');
  assert.equal(byId.get('SC-9-0-124')!.properties.photo_date,'2026-01-23');
  assert.ok(Number(byId.get('SC-9-0-129')!.properties.delta_m)<0);
});

test('Los vecinos sin punto rojo conservan sus extremos y los localizadores pendientes permanecen sin medida',()=>{
  const neighbours:[string,number,number,number][]=[
    ["SC-7-0-66",-88.1154576,21.62271882,21.62271154],
    ["SC-7-0-134",-88.0512135,21.6113566,21.61151013],
    ["SC-7-0-136",-88.04929439,21.61113943,21.61127032],
    ["SC-7-0-137",-88.04833551,21.61102052,21.61115629],
    ["SC-7-0-138",-88.04737649,21.61093672,21.61103647],
    ["SC-7-0-139",-88.04641698,21.61082974,21.61095383],
    ["SC-9-0-46",-87.94245322,21.60417436,21.60425564],
    ["SC-9-0-58",-87.93162868,21.60028813,21.60019782],
    ["SC-9-0-59",-87.93076907,21.599908,21.59982671],
    ["SC-9-0-60",-87.92992422,21.59951123,21.59944801],
    ["SC-9-0-61",-87.92909953,21.59909133,21.59902811],
    ["SC-9-0-62",-87.92828676,21.59864471,21.59861761],
    ["SC-9-0-71",-87.92046576,21.59492037,21.5949294],
    ["SC-9-0-72",-87.91956066,21.59454175,21.59455981],
    ["SC-9-0-126",-87.87133139,21.57597153,21.57598959],
    ["SC-9-0-127",-87.87048689,21.5756013,21.57555614],
    ["SC-9-0-128",-87.86961324,21.57518416,21.57526545],
    ["SC-9-0-130",-87.86784249,21.57449662,21.57452372],
    ["SC-9-0-131",-87.86698798,21.57406308,21.57408114],
    ["SC-9-0-137",-87.86173476,21.57172397,21.57179622],
  ];
  for(const [id,x,a,b] of neighbours){
    assert.deepEqual(byId.get(id)!.geometry,{type:'LineString',coordinates:[[x,a],[x,b]]},id);
  }
  for(const id of ['SC-7-0-108','SC-9-0-87','SC-9-0-120']){
    assert.equal(byId.get(id)!.properties.photo_review_pending,true,id);
    assert.equal(byId.get(id)!.properties.delta_m,null,id);
  }
});
