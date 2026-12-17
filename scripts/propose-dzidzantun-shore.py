"""Offline Dzidzantún pilot. Requires numpy, Pillow and pyproj.

Run python scripts/propose-dzidzantun-shore.py from the project root.
Use --fetch to populate missing Wayback tiles and coverage in the work cache.
Only writes the optional proposal file. Manual observations are comparison
controls and their coordinates never enter the pixel classifier.
"""
import argparse
import json
import math
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

import numpy as np
from PIL import Image
from pyproj import Geod

DATA = Path('public/data/municipalities/dzidzantun')
WORK = Path('work/dzidzantun-2011')
TILES = 'https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile'
GEOD = Geod(ellps='WGS84')
# Positive distances run inland. Sample parallel transects one metre apart.
T = np.arange(-50, 76, .5)
B = np.arange(-12, 13)


def read(path):
    return path.read_text(encoding='utf8')


def cached(path, url, fetch):
    if not path.exists() and fetch:
        with urlopen(url, timeout=30) as response:
            raw = response.read()
        if path.suffix == '.json':
            payload = json.loads(raw)
            if not payload.get('features') or payload.get('exceededTransferLimit'):
                raise ValueError('Incomplete Esri coverage')
            raw = json.dumps(dict(query_url=url, features=payload['features'])).encode()
        path.write_bytes(raw)
    if not path.exists():
        raise FileNotFoundError(f'{path} missing. Run with --fetch to populate cache.')


def coverage(release, zoom, fetch):
    catalog = json.loads(read(Path('public/data/history/esri-local-captures.json')))
    metadata = next(x['metadataLayerUrl'] for x in catalog['items'] if x['releaseNum'] == release)
    url = f'{metadata}/{23-zoom}'
    params = dict(f='json', where='1=1', geometryType='esriGeometryEnvelope',
                  inSR=4326, outSR=4326, geometry='-89.069,21.365,-88.966,21.39',
                  outFields='SRC_DATE2,NICE_DESC,SRC_DESC,SAMP_RES,SRC_ACC',
                  spatialRel='esriSpatialRelIntersects', geometryPrecision=9, returnGeometry='true')
    path = WORK / f'coverage-{release}-{zoom}.json'
    cached(path, url + '/query?' + urlencode(params), fetch)
    data = json.loads(read(path))
    if not data['query_url'].startswith(url + '/query?'):
        raise ValueError('Coverage edition mismatch')
    return [(datetime.fromtimestamp(f['attributes']['SRC_DATE2']/1000, timezone.utc).date().isoformat(),
             [np.array(r) for r in f['geometry']['rings']], f['attributes'], url)
            for f in data['features']]


def dates(footprints, point):
    x, y = point
    hits = []
    for date, rings, _, _ in footprints:
        crossings = 0
        for ring in rings:
            u, v = ring[:-1].T
            a, b = ring[1:].T
            m = (v > y) != (b > y)
            crossings += np.count_nonzero(x < u[m] + (y-v[m])*(a[m]-u[m])/(b[m]-v[m]))
        if crossings % 2:
            hits.append(date)
    return hits


def capture_bounds(p, levels):
    # Only label the centre inside a box containing no footprint boundary.
    x, y = p
    for radius in (.00055, .00025, .00005):
        w, s, e, n = x-radius, y-radius, x+radius, y+radius
        for ring in (ring for level in levels for _, rings, _, _ in level for ring in rings):
            lo = np.minimum(ring[:-1], ring[1:])
            hi = np.maximum(ring[:-1], ring[1:])
            if np.any((lo[:, 0] <= e) & (hi[:, 0] >= w) & (lo[:, 1] <= n) & (hi[:, 1] >= s)):
                break
        else:
            return [round(v, 10) for v in (w, s, e, n)]
    return []


def world(lon, lat, zoom):
    edge = 256 * 2**zoom
    return np.array([(lon+180)/360, (1-math.asinh(math.tan(math.radians(lat)))/math.pi)/2])*edge


@lru_cache(maxsize=16)
def tile(zoom, j, i, fetch):
    path = WORK / f'26334-{zoom}-{j}-{i}.jpg'
    cached(path, f'{TILES}/26334/{zoom}/{j}/{i}', fetch)
    with Image.open(path) as image:
        if image.size != (256, 256):
            raise ValueError(path)
        return np.asarray(image.convert('RGB'))


def transect(p, theta, zoom, fetch):
    q = world(*p, zoom)
    def step(angle):
        end = GEOD.fwd(*p, angle, 100)[:2]
        return (world(*end, zoom)-q)/100
    coords = q + T[:, None, None]*step(theta+180) + B[None, :, None]*step(theta+90)
    # Bilinear sampling at pixel centres across tile boundaries.
    xy = coords.reshape(-1, 2)-.5
    left, top = np.floor(xy.min(axis=0)/256).astype(int)
    right, bottom = np.floor((xy.max(axis=0)+1)/256).astype(int)
    image = np.vstack([np.hstack([tile(zoom, j, i, fetch) for i in range(left, right+1)])
                       for j in range(top, bottom+1)])
    xy -= [left*256, top*256]
    x, y = xy.astype(int).T
    fx, fy = (xy-xy.astype(int)).T[:, :, None]
    rgb = ((1-fy)*((1-fx)*image[y,x]+fx*image[y,x+1]) +
           fy*((1-fx)*image[y+1,x]+fx*image[y+1,x+1]))
    return rgb.reshape(len(T), len(B), 3)


# Local RGB rules vary with illumination, wrack and foam in each acquisition.
# Require a persistent transition over 3 m rather than a single bright pixel.
def detect(rgb, date):
    r, g, b = rgb.transpose(2, 0, 1)
    warm = r - g
    if date == '2025-09-14':
        score = np.minimum((b-112)/32, (g-150)/42)
    elif date == '2025-06-07':
        score = (warm-19)/9
    elif date == '2024-11-30':
        score = np.minimum((warm-31)/8, (b-60)/28)
    elif date == '2020-04-22':
        score = np.minimum((b-120)/22, (warm-2)/14)
    elif date == '2023-09-27':
        score = np.minimum((warm-16)/8, (g-56)/28)
    else:
        raise ValueError(f'No calibrated rule for {date}')
    c = np.cumsum(np.clip(score, -1, 1), axis=0)
    ok = (c[6:] - c[:-6]) > 0
    if date == '2025-09-14':
        band = np.maximum.reduce([np.pad(warm[:-k], ((k, 0), (0, 0)), constant_values=-255)
                                  for k in range(1, 15)])
        ok &= band[3:-3] > 24
    j = ok.argmax(0) + 3
    if date == '2024-11-30':
        # Where two bands are visible, prefer the wet edge on the seaward side.
        candidate = np.arange(len(T))[:, None]
        rise = np.roll(b, -3, axis=0) - np.roll(b, 3, axis=0)
        valid = ((candidate >= j-19) & (candidate <= j-4) & (candidate >= 3)
                 & (np.roll(b, -4, axis=0) > 115))
        peaks = np.where(valid, rise, -np.inf)
        j = np.where(peaks.max(0) > 42, peaks.argmax(0), j)
    return np.where(ok.any(0), T[j], np.nan)


def median(v):
    v = v[np.isfinite(v)]
    return float(np.median(v)) if len(v) else np.nan


def estimate(rgb, date):
    vals = detect(rgb, date)
    center = median(vals[9:16])
    overall = median(vals)
    if not np.isfinite(center) or abs(center-overall) > 5:
        center = overall
    return center, int(np.sum(abs(vals-center) <= 4))

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--fetch', action='store_true')
    args = parser.parse_args()
    WORK.mkdir(exist_ok=True, parents=True)
    ref = json.loads(read(DATA/'reference-2011-20261208.json'))
    manual = json.loads(read(DATA/'comparison-2025-20261210.json'))
    if manual['release'] != 26334 or ref['reference_source']['release'] != 11019:
        raise ValueError('Recalibrate for the new edition')
    controls = {s['profile']: s for s in manual['pending_profiles']}
    reviewed = {s['profile'] for s in manual['profiles']}
    historic = coverage(11019, 17, args.fetch)
    recent = [coverage(26334, z, args.fetch) for z in (18, 17)]
    sources = {date: dict(date=date, provider=a['NICE_DESC'], source=a['SRC_DESC'],
                          resolution_m=a['SAMP_RES'], accuracy_m=a['SRC_ACC'], metadata_layer_url=url)
               for date, _, a, url in recent[0]}
    skipped, proposals, errors, rejected = [], [], [], []
    for station in (s for g in ref['segments'] for s in g['stations']):
        profile = station['profile']
        if profile in reviewed:
            continue
        axis = station['axis']
        p = axis['comparison_origin']
        unit = axis['seaward_unit_east_north']
        theta = math.degrees(math.atan2(*unit))
        hits = dates(recent[0], p)
        if len(hits) != 1 or dates(recent[1], p) != hits:
            (rejected if profile in controls else skipped).append(profile)
            continue
        date = hits[0]
        d, count = estimate(transect(p, theta, 18, args.fetch), date)
        other, support = estimate(transect(p, theta, 17, args.fetch), date)
        # Two resolutions of the same photograph test stability, not positional accuracy.
        if not (count >= 13 and support >= 13 and abs(d-other) <= 3 and abs(d) < 44):
            (rejected if profile in controls else skipped).append(profile)
            continue
        endpoint = [round(v, 10) for v in GEOD.fwd(*p, theta, -d)[:2]]
        if any(dates(level, endpoint) != hits for level in recent):
            (rejected if profile in controls else skipped).append(profile)
            continue
        if profile in controls:
            row = controls[profile]
            obs = row['observation']
            if row['release'] != 26334 or obs['date'] != date or row['reference']['coordinate'] != p:
                rejected.append(profile)
                continue
            errors.append(GEOD.inv(*endpoint, *obs['endpoint'])[2])
            continue
        baseline = ref['reference_source']
        if any(dates(historic, point) != [baseline['date']] for point in (p, endpoint)):
            skipped.append(profile)
            continue
        proxy = math.hypot(baseline['accuracy_m'], sources[date]['accuracy_m'], d-other, .5)
        proposals.append(dict(profile=profile, release=26334, capture_bounds=capture_bounds(p, recent),
            reference=dict(coordinate=p, axis=unit, date=baseline['date'], status=station['status']),
            observation=dict(date=date, endpoint=endpoint, previous_coordinate=None,
                reviewed_tile_zooms=[17,18], along_reference_axis_m=-d, registration_proxy_m=round(proxy,2),
                support_18=count, support_17=support, scale_difference_m=abs(d-other))))
    audit = dict(controls=len(controls), compared=len(errors), rejected=rejected,
                 median_m=round(float(np.median(errors)),2) if errors else None,
                 p90_m=round(float(np.percentile(errors,90)),2) if errors else None,
                 maximum_m=round(max(errors),2) if errors else None)
    result = dict(reference_version=ref['version'], reference_release=11019, release=26334,
        method='Detección RGB experimental en 25 transectos paralelos. Se requiere coincidencia en los niveles 17 y 18. La incertidumbre combina registro y diferencia entre escalas. No incluye marea, oleaje ni errores al distinguir la arena del sargazo.',
        calibration=audit, sources={d:s for d,s in sources.items() if any(p['observation']['date']==d for p in proposals)},
        skipped=skipped, proposals=proposals)
    (DATA/'shore-proposals.json').write_text(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False)+'\n', encoding='utf8')
    print(len(proposals), skipped, audit)


if __name__ == '__main__':
    main()
