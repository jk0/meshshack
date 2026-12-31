import { ShieldCheck, User } from 'lucide-react';

import type { ServerLoginAttemptState } from '../utils/serverLoginState';

/** Whether the last login gave admin rights. Says nothing when that is not known. */
export function ServerAccessNote({
  attempt,
  limits,
}: {
  attempt: ServerLoginAttemptState | null;
  /** What does not work without admin rights. */
  limits: string;
}) {
  if (attempt?.outcome !== 'confirmed' || attempt.isAdmin === null) return null;
  const Icon = attempt.isAdmin ? ShieldCheck : User;
  return (
    <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
      <Icon className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
      {attempt.isAdmin ? (
        <span>Logged in as admin</span>
      ) : (
        // Old firmware answers "OK" without saying, which arrives here as "no".
        <span>
          Logged in without admin rights. {limits} Very old firmware always reports this, even to an
          admin.
        </span>
      )}
    </p>
  );
}
