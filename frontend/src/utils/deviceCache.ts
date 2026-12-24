/**
 * Answers kept on this device, newest last, so something the chat has shown
 * before is drawn whole when its chat, or the app, is opened again.
 */
export class DeviceCache<T> {
  private readonly items: Map<string, T>;
  private storeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly storageKey: string,
    private readonly max: number,
    isValid: (value: unknown) => boolean
  ) {
    this.items = new Map();
    try {
      const entries: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
      for (const entry of Array.isArray(entries) ? entries : []) {
        if (Array.isArray(entry) && typeof entry[0] === 'string' && isValid(entry[1])) {
          this.items.set(entry[0], entry[1] as T);
        }
      }
    } catch {
      // Nothing stored, or nothing usable: start empty.
    }
  }

  get(key: string): T | undefined {
    return this.items.get(key);
  }

  keep(key: string, value: T): void {
    this.items.delete(key);
    this.items.set(key, value);
    if (this.items.size > this.max) this.items.delete(this.items.keys().next().value!);
    // A chat can bring many at once: write them together.
    this.storeTimer ??= setTimeout(() => {
      this.storeTimer = null;
      try {
        localStorage.setItem(this.storageKey, JSON.stringify([...this.items]));
      } catch {
        // No room or no storage: they are asked for again next time.
      }
    }, 500);
  }
}
