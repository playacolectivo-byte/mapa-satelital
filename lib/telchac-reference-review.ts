import type { WaybackItem } from '@esri/wayback-core';
import type { CoastalPhotoOption } from './esri-coastal-photos';
import { municipalReferenceReview } from './municipal-reference-review.ts';
import reference from '../public/data/municipalities/telchac-puerto/reference-2011-20261128.json' with { type: 'json' };
import comparisonRegister from '../public/data/municipalities/telchac-puerto/comparison-2025-20261128.json' with { type: 'json' };

const referenceUrl = '/data/municipalities/telchac-puerto/reference-2011-20261128.json';
const comparisonUrl = '/data/municipalities/telchac-puerto/comparison-2025-20261128.json';

export const { fixedReference: telchacFixedReference, apply: applyTelchacReferenceReview } = municipalReferenceReview(
  reference, referenceUrl, comparisonRegister, comparisonUrl,
);

export function telchacReviewedPhoto(items: WaybackItem[], longitude: number): CoastalPhotoOption | null {
  const distance = (comparison: (typeof comparisonRegister.profiles)[number]) =>
    Math.abs(comparison.reference.coordinate[0] - longitude);
  const closest = comparisonRegister.profiles.reduce((nearest, candidate) =>
    distance(candidate) < distance(nearest) ? candidate : nearest);
  const item = items.find(edition => edition.releaseNum === closest.source.release);
  if (!item) return null;

  const { source, profile, endpoint, year, municipality } = closest;
  return {
    key: 'esri-capture:' + source.date,
    date: source.date,
    year,
    item,
    editions: [item],
    metadata: {
      date: Date.parse(source.date + 'T00:00:00Z'),
      provider: source.provider,
      source: source.source,
      resolution: source.resolution_m,
      accuracy: source.accuracy_m,
    },
    reference: { name: municipality + ' · ' + profile, coordinates: [endpoint[0], endpoint[1]], zoom: 17 },
    local: false,
  };
}
