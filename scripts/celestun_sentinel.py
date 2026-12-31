"""From repo root: python scripts/celestun_sentinel.py (numpy, rasterio, Pillow).
Rebuild the 24 profiles with 2024 imagery and the cloud-covered 179.
"""
from pathlib import Path
import json, math, functools, urllib.request
import numpy as np
from PIL import Image
import rasterio as rio
from rasterio.warp import transform, reproject, Resampling
from rasterio.windows import from_bounds
from rasterio.transform import from_bounds as affine
W = Path("work/celestun")
D = Path("public/data/municipalities/celestun")
def read(p): return json.loads(p.read_text(encoding="utf8"))
scene = "S2B_15QYD_20250312_0_L2A"
mx = read(D/"spot-mx-2011.json")
profiles = {p["profile"]:p for p in mx["profiles"]}
marks = [p for p in mx["profiles"] if p["date"]=="2024-03-30" or p["profile"]=="SC-4-0-179"]
assert len(marks)==25
pts=np.array([m["reference"] for m in marks])

def axis_point(p, a, d):
    phi = math.radians(p[1])
    w = 1 - 0.00669437999014*math.sin(phi)**2
    deg = 6378137*math.pi/180
    return [p[0]+d*a[0]*math.sqrt(w)/(deg*math.cos(phi)), p[1]+d*a[1]*w**1.5/(deg*(1-0.00669437999014))]

W.mkdir(parents=True,exist_ok=True)
catalogue = "https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a/items/"+scene
item=W/"s2item.json"
if not item.exists():
    item.write_bytes(urllib.request.urlopen(catalogue,timeout=45).read())
f=read(item)
assert f["id"]==scene and f["properties"]["earthsearch:boa_offset_applied"]
assert f["properties"]["datetime"][:10]=="2025-03-12"
@functools.lru_cache(None)
def load(k):
    stem=W/(scene+"-north-"+k)
    if not stem.with_suffix(".npy").exists():
        with rio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR"):
            with rio.open("/vsicurl/"+f["assets"][k]["href"]) as src:
                x,y=np.array(transform("EPSG:4326",src.crs,*pts.T))
                win=from_bounds(x.min()-200,y.min()-200,x.max()+200,y.max()+200,src.transform).round_offsets().round_lengths()
                vals=src.read(window=win)
                stem.with_suffix(".json").write_text(json.dumps(dict(crs=str(src.crs),bbox=src.window_bounds(win))))
                np.save(stem.with_suffix(".npy"),vals)
    info=read(stem.with_suffix(".json"))
    data=np.load(stem.with_suffix(".npy"))[0]
    assert info["crs"]=="EPSG:32615"
    bounds=info["bbox"]
    scale=20 if k in ("swir16","scl") else 10
    assert (bounds[2]-bounds[0],bounds[3]-bounds[1])==(data.shape[1]*scale,data.shape[0]*scale)
    if k!="scl":
        data=np.where(data==0,np.nan,data.astype(float)/10000)
    return data, bounds
def sample(k, points):
    a,(left,bot,right,top)=load(k)
    x,y=transform("EPSG:4326","EPSG:32615",*np.array(points).T)
    u=(np.array(x)-left)*a.shape[1]/(right-left)
    v=(top-np.array(y))*a.shape[0]/(top-bot)
    if k=="scl": return a[v.astype(int),u.astype(int)]
    i=(u-.5).astype(int); j=(v-.5).astype(int)
    assert min(i)>=0 and min(j)>=0 and max(i)<a.shape[1]-1 and max(j)<a.shape[0]-1
    fx=u-i-.5;fy=v-j-.5
    return ((1-fx)*a[j,i]+fx*a[j,i+1])*(1-fy)+((1-fx)*a[j+1,i]+fx*a[j+1,i+1])*fy

# Sample from open water toward land. The interpolation locates the crossing
# on the fixed WGS84 axis, it does not improve the sensor's spatial resolution.
dists=np.arange(60,-71,-1)
def crossing(values):
    wet=np.nanmedian(values[:16])
    dry=np.nanpercentile(values[15:],95)
    assert dry-wet>.10 and wet<.1
    threshold=(wet+dry)/2
    j=next(i for i in range(16,len(values)-7) if np.all(values[i:i+8]>=threshold))
    assert values[j-1]<threshold
    return round(float(dists[j-1]-(threshold-values[j-1])/(values[j]-values[j-1])),2)

rows=[]
for m in marks:
    p=profiles[m['profile']]
    origin=p['reference']
    assert p['axis']==m['axis'] and origin==m['reference']
    coords=[axis_point(origin,p['axis'],d) for d in dists]
    b8=sample('nir',coords)
    b11=sample('swir16',coords)
    green=sample('green',coords)
    distance=crossing(b8)
    swir=crossing(b11)
    index=np.abs(dists-distance)<12
    assert np.isfinite(b8[index]).all() and np.isfinite(b11[index]).all()
    assert not np.isin(sample('scl',coords)[index],[0,1,3,8,9,10,11]).any()
    assert abs(distance-swir)<10
    # Independent green/infrared boundary check. Do not select a later inland edge.
    ndwi=float(dists[np.where((b8>=green)&(dists<40))[0][0]])
    assert abs(distance-ndwi)<20
    tip=axis_point(origin,p['axis'],distance)
    rows.append(dict(profile=m['profile'],reference=origin,axis=p['axis'],endpoint=[round(c,10) for c in tip],
                     b08_m=distance,b11_m=swir,ndwi_m=ndwi,spread_m=round(max(abs(distance-swir),abs(distance-ndwi)),2)))
    print(m['profile'],distance,swir,ndwi)

# One transparent Web Mercator raster. Only the affected profiles receive the
# new photograph. Keep the immediately adjacent, unmarked transects clear.
red,box=load("red")
left,bottom,right,top=box
rgb=np.stack([load(k)[0] for k in ("red","green","blue")])
assert all(load(k)[1]==box for k in ("green","blue","nir"))
h,w=red.shape
# Display stretch on B04/B03/B02, with gentle highlight rolloff for sand.
v=np.nan_to_num(rgb,nan=0)
v=(v/(v+.19))**.77
level=np.mean(v,axis=0)
color=(level+.55*(v-level))*272+np.array([18,21,17])[:,None,None]
scl,scl_box=load("scl")
alpha=np.zeros((h,w))
reproject((~np.isin(scl,[0,1,3,8,9,10,11])).astype(float),alpha,
          src_transform=affine(*scl_box,scl.shape[1],scl.shape[0]),src_crs='EPSG:32615',
          dst_transform=affine(*box,w,h),dst_crs='EPSG:32615',resampling=Resampling.nearest)
alpha*=np.isfinite(rgb).all(axis=0)
# Project before rendering, to match the map at every zoom.
x,y=transform("EPSG:32615","EPSG:3857",[left,right,left,right],[bottom,bottom,top,top])
bounds=[min(x),min(y),max(x),max(y)]
width,height=round((max(x)-min(x))/3),round((max(y)-min(y))/3)
dest=affine(*bounds,width,height)
def warp(a,method):
    result=np.zeros((height,width),dtype=np.float32)
    reproject(a,result,src_transform=affine(*box,w,h),src_crs='EPSG:32615',
              dst_transform=dest,dst_crs='EPSG:3857',resampling=method)
    return result
u,v=np.meshgrid(min(x)+(np.arange(width)+.5)*dest.a,max(y)+(np.arange(height)+.5)*dest.e)
def fade(z):
    a=np.clip(z,0,1)
    return a*a*(3-2*a)
coverage=np.zeros_like(u)
along=np.zeros_like(u)
for p in rows:
    X,Y=transform("EPSG:4326","EPSG:3857",*[ [n] for n in p["reference"] ])
    factor=math.cos(math.radians(p["reference"][1]))
    dx,dy=(u-X[0])*factor,(v-Y[0])*factor
    a,b=p["axis"]
    # Accumulate overlapping windows before feathering the outer perimeter.
    # Taking the maximum alone leaves a translucent seam every 100 m.
    strip=fade((78-abs(dx*b-dy*a))/38)
    coverage+=strip
    along+=strip*fade((136-abs(dx*a+dy*b))/64)
opacity=along/np.maximum(1,coverage)
rgba=np.stack([*(warp(c,Resampling.cubic) for c in color),255*opacity*warp(alpha,Resampling.nearest)],axis=-1)
image="sentinel-2025-03-12.webp"
Image.fromarray(np.clip(rgba,0,255).round().astype('uint8')).save(D/image,lossless=True,method=6)
lon,lat=transform("EPSG:3857","EPSG:4326",[min(x),max(x)],[min(y),max(y)])
for p in rows:
    for key in ('reference','endpoint'):
        X,Y=transform('EPSG:4326','EPSG:3857',*[ [n] for n in p[key] ])
        i,j=(~dest)*(X[0],Y[0])
        assert rgba[int(j),int(i),3]>254
data=dict(date="2025-03-12",reference_date=mx['date'],provider="Copernicus Sentinel-2B (2025), datos modificados",
          scene=scene,source=f["properties"]["s2:product_uri"],catalogue_url=catalogue,resolution_m=10,
          image="/data/municipalities/celestun/"+image,bounds=[lon[0],lat[0],lon[1],lat[1]],
          display_note="Color natural B04, B03 y B02. Orilla estimada con infrarrojo cercano de 10 m por píxel. La marea y el oleaje afectan al borde visible.",
          method="Primer cruce sostenido del nivel medio local entre agua y arena en B08 sobre el eje fijo de 2011. Control con B11 y NDWI. Distancias positivas hacia el mar. El margen de revisión no es un intervalo estadístico.",
          profiles=rows)
(D/"sentinel-2025-03-12.json").write_text(json.dumps(data,ensure_ascii=False,indent=2)+"\n",encoding="utf8",newline="\n")
