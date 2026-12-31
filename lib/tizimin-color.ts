import type * as Leaflet from 'leaflet';

type Preview = {prefix: string; tiles: string[]};
declare const __TIZIMIN_PREVIEW__: Preview;

export function previewLookup(preview?: Preview) {
  const tiles = new Set(preview?.tiles);
  return (x:number,y:number,z:number) => {
    const name = z+'-'+x+'-'+y;
    return preview && tiles.has(name) ? preview.prefix+name : undefined;
  };
}
export const localTizimin = typeof __TIZIMIN_PREVIEW__ === 'undefined' ? undefined : __TIZIMIN_PREVIEW__;
const previewUrl = previewLookup(localTizimin);

// Landsat 5/7 median reflectance, RGB + near infrared, 8 cells per XYZ tile.
// The only monochrome source in the municipal mosaic is WV01 at native z17.
const west = 33642, north = 57510, width = 256, height = 176;
export const gridBytes = width * height * 4;
const clamp = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => { const t = clamp(x); return t*t*(3-2*t); };

export function needsTiziminColor(x: number, y: number, z: number) {
  return z === 17 && x >= west && x < west + width/8 && y >= north && y < north + height/8;
}

function band(grid: Uint8Array, i: number, fx: number, fy: number) {
  const j = i + width*4;
  return (grid[i]*(1-fx) + grid[i+4]*fx)*(1-fy) + (grid[j]*(1-fx) + grid[j+4]*fx)*fy;
}

// Transfer chroma only. Red and blue offsets determine green by the Rec.709
// luma constraint. No spatial filtering or resampling of the original photo.
export function tintPan(pixels: Uint8ClampedArray, x: number, y: number, grid: Uint8Array) {
  if (grid.length !== gridBytes || pixels.length !== 256*256*4 || !needsTiziminColor(x,y,17)) return;
  for (let row=0; row<256; row++) {
    const v = Math.min(height-1.00001, Math.max(0, (y-north)*8+(row+.5)/32-.5));
    const top = Math.floor(v), fy = v-top;
    for (let col=0; col<256; col++) {
      const p = (row*256+col)*4;
      const red = pixels[p], green = pixels[p+1], blue = pixels[p+2];
      // The first JPEG block on the WV01 side carries chroma bleed from WV02.
      const bleed = x===33644 && col<32 && col>=6 && y>=57512 &&
        Math.max(red,green,blue)-Math.min(red,green,blue)<=12;
      if (!pixels[p+3] || (!bleed && (red!==green || red!==blue))) continue;
      const gray = bleed ? .2126*red+.7152*green+.0722*blue : red;
      const u = Math.min(width-1.00001, Math.max(0, (x-west)*8+(col+.5)/32-.5));
      const left = Math.floor(u), i = (top*width+left)*4, fx = u-left;
      const r = band(grid,i,fx,fy), g = band(grid,i+1,fx,fy);
      const b = band(grid,i+2,fx,fy), nir = band(grid,i+3,fx,fy);
      const vegetation = smooth(((nir-r)/(nir+r+1)-.12)/.54);
      const water = smooth((166-nir)/103) * (1-vegetation);
      const sand = smooth((gray-142)/66) * (1-.55*vegetation);
      const chroma = (1-sand)*(1-vegetation);
      const edge = smooth(((x-33644)*256+col)/150);
      const dr = chroma*(.4*(r-g)-20*water) - 16*vegetation + (3+6*edge)*sand;
      const db = chroma*(.35*(b-g)+10*water) - (6+10*edge)*vegetation - (5+17*edge)*sand;
      const dg = -(.2126*dr+.0722*db)/.7152;
      const gain = Math.min(1,(255-gray)/Math.max(1,dr,dg,db),gray/Math.max(1,-dr,-dg,-db));
      pixels[p] = gray+gain*dr;
      pixels[p+1] = gray+gain*dg;
      pixels[p+2] = gray+gain*db;
    }
  }
}

let pending: Promise<Uint8Array | null> | undefined;
function spectralGrid() {
  return pending ??= fetch('/data/municipalities/tizimin/landsat-color-2011.bin').then(async res => {
    if (!res.ok) throw new Error('Landsat');
    const grid = new Uint8Array(await res.arrayBuffer());
    if (grid.length !== gridBytes) throw new Error('Landsat');
    return grid;
  }).catch(() => { pending = undefined; return null; });
}

export function colorTiziminLayer(layer: Leaflet.TileLayer) {
  const localTile = ({x,y,z}: Leaflet.Coords) => previewUrl(x,y,z+(layer.options.zoomOffset??0));
  if (localTizimin) {
    const remote = layer.getTileUrl.bind(layer);
    layer.getTileUrl = coords => localTile(coords) ?? remote(coords);
  }
  const factory = layer as unknown as {
    createTile: (coords: Leaflet.Coords, done: Leaflet.DoneCallback) => HTMLElement
  };
  const original = factory.createTile.bind(layer);
  const cancelled = new WeakSet<HTMLElement>();
  layer.on('tileunload tileabort', (event: Leaflet.LeafletEvent) => {
    cancelled.add((event as Leaflet.TileEvent).tile);
  });
  factory.createTile = (coords, done) => {
    const {x,y,z} = coords;
    if (localTile(coords) || !needsTiziminColor(x,y,z+(layer.options.zoomOffset??0))) return original(coords,done);
    const canvas = Object.assign(document.createElement('canvas'),{width:256,height:256,complete:false});
    const grid = spectralGrid();
    original(coords, async (error, image) => {
      if (cancelled.has(canvas)) return;
      if (error || !image) { done(error,canvas); return; }
      const bands = await grid;
      if (cancelled.has(canvas)) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) { done(new Error('Canvas'),canvas); return; }
      ctx.drawImage(image as HTMLImageElement,0,0);
      if (bands) {
        const tile = ctx.getImageData(0,0,256,256);
        tintPan(tile.data,x,y,bands);
        ctx.putImageData(tile,0,0);
      }
      canvas.complete = true;
      done(undefined,canvas);
    });
    return canvas;
  };
  return layer;
}
