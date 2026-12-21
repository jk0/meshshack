/**
 * Phones write where a video was filmed into the file, sometimes for every
 * second of it. This blanks those parts of an MP4 or QuickTime file in place,
 * without re-encoding: every other byte stays where it was, so the picture and
 * sound are untouched. Only the index (`moov`) is read into memory.
 *
 * Kept: the video, sound and timecode tracks. Blanked: descriptions and tags
 * (`udta`, `meta`, `uuid`), recording times, and every other track, such as the
 * GPS tracks of iPhones and action cameras.
 */

const VIDEO_TYPES = /^(video\/(mp4|quicktime|x-m4v|3gpp2?)|audio\/(mp4|x-m4a|m4a))$/;
const VIDEO_NAME = /\.(mp4|mov|qt|m4v|3gp|3g2|m4a)$/i;

const KEPT_TOP_LEVEL = new Set(
  'ftyp styp moov mdat moof mfra sidx ssix prft emsg pdin wide'.split(' ')
);
const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl']);
const DESCRIPTIONS = new Set(['udta', 'meta', 'uuid', 'free', 'skip']);
const KEPT_TRACKS = new Set(['vide', 'soun', 'tmcd']);
const MAX_INDEX_BYTES = 128 * 1024 * 1024;

export function isCleanableVideo(file: File): boolean {
  return VIDEO_TYPES.test(file.type) || VIDEO_NAME.test(file.name);
}

interface Box {
  type: string;
  start: number;
  /** Where the content starts, after the header. */
  body: number;
  end: number;
}

/** A range of the file to overwrite; no bytes means zeros. */
interface Patch {
  start: number;
  end: number;
  bytes?: Uint8Array;
}

/** Read the box header at `at` of `view`, which starts `base` into the file. */
function readBox(view: DataView, at: number, limit: number, base = 0): Box | null {
  if (at + 8 > view.byteLength) return null;
  const type = String.fromCharCode(...[4, 5, 6, 7].map((i) => view.getUint8(at + i)));
  let size = view.getUint32(at);
  let header = 8;
  if (size === 1) {
    if (at + 16 > view.byteLength) return null;
    size = Number(view.getBigUint64(at + 8));
    header = 16;
  } else if (size === 0) {
    size = limit - (base + at);
  }
  const start = base + at;
  if (size < header || start + size > limit) return null;
  return { type, start, body: start + header, end: start + size };
}

function childrenOf(view: DataView, box: Box): Box[] {
  const children: Box[] = [];
  // QuickTime may end a container with four zero bytes.
  for (let at = box.body; at + 8 <= box.end;) {
    const child = readBox(view, at, box.end);
    if (!child) throw new Error('unreadable box');
    children.push(child);
    at = child.end;
  }
  return children;
}

function find(view: DataView, box: Box, ...path: string[]): Box | null {
  let current: Box | undefined = box;
  for (const type of path) {
    current = childrenOf(view, current).find((child) => child.type === type);
    if (!current) return null;
  }
  return current;
}

/** Turn a box into free space. */
function blank(view: DataView, box: Box): void {
  [...'free'].forEach((char, i) => view.setUint8(box.start + 4 + i, char.charCodeAt(0)));
  new Uint8Array(view.buffer, box.body, box.end - box.body).fill(0);
}

/** Where in the file a track's samples are, one range per chunk. */
function sampleRanges(view: DataView, trak: Box): Patch[] {
  const stbl = find(view, trak, 'mdia', 'minf', 'stbl');
  if (!stbl) return [];
  const part = (type: string) => find(view, stbl, type);
  const wide = part('co64');
  const offsets = wide ?? part('stco');
  const sizes = part('stsz');
  const toChunk = part('stsc');
  if (!offsets || !sizes || !toChunk) throw new Error('no sample table');

  const sameSize = view.getUint32(sizes.body + 4);
  const sampleCount = view.getUint32(sizes.body + 8);
  const runs = view.getUint32(toChunk.body + 4);
  const chunks = view.getUint32(offsets.body + 4);
  const ranges: Patch[] = [];
  let sample = 0;
  let run = 0;
  for (let chunk = 0; chunk < chunks; chunk++) {
    const nextRun = toChunk.body + 8 + (run + 1) * 12;
    if (run + 1 < runs && view.getUint32(nextRun) === chunk + 1) run += 1;
    const perChunk = view.getUint32(toChunk.body + 8 + run * 12 + 4);
    let size = 0;
    for (let i = 0; i < perChunk && sample < sampleCount; i++, sample++) {
      size += sameSize || view.getUint32(sizes.body + 12 + sample * 4);
    }
    const start = wide
      ? Number(view.getBigUint64(offsets.body + 8 + chunk * 8))
      : view.getUint32(offsets.body + 8 + chunk * 4);
    if (size > 0) ranges.push({ start, end: start + size });
  }
  return ranges;
}

/** Zero the recording and change times at the start of a header box. */
function blankTimes(view: DataView, box: Box): void {
  const bytes = view.getUint8(box.body) === 1 ? 16 : 8;
  new Uint8Array(view.buffer, box.body + 4, bytes).fill(0);
}

/** Blank the index in place; returns the samples of the tracks it dropped. */
function cleanIndex(view: DataView, fragmented: boolean): Patch[] {
  const moov = readBox(view, 0, view.byteLength);
  if (!moov) throw new Error('unreadable index');
  const dropped: Patch[] = [];
  let kept = 0;

  const clean = (box: Box) => {
    for (const child of childrenOf(view, box)) {
      if (child.type === 'cmov') throw new Error('compressed index');
      if (child.type === 'trak') {
        const handler = find(view, child, 'mdia', 'hdlr');
        const kind =
          handler &&
          String.fromCharCode(...[8, 9, 10, 11].map((i) => view.getUint8(handler.body + i)));
        if (!kind || !KEPT_TRACKS.has(kind)) {
          // Its samples would be spread through the fragments.
          if (fragmented) throw new Error('fragmented extra track');
          dropped.push(...sampleRanges(view, child));
          blank(view, child);
          continue;
        }
        kept += 1;
      }
      if (DESCRIPTIONS.has(child.type)) blank(view, child);
      else if (['mvhd', 'tkhd', 'mdhd'].includes(child.type)) blankTimes(view, child);
      else if (CONTAINERS.has(child.type)) clean(child);
    }
  };
  clean(moov);
  if (kept === 0) throw new Error('no video or sound');
  return dropped;
}

async function readView(file: Blob, start: number, end: number): Promise<DataView> {
  return new DataView(await file.slice(start, end).arrayBuffer());
}

/** A copy of the video without its hidden details. Throws if it cannot be read. */
export async function cleanVideo(file: File): Promise<File> {
  const boxes: Box[] = [];
  let length = file.size;
  for (let at = 0; at < file.size;) {
    const header = await readView(file, at, Math.min(at + 16, file.size));
    const box = readBox(header, 0, file.size, at);
    if (!box || !/^[\x20-\x7e]{4}$/.test(box.type)) {
      // Some cameras add their own data after the last box. Leave it off.
      length = at;
      break;
    }
    boxes.push(box);
    at = box.end;
  }
  const index = boxes.find((box) => box.type === 'moov');
  if (!index || !boxes.some((box) => box.type === 'mdat')) throw new Error('not a video file');
  if (index.end - index.start > MAX_INDEX_BYTES) throw new Error('index too large');

  const view = await readView(file, index.start, index.end);
  const patches = cleanIndex(
    view,
    boxes.some((box) => box.type === 'moof')
  );
  patches.push({ start: index.start, end: index.end, bytes: new Uint8Array(view.buffer) });
  for (const box of boxes) {
    if (KEPT_TOP_LEVEL.has(box.type)) continue;
    const free = new TextEncoder().encode('free');
    patches.push({ start: box.start + 4, end: box.start + 8, bytes: free });
    patches.push({ start: box.body, end: box.end });
  }

  patches.sort((a, b) => a.start - b.start);
  const parts: BlobPart[] = [];
  let at = 0;
  for (const patch of patches) {
    if (patch.start < at || patch.end > length) throw new Error('overlapping parts');
    parts.push(file.slice(at, patch.start));
    parts.push((patch.bytes ?? new Uint8Array(patch.end - patch.start)) as BlobPart);
    at = patch.end;
  }
  parts.push(file.slice(at, length));
  return new File(parts, file.name, { type: file.type });
}
