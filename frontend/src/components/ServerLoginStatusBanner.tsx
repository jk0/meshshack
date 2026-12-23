import { Button } from './ui/button';
import type { ServerLoginAttemptState } from '../utils/serverLoginState';
import { getServerLoginAttemptTone } from '../utils/serverLoginState';
import { cn } from '../lib/utils';

interface ServerLoginStatusBannerProps {
  attempt: ServerLoginAttemptState | null;
  loading: boolean;
  canRetryPassword: boolean;
  onRetryPassword: () => Promise<void> | void;
  onRetryBlank: () => Promise<void> | void;
  onReenterPassword: () => void;
  passwordRetryLabel?: string;
  blankRetryLabel?: string;
}

export function ServerLoginStatusBanner({
  attempt,
  loading,
  canRetryPassword,
  onRetryPassword,
  onRetryBlank,
  onReenterPassword,
  passwordRetryLabel = 'Retry Password Login',
  blankRetryLabel = 'Retry Existing-Access Login',
}: ServerLoginStatusBannerProps) {
  // Without an attempt there is nothing to report: a remembered login is renewed when needed.
  if (!attempt || attempt.outcome === 'confirmed') {
    return null;
  }

  const tone = getServerLoginAttemptTone(attempt);
  const toneClassName =
    tone === 'success'
      ? 'border-success/30 bg-success/10 text-success'
      : tone === 'warning'
        ? 'border-warning/30 bg-warning/10 text-warning'
        : tone === 'destructive'
          ? 'border-destructive/30 bg-destructive/10 text-destructive'
          : 'border-border bg-muted/40 text-foreground';

  return (
    <div className={cn('rounded-md border px-4 py-3', toneClassName)}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <p className="text-sm font-medium">{attempt.summary}</p>
          {attempt.details && <p className="text-xs opacity-90">{attempt.details}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void onRetryPassword()}
            disabled={loading || !canRetryPassword}
          >
            {passwordRetryLabel}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void onRetryBlank()}
            disabled={loading}
          >
            {blankRetryLabel}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={onReenterPassword}>
            Re-enter Password
          </Button>
        </div>
      </div>
    </div>
  );
}
