import { useEffect, useState } from 'react';

import { api } from '../api';
import { heardDirectRepeaterKeys } from '../utils/pathUtils';

/**
 * Repeaters heard directly, to tell apart repeaters sharing a short hash on the
 * last hop. Best effort: without it, such a hop just stays ambiguous.
 */
export function useHeardDirectKeys(enabled: boolean): Set<string> | undefined {
  const [keys, setKeys] = useState<Set<string> | undefined>();
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    api.getRepeaterAdvertPaths(10).then(
      (summaries) => {
        if (!cancelled) setKeys(heardDirectRepeaterKeys(summaries));
      },
      () => {}
    );
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return keys;
}
