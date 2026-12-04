import type { CoastalAlignedFrame } from './coastal-image-alignment.ts';
import { municipalReferenceReview } from './municipal-reference-review.ts';
import reference from '../public/data/municipalities/yobain/reference-2011-20261204.json' with { type: 'json' };
import comparison from '../public/data/municipalities/yobain/comparison-2025-20261204.json' with { type: 'json' };

const spacing = reference.spacing_revision;
const previousStations = new Map(spacing.previous_stations.map(station => [station.profile, station.review_station]));
const visibleStations = [
  ...reference.additional_stations.filter(station => !previousStations.has(station.profile)),
  ...spacing.stations,
];

const yobainReferenceReview = municipalReferenceReview(
  {
    ...reference,
    profiles: [
      ...reference.profiles.filter(profile => !previousStations.has(profile.profile)),
      ...spacing.stations,
    ],
  },
  '/data/municipalities/yobain/reference-2011-20261204.json',
  comparison,
  '/data/municipalities/yobain/comparison-2025-20261204.json',
);

export function yobainReviewLocation(profile: string): [number, number] | undefined {
  const active = previousStations.get(profile) ?? profile;
  if (active === spacing.start_station) {
    const [longitude, latitude] = spacing.trace[0];
    return [longitude, latitude];
  }
  return yobainReferenceReview.fixedReference(active);
}

export function applyYobainReferenceReview(frame: CoastalAlignedFrame): CoastalAlignedFrame {
  if (frame.year !== 2025 && (frame.year !== reference.year || frame.release !== reference.source.release)) {
    return frame;
  }
  if (!frame.layer.features.some(feature => feature.properties.municipality === reference.municipality)) {
    return frame;
  }
  const retained = frame.layer.features.filter(feature =>
    feature.properties.municipality !== reference.municipality ||
    !previousStations.has(String(feature.properties.profile_id)),
  );
  const present = new Set(retained.map(feature => feature.properties.profile_id));
  const stations: CoastalAlignedFrame['layer']['features'] = visibleStations.flatMap(station => {
    const point = yobainReferenceReview.fixedReference(station.profile);
    if (!point || present.has(station.profile)) return [];
    return [{
      type: 'Feature',
      id: station.profile,
      geometry: { type: 'Point', coordinates: point },
      properties: {
        profile_id: station.profile,
        municipality: reference.municipality,
        coast_type: 'Playa · estación de referencia',
        year: frame.year,
        grid_segment: station.grid_segment,
        grid_chainage_m: station.chainage_m,
        grid_spacing_m: reference.gap_audit.display_spacing_m,
      },
    }];
  });
  return yobainReferenceReview.apply({
    ...frame,
    layer: { ...frame.layer, features: [...retained, ...stations] },
  });
}
