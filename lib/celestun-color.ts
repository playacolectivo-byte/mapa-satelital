import type * as Leaflet from 'leaflet';
import { project, type Point } from './view.ts';
import grid from '../public/data/municipalities/celestun/reference-2011-20261217.json' with { type: 'json' };
import { TileRecovery } from './tile-recovery.ts';
import type { RasterFrame } from './raster-frame-cache.ts';

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const mix = (a: number, b: number, t: number) => a + t * (b - a);
const mercatorMetres = 40075016.686 * Math.cos(21 * Math.PI / 180);

// A broad offshore/landward colour blend. Only the original survey axes are
// used, never a measured shoreline, review edit, or another year's pixels.
const axes = grid.profiles.filter((_, i) => i % 3 === 0).map(p => {
  const [x,y] = project(p.nominal as Point);
  const [east,north] = p.axis.seaward_unit_east_north;
  return {x,y,east,north};
});
function offshore(x: number, y: number) {
  let total = 0, sum = 0;
  for (const p of axes) {
    const dx = (x-p.x)*mercatorMetres, dy = (p.y-y)*mercatorMetres;
    const d = dx*dx + dy*dy + 45000;
    const w = 1/(d*d*d);
    sum += (dx*p.east+dy*p.north)*w;
    total += w;
  }
  return sum / total;
}

// WorldView-1, 14 Nov 2011. Edges of the Wayback 11019 footprint at z17.
const west = project([-90.288898,21])[0], east = project([-90.266422,21])[0];
type Tile = {x:number; y:number; z:number};

export function gradeCelestun(data: Uint8ClampedArray, tile: Tile, release: number) {
  const size = 2**tile.z;
  const context = new Float32Array(17*17);
  for (let j=0;j<=16;j++) for (let i=0;i<=16;i++)
    context[j*17+i] = offshore((tile.x+i/16)/size,(tile.y+j/16)/size);

  const luma = new Float32Array(256*256);
  for (let i=0;i<luma.length;i++) luma[i]=(data[4*i]+2*data[4*i+1]+data[4*i+2])*.25;
  const old = release===11019, recent = release===26334 || release===22252;
  for (let y=0;y<256;y++) {
    const fy=((y&15)+.5)/16;
    for (let x=0;x<256;x++) {
      const k=(y>>4)*17+(x>>4), fx=((x&15)+.5)/16;
      const distance=mix(mix(context[k],context[k+1],fx),mix(context[k+17],context[k+18],fx),fy);
      const marine=clamp(.5+distance/135);
      const n=y*256+x, i=n*4;
      const r=data[i], g=data[i+1], b=data[i+2], v=luma[n];
      const u=(tile.x+(x+.5)/256)/size;
      const mono=old && u>west && u<east && Math.max(r,g,b)-Math.min(r,g,b)<9;
      const northern=old && u>=east;
      // Exposure differences between the four historical captures are
      // largest in the midtones. Preserve both shadow and highlight detail.
      const seaTone=mono ? (v-118)*.72+117 : northern ? (v-156)*.69+117
        : old ? (v-105)*.85+117 : recent ? (v-133)*.77+117 : (v-138)*.86+117;
      const landTone=mono ? v*.34+29 : northern ? (v-78)*.84+81
        : old ? (v-80)*.95+81 : recent ? (v-68)*.85+81 : (v-113)*.79+81;
      const waterHue=clamp((g-r-5)/30)*clamp((b-55)/37);
      const sea=mix(marine,waterHue,mono ? 0 : .16);
      const bright=mono ? 210 : old && !northern ? 132 : northern ? 153 : 164;
      const sand=clamp((v-bright)/(mono ? 45 : 55))*(1-waterHue*.80);
      const sandTone=mono ? 221+(v-255)*.76 : old ? 221+(v-(northern?198:175))*.73 : 222+(v-232)*.72;
      let level=mix(mix(landTone,seaTone,sea),sandTone,sand);
      // Bounded sharpening of real luminance detail. Limit noise over water,
      // and never sample across the opposite side of a tile.
      const l=x?n-1:n, h=x<255?n+1:n, t=y?-256:0, d=y<255?256:0;
      const low=(4*v+2*(luma[l]+luma[h]+luma[n+t]+luma[n+d])+luma[l+t]+luma[h+t]+luma[l+d]+luma[h+d])/16;
      const residual=v-low;
      // The September mosaic has pronounced single-pixel speckle in water.
      const gain=northern ? .32-.93*sea : (mono?.37:.82-.48*sea)*clamp((Math.abs(residual)-1.2)/4);
      level+=Math.max(-12,Math.min(12,residual*gain));
      const chroma=mono ? 0 : .26-.17*sea;
      data[i]   = level+mix(mix(-10,-32,sea),13,sand)+chroma*(r-v);
      data[i+1] = level+mix(mix(10,15,sea),2,sand)+chroma*(g-v);
      data[i+2] = level+mix(mix(-8,6,sea),-23,sand)+chroma*(b-v);
    }
  }
}

// Fixed z17 cuts between stations 377/376, 350/349 and 321/320. At 376
// edition 27946 already contains December 2012. The recent editions overlap
// on April 26 between 334/333. Never select a whole scene by viewport centre.
// Keep the short cross-fades inside the same-year overlap, away from the
// survey points. Coordinates are in tile units at zoom 17, not screen pixels.
// Each band ends with [fade start, fade end, edition, overview cut].
const historicalBands = [
  [32639.91,32640,27946,32640],
  [32645,32645.15,11019,32645],
  [32652.355,32652.37,27946,32652.375],
] as const;
const recentBands = [[32649,32649.032,22252,32649]] as const;
export function celestunTileParts(tile: Tile, release: number) {
  const historical = release === 11019 || release === 27946;
  const bands = historical ? historicalBands : release === 26334 || release === 22252 ? recentBands : [];
  const parts: { release: number; left: number; width: number; blend?: number; weights?: number[] }[] = [];
  let left = 0;
  function add(right: number, edition: number, blend?: number, weights?: number[]) {
    if (right > left) parts.push({release: edition, left, width: right-left, blend, weights});
    left = right;
  }
  const px = (x: number) => 256 * (x * 2**(tile.z - 17) - tile.x);
  const edge = (x: number) => Math.round(256 * clamp(x/256));
  const last = historical ? 11019 : bands.length ? 26334 : release;
  for (const [i,[start,end,edition,cut]] of bands.entries()) {
    const a=px(start), b=px(end);
    // At overview scale use a single source for sub-pixel transitions.
    if (b-a < 1) {
      add(edge(px(cut)),edition);
      continue;
    }
    add(edge(a),edition);
    const right=edge(b);
    if (right>left) {
      const weights=Array.from({length:right-left},(_,j)=>{
        const t=clamp((left+j+.5-a)/(b-a));
        return t*t*(3-2*t);
      });
      add(right,edition,bands[i+1]?.[2] ?? last,weights);
    }
  }
  add(256,last);
  return parts;
}

export function celestunRaster(L: typeof Leaflet, frame: RasterFrame) {
  const release = Number(frame.key.slice(5));
  const recovery = new TileRecovery();
  const requests = new WeakMap<HTMLElement,HTMLImageElement[]>();
  class ColorTiles extends L.GridLayer {
    declare options: Leaflet.TileLayerOptions;
    protected createTile(coords: Leaflet.Coords, done: Leaflet.DoneCallback) {
      const tile=document.createElement('canvas');
      tile.width=tile.height=256;
      const source={ x:coords.x, y:coords.y, z:coords.z+(frame.options.zoomOffset??0) };
      const parts=celestunTileParts(source, release);
      // One request per edition even when a low-zoom tile crosses several bands.
      const editions=[...new Set(parts.flatMap(p=>p.blend ? [p.release,p.blend] : [p.release]))];
      const images=new Map<number,ImageData>();
      let pending=editions.length;
      const ctx=tile.getContext('2d')!;
      // Keep the visible canvas empty until both sides of a join are ready.
      const buffer=editions.length===1 ? ctx : document.createElement('canvas').getContext('2d')!;
      if (buffer!==ctx) buffer.canvas.width=buffer.canvas.height=256;
      requests.set(tile,editions.map(edition=>{
        const img=new Image();
        img.crossOrigin='anonymous';
        img.onload=()=>{
          recovery.cancel(img);
          if (!pending) return;
          buffer.drawImage(img,0,0);
          const pixels=buffer.getImageData(0,0,256,256);
          gradeCelestun(pixels.data,source,edition);
          images.set(edition,pixels);
          if (--pending) return;
          for (const part of parts) {
            const base=images.get(part.release)!;
            if (part.blend && part.weights) {
              const over=images.get(part.blend)!.data;
              for (let y=0;y<256;y++) for (let x=0;x<part.width;x++) {
                const k=4*(y*256+part.left+x);
                for (let c=k;c<k+3;c++) base.data[c]=mix(base.data[c],over[c],part.weights[x]);
              }
            }
            ctx.putImageData(base,0,0,part.left,0,part.width,256);
          }
          images.clear();
          done(undefined,tile);
        };
        img.onerror=()=>{
          if (pending && !recovery.failed(img,()=>{img.src=img.src;})) {
            pending=0;
            done(new Error('Tesela de Celestún no disponible'),tile);
          }
        };
        img.src=L.Util.template(frame.url.replace('/tile/'+release+'/', '/tile/'+edition+'/'),source);
        return img;
      }));
      return tile;
    }
  }
  const layer=new ColorTiles(frame.options);
  layer.on('tileunload',(e: Leaflet.TileEvent)=>{
    for (const img of requests.get(e.tile) ?? []) {
      recovery.cancel(img);
      img.onload=null; img.onerror=null; img.removeAttribute('src');
    }
  });
  layer.on('remove',()=>recovery.dispose());
  return layer;
}
