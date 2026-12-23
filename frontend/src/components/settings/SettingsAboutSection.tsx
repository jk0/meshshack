import { BrandMark } from '../BrandMark';
import { api } from '../../api';
import type { HealthStatus } from '../../types';
import { Separator } from '../ui/separator';
import { toast } from '../ui/sonner';
import { useWhatsNew, WhatsNewDialog } from '../WhatsNewDialog';

const GITHUB_URL = 'https://github.com/jk0/meshshack';

export function SettingsAboutSection({
  health,
  className,
}: {
  health?: HealthStatus | null;
  className?: string;
}) {
  const version = health?.app_info?.version ?? 'unknown';
  // App announces updates itself; this instance only opens on request.
  const whatsNew = useWhatsNew({ announceUpdates: false });
  const commit = health?.app_info?.commit_hash;

  // The snapshot with a live radio probe is a POST (#26), so it can't be a plain
  // link. Open the tab first (inside the click, so it isn't blocked as a popup),
  // then show the JSON in it.
  const openDebugSnapshot = () => {
    const tab = window.open('', '_blank');
    api
      .getDebugSnapshot()
      .then((snapshot) => {
        const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        if (tab) {
          tab.location.href = url;
        } else {
          window.open(url, '_blank');
        }
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      })
      .catch((err: unknown) => {
        tab?.close();
        console.error('Debug snapshot failed:', err);
        toast.error('Could not make the debug snapshot');
      });
  };

  return (
    <div className={className}>
      <div className="space-y-6">
        {/* Version */}
        <div className="text-center space-y-1">
          <BrandMark className="mx-auto h-16 w-16" />
          <h3 className="font-mono text-lg font-bold tracking-tight">MeshShack</h3>
          <div className="text-sm text-muted-foreground">
            v{version}
            {commit ? (
              <>
                <span className="mx-1.5">·</span>
                <span className="font-mono text-xs" title={commit}>
                  {commit}
                </span>
              </>
            ) : null}
          </div>
        </div>

        <Separator />

        {/* Author & License */}
        <div className="text-sm text-center space-y-2">
          <p>
            Based on RemoteTerm, created with love and as open source by{' '}
            <a
              href="https://jacksbrain.com"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline"
            >
              Jack Kingsman
            </a>
            .
          </p>
          <p>
            MeshShack is an independent project by{' '}
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline"
            >
              jk0
            </a>
            , based on{' '}
            <a
              href="https://github.com/statico/remoteterm-meshcore"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline"
            >
              statico&apos;s continuation
            </a>{' '}
            of RemoteTerm.
          </p>
          <p>
            Licensed under the{' '}
            <a
              href={`${GITHUB_URL}/blob/main/LICENSE.md`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline"
            >
              MIT License
            </a>
          </p>
          <p>
            This code is free, and ad-free, forever. If you love it,{' '}
            <a
              href="https://ko-fi.com/jackkingsman"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline"
            >
              buy its creator, Jack, a coffee!
            </a>
          </p>
        </div>

        <Separator />

        {/* Links */}
        <div className="flex justify-center gap-4 text-sm">
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary hover:underline"
          >
            GitHub
          </a>
          <a
            href={`${GITHUB_URL}/issues`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary hover:underline"
          >
            Report a Bug
          </a>
          <a
            href={`${GITHUB_URL}/blob/main/CHANGELOG.md`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary hover:underline"
          >
            Changelog
          </a>
          <button
            type="button"
            className="text-primary hover:underline"
            onClick={whatsNew.openChangelog}
          >
            What&apos;s new
          </button>
        </div>
        <WhatsNewDialog state={whatsNew.state} onClose={whatsNew.close} />

        <Separator />

        {/* Acknowledgements */}
        <div className="text-sm text-center text-muted-foreground space-y-2">
          <p>With great appreciation to those who have made the tools upon which this is built:</p>
          <p>
            <a
              href="https://github.com/meshcore-dev/MeshCore"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline"
            >
              MeshCore
            </a>
            <span className="mx-1.5">·</span>
            <a
              href="https://github.com/meshcore-dev/meshcore_py"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline"
            >
              meshcore_py
            </a>
          </p>
        </div>

        <Separator />

        <div className="text-center">
          <button
            type="button"
            onClick={openDebugSnapshot}
            className="text-xs text-muted-foreground hover:text-primary hover:underline"
          >
            Open debug support snapshot
          </button>
        </div>
      </div>
    </div>
  );
}
