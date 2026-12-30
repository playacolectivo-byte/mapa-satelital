import type * as Leaflet from 'leaflet';
import { project, type Point } from './view.ts';
import grid from '../public/data/municipalities/celestun/reference-2011-20261217.json' with { type: 'json' };
import { TileRecovery } from './tile-recovery.ts';
import type { RasterFrame } from './raster-frame-cache.ts';
import { gradePixels, type Tile } from './celestun-pixels.ts';

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const mix = (a: number, b: number, t: number) => a + t * (b - a);
// A broad offshore/landward colour blend. Only the original survey axes are
// used, never a measured shoreline, review edit, or another year's pixels.
const axes = grid.profiles.filter((_, i) => i % 3 === 0).map(p => {
  const [x,y] = project(p.nominal as Point);
  const [east,north] = p.axis.seaward_unit_east_north;
  return {x,y,east,north};
});

export function gradeCelestun(data: Uint8ClampedArray, tile: Tile, release: number) {
  gradePixels(data, tile, release, axes);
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

type GradeJob = { pixels: ImageData; source: Tile; edition: number; finish: (result: ImageData) => void };

// One queue per map. Discard obsolete jobs before they reach the worker.
// Keep up to 32 MiB of graded pixels, keyed by the actual edition and XYZ.
export class CelestunTiles {
  private cache = new Map<string, ImageData>();
  private jobs = new Map<HTMLImageElement, GradeJob>();
  private active?: HTMLImageElement;
  private worker?: Worker;
  private sentAxes = false;
  constructor(createWorker: () => Worker) {
    try {
      this.worker = createWorker();
      this.worker.onmessage = event => this.complete(event.data);
      this.worker.onerror = this.worker.onmessageerror = () => this.fallback();
    } catch { this.fallback(); }
  }
  private key(source: Tile, edition: number) {
    return [edition, source.z, source.x, source.y].join('/');
  }
  read(source: Tile, edition: number) {
    const key = this.key(source, edition);
    const result = this.cache.get(key);
    if (result) {
      this.cache.delete(key);
      this.cache.set(key, result);
    }
    return result;
  }
  grade(img: HTMLImageElement, job: GradeJob) {
    this.jobs.set(img, job);
    this.next();
  }
  cancel(img: HTMLImageElement) { this.jobs.delete(img); }
  private next() {
    if (this.active || !this.jobs.size) return;
    const [img, job] = this.jobs.entries().next().value!;
    this.active = img;
    const { pixels, source, edition } = job;
    if (this.worker) {
      // Keep the original pixels available if the worker cannot start.
      try {
        this.worker.postMessage({ pixels, source, edition, axes: this.sentAxes ? undefined : axes });
        this.sentAxes = true;
      }
      catch { this.fallback(); }
    } else {
      gradeCelestun(pixels.data, source, edition);
      this.complete(pixels);
    }
  }
  private complete(pixels: ImageData) {
    const img = this.active!;
    const job = this.jobs.get(img);
    this.jobs.delete(img);
    this.active = undefined;
    if (job) {
      this.cache.set(this.key(job.source, job.edition), pixels);
      if (this.cache.size > 128) this.cache.delete(this.cache.keys().next().value!);
      job.finish(pixels);
    }
    this.next();
  }
  private fallback() {
    this.worker?.terminate();
    this.worker = undefined;
    this.active = undefined;
    this.next();
  }
  dispose() {
    this.jobs.clear();
    this.cache.clear();
    this.worker?.terminate();
  }
}

export function celestunRaster(L: typeof Leaflet, frame: RasterFrame, processor: CelestunTiles) {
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
      const finish=(edition:number,pixels:ImageData)=>{
          if (!pending || !requests.has(tile)) return;
          images.set(edition,pixels);
          if (--pending) return;
          for (const part of parts) {
            let base=images.get(part.release)!;
            if (part.blend && part.weights) {
              // A cross-fade must never modify cached source pixels.
              base=new ImageData(new Uint8ClampedArray(base.data),256,256);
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
      const pendingImages: HTMLImageElement[]=[];
      requests.set(tile,pendingImages);
      for(const edition of editions){
        const cached=processor.read(source,edition);
        if(cached){
          queueMicrotask(()=>finish(edition,cached));
          continue;
        }
        const img=new Image();
        pendingImages.push(img);
        img.crossOrigin='anonymous';
        img.decoding='async';
        img.onload=()=>{
          recovery.cancel(img);
          if (!pending) return;
          ctx.drawImage(img,0,0);
          const pixels=ctx.getImageData(0,0,256,256);
          ctx.clearRect(0,0,256,256);
          processor.grade(img,{pixels,source,edition,finish:result=>finish(edition,result)});
        };
        img.onerror=()=>{
          if (pending && !recovery.failed(img,()=>{img.src=img.src;})) {
            pending=0;
            done(new Error('Tesela de Celestún no disponible'),tile);
          }
        };
        img.src=L.Util.template(frame.url.replace('/tile/'+release+'/', '/tile/'+edition+'/'),source);
      }
      return tile;
    }
  }
  const layer=new ColorTiles(frame.options);
  layer.on('tileunload',(e: Leaflet.TileEvent)=>{
    for (const img of requests.get(e.tile) ?? []) {
      processor.cancel(img);
      recovery.cancel(img);
      img.onload=null; img.onerror=null; img.removeAttribute('src');
    }
    requests.delete(e.tile);
  });
  layer.on('remove',()=>recovery.dispose());
  return layer;
}
