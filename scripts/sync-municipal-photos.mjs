import { readFileSync,writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { isDeepStrictEqual } from 'node:util';
import { applyIntegratedPhotoReviews } from '../lib/integrated-photo-reviews.ts';
import { applyPhotoVisualReview } from '../lib/photo-visual-review.ts';
import { applyPhotoDigitization } from '../lib/photo-digitization.ts';
import { validatePhotoCoast } from '../lib/photo-coast.ts';

const root = new URL('../',import.meta.url);
const read = p => JSON.parse(readFileSync(new URL(p,root),'utf8'));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const folder = 'public/data/shorelines/photo-alignment/';
const raw = readFileSync(new URL(folder+'revised-data.json',root));
const sha = hash(raw);
const original = applyPhotoDigitization(
  applyPhotoVisualReview(validatePhotoCoast(JSON.parse(raw)),read(folder+'revised-visual-review.json'),sha),
  read(folder+'manual-digitization-20261103.json'),sha);
const photos = await applyIntegratedPhotoReviews(original,sha,async url => read('public'+url));
const target = new Map(photos.targets.map(t=>[t.id,t]));
for (const {slug} of read('lib/generated/municipality-pages.json')) {
  const base = 'public/data/municipalities/'+slug+'/';
  const local = read(base+'photos.json');
  const index = read(base+'index.json');
  const next = local.targets.map(t=>target.get(t.id));
  const count = next.filter((t,i)=>!isDeepStrictEqual(t,local.targets[i])).length;
  if (!count) continue;
  console.log(slug,count,local.targets.length);
  if (next.includes(undefined) || !isDeepStrictEqual(local.captures,photos.captures)) throw Error('Incompatible data: '+slug);
  const data = {...local,targets:next};
  validatePhotoCoast(data);
  if (!process.argv.includes('--write')) continue;
  const bytes = Buffer.from(JSON.stringify(data)+'\n');
  writeFileSync(new URL(base+'photos.json',root),bytes);
  writeFileSync(new URL(base+'photos.json.gz',root),gzipSync(bytes));
  index.photos.sha256 = hash(bytes);
  index.photos.bytes = bytes.length;
  writeFileSync(new URL(base+'index.json',root),JSON.stringify(index)+'\n');
}
