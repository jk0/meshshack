import { useEffect, useState } from 'react';

import type { FileHost } from '../../types';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { toast } from '../ui/sonner';

const DEFAULTS: FileHost = { upload_url: '', field: 'file', authorization: '', origins: [] };

/** Where attachments are uploaded: qu.ax unless another host is entered. */
export function FileHostSetting({
  host = DEFAULTS,
  onSave,
}: {
  host?: FileHost;
  onSave: (host: FileHost) => Promise<void>;
}) {
  const [draft, setDraft] = useState(host);
  const [custom, setCustom] = useState(host.upload_url !== '');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setDraft(host);
    setCustom(host.upload_url !== '');
  }, [host]);

  const save = async (next: FileHost) => {
    setSaving(true);
    try {
      await onSave(next);
      toast.success('File host saved');
    } catch (err) {
      setCustom(host.upload_url !== '' || custom);
      toast.error('Failed to save', {
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    } finally {
      setSaving(false);
    }
  };

  const choose = (own: boolean) => {
    setCustom(own);
    if (!own && host.upload_url) void save({ ...draft, upload_url: '' });
  };

  const changed =
    draft.upload_url !== host.upload_url ||
    draft.field !== host.field ||
    draft.authorization !== host.authorization;

  return (
    <div className="space-y-3">
      <h3 className="text-base font-semibold tracking-tight">Attachments</h3>
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor="file-host">Upload files to</Label>
        <select
          id="file-host"
          className="h-10 rounded-md border border-input bg-background px-3 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          value={custom ? 'own' : 'quax'}
          disabled={saving}
          onChange={(e) => choose(e.target.value === 'own')}
        >
          <option value="quax">qu.ax</option>
          <option value="own">My own file host</option>
        </select>
      </div>
      <p className="text-[0.8125rem] text-muted-foreground">
        Anyone with the link can open an attached file, whichever host holds it.
      </p>
      {custom && (
        <form
          className="space-y-3 pl-7"
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            void save({ ...draft, upload_url: draft.upload_url.trim() });
          }}
        >
          <div className="space-y-1">
            <Label htmlFor="file-host-url">Upload address</Label>
            <Input
              id="file-host-url"
              type="url"
              required
              placeholder="https://files.example.com/"
              value={draft.upload_url}
              onChange={(e) => setDraft({ ...draft, upload_url: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="file-host-field">Form field for the file</Label>
            <Input
              id="file-host-field"
              required
              value={draft.field}
              onChange={(e) => setDraft({ ...draft, field: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="file-host-auth">Authorization header (if the host needs one)</Label>
            <Input
              id="file-host-auth"
              type="password"
              autoComplete="new-password"
              value={draft.authorization}
              onChange={(e) => setDraft({ ...draft, authorization: e.target.value })}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            Works with hosts that take a normal form upload and answer with the file&apos;s link,
            such as rustypaste or 0x0. The link has to fit in a mesh message, and must open for the
            people you send it to. Pictures show in your chat; other people see the link.
          </p>
          <Button type="submit" size="sm" disabled={saving || !changed}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </form>
      )}
    </div>
  );
}
