"""Local SPOT 5 audit. Run from repo root with Python 3.12, Pillow and numpy.
Needs extracted DIMAP scene, control.npy and cached Wayback metadata in work/celestun.
No tile downloads or edits to the municipal reference grid.
"""
import csv
import hashlib
import json
import shutil
from datetime import datetime, timezone
from pathlib import Path
from xml.etree import ElementTree
import numpy as np
from PIL import Image

work = Path('work/celestun')
scene = work / 'spot-original/SCENE01'
out = work / 'validacion-spot'
out.mkdir(exist_ok=True)
data = Path('public/data/municipalities/celestun')
read = lambda file: json.loads(file.read_bytes())
spot = read(data / 'spot-2011-04-23.json')
grid = read(data / 'reference-2011-20261217.json')
guides = read(data / 'visible-shore-review.json')
survey = read(data / 'shoreline-2025.json')
def index(doc):
    items = {p['profile']:p for p in doc['profiles']}
    assert len(items) == len(doc['profiles'])
    return items
S,G,V,T = map(index, (spot,grid,guides,survey))
assert len(S) == 100 and S.keys() == V.keys() == {i for i in G if not G[i]['fixed']}
assert spot['date'] == '2011-04-23'
meta = ElementTree.parse(scene/'METADATA.DIM')
assert meta.findtext('.//IMAGING_DATE') == spot['date']
assert meta.findtext('.//HORIZONTAL_CS_CODE').lower() == 'epsg:4326'
assert meta.findtext('.//BAND_DESCRIPTION') == 'PAN'
special = {v.findtext('SPECIAL_VALUE_TEXT'):int(v.findtext('SPECIAL_VALUE_INDEX')) for v in meta.findall('.//Special_Value')}
assert special['SATURATED']==255 and special['NODATA']==0
assert ElementTree.parse(scene/'INFO.XML').findtext('.//freeCloudPercent') == '100'
Image.MAX_IMAGE_PIXELS=145000000
with Image.open(scene/'IMAGERY.TIF') as image:
    raw=np.asarray(image)
assert raw.shape == (12000,12000) and raw.dtype == np.uint8
with (scene/'IMAGERY.TIF').open('rb') as tif:
    assert hashlib.file_digest(tif,'sha256').hexdigest() == '4a7ba154eec5293bc5a4392a45feb87f47c892ed848d43ef14d1ff8baf877841'
print('PAN',raw.shape,raw.dtype,raw.min(),raw.max(), 'NODATA', (raw==0).sum())

# Refit the existing local registration with the original split, without using shoreline points.
z=256*2**16
def project(q):
    lon,lat=q[...,0],q[...,1]
    return np.stack([(lon+180)/360, (1-np.arcsinh(np.tan(np.radians(lat)))/np.pi)/2],-1)*z
center=project(np.array(G['SC-4-0-260']['nominal']))[0]
def basis(x):
    t=(x-center)/4000
    return np.stack([np.ones_like(t),t,t*t],-1)
controls=np.load(work/'control.npy')
ctrl=controls[(controls[:,1]==26334)&(controls[:,7]>.42)&(np.linalg.norm(controls[:,5:7]-[37,15],axis=1)<5)]
test=ctrl[:,0]%5==0
keep=~test
design=basis(ctrl[:,3])
for _ in range(4):
    beta=np.linalg.lstsq(design[keep],ctrl[keep,5:7],rcond=None)[0]
    err=np.linalg.norm(design@beta-ctrl[:,5:7],axis=1)*40075016.68557849/z*np.cos(np.radians(21.05))
    keep=(~test)&(err<3.6)
rmse=np.sqrt(np.mean(err[test]**2))
assert (keep.sum(),test.sum(),round(rmse,3))==(183,42,2.307)
print('Check points',test.sum(),'RMSE',rmse)
model=meta.find('.//Direct_Location_Model')
coeff=np.array([[float(v.text) for v in model.find(k)] for k in ('lc_List','pc_List')])
def pixel(q):
    pos=project(q)
    u,v=(pos+basis(pos[...,0])@beta).T/z
    target=np.stack([u*360-180,np.degrees(np.arctan(np.sinh(np.pi*(1-2*v))))],-1)
    inv=np.linalg.inv(coeff[:,1:3])
    rc=(target-coeff[:,0])@inv.T
    for _ in range(6):
        r,c=rc.T
        rc=(target-coeff[:,0]-np.stack([r*r,r*c,c*c],-1)@coeff[:,3:].T)@inv.T
    return rc-1

def metric(q):
    lat=np.radians(q[1])
    e=.0066943799901413165
    d=1-e*np.sin(lat)**2
    return np.pi/180*6378137*np.array([np.cos(lat),(1-e)/d])/np.sqrt(d)

# Recheck actual recent capture dates against both metadata scales at each endpoint.
cache={}
def inside(q,ring):
    x,y=q
    a,b=ring[:-1].T
    c,d=ring[1:].T
    ix=(b>y)!=(d>y)
    return np.count_nonzero(x < a[ix]+(c[ix]-a[ix])*(y-b[ix])/(d[ix]-b[ix]))%2
def dates(q,release,level):
    key=(release,level)
    if key not in cache:
        doc=read(work/f'm{release}-{level}.json')
        assert not doc.get('exceededTransferLimit')
        cache[key]=[(datetime.fromtimestamp(f['attributes']['SRC_DATE2']/1000,timezone.utc).date().isoformat(),
                     [np.array(r) for r in f['geometry']['rings']]) for f in doc['features']]
    return {day for day,rings in cache[key] if sum(inside(q,r) for r in rings)%2}

# Test native pixel centers, without interpolation or contrast enhancement.
# Two 15 m strips, 35 m wide, 5 m away from the proposed shoreline.
def sample(q,axis):
    a,b=axis
    mat=np.array([[a,b],[-b,a]])/metric(q)
    rc=pixel(q)
    rows,cols=np.mgrid[-26:27,-26:27]+np.rint(rc).astype(int)[:,None,None]
    frame=np.stack([rows,cols],-1)
    assert (frame>=0).all() and (frame<12000).all()
    jac=(pixel(q+mat*10)-pixel(q-mat*10))/20
    along,cross=((frame-rc)@np.linalg.inv(jac)).transpose(2,0,1)
    vals=raw[rows,cols]
    result=[]
    for sign in [1,-1]:
        strip=vals[(abs(cross)<=17.5)&(along*sign>=5)&(along*sign<=20)]
        assert len(strip)>=10 and strip.min()>0
        result.append(round(float(np.mean(strip==255))*100,1))
    # Native DN sampled by nearest neighbour on a 2 m display grid. Sea at top.
    y,x=np.mgrid[50:-51:-2,50:-51:-2]
    r,c=np.rint(pixel(q+np.stack([y,x],-1).reshape(-1,2)@mat)).astype(int).T
    return result,raw[r,c].reshape(51,51)

def display_tiles(point,release,axis):
    # Copy cached images as-is for local display only. Project WGS84 to native zoom 18.
    a,b=axis
    x,y=project(point)*4
    u,v=metric(point)
    sx=4*z/(360*u)
    sy=4*z/(360*v*np.cos(np.radians(point[1])))
    matrix=np.array([[b*sx,-a*sx],[a*sy,b*sy]])
    d=50*np.sum(np.abs(matrix),axis=1)
    tiles=[]
    for i in range(int((x-d[0])//256),int((x+d[0])//256)+1):
        for j in range(int((y-d[1])//256),int((y+d[1])//256)+1):
            name=f'{release}-18-{j}-{i}.jpg'
            shutil.copyfile(work/name,out/name)
            tiles.append([name,i*256-x,j*256-y])
    return dict(matrix=np.linalg.inv(matrix).ravel().tolist(),tiles=tiles)

rows=[]
chips=[]
for i in S:
    p,r,v=G[i],T[i],V[i]
    assert v['previous']==S[i]['locator'] and r['reference']==v['locator']
    assert r['axis']==p['axis']['seaward_unit_east_north'] and r['release']==p['recent_release']
    assert dates(r['endpoint'],r['release'],5)==dates(r['endpoint'],r['release'],6)=={r['date']}
    q=np.array(v['locator'])
    h=np.array(S[i]['locator'])
    axis=np.array(r['axis'])
    assert abs(np.linalg.norm(axis)-1)<1e-6
    (water,sand),chip=sample(h,axis)
    (gw,gs),_=sample(q,axis)
    chips.append(chip)
    # A saturated median on either side precludes direct validation of contrast.
    # A pass here would still require visual review (foam, vegetation and wet sand).
    reason='Saturación' if max(water,sand)>=50 else 'Revisar contraste'
    current='2024' if r['date'][:4]!='2025' else 'Nube' if 'Nube' in r['pending'] else '2025'
    def vector(point):
        return (np.array(point)-h)*metric(h)@np.array([axis,[axis[1],-axis[0]]]).T
    dy,dx=vector(r['endpoint'])
    gy,gx=vector(q)
    assert abs(dx-gx)<.1
    if reason=='Revisar contraste' and i=='SC-4-0-217':
        reason='Contraste discontinuo'
    accuracy=next(f['accuracy_m'] for f in survey['sources'] if f['date']==r['date'] and f['release']==r['release'])
    stress=spot['calibration']['validation_p90_m']+r['tracing_uncertainty_m']+accuracy+rmse+abs(dx)
    rows.append(dict(profile=i,base=spot['date'],recent=r['date'],support=v['support_date'],status=current,
        sea_pct=water,land_pct=sand,guide_sea_pct=gw,guide_land_pct=gs,reason=reason,
        spot_lon=h[0],spot_lat=h[1],guide_lon=q[0],guide_lat=q[1],end_lon=r['endpoint'][0],end_lat=r['endpoint'][1],
        guide_x=round(float(gx),2),guide_y=round(float(gy),2),end_x=round(float(dx),2),end_y=round(float(dy),2),
        projected_m=round(float(dy),2) if current=='2025' else None,
        tracing_m=r['tracing_uncertainty_m'],note=r['note'],included=False,
        sensitivity_m=round(float(stress),2) if current=='2025' else None,release=r['release']))
for k in ('status','reason','sea_pct','land_pct','guide_sea_pct','guide_land_pct'):
    vals=[q[k] for q in rows]
    print(k, {v:vals.count(v) for v in set(vals)} if k in ('status','reason') else (min(vals),np.median(vals),max(vals),sum(v>=50 for v in vals)))
print([(r['profile'],r['sea_pct'],r['land_pct']) for r in rows if r['reason']!='Saturación'])
with (out/'perfiles.csv').open('w',encoding='utf-8-sig',newline='') as csvfile:
    writer=csv.DictWriter(csvfile,fieldnames=list(rows[0]))
    writer.writeheader()
    writer.writerows(rows)
for row in rows:
    row.update(display_tiles(np.array([row['spot_lon'],row['spot_lat']]),row['release'],T[row['profile']]['axis']))
(out/'audit.json').write_text(json.dumps(rows,ensure_ascii=False),encoding='utf8')
Image.fromarray(np.vstack(chips)).save(out/'pan.png')
shutil.copyfile(Path(__file__).with_name('celestun-spot-preview.html'),out/'index.html')
