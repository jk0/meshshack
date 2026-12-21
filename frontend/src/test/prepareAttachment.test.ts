import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MAX_PICTURE_SIDE, prepareAttachment } from '../utils/prepareAttachment';

const drawImage = vi.fn();
let size = { width: 4032, height: 3024 };
let decode: () => Promise<void>;
let canvasSize: number[];

beforeEach(() => {
  drawImage.mockClear();
  size = { width: 4032, height: 3024 };
  decode = () => Promise.resolve();
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  vi.stubGlobal(
    'Image',
    class {
      src = '';
      naturalWidth = size.width;
      naturalHeight = size.height;
      decode = () => decode();
    }
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage,
    fillRect: vi.fn(),
  } as unknown as RenderingContext as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    this: HTMLCanvasElement,
    done,
    type
  ) {
    canvasSize = [this.width, this.height];
    done(new Blob(['clean'], { type }));
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('prepareAttachment', () => {
  it('redraws and shrinks a photo, so its hidden details are gone', async () => {
    const out = await prepareAttachment(new File(['GPS'], 'IMG_1.HEIC', { type: 'image/heic' }));
    expect(await out.text()).toBe('clean');
    expect([out.name, out.type]).toEqual(['IMG_1.jpg', 'image/jpeg']);
    expect(canvasSize).toEqual([MAX_PICTURE_SIDE, 1920]);
  });

  it('keeps a small PNG its size and type', async () => {
    size = { width: 300, height: 200 };
    const out = await prepareAttachment(new File(['x'], 'shot.png', { type: 'image/png' }));
    expect([out.name, out.type]).toEqual(['shot.png', 'image/png']);
    expect(canvasSize).toEqual([300, 200]);
  });

  it('refuses a photo it cannot redraw instead of sending the original', async () => {
    decode = () => Promise.reject(new Error('no'));
    // Some browsers give HEIC files no type at all.
    await expect(prepareAttachment(new File(['GPS'], 'IMG_2.heic'))).rejects.toThrow(/location/);
  });

  it('leaves other files and animations alone', async () => {
    for (const file of [
      new File(['x'], 'log.txt', { type: 'text/plain' }),
      new File(['x'], 'a.gif', { type: 'image/gif' }),
      new File(['....acTL....'], 'a.png', { type: 'image/png' }),
    ]) {
      expect(await prepareAttachment(file)).toBe(file);
    }
    expect(drawImage).not.toHaveBeenCalled();
  });
});
