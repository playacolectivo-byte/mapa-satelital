import type {CoastalAlignedFrame} from './coastal-image-alignment.ts';
import {coastalLocalVector} from './coastal-100m-grid.ts';
import data from '../public/data/municipalities/tizimin/reference-2011.json' with {type:'json'};

type Position = [number, number];
export const tiziminStations = new Map(data.profiles.map(row => [row.profile, row]));
// Only report z17 inside the fully opaque part of the local pyramid. Beyond
// the review strip the regional overview keeps its own source metadata.
export function tiziminSourceLevel({lng,lat}:{lng:number;lat:number}, level:number) {
  if(level<10 || level>=17) return level;
  for(const {fixed} of data.profiles){
    const dx=(fixed[0]-lng)*104000, dy=(fixed[1]-lat)*111000;
    if(dx*dx+dy*dy<340*340) return 17;
  }
  return level;
}
export function tiziminReviewLocation(profile: string): Position | undefined {
  return tiziminStations.get(profile)?.fixed as Position | undefined;
}

export function tiziminReviewStart(search: string) {
  const params = new URLSearchParams(search);
  const id = params.get('profile') ?? params.get('perfil') ?? '';
  const year = Number(params.get('year'));
  const profile = tiziminStations.has(id) ? id : year === 2011 ? 'SC-11-0-100' : 'SC-9-0-138';
  const zoom = Number(params.get('zoom'));
  return {profile, center: tiziminReviewLocation(profile)!,
    zoom: [11,13,15,16,17,18,19].includes(zoom) ? zoom : 18,
    year: [2010,2011,2021,2025,2026].includes(year) ? year : 2026};
}

// Keep the dated observations intact. A previous mark at another longitude
// cannot be used as a measurement on the new transect.
export function tiziminReviewFrame(frame: CoastalAlignedFrame): CoastalAlignedFrame | null {
  const {year, release} = frame;
  const historic = year === 2010 || year === 2011;
  if (historic ? release !== data.release : release !== 26334 || ![2021,2025,2026].includes(year)) return null;
  let guides = 0;
  const features = data.profiles.map(row => {
    const origin = row.fixed as Position;
    const direct = row.source === 'WV01';
    const guide = !historic && row.guide?.date.startsWith(String(year) + '-') ? row.guide : null;
    const end: Position = guide ? [origin[0], guide.latitude] : origin;
    const delta = guide ? coastalLocalVector(origin,end)[1] : null;
    if (guide) guides++;
    return {
      type:'Feature' as const, id:row.profile,
      geometry:{type:'LineString' as const, coordinates:[origin,end]},
      properties:{
        profile_id:row.profile, municipality:data.municipality, year:historic ? Number(row.date.slice(0,4)) : year,
        baseline_year:2011, baseline_date:direct ? row.date : null, baseline_fixed:true,
        baseline_coordinate:origin, grid_spacing_m:data.spacing_m, grid_segment:row.segment, grid_chainage_m:row.chainage_m,
        tizimin_reference:true, backdrop_date:row.date, cloud_gap:row.cloud, landsat_count:row.checks.length,
        image_alignment_release:release, reference_only:!guide, photo_review_pending:!historic && !guide,
        estimated:!direct || !!guide, field_validated:false, direction_unresolved:true,
        photo_interpretation:historic && direct, delta_m:delta, scenario_delta_m:delta,
        guide_date:guide?.date, guide_controls:guide?.controls,
      },
    };
  });
  const direct = historic ? data.profiles.filter(row => row.source === 'WV01').length : 0;
  return {...frame,layer:{type:'FeatureCollection',features},summary:{...frame.summary,
    photoPositions:direct, spatialPositions:historic ? features.length-direct : guides,
    pendingPositions:historic ? 0 : features.length-guides, photoComparisons:0, modelLocators:features.length-direct}};
}
