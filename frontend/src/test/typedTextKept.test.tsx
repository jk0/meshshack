import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { CommandPalette } from '../components/CommandPalette';
import { ContactRoutingOverrideModal } from '../components/ContactRoutingOverrideModal';
import { SettingsRadioSection } from '../components/settings/SettingsRadioSection';
import type { AppSettings, Contact, RadioConfig } from '../types';

const contact = {
  public_key: 'AA'.repeat(32),
  name: 'Alice',
  type: 1,
  direct_path: null,
  direct_path_len: -1,
  last_seen: 1700000000,
} as unknown as Contact;

const config = {
  public_key: 'BB'.repeat(32),
  name: 'Base',
  lat: 1,
  lon: 2,
  tx_power: 17,
  max_tx_power: 22,
  radio: { freq: 910.525, bw: 62.5, sf: 7, cr: 5 },
  path_hash_mode: 0,
  path_hash_mode_supported: false,
  multi_acks_enabled: false,
} as unknown as RadioConfig;

const appSettings = {
  advert_interval: 0,
  flood_scope: '',
  known_regions: [],
  max_radio_contacts: 200,
  send_gap_seconds: 2,
  room_keepalive_minutes: 0,
} as unknown as AppSettings;

describe('typed text survives updates', () => {
  it('keeps a typed route when the contact is heard again', () => {
    const modal = (c: Contact) => (
      <ContactRoutingOverrideModal
        open
        contact={c}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onError={vi.fn()}
      />
    );
    const { rerender } = render(modal(contact));
    fireEvent.change(screen.getByLabelText('Forced route'), { target: { value: 'ae,f1' } });

    rerender(modal({ ...contact, last_seen: 1700000100 }));

    expect(screen.getByLabelText('Forced route')).toHaveValue('ae,f1');
  });

  function radioSection(c: RadioConfig) {
    return (
      <SettingsRadioSection
        config={c}
        health={null}
        appSettings={appSettings}
        pageMode
        onSave={vi.fn(async () => {})}
        onSaveAppSettings={vi.fn(async () => {})}
        onSetPrivateKey={vi.fn(async () => {})}
        onReboot={vi.fn(async () => {})}
        onRefreshConfig={vi.fn(async () => {})}
        onDisconnect={vi.fn(async () => {})}
        onReconnect={vi.fn(async () => {})}
        onAdvertise={vi.fn(async () => {})}
        meshDiscovery={null}
        meshDiscoveryLoadingTarget={null}
        onDiscoverMesh={vi.fn(async () => {})}
        regionDiscovery={null}
        regionDiscoveryLoading={false}
        onDiscoverRegions={vi.fn(async () => {})}
        onClose={vi.fn()}
      />
    );
  }

  it('keeps typed radio settings when the extra ACK box saves itself', () => {
    const { rerender } = render(radioSection(config));
    fireEvent.change(screen.getByLabelText('Latitude'), { target: { value: '40.5' } });

    rerender(radioSection({ ...config, multi_acks_enabled: true }));

    expect(screen.getByLabelText('Latitude')).toHaveValue(40.5);
    expect(screen.getByLabelText('Extra Direct ACK Transmission')).toBeChecked();
  });

  it('shows what the radio kept after a save, even when that is unchanged', () => {
    const { rerender } = render(radioSection(config));
    fireEvent.change(screen.getByLabelText('Latitude'), { target: { value: '40.5' } });

    rerender(radioSection({ ...config }));

    expect(screen.getByLabelText('Latitude')).toHaveValue(1);
  });
});

describe('CommandPalette', () => {
  const toggle = () => fireEvent.keyDown(document, { key: 'k', metaKey: true });

  it.each(['shortcut', 'choice'])('starts empty after closing by %s', (how) => {
    Element.prototype.scrollIntoView = vi.fn();
    render(
      <CommandPalette
        contacts={[]}
        channels={[]}
        onSelectConversation={vi.fn()}
        onOpenSettings={vi.fn()}
        onRepeaterAutoLogin={vi.fn()}
      />
    );
    toggle();
    fireEvent.change(screen.getByPlaceholderText('Jump to...'), { target: { value: 'map' } });
    if (how === 'shortcut') toggle();
    else act(() => screen.getByText('Map View').click());
    expect(screen.queryByPlaceholderText('Jump to...')).not.toBeInTheDocument();

    toggle();

    expect(screen.getByPlaceholderText('Jump to...')).toHaveValue('');
  });
});
