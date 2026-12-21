import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

import { usePreferenceSync } from '../utils/livePreferences';
import { getBoolPreference, setBoolPreference } from '../utils/boolPreference';

// Browser-local preference for rendering MeshCore Open rich-chat payloads
// (Giphy GIFs and emoji reactions) instead of their raw encoded text. GIF
// rendering fetches images from media.giphy.com, so it is off by default.
export const RENDER_RICH_PAYLOADS_KEY = 'remoteterm-render-rich-payloads';

// Web page previews: the server fetches the page, which shows the page's host
// the server's address. Anyone can post a link, so this is off by default too.
export const LINK_PREVIEWS_KEY = 'remoteterm-link-previews';

interface RichPayloadContextValue {
  linkPreviews: boolean;
  setLinkPreviews: (enabled: boolean) => void;
  renderRichPayloads: boolean;
  setRenderRichPayloads: (enabled: boolean) => void;
}

const RichPayloadContext = createContext<RichPayloadContextValue>({
  linkPreviews: false,
  setLinkPreviews: () => {},
  renderRichPayloads: false,
  setRenderRichPayloads: () => {},
});

export function RichPayloadProvider({ children }: { children: ReactNode }) {
  const [renderRichPayloads, setState] = useState(() =>
    getBoolPreference(RENDER_RICH_PAYLOADS_KEY)
  );
  usePreferenceSync(
    () => setState(getBoolPreference(RENDER_RICH_PAYLOADS_KEY)),
    RENDER_RICH_PAYLOADS_KEY
  );
  const setRenderRichPayloads = useCallback((enabled: boolean) => {
    setState(enabled);
    setBoolPreference(RENDER_RICH_PAYLOADS_KEY, enabled);
  }, []);
  const [linkPreviews, setLinkPreviewsState] = useState(() => getBoolPreference(LINK_PREVIEWS_KEY));
  usePreferenceSync(
    () => setLinkPreviewsState(getBoolPreference(LINK_PREVIEWS_KEY)),
    LINK_PREVIEWS_KEY
  );
  const setLinkPreviews = useCallback((enabled: boolean) => {
    setLinkPreviewsState(enabled);
    setBoolPreference(LINK_PREVIEWS_KEY, enabled);
  }, []);
  const value = useMemo(
    () => ({ renderRichPayloads, setRenderRichPayloads, linkPreviews, setLinkPreviews }),
    [renderRichPayloads, setRenderRichPayloads, linkPreviews, setLinkPreviews]
  );
  return <RichPayloadContext.Provider value={value}>{children}</RichPayloadContext.Provider>;
}

export function useRichPayloads() {
  return useContext(RichPayloadContext);
}
