import type { CoastalAlignedFrame, createCoastalImageAlignment } from './coastal-image-alignment.ts';
import { coastalLocalVector } from './coastal-100m-grid.ts';
import { municipalReferenceReview } from './municipal-reference-review.ts';
import type { Bounds } from './view.ts';
import referenceData from '../public/data/municipalities/dzidzantun/reference-2011-20261208.json' with { type: 'json' };
import comparisonData from '../public/data/municipalities/dzidzantun/comparison-2025-20261210.json' with { type: 'json' };

type DzidzantunStation = {
  profile: string;
  coordinate: number[];
  chainage_m: number;
  trace_chainage_m: number;
  status: string;
  fixed?: number[];
  adjusted_coordinate?: number[];
  axis: {
    comparison_origin: number[];
    seaward_unit_east_north: number[];
  };
  evidence: {
    user_mark?: { revision: string; capture_number: number; previous_coordinate: number[] };
    other_date_mark?: { capture_number: number; capture_date: string; release: number;
      previous_coordinate: number[]; coordinate: number[]; reason: string };
    other_date_mark_history?: { capture_number: number }[];
    spot_reference?: { previous_coordinate: number[]; shore_chainage_m: number };
    spot_user_mark?: { capture_sha256: string; capture_date: string;
      previous_coordinate: number[]; fixed_coordinate: number[] };
    spot_spacing_adjustment?: { capture_date: string;
      previous_coordinate: number[]; fixed_coordinate: number[] };
  };
};

const grid = {
  ...referenceData,
  segments: referenceData.segments as readonly { id: string; trace: number[][]; stations: readonly DzidzantunStation[] }[],
};
export { grid as dzidzantunReferenceGrid };
const methodUrl = '/data/municipalities/dzidzantun/reference-2011-20261208.json';
const comparisonUrl = '/data/municipalities/dzidzantun/comparison-2025-20261210.json';
const pendingShoreline = new Map(comparisonData.pending_profiles.map(row => [row.profile, row]));
export const dzidzantunSpotReference = {
  ...grid.spot_reference,
  bounds: grid.spot_reference.bounds as Bounds,
  attribution: grid.spot_reference.provider,
};
const stations = grid.segments.flatMap(segment => segment.stations.map(station => ({ ...station, segment: segment.id })));
const byProfile = new Map(stations.map(station => [station.profile, station]));
const reviewedSpacing: Readonly<Record<string, number>> = grid.spot_reference.spacing_revision.display_spacing_m_by_end_profile;
const markedReference = municipalReferenceReview({
  version: grid.version,
  year: grid.year,
  municipality: grid.municipality,
  source: grid.reference_source,
  profiles: stations.flatMap(({ profile, fixed, status, axis }) =>
    status === 'marked_2011' && fixed ? [{ profile, fixed, axis }] : []),
}, methodUrl);

export function dzidzantunReviewLocation(profile: string): [number, number] | undefined {
  const station = byProfile.get(profile);
  const coordinate = station?.axis.comparison_origin;
  return coordinate ? [coordinate[0], coordinate[1]] : undefined;
}

export function readDzidzantunReviewFrame(
  alignment: Pick<ReturnType<typeof createCoastalImageAlignment>, 'read'>,
  year: number,
  release: number | null,
  tileZoom?: number,
): CoastalAlignedFrame {
  if (year === grid.year) {
    return applyDzidzantunReferenceReview(alignment.read(year, grid.review_edition));
  }
  // The baseline remains available while replacement photo tiles are loading.
  // Comparison guides require a confirmed edition and source tile level.
  const confirmedRelease = tileZoom === undefined ? null : release;
  return applyDzidzantunReferenceReview(alignment.read(year, confirmedRelease, tileZoom), tileZoom);
}

export function applyDzidzantunReferenceReview(frame: CoastalAlignedFrame, tileZoom?: number): CoastalAlignedFrame {
  if (frame.year !== 2025 && (frame.year !== grid.year || frame.release !== grid.review_edition)) return frame;

  const local = new Map(frame.layer.features.filter(feature => feature.properties.municipality === grid.municipality)
    .map(feature => [String(feature.properties.profile_id), feature]));
  if (!local.size) return frame;

  const features: CoastalAlignedFrame['layer']['features'] = stations.map(station => {
    const point = station.axis.comparison_origin;
    const stationProperties = {
      grid_segment: station.segment,
      grid_chainage_m: station.chainage_m,
      grid_spacing_m: grid.spacing_m,
      grid_reference_spacing_m: reviewedSpacing[station.profile],
      baseline_coordinate: point,
      reference_method_url: methodUrl,
    };
    const reviewed = local.get(station.profile);
    if (station.status === 'verified' && reviewed?.properties.baseline_fixed === true) {
      return { ...reviewed, properties: { ...reviewed.properties, ...stationProperties } };
    }

    if (station.status === 'aligned_spot_2011') {
      const { date, provider, source } = dzidzantunSpotReference;
      const historical = frame.year === grid.year;
      const pending = historical ? undefined : pendingShoreline.get(station.profile);
      const guide = pending && frame.release === pending.release && tileZoom !== undefined
        && tileZoom <= Math.max(...pending.observation.reviewed_tile_zooms)
        && pending.reference.date === date
        && point.every((value, i) => value === pending.reference.coordinate[i])
        && station.axis.seaward_unit_east_north.every((value, i) => value === pending.reference.axis[i])
        ? pending.observation : undefined;
      const endpoint = guide?.endpoint as [number, number] | undefined;
      const guideLength = endpoint ? Math.hypot(...coastalLocalVector(point as [number, number], endpoint)) : undefined;
      const guideDirection = guide && Math.abs(guide.along_reference_axis_m) > guide.registration_proxy_m
        ? guide.along_reference_axis_m < 0 ? 'toward-land' : 'toward-water'
        : undefined;
      return {
        type: 'Feature',
        id: station.profile,
        geometry: endpoint
          ? { type: 'LineString', coordinates: [point, endpoint] }
          : { type: 'Point', coordinates: point },
        properties: {
          ...stationProperties,
          profile_id: station.profile,
          municipality: grid.municipality,
          coast_type: 'Playa · estación de revisión',
          year: frame.year,
          baseline_year: grid.year,
          baseline_date: date,
          baseline_fixed: true,
          date_before: date,
          reference_only: historical,
          photo_date: historical ? date : guide?.date ?? null,
          photo_review_pending: !historical,
          photo_interpretation: historical,
          photo_sources: [{ date, provider, source }],
          fixed_reference_review_version: grid.version,
          delta_m: historical ? 0 : null,
          ...(guide && {
            visual_guide: true,
            visual_guide_distance_m: guideLength,
            visual_guide_direction: guideDirection,
            estimated: true,
            direction_unresolved: true,
          }),
          marked_pending_reason: historical ? undefined
            : pending?.reason ?? 'El perfil parte de la orilla del 25 de febrero de 2011. El cruce de 2025 está pendiente de revisión.',
          method_url: pending ? comparisonUrl : methodUrl,
        },
      };
    }

    const note = station.evidence.other_date_mark?.reason ?? (
      station.status === 'pending_2011_coverage'
        ? 'Punto provisional trazado con apoyo de un mosaico de 2010. Falta una toma de 2011 verificable en esta estación.'
        : 'Punto propuesto sobre la toma del 1 de agosto de 2011. Falta verificar el cruce de la orilla.'
    );
    return {
      type: 'Feature',
      id: station.profile,
      geometry: { type: 'Point', coordinates: point },
      properties: {
        ...stationProperties,
        profile_id: station.profile,
        municipality: grid.municipality,
        coast_type: 'Playa · estación de revisión',
        year: frame.year,
        baseline_year: grid.year,
        baseline_fixed: false,
        provisional_reference: station.status !== 'marked_2011',
        photo_review_pending: true,
        photo_interpretation: false,
        delta_m: null,
        reference_review_note: note,
        method_url: methodUrl,
      },
    };
  });

  const retained = frame.layer.features.filter(feature => feature.properties.municipality !== grid.municipality);
  const previousPending = [...local.values()].filter(feature => feature.properties.photo_review_pending === true).length;
  const pending = features.filter(feature => feature.properties.photo_review_pending === true).length;
  return markedReference.apply({
    ...frame,
    summary: {
      ...frame.summary,
      pendingPositions: frame.summary.pendingPositions - previousPending + pending,
      photoPositions: frame.summary.photoPositions + features.filter(feature => feature.properties.photo_interpretation === true
        && local.get(String(feature.id))?.properties.photo_interpretation !== true).length,
    },
    layer: { ...frame.layer, features: [...retained, ...features] },
  });
}
