import { CloudOff } from 'lucide-react';

import { useOffline } from '../stores/offlineStore';

/** Says that what is shown was saved on this device earlier. */
export function OfflineBanner() {
  if (!useOffline()) return null;
  return (
    <div
      role="status"
      className="flex items-center justify-center gap-2 border-b border-warning/30 bg-warning/10 px-4 py-1.5 text-xs text-warning"
    >
      <CloudOff className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
      <span>Can&apos;t reach RemoteTerm. Showing messages saved on this device.</span>
      <button
        type="button"
        className="rounded underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => window.location.reload()}
      >
        Try again
      </button>
    </div>
  );
}
