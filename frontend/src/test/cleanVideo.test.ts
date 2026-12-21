import { describe, expect, it } from 'vitest';

import { cleanVideo, isCleanableVideo } from '../utils/cleanVideo';
import { prepareAttachment } from '../utils/prepareAttachment';

const ascii = (text: string) => new TextEncoder().encode(text);
const u32 = (...values: number[]) => {
  const view = new DataView(new ArrayBuffer(values.length * 4));
  values.forEach((value, i) => view.setUint32(i * 4, value));
  return new Uint8Array(view.buffer);
};
const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};
const box = (type: string, ...parts: Uint8Array[]) => {
  const body = join(...parts);
  return join(u32(body.length + 8), ascii(type), body);
};

const FTYP = box('ftyp', ascii('isom'), u32(0));
const VIDEO = ascii('PICTURE1PICTURE2');
const GPS = ascii('+35.1-80.1');

/** A track whose samples are two chunks of one sample each. */
function trak(kind: string, offsets: number[], size: number, extra: Uint8Array[] = []) {
  return box(
    'trak',
    box('tkhd', u32(0, 1111, 2222, 1)),
    ...extra,
    box(
      'mdia',
      box('mdhd', u32(0, 1111, 2222, 1)),
      box('hdlr', u32(0, 0), ascii(kind), u32(0, 0, 0)),
      box(
        'minf',
        box(
          'stbl',
          box('stsc', u32(0, 1, 1, 1, 1)),
          box('stsz', u32(0, size, offsets.length)),
          box('stco', u32(0, offsets.length, ...offsets))
        )
      )
    )
  );
}

/** Media first, then the index, as phones write it. */
function phoneVideo(tail: Uint8Array = new Uint8Array()) {
  const media = FTYP.length + 8;
  return join(
    FTYP,
    box('mdat', VIDEO.slice(0, 8), GPS.slice(0, 5), VIDEO.slice(8), GPS.slice(5)),
    box(
      'moov',
      box('mvhd', u32(0, 1111, 2222, 600)),
      trak('vide', [media, media + 13], 8, [box('udta', ascii('camera'))]),
      trak('meta', [media + 8, media + 21], 5),
      box('udta', box('.xyz', GPS)),
      box('meta', ascii('com.apple.quicktime.location'), GPS)
    ),
    box('uuid', ascii('XMP location')),
    tail
  );
}

const file = (bytes: Uint8Array, name = 'clip.mov') =>
  new File([bytes as BlobPart], name, { type: 'video/quicktime' });
const read = async (f: File) => Buffer.from(await f.arrayBuffer()).toString('latin1');

describe('cleanVideo', () => {
  it('blanks places, tags, times and GPS tracks, and moves nothing', async () => {
    const original = phoneVideo();
    const cleaned = await cleanVideo(file(original));
    const text = await read(cleaned);

    expect(cleaned.size).toBe(original.length);
    expect(cleaned.name).toBe('clip.mov');
    for (const secret of ['+35.1', '-80.1', 'camera', 'location', 'XMP']) {
      expect(text).not.toContain(secret);
    }
    expect(text).not.toContain(Buffer.from(u32(1111)).toString('latin1'));
    // The picture is where the index says it is.
    const media = FTYP.length + 8;
    expect(text.slice(media, media + 8)).toBe('PICTURE1');
    expect(text.slice(media + 13, media + 21)).toBe('PICTURE2');
    expect(text.split('trak').length - 1).toBe(1);
  });

  it('leaves off data a camera added after the video', async () => {
    const original = phoneVideo();
    const cleaned = await cleanVideo(file(phoneVideo(ascii('\u0001\u0002GPS TRAILER'))));
    expect(cleaned.size).toBe(original.length);
  });

  it('refuses a file it cannot read, so it is never uploaded as it was', async () => {
    const broken = [
      ascii('not a video at all'),
      join(FTYP, box('mdat', VIDEO)), // no index
      join(FTYP, box('mdat', VIDEO), box('moov', box('cmov', GPS))),
      join(FTYP, box('mdat', VIDEO), box('moov', trak('meta', [24], 5))),
    ];
    for (const bytes of broken) {
      await expect(prepareAttachment(file(bytes))).rejects.toThrow('was not uploaded');
    }
  });

  it('is used for MP4 and QuickTime files only', () => {
    expect(isCleanableVideo(new File([], 'a.MP4'))).toBe(true);
    expect(isCleanableVideo(new File([], 'voice', { type: 'audio/mp4' }))).toBe(true);
    expect(isCleanableVideo(new File([], 'a.webm', { type: 'video/webm' }))).toBe(false);
  });
});
