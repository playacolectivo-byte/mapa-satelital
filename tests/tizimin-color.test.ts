import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gridBytes,previewLookup,needsTiziminColor,tintPan} from '../lib/tizimin-color.ts';
import reference from '../public/data/municipalities/tizimin/reference-2011.json' with {type:'json'};

const grid = readFileSync(new URL('../public/data/municipalities/tizimin/landsat-color-2011.bin',import.meta.url));
test('La cuadrícula espectral cubre las 74 referencias de la foto pancromática',()=>{
  assert.equal(grid.length,gridBytes);
  let total=0;
  for(const p of reference.profiles.filter(row=>row.source==='WV01')){
    const [lon,lat]=p.fixed;
    const x=Math.floor((lon+180)/360*2**17);
    const y=Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)*2**16);
    assert.ok(needsTiziminColor(x,y,17),p.profile);
    total++;
  }
  assert.equal(total,74);
  assert.ok(!needsTiziminColor(16827,28760,16));
  assert.ok(!needsTiziminColor(33548,57490,17));
});

test('El color conserva luminancia, detalle, transparencia y píxeles RGB originales',()=>{
  const rgba=new Uint8ClampedArray(256*256*4);
  for(let i=0;i<256*256;i++){
    const v=i%256;
    rgba.set([v,v,v,255],4*i);
  }
  rgba.set([53,110,96,255,110,110,110,0]);
  tintPan(rgba,33654,57520,grid);
  assert.deepEqual([...rgba.slice(0,8)],[53,110,96,255,110,110,110,0]);
  let colored=0;
  for(let i=2;i<256*256;i++){
    const j=i*4;
    const luma=.2126*rgba[j]+.7152*rgba[j+1]+.0722*rgba[j+2];
    assert.ok(Math.abs(luma-i%256)<=.501);
    if(rgba[j]!==rgba[j+1])colored++;
    assert.equal(rgba[j+3],255);
  }
  assert.ok(colored>60000);
});

test('La pirámide privada solo se utiliza dentro de las teselas disponibles',()=>{
  const lookup=previewLookup({prefix:'/local/',tiles:['17-33644-57517','16-16822-28758']});
  assert.equal(lookup(33644,57517,17),'/local/17-33644-57517');
  assert.equal(lookup(16822,28758,16),'/local/16-16822-28758');
  assert.equal(lookup(33644,57517,16),undefined);
  assert.equal(previewLookup()(33644,57517,17),undefined);
});
