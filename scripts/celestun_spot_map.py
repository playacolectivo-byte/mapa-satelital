"""Build the Celestún review overlay from the local 2011 MX scene and dated survey."""
import datetime as dt
import json
from functools import lru_cache
from celestun_mx import (np, D, W, T, V, G, Image, natural_view, stretch, read, loc, project,
    unproject, local, xy, basis, pixel, pan_target, metric, beta, station_grid, reject, shift, position)
from scipy.spatial import cKDTree

@lru_cache(None)
def footprints(release, level):
    return [(dt.datetime.fromtimestamp(f['attributes']['SRC_DATE2']/1000,dt.timezone.utc).date().isoformat(),
             [np.asarray(ring) for ring in f['geometry']['rings']])
            for f in read(W/f'm{release}-{level}.json')['features']]

def inside(point, ring):
    x,y=point
    a,b=ring[:-1].T
    c,d=ring[1:].T
    i=(b>y)!=(d>y)
    return int(np.count_nonzero(x<a[i]+(y-b[i])*(c[i]-a[i])/(d[i]-b[i])))%2

def dates(point,release,level):
    return {date for date,rings in footprints(release,level) if sum(inside(point,r) for r in rings)%2}

def crossing(n,start):
    row=T[n]
    old=np.array(row['endpoint'])
    y,x=local(n,old)
    _,right=local(n,start)
    # The southern profiles have no lateral shift. Never borrow a crossing
    # from another date, a cloud or a different image edition.
    if abs(right-x)<.001 or n==179 or row['date'][:4]!='2025':
        return old,None
    sign=1 if right<x else -1
    for k in (n+sign,n-sign):
        if k not in T or k==179 or (T[k]['release'],T[k]['date'])!=(row['release'],row['date']):continue
        v,u=local(n,T[k]['endpoint'])
        if abs(u-x)<70:continue
        t=(right-x)/(u-x)
        assert abs(t)<.16
        return xy(n,y+t*(v-y),right).round(10),k
    raise ValueError(n)

def profiles(grid):
    results=[]
    for n in sorted(V):
        row=T[n]
        # The scaffold is independent of the measured intersection in the
        # southern groups. Keep manual sampling marks and the 311 estimate.
        start=grid[n] if n<=257 or n==311 else xy(n,shift[n-177],0).round(10)
        end,k=crossing(n,start)
        reason=reject(n-177)
        pending=('Nube sobre la orilla de 2025.' if n==179 else
                 'La toma reciente es de 2024.' if row['date'][:4]!='2025' else None)
        if not pending:
            assert abs(local(n,start)[1]-local(n,end)[1])<.001
            for level in (5,6):
                for q in [start,end]:
                    days=dates(q,row['release'],level)
                    if days!={row['date']}:
                        print('Footprint',n,level,days,row['date'])
                        pending='El eje cruza el límite entre tomas de fechas distintas.'
        results.append(dict(profile=row['profile'],station=grid[n].tolist(),reference=start.tolist(),
            prior_reference=row['reference'],prior_endpoint=row['endpoint'],axis=row['axis'],date=row['date'],
            release=row['release'],endpoint=None if pending else end.tolist(),pending=pending,
            neighbour=T[k]['profile'] if k else None,
            neighbour_endpoint=T[k]['endpoint'] if k else None,
            nir_m=int(position[0,n-177]),swir_m=int(position[1,n-177]),review_reason=reason or None,
            method='Interpolación entre 210 y 212' if n==211 else 'Marca auxiliar conservada del 311' if n==311 else
                   'Estimación por contraste y continuidad' if reason else 'Borde infrarrojo'))
    return results

def render(grid):
    # Regular Web Mercator pixels. Interpolate the stretch between stations,
    # feather only the edge of each strip, and keep verified Esri sites clear.
    line=np.array([project(grid.get(n,loc(n))) for n in range(177,354)])
    tree=cKDTree(line)
    limits=np.array([stretch(n) for n in range(177,354)])
    scale=40075016.686*np.cos(np.radians(21.05))/2**24
    left,top=np.floor(line.min(0)-115).astype(int)
    right,bottom=np.ceil(line.max(0)+115).astype(int)
    size=2
    width,height=(right-left)//size,(bottom-top)//size
    image=Image.new('RGBA',(width,height))
    for j in range(0,height,80):
        y,x=np.mgrid[j:min(j+80,height),:width]
        coords=np.stack([left+(x+.5)*size,top+(y+.5)*size],-1)
        dist,i=tree.query(coords)
        v=line[np.minimum(i+1,len(line)-1)]-line[np.maximum(0,i-1)]
        v/=np.linalg.norm(v,axis=-1)[...,None]
        along=np.sum((coords-line[i])*v,axis=-1)*scale
        across=np.sqrt(np.maximum((dist*scale)**2-along**2,0))
        s=i+177+along/100
        margin=np.maximum.reduce([np.minimum(s-a+.5,b+.5-s) for a,b in
                                   [(177,257),(294,302),(308,311),(318,320),(350,352)]])
        alpha=np.clip((margin+.25)*2,0,1)*np.clip((210-across)/120,0,1)
        mask=alpha>0
        if not mask.any():continue
        q=unproject(coords[mask])
        rc=pixel(pan_target(q)+basis(q)@beta/metric(loc(260)))
        levels=[np.interp(s[mask],np.arange(177,354),a) for a in limits.T]
        rgba=np.zeros((*x.shape,4),np.uint8)
        rgba[mask,:3]=natural_view(None,rc,levels)
        rgba[mask,3]=np.rint(255*alpha[mask])
        image.paste(Image.fromarray(rgba),(0,j))
    for i,(x,y) in enumerate(line):
        assert image.getpixel((int((x-left)/size),int((y-top)/size)))[3]==(255 if i+177 in V else 0)
    image.save(D/'spot-mx-2011.webp',quality=94,method=4)
    w,north=unproject(np.array([left,top]))
    e,south=unproject(np.array([left+width*size,top+height*size]))
    return [w,south,e,north]

if __name__=='__main__':
    grid=station_grid()
    rows=profiles(grid)
    print('Comparable',sum(not p['pending'] for p in rows))
    scene=read(D/'spot-2011-04-23.json')
    data=dict(date='2011-04-23',provider=scene['provider'],source='SPOT 5 HRG-2 J MX',resolution_m=10,
        image='/data/municipalities/celestun/spot-mx-2011.webp',bounds=render(grid),catalogue_url=scene['quicklook_url'],
        display_note='Color natural aproximado a partir de cuatro bandas sin azul. Los reflejos pueden confundirse con arena.',
        method='Malla WGS84 de 100 m. En el norte se ajustó el eje lateralmente y se intersectó con la orilla local de la misma toma de 2025. Al sur se conservó la malla de muestreo y se leyó el borde de abril en el eje original. La marca del 311 es una aproximación auxiliar de 2013.',
        uncertainty='El margen de revisión suma la diferencia P90 en 82 controles, el error de registro, la precisión reciente, el trazado y el ajuste lateral. Los perfiles dudosos no establecen dirección.',
        p90_m=12.25,registration_m=2.41,profiles=rows)
    (D/'spot-mx-2011.json').write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n',encoding='utf8',newline='\n')
