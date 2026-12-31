"""Build a georegistered RGB+NIR reflectance grid for Tizimín's 2011 display.
Requires rasterio, scipy and numpy. Run from the project root. Only Landsat
statistics are stored. The panchromatic tiles stay with the imagery provider.
"""
import json
import warnings
from pathlib import Path
from urllib.request import urlopen

import numpy as np
import rasterio as rio
from rasterio.warp import transform
from rasterio.windows import from_bounds
from scipy.ndimage import distance_transform_edt, map_coordinates

DEST = Path("public/data/municipalities/tizimin")
PC = "https://planetarycomputer.microsoft.com/api"
SCENES = {"LT05": ["0106", "0122", "0327", "0428"],
          "LE07": ["0130", "0215", "0303", "0319", "0404", "0420",
                   "0506", "0522", "0826", "0911", "0927"]}
BANDS = ["red", "green", "blue", "nir08"]
# NW corner at tile 33642,57510 in XYZ level 17. Eight cells per tile.
u, v = np.meshgrid(33642*8 + np.arange(256) + .5, 57510*8 + np.arange(176) + .5)
lon = u / 2**20 * 360 - 180
lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2*v/2**20))))
xy = np.array(transform("EPSG:4326", "EPSG:32616", lon.ravel(), lat.ravel())).reshape(2, *u.shape)


def sample(arr, affine, band):
    x, y = ~affine * xy
    return map_coordinates(arr, [y-.5, x-.5], order=0 if band == "qa_pixel" else 1)


def build(reader):
    readings = []
    for sensor, dates in SCENES.items():
        for day in dates:
            scene = f"{sensor}_L2SP_019045_2011{day}_02_T1"
            bands = reader(scene)
            valid = (bands["qa_pixel"] & 63) == 0
            r = np.stack([bands[k] for k in BANDS], -1) * .0000275 - .2
            valid &= (r.min(-1) > -.045) & (r.max(-1) < .75)
            readings.append(np.where(valid[:, :, None], r, np.nan))
    with warnings.catch_warnings():
        warnings.filterwarnings("ignore", "All-NaN slice encountered")
        median = np.nanmedian(readings, axis=0)
    missing = np.isnan(median[:, :, 0])
    print("Cells without a clear observation:", missing.sum(), "/", missing.size)
    # Only transfer hue across gaps. No imputation of shoreline positions.
    nearest = distance_transform_edt(missing, return_distances=False, return_indices=True)
    values = median[tuple(nearest)]
    np.clip(np.rint(values * 500), 0, 255).astype("uint8").tofile(DEST / "landsat-color-2011.bin")


if __name__ == "__main__":
    with urlopen(PC + "/sas/v1/token/landsateuwest/landsat-c2", timeout=30) as response:
        token = json.load(response)["token"]

    def read_scene(scene):
        with urlopen(PC + "/stac/v1/collections/landsat-c2-l2/items/" + scene, timeout=30) as response:
            assets = json.load(response)["assets"]
        out = {}
        x, y = xy
        for band in BANDS + ["qa_pixel"]:
            with rio.open(assets[band]["href"] + "?" + token) as src:
                assert src.crs.to_epsg() == 32616
                win = from_bounds(x.min()-100, y.min()-100, x.max()+100, y.max()+100,
                                  src.transform).round_offsets().round_lengths()
                out[band] = sample(src.read(1, window=win), src.window_transform(win), band)
        return out

    with rio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_TIMEOUT=30, GDAL_HTTP_MAX_RETRY=2):
        build(read_scene)
