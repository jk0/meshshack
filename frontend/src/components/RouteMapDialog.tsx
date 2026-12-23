import { lazy, Suspense } from 'react';

import type { ResolvedPath, SenderInfo } from '../utils/pathUtils';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';

const PathRouteMap = lazy(() =>
  import('./PathRouteMap').then((m) => ({ default: m.PathRouteMap }))
);

/** One message route on a map; open while there is a `route`. */
export function RouteMapDialog({
  title = 'Route Map',
  route,
  onClose,
}: {
  title?: string;
  route: { resolved: ResolvedPath; senderInfo: SenderInfo } | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={route !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            Map of known node locations along this message route.
          </DialogDescription>
        </DialogHeader>
        {route && (
          <Suspense
            fallback={
              <div
                className="rounded border border-border bg-muted/30 animate-pulse"
                style={{ height: 400 }}
              />
            }
          >
            <PathRouteMap resolved={route.resolved} senderInfo={route.senderInfo} height={400} />
          </Suspense>
        )}
      </DialogContent>
    </Dialog>
  );
}
