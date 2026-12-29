"""SPOT 5, Celestún, 23 April 2011. Run at repository root with numpy, Pillow, scipy.
The DIMAP files, TIFFs and local tie points are kept outside Git under work/celestun.
"""
import sys,json,hashlib
from pathlib import Path
from xml.etree import ElementTree as ET
import numpy as np
from PIL import Image,TiffImagePlugin,ImageDraw
W=Path('work/celestun')
sys.path.append(str(W.parent/'dzidzantun-2011/spot-deps'))
from scipy import ndimage,signal
D=Path('public/data/municipalities/celestun')
out=W/'mx'
out.mkdir(exist_ok=True)
def read(p): return json.loads(p.read_bytes())
def table(file):
    return {int(p['profile'].split('-')[-1]):p for p in read(D/(file+'.json'))['profiles'] if p['profile'].startswith('SC-4-0-')}
G=table('reference-2011-20261217')
V=table('visible-shore-review')
T=table('shoreline-2025')
S=table('spot-2011-04-23')
assert S.keys()==V.keys() and len(V)==100
ids=np.arange(177,359)
def loc(n):return np.array(G[n]['fixed'] or V[n]['locator'])
def axis(n):
    a,b=G[n]['axis']['seaward_unit_east_north']
    return np.array([[a,b],[b,-a]])
def metric(p):
    lat=np.radians(p[1])
    e=.0066943799901413165
    d=1-e*np.sin(lat)**2
    return np.pi/180*6378137*np.array([np.cos(lat),(1-e)/d])/np.sqrt(d)
def xy(n,sea,right):
    return loc(n)+np.stack(np.broadcast_arrays(sea,right),-1)@axis(n)/metric(loc(n))
def local(n,point):return ((point-loc(n))*metric(loc(n)))@axis(n).T
J=W/'spot-J/SCENE01'
A=W/'spot-original/SCENE01'
def load_mx():
    with open(J/'IMAGERY.TIF','rb') as f:
        assert hashlib.file_digest(f,'sha256').hexdigest()=='04283671558f6736c00dfe334654e5799e6795c270ff21429eb67c31b5ce6088'
        f.seek(0)
        d=TiffImagePlugin.ImageFileDirectory_v2(f.read(8))
        f.seek(d.next)
        d.load(f)
        assert d[270].split()==['XS3','XS2','XS1','SWIR'] and d[284]==2 and d[259]==1
        data=np.empty((4,6000,6000),np.uint8)
        for i,(offset,length) in enumerate(zip(d[273],d[279])):
            f.seek(offset)
            data[i//47,128*(i%47):128*(i%47+1)]=np.frombuffer(f.read(length),np.uint8).reshape(-1,6000)
        return data
mx=load_mx()
def model(folder):
    root=ET.parse(folder/'METADATA.DIM')
    assert root.findtext('.//IMAGING_DATE')=='2011-04-23'
    assert root.findtext('.//HORIZONTAL_CS_CODE').lower()=='epsg:4326'
    assert ET.parse(folder/'INFO.XML').findtext('.//freeCloudPercent')=='100'
    return np.array([[float(v.text) for v in root.find('.//Direct_Location_Model/'+k)] for k in ('lc_List','pc_List')])
cm,ca=model(J),model(A)
def pixel(q,coeff=cm):
    inv=np.linalg.inv(coeff[:,1:3])
    rc=(q-coeff[:,0])@inv.T
    for _ in range(5):
        r,c=rc[...,0],rc[...,1]
        rc=(q-coeff[:,0]-np.stack([r*r,r*c,c*c],-1)@coeff[:,3:].T)@inv.T
    return rc-1
z=256*2**16
def project(q):
    lon,lat=q[...,0],q[...,1]
    return np.stack([(lon+180)/360,(1-np.arcsinh(np.tan(np.radians(lat)))/np.pi)/2],-1)*z
def unproject(p):
    x,y=p[...,0]/z,p[...,1]/z
    return np.stack([x*360-180,np.degrees(np.arctan(np.sinh(np.pi*(1-2*y))))],-1)
def basis(q):
    x=(project(q)[...,0]-project(np.array(G[260]['nominal']))[0])/4000
    return np.stack([np.ones_like(x),x,x*x],-1)
def pan_target(q):
    # Quadratic fit and independent control split checked in audit-celestun-spot.py.
    return unproject(project(q)+basis(q)@np.array([[38.47258897,14.09638211],[.64835768,1.63653981],[-4.34349257,2.38217884]]))
def sample(a,rc,order=1):
    assert rc.min()>1 and rc.max()<a.shape[-1]-2
    return ndimage.map_coordinates(a,np.moveaxis(rc,-1,0),order=order,output=np.float32)
def correlate(a,b):
    b=b-b.mean()
    conv=lambda x,y:signal.fftconvolve(x,y,mode='valid')
    ones=np.ones_like(b,dtype=float)
    energy=conv(a*a,ones)-conv(a,ones)**2/b.size
    score=conv(a,b[::-1,::-1])/np.sqrt(np.maximum(energy,.01)*np.sum(b*b)+.001)
    j,i=np.unravel_index(score.argmax(),score.shape)
    if min(i,j,score.shape[1]-1-i,score.shape[0]-1-j)==0:return [0,0,0,0]
    v=score[j,i]
    sub=lambda m,n:(n-m)/(4*v-2*(m+n)+1e-9)
    dx=i+sub(score[j,i-1],score[j,i+1])-(score.shape[1]-1)/2
    dy=j+sub(score[j-1,i],score[j+1,i])-(score.shape[0]-1)/2
    score[max(0,j-4):j+5,max(0,i-4):i+5]=0
    return [dx*5,-dy*5,v,v-score.max()]
def tie():
    Image.MAX_IMAGE_PIXELS=145000000
    pan=np.asarray(Image.open(A/'IMAGERY.TIF'))
    controls=[]
    y,x=np.mgrid[260:-261:-5,-260:261:5]
    def hp(a):return ndimage.gaussian_filter(a,1.2)-ndimage.gaussian_filter(a,5)
    for n in ids[::3]:
        for depth in (310,630):
            p=xy(n,-depth,0)
            q=pan_target(p+np.stack([x,y],-1)/metric(p))
            ref=hp(sample(pan,pixel(q[22:-22,22:-22],ca)))
            rc=pixel(q)
            target=hp(.5*sample(mx[1],rc)+.5*sample(mx[2],rc))
            controls.append([n,depth,*p,*correlate(target,ref)])
    np.save(out/'registration.npy',controls)
if not (out/'registration.npy').exists():tie()
ctrl=np.load(out/'registration.npy')
if __name__=='__main__':
    for b in mx:print(b.min(),b.max(),np.mean(b==255),np.mean(b==0))
    print(np.percentile(ctrl[:,4:],[5,25,50,75,95],axis=0))
    print(ctrl[::10,[0,4,5,6,7]].round(2))

good=(ctrl[:,6]>.75)&(ctrl[:,7]>.06)
test=good & ((ctrl[:,0]-177)%12==0)
train=good & ~test
design=basis(ctrl[:,2:4])
beta=np.linalg.lstsq(design[train],ctrl[train,4:6],rcond=None)[0]
errors=np.linalg.norm((design@beta-ctrl[:,4:6])[test],axis=1)
rmse=np.sqrt(np.mean(errors**2))
def aligned(n,y,x):
    q=xy(n,y,x)
    return pixel(pan_target(q)+basis(q)@beta/metric(loc(n)))
Y=np.arange(80,-81,-1)
X=np.arange(-30,31,2)
rc=np.stack([aligned(n,Y[:,None],X) for n in ids])
bands=np.stack([sample(b,rc) for b in mx])
med=np.median(bands[:,:,:,8:23],axis=-1)
known=np.array([n not in V for n in ids])

# Edge of the first sand band, not the peak brightness inland.
# In-band gradient only. No inter-band ratios or absolute reflectance from DN.
def detect(curves):
    a=ndimage.gaussian_filter1d(curves.astype(float),4,axis=-1)
    g=np.gradient(a,axis=-1)
    peak=35+g[...,35:126].argmax(axis=-1)
    at=lambda arr,j:np.take_along_axis(arr,j[...,None],axis=-1)[...,0]
    return Y[peak],at(a,peak+10)-at(a,peak-10)
position,contrast=detect(med[[0,3]])
sides=np.stack([detect(np.median(bands[0,:,:,j:j+5],axis=-1))[0] for j in (7,13,19)])
shift=.7*position[0]+.3*position[1]
agree=abs(position[0]-position[1])
spread=np.ptp(sides,axis=0)
def reject(i):
    n=ids[i]
    # Inspection of the oriented infrared strips. Even agreeing bands can
    # follow a bright offshore patch instead of a continuous strip of beach.
    if n in (205,207,208,209,210,211,212,221,229,247,248,249,250,251,252,253):
        return 'Brillo irregular sobre el agua'
    if max(abs(position[:,i]))>=40:return 'Borde fuera de la ventana'
    if agree[i]>10:return 'Desacuerdo entre bandas'
    if spread[i]>12:return 'Borde discontinuo'
    if contrast[0,i]<40 or contrast[1,i]<25:return 'Contraste bajo'
    q=rc[i,abs(Y-shift[i])<=10,9:22]
    r,c=np.unique(np.rint(q.reshape(-1,2)).astype(int),axis=0).T
    if np.any(np.isin(mx[[0,3]][:,r,c],[0,255])):return 'Saturación o dato ausente'
    return ''


# Cross-shore reads in metres relative to the auxiliary guide. Inspected
# the central 30 m, both flanks and neighbours. Keep ambiguous rises separate
# from the 65 observations used in the sensitivity analysis.
READS = {
    191:5, 204:17, 205:15, 207:12, 208:21, 209:26, 210:26, 212:20,
    216:-2, 217:6, 218:14, 220:6, 221:18, 223:-7, 225:-4, 226:4,
    228:12, 229:20, 234:11, 235:16, 236:16, 237:-8, 240:17, 243:20,
    244:18, 246:14, 247:19, 248:20, 249:10, 250:7, 251:20, 252:20, 253:21,
}
AMBIGUOUS = {208,209,210,212,221,229,248,251,252,253}

def distance(a,b):
    return float(np.linalg.norm((a-b)*metric((a+b)/2)))

def station_grid():
    from scipy.optimize import brentq
    assert set(READS)|{211,311} == {n for n in V if reject(n-177)}
    # 211 is saturated even offshore. Intersect the segment through the
    # adjacent estimates with 211's normal, never fit the white patch.
    a,b=[local(211,xy(n,READS[n],0)) for n in (210,212)]
    assert a[1]>0>b[1]
    offsets={**READS,211:a[0]-a[1]*(b[0]-a[0])/(b[1]-a[1])}
    grid={n:loc(n) for n in V if n>257}
    prev=loc(258)
    for n in range(257,176,-1):
        # Shift the station tangentially only. Keep each original measured
        # transect and its 2025 endpoint independent of the spacing grid.
        assert 'mark' not in V[n]
        sea=offsets.get(n,shift[n-177])
        right=brentq(lambda x:distance(prev,xy(n,sea,x))-100,-25,25)
        grid[n]=prev=xy(n,sea,right).round(10)
    assert max(abs(distance(grid[n],grid.get(n+1,loc(n+1)))-100) for n in range(177,258))<.001
    assert all(np.array_equal(grid[n],loc(n)) for n in V if 'mark' in V[n])
    return grid

def stretch(n):
    strip=.75*bands[0,n-177]+.25*bands[3,n-177]
    lo=np.clip(np.median(strip[Y>=50]),85,175)
    return lo,np.clip(np.percentile(strip[abs(Y)<=30],95),lo+50,251)

def natural_view(n,pixels,limits=None):
    # Display only. SPOT lacks blue and the visible bands clip over water.
    # Stretch the infrared signal between offshore and bright beach samples.
    # The palette never uses the marked position or paints a shoreline.
    nir,red,green,swir=[sample(b,pixels) for b in mx]
    s=.75*nir+.25*swir
    lo,hi=stretch(n) if limits is None else limits
    def smooth(t):
        t=np.clip(t,0,1)
        return (t*t*(3-2*t))[...,None]
    def blend(a,b,t):return a+(b-a)*t
    u=(s-lo)/(hi-lo)
    sea=blend(np.array([58,104,95]),np.array([133,171,150]),smooth((u+.28)/.85))
    sand=blend(np.array([206,197,166]),np.array([250,240,214]),smooth((u-.32)/.72))
    forest=blend(np.array([37,65,52]),np.array([115,141,100]),smooth((green-80)/160))
    shore=blend(sea,sand,smooth((u-.30)/.37))
    rgb=blend(forest,shore,smooth((red-120)/114))
    return np.clip(rgb,0,255).astype('uint8')

def export():
    import csv, shutil
    from collections import Counter
    target=W/'validacion-spot'
    pan=read(target/'audit.json')
    assert len(pan)==len(V) and set(p['profile'] for p in pan)=={v['profile'] for v in V.values()}
    p90=float(np.percentile(abs(shift[known]),90))
    assert test.sum()==28 and rmse<1 and known.sum()==82
    registration=float(np.hypot(rmse,read(D/'spot-2011-04-23.json')['registration']['rmse_m']))
    preview=[]
    features=[]
    panels=[]
    grid=station_grid()
    stations=[]
    for p in pan:
        n=int(p['profile'].split('-')[-1])
        i=n-177
        assert [p['guide_lon'],p['guide_lat']]==V[n]['locator']==T[n]['reference']
        assert [p['end_lon'],p['end_lat']]==T[n]['endpoint']
        assert p['recent']==T[n]['date']
        reason=reject(i)
        ok=not reason
        recent=p['status']=='2025'
        # Same WGS84 transect as existing 2025 readout. No movement along the coast.
        endpoint,cross=local(n,T[n]['endpoint'])
        assert abs(cross)<.1
        estimate=xy(n,shift[i],0)
        d=float(endpoint-shift[i]) if recent and ok else None
        accuracy=next(s['accuracy_m'] for s in read(D/'shoreline-2025.json')['sources']
                      if s['date']==p['recent'] and s['release']==p['release'])
        limit=p90+registration+accuracy+p['tracing_m']
        # Also require the sign to survive each band's location independently.
        stable=d is not None and (np.all(endpoint-position[:,i]>limit) or np.all(endpoint-position[:,i]<-limit))
        verdict=('Avance' if d>0 else 'Retroceso') if stable else ('Sin dirección clara' if d is not None else
                'Revisar 2011' if not ok else 'Foto de 2024' if not recent and p['status']=='2024' else 'Nube en 2025')
        py,px=local(n,[p['spot_lon'],p['spot_lat']])
        assert not ok or abs(shift[i]-py)<35,(n,shift[i]-py)
        a=dict(profile=p['profile'],date_mx=p['base'],date_recent=p['recent'],recent_status=p['status'],support=p['support'],
            guide_lon=p['guide_lon'],guide_lat=p['guide_lat'],manual='mark' in V[n],
            mx_lon=round(float(estimate[0]),9) if ok else None,mx_lat=round(float(estimate[1]),9) if ok else None,
            end_lon=p['end_lon'],end_lat=p['end_lat'],nir_m=int(position[0,i]),swir_m=int(position[1,i]),
            nir_contrast=round(float(contrast[0,i]),1),swir_contrast=round(float(contrast[1,i]),1),spread_m=int(spread[i]),
            edge_ok=ok,observation=reason or 'Borde distinguible',offset_m=round(float(shift[i]),1) if ok else None,
            delta_m=round(d,2) if d is not None else None,stress_m=round(limit,2) if d is not None else None,
            stable=bool(stable),verdict=verdict,note=p['note'],preview='http://127.0.0.1:4175/#'+str(n))
        sy,sx=local(n,grid[n])
        def gap(k):
            if k not in G:return None
            return round(distance(grid[n],grid[k] if k in grid else loc(k)),3)
        method=('Marca manual conservada' if a['manual'] else
                'Interpolación entre 210 y 212' if n==211 else
                'Reflejo irregular · estimación por continuidad' if n in AMBIGUOUS else
                'Lectura estimada del borde' if n in READS else
                'Estación sobre el borde SPOT' if n<=257 else 'Guía auxiliar')
        a.update(station_lon=float(grid[n][0]),station_lat=float(grid[n][1]),station_method=method,
                 station_sea_m=round(float(sy),2),station_right_m=round(float(sx),2),
                 gap_prev_m=gap(n-1),gap_next_m=gap(n+1),review35=not ok)
        features.append(dict(type='Feature',geometry=dict(type='Point',coordinates=[a['mx_lon'],a['mx_lat']]) if ok else None,properties=a))
        stations.append(dict(type='Feature',geometry=dict(type='Point',coordinates=grid[n].tolist()),
                             properties={k:a[k] for k in ('profile','station_method','station_sea_m','station_right_m',
                                'gap_prev_m','gap_next_m','review35','edge_ok','manual','observation','preview')}))
        preview.append(dict(a,**{k:p[k] for k in ['tiles','matrix','guide_x','guide_y','end_x','end_y']},
                            station_x=round(float(sx-px),3),station_y=round(float(sy-py),3),
                            mx_y=round(float(shift[i]-py),2) if ok else None))
        y,x=np.mgrid[50:-51:-1,-50:51:1]
        pixels=aligned(n,y+py,x+px)
        panels.append(natural_view(n,pixels))
    print('Results',Counter(p['verdict'] for p in preview),Counter(p['observation'] for p in preview))
    print('2011 ok',sum(p['edge_ok'] for p in preview),'stable',[(p['profile'],p['delta_m']) for p in preview if p['stable']])
    print('2011 offset',np.percentile([abs(p['offset_m']) for p in preview if p['edge_ok']],[50,90,100]))
    print('tests',np.percentile(abs(shift[known]),[50,90]),registration)
    with (target/'revision-mx.csv').open('w',encoding='utf-8-sig',newline='') as file:
        writer=csv.DictWriter(file,fieldnames=list(features[0]['properties']))
        writer.writeheader()
        writer.writerows(f['properties'] for f in features)
    for name,obj in [('mx.json',preview),('orilla-mx.geojson',dict(type='FeatureCollection',features=features))]:
        (target/name).write_text(json.dumps(obj,ensure_ascii=False,allow_nan=False),encoding='utf8')
    assert len([p for p in preview if p['review35']])==35
    assert all(p['delta_m'] is None and not p['stable'] for p in preview if p['review35'])
    (target/'estaciones-2011.geojson').write_text(json.dumps(dict(type='FeatureCollection',features=stations),
        ensure_ascii=False,allow_nan=False),encoding='utf8')
    Image.fromarray(np.vstack(panels)).save(target/'natural-mx.png')
    template=Path(__file__).with_name('celestun-mx.html')
    if template.exists():shutil.copyfile(template,target/'index.html')
if __name__=='__main__':export()
