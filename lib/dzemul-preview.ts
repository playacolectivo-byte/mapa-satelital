import type { WaybackItem } from '@esri/wayback-core';
import type { CoastalAnalysisData } from './coastal-analysis.ts';
import type { CoastalPhotoOption } from './esri-coastal-photos.ts';
import { applyDzemulReferenceCorrections, type DzemulReferenceCorrection } from './dzemul-marked-reference.ts';
import correctionsJson from './generated/dzemul-reference-marks-20261202.json' with { type: 'json' };
import ledgerJson from './generated/dzemul-preview-photos.json' with { type: 'json' };

type Coordinate = [number, number];
type DatedPhoto = {
  date: string; year: number; provider: string; source: string;
  resolution_m: number; accuracy_m: number | null; release: number;
};
type Profile = {
  id: string;
  coordinate: Coordinate;
  reference: DatedPhoto;
  recent: DatedPhoto;
  referenceAccepted: boolean;
};

const profiles = ledgerJson.profiles as Profile[];
const methodUrl = '/data/shorelines/photo-alignment/coastal-audit-dzemul-20261113-method.md';

export function dzemulPhotoOptions(items: WaybackItem[], center: Coordinate): CoastalPhotoOption[] {
  const scale = Math.cos(center[1] * Math.PI / 180);
  let closest = profiles[0];
  let distance = Infinity;
  for (const profile of profiles) {
    const [lng, lat] = profile.coordinate;
    const candidate = ((lng - center[0]) * scale) ** 2 + (lat - center[1]) ** 2;
    if (candidate < distance) {
      closest = profile;
      distance = candidate;
    }
  }
  return [closest.reference, closest.recent].flatMap(photo => {
    const item = items.find(item => item.releaseNum === photo.release);
    if (!item) return [];
    return [{
      key: 'Dzemul:' + closest.id + ':' + photo.date,
      date: photo.date,
      year: photo.year,
      item,
      editions: [item],
      metadata: {
        date: Date.parse(photo.date + 'T00:00:00Z'), provider: photo.provider,
        source: photo.source, resolution: photo.resolution_m, accuracy: photo.accuracy_m ?? NaN,
      },
      reference: { name: 'Dzemul · ' + closest.id, coordinates: closest.coordinate, zoom: 17 },
      local: false,
      referenceOnly: photo.year === 2011,
    }];
  });
}

export function dzemulPreviewFrame(layer: CoastalAnalysisData, year: number, release: number): CoastalAnalysisData {
  const byId = new Map(layer.features.map(feature => [feature.properties.profile_id, feature]));
  const displayed: CoastalAnalysisData = {
    ...layer,
    features: profiles.map(profile => {
      const observed = byId.get(profile.id);
      const p = observed?.properties;
      const realPhotoPair = observed?.geometry.type === 'LineString' && p?.photo_interpretation === true &&
        p.baseline_year === 2011 && p.image_alignment_release === release &&
        typeof p.date_after === 'string' && p.date_after.startsWith(year + '-') &&
        (year !== 2011 || p.reference_only === true && p.date_before === p.date_after);
      if (realPhotoPair) {
        return { ...observed, properties: { ...p, preserve_observed_axis: true } };
      }
      const knownPhoto = year === 2011 ? profile.reference : profile.recent;
      return {
        type: 'Feature',
        id: profile.id,
        geometry: { type: 'Point', coordinates: profile.coordinate },
        properties: {
          profile_id: profile.id, municipality: 'Dzemul', year, baseline_year: 2011,
          baseline_fixed: profile.referenceAccepted, baseline_date: profile.referenceAccepted ? profile.reference.date : null,
          photo_date: knownPhoto.release === release ? knownPhoto.date : null,
          delta_m: null, scenario_delta_m: null, photo_interpretation: false,
          photo_review_pending: true, spacing_eligible: false, method_url: methodUrl,
          photo_review_note: profile.referenceAccepted
            ? 'La foto revisada de este perfil está en otra edición del mismo año. Acerca el mapa al perfil para consultarla.'
            : 'La auditoría de la foto del 1 de agosto de 2011 dejó pendiente el cruce entre la arena y el agua.',
        },
      };
    }),
  };
  return applyDzemulReferenceCorrections(displayed, year, release, correctionsJson as DzemulReferenceCorrection[]);
}
