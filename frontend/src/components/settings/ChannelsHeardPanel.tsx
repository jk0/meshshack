import { useCallback, useEffect, useState } from 'react';

import { api } from '../../api';
import { useSavedFlag } from '../../hooks/useSavedSetting';
import type { HeardChannels } from '../../types';
import { formatShortAgo } from '../../utils/messageParser';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
import { Input } from '../ui/input';
import { toast } from '../ui/sonner';

const SHOWN = 15;
const RETRY_MS = 15_000;

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : 'Unknown error';
}

/** Open and hashtag channels heard, added here or not, with a button to add one. */
export function ChannelsHeardPanel({ onOpenFinder }: { onOpenFinder?: () => void }) {
  const [data, setData] = useState<HeardChannels | null>(null);
  const [failed, setFailed] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [older, setOlder] = useSavedFlag('remoteterm-channels-heard-older');
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');

  const load = useCallback(
    () =>
      api.getChannelsHeard().then(
        (result) => {
          setData(result);
          setFailed(false);
        },
        () => setFailed(true)
      ),
    []
  );
  useEffect(() => void load(), [load]);

  // The server is still going through the packets after a start.
  const waiting = data !== null && data.checked_at === null;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void load(), RETRY_MS);
    return () => clearInterval(timer);
  }, [waiting, load]);

  const add = async (channel: HeardChannels['channels'][number]) => {
    setBusy(true);
    try {
      const created = await api.createChannel(channel.name);
      toast.success(`Added ${channel.name}`);
      if (older) {
        try {
          await api.decryptHistoricalPackets({
            key_type: 'channel',
            channel_key: created.key,
            channel_name: created.name,
          });
        } catch (err) {
          toast.error('Could not look for older messages', { description: errorText(err) });
        }
      }
    } catch (err) {
      toast.error(`Could not add ${channel.name}`, { description: errorText(err) });
    } finally {
      setBusy(false);
      void load();
    }
  };

  const tryName = async () => {
    setBusy(true);
    try {
      const result = await api.tryChannelName(name.trim());
      if (result.packets > 0) {
        toast.success(`${result.name} is in the list`, {
          description: `Heard in ${result.packets} packet${result.packets === 1 ? '' : 's'}.`,
        });
        setName('');
      } else {
        toast.info(`${result.name} was not heard without a name`, {
          description: 'It will be tried on new packets too.',
        });
      }
      void load();
    } catch (err) {
      toast.error('Could not try that name', { description: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  if (!data) {
    return (
      <p className="text-sm text-muted-foreground">
        {failed ? 'Could not load the channels heard.' : 'Loading…'}
      </p>
    );
  }
  const rows = showAll ? data.channels : data.channels.slice(0, SHOWN);
  const canAdd = data.channels.some((channel) => !channel.added);

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        Open and hashtag channels your radio heard in the last {data.days} days. Packets carry no
        channel name, so hashtag names are found by trying common words and names mentioned in
        messages. Private channels are not listed.
      </p>
      {waiting && (
        <p className="text-xs text-muted-foreground" role="status">
          Still looking through recent packets. Channels you have not added show up in a few
          minutes.
        </p>
      )}
      {rows.length === 0 ? (
        !waiting && <p className="text-sm text-muted-foreground">None heard yet.</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-muted-foreground">
              <th className="pb-1 text-left font-normal">Channel</th>
              <th className="pb-1 text-right font-normal">Messages</th>
              <th className="pb-1 text-right font-normal">Last heard</th>
              <th className="w-20 pb-1 text-right font-normal">
                <span className="sr-only">Add</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((channel) => (
              <tr key={channel.key}>
                <td className="max-w-[10rem] truncate py-1" title={channel.name}>
                  {channel.name}
                </td>
                <td className="py-1 text-right tabular-nums">{channel.messages}</td>
                <td className="py-1 text-right tabular-nums text-muted-foreground">
                  {formatShortAgo(channel.last_heard)}
                </td>
                <td className="py-1 text-right">
                  {channel.added ? (
                    <span className="text-xs text-muted-foreground">Added</span>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 px-2.5"
                      disabled={busy}
                      aria-label={`Add ${channel.name}`}
                      onClick={() => void add(channel)}
                    >
                      Add
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {data.channels.length > SHOWN && (
        <Button variant="ghost" size="sm" onClick={() => setShowAll((value) => !value)}>
          {showAll ? 'Show fewer' : `Show all ${data.channels.length}`}
        </Button>
      )}
      {canAdd && (
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <Checkbox
            checked={older}
            onCheckedChange={(checked) => setOlder(checked === true)}
            aria-label="When adding, also show older messages already picked up"
          />
          When adding, also show older messages already picked up
        </label>
      )}
      {!waiting && data.unnamed_packets > 0 && (
        <form
          className="space-y-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim()) void tryName();
          }}
        >
          <p className="text-xs text-muted-foreground">
            {data.unnamed_packets} more channel packets have no known name: private channels,
            unusual hashtags, or damaged packets. Know a hashtag name? Try it.
          </p>
          <div className="flex max-w-sm gap-2">
            <Input
              aria-label="Hashtag name to try"
              placeholder="#name"
              maxLength={32}
              autoCapitalize="none"
              autoCorrect="off"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            <Button type="submit" variant="outline" disabled={busy || !name.trim()}>
              Try
            </Button>
          </div>
          {/* The finder runs on the graphics card, which not every browser offers. */}
          {onOpenFinder && 'gpu' in navigator && (
            <div className="space-y-1 pt-1">
              <Button type="button" variant="outline" size="sm" onClick={onOpenFinder}>
                Search harder
              </Button>
              <p className="text-xs text-muted-foreground">
                Opens the Channel Finder, which tries combinations of letters and numbers on packets
                that arrive while it is open, and adds the channels it finds.
              </p>
            </div>
          )}
        </form>
      )}
    </div>
  );
}
