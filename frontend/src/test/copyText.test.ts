import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { toast } from '../components/ui/sonner';
import { copyText, copyWithToast } from '../utils/copyText';

vi.mock('../components/ui/sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const setClipboard = (value: unknown) =>
  Object.defineProperty(navigator, 'clipboard', { value, configurable: true });
const setCommand = (value: unknown) =>
  Object.defineProperty(document, 'execCommand', { value, configurable: true });

describe('copyText', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => {
    setClipboard(undefined);
    setCommand(undefined);
  });

  it('copies without the clipboard API, which plain HTTP pages do not have', async () => {
    setClipboard(undefined);
    let copied = '';
    setCommand(() => {
      copied = (document.activeElement as HTMLTextAreaElement).value;
      return true;
    });
    expect(await copyText('abc')).toBe(true);
    expect(copied).toBe('abc');
    expect(document.querySelector('textarea')).toBeNull();
  });

  it('says so when nothing worked, instead of "copied"', async () => {
    setClipboard({ writeText: vi.fn().mockRejectedValue(new Error('denied')) });
    setCommand(() => false);
    await copyWithToast('abc', 'Copied!');
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith('Could not copy', expect.anything());
  });
});
