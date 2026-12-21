import { toast } from '../components/ui/sonner';

/**
 * Copy text. Browsers only offer `navigator.clipboard` over HTTPS and on
 * localhost, and many servers are reached by plain HTTP on a home network.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Not allowed: try the old way.
  }
  const previous = document.activeElement;
  // An open dialog takes focus back from anything outside it.
  const host = previous?.closest('[role="dialog"]') ?? document.body;
  const area = document.createElement('textarea');
  area.value = text;
  area.readOnly = true;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  host.appendChild(area);
  area.focus({ preventScroll: true });
  area.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    area.remove();
    if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
  }
}

export async function copyWithToast(text: string, copied: string): Promise<void> {
  if (await copyText(text)) toast.success(copied);
  else toast.error('Could not copy', { description: 'Select the text and copy it instead.' });
}
