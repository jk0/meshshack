import { useEffect, useRef, useState } from 'react';

import { usePreferenceSync } from '../utils/livePreferences';
import { api } from '../api';
import { useRecentPackets } from '../hooks/usePacketHistory';
import type { Contact, ContactAdvertPathSummary, RadioConfig, RawPacket } from '../types';
import {
  getVisualizerSettings,
  saveVisualizerSettings,
  VISUALIZER_SETTINGS_KEY,
} from '../utils/visualizerSettings';
import { VisualizerControls } from './visualizer/VisualizerControls';
import { VisualizerTooltip } from './visualizer/VisualizerTooltip';
import { prefersReducedMotion } from './visualizer/shared';
import { useVisualizerData3D } from './visualizer/useVisualizerData3D';
import { useVisualizer3DScene } from './visualizer/useVisualizer3DScene';

const ADVERT_PATH_REFRESH_MS = 5 * 60 * 1000;
/** How far back the live graph starts when it keeps nodes however old they are. */
const DEFAULT_RECENT_MINUTES = 30;
const ADVERT_PATH_RETRY_MS = 30 * 1000;

interface PacketVisualizer3DProps {
  packets: RawPacket[];
  /** Show `packets` as one static snapshot instead of a live stream. */
  historical?: boolean;
  /** Start the live graph from stored packets; off while hidden or not ready. */
  loadRecent?: boolean;
  contacts: Contact[];
  config: RadioConfig | null;
  fullScreen?: boolean;
  onFullScreenChange?: (fullScreen: boolean) => void;
}

export function PacketVisualizer3D({
  packets,
  historical = false,
  loadRecent = false,
  contacts,
  config,
  fullScreen,
  onFullScreenChange,
}: PacketVisualizer3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  const [savedSettings] = useState(getVisualizerSettings);
  const [showAmbiguousPaths, setShowAmbiguousPaths] = useState(savedSettings.showAmbiguousPaths);
  const [showAmbiguousNodes, setShowAmbiguousNodes] = useState(savedSettings.showAmbiguousNodes);
  const [useAdvertPathHints, setUseAdvertPathHints] = useState(savedSettings.useAdvertPathHints);
  const [collapseLikelyKnownSiblingRepeaters, setCollapseLikelyKnownSiblingRepeaters] = useState(
    savedSettings.collapseLikelyKnownSiblingRepeaters
  );
  const [splitAmbiguousByTraffic, setSplitAmbiguousByTraffic] = useState(
    savedSettings.splitAmbiguousByTraffic
  );
  const [chargeStrength, setChargeStrength] = useState(savedSettings.chargeStrength);
  const [observationWindowSec, setObservationWindowSec] = useState(
    savedSettings.observationWindowSec
  );
  const [letEmDrift, setLetEmDrift] = useState(savedSettings.letEmDrift);
  const [particleSpeedMultiplier, setParticleSpeedMultiplier] = useState(
    savedSettings.particleSpeedMultiplier
  );
  // On a phone the open controls cover the graph: they start closed there, and
  // opening them does not change what is saved for wider screens.
  const [onPhone] = useState(() => window.innerWidth < 768);
  const [showControls, setShowControls] = useState(!onPhone && savedSettings.showControls);
  const [autoOrbit, setAutoOrbit] = useState(savedSettings.autoOrbit);
  const [pruneStaleNodes, setPruneStaleNodes] = useState(savedSettings.pruneStaleNodes);
  const [pruneStaleMinutes, setPruneStaleMinutes] = useState(savedSettings.recentMinutes);
  usePreferenceSync(() => {
    const saved = getVisualizerSettings();
    setShowAmbiguousPaths(saved.showAmbiguousPaths);
    setShowAmbiguousNodes(saved.showAmbiguousNodes);
    setUseAdvertPathHints(saved.useAdvertPathHints);
    setCollapseLikelyKnownSiblingRepeaters(saved.collapseLikelyKnownSiblingRepeaters);
    setSplitAmbiguousByTraffic(saved.splitAmbiguousByTraffic);
    setChargeStrength(saved.chargeStrength);
    setObservationWindowSec(saved.observationWindowSec);
    setLetEmDrift(saved.letEmDrift);
    setParticleSpeedMultiplier(saved.particleSpeedMultiplier);
    setPruneStaleNodes(saved.pruneStaleNodes);
    setPruneStaleMinutes(saved.recentMinutes);
    setAutoOrbit(saved.autoOrbit);
    if (!onPhone) setShowControls(saved.showControls);
  }, VISUALIZER_SETTINGS_KEY);
  // null until the first load finishes: the graph waits for it, since these
  // say which repeaters this radio hears directly.
  const [repeaterAdvertPaths, setRepeaterAdvertPaths] = useState<ContactAdvertPathSummary[] | null>(
    null
  );

  useEffect(() => {
    saveVisualizerSettings({
      ...getVisualizerSettings(),
      showAmbiguousPaths,
      showAmbiguousNodes,
      useAdvertPathHints,
      collapseLikelyKnownSiblingRepeaters,
      splitAmbiguousByTraffic,
      chargeStrength,
      observationWindowSec,
      letEmDrift,
      particleSpeedMultiplier,
      pruneStaleNodes,
      recentMinutes: pruneStaleMinutes,
      autoOrbit,
      ...(onPhone ? {} : { showControls }),
    });
  }, [
    onPhone,
    showAmbiguousPaths,
    showAmbiguousNodes,
    useAdvertPathHints,
    collapseLikelyKnownSiblingRepeaters,
    splitAmbiguousByTraffic,
    chargeStrength,
    observationWindowSec,
    letEmDrift,
    particleSpeedMultiplier,
    pruneStaleNodes,
    pruneStaleMinutes,
    autoOrbit,
    showControls,
  ]);

  useEffect(() => {
    let cancelled = false;

    let timer: ReturnType<typeof setTimeout> | null = null;

    async function loadRepeaterAdvertPaths() {
      let delayMs = ADVERT_PATH_REFRESH_MS;
      try {
        const data = await api.getRepeaterAdvertPaths(10);
        if (!cancelled) {
          setRepeaterAdvertPaths(data);
        }
      } catch (error) {
        if (!cancelled) {
          console.debug('Failed to load repeater advert path hints', error);
          // Keep what we had; draw without hints rather than wait forever.
          setRepeaterAdvertPaths((prev) => prev ?? []);
          delayMs = ADVERT_PATH_RETRY_MS;
        }
      }
      if (!cancelled) {
        timer = setTimeout(loadRepeaterAdvertPaths, delayMs);
      }
    }

    loadRepeaterAdvertPaths();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [contacts.length]);

  const recentPackets = useRecentPackets(
    loadRecent && !historical,
    pruneStaleNodes ? pruneStaleMinutes : DEFAULT_RECENT_MINUTES
  );

  const data = useVisualizerData3D({
    packets,
    recentPackets,
    historical,
    contacts,
    config,
    repeaterAdvertPaths,
    showAmbiguousPaths,
    showAmbiguousNodes,
    useAdvertPathHints,
    collapseLikelyKnownSiblingRepeaters,
    splitAmbiguousByTraffic,
    chargeStrength,
    letEmDrift,
    particleSpeedMultiplier,
    observationWindowSec,
    pruneStaleNodes,
    pruneStaleMinutes,
  });

  const { hoveredNodeId, pinnedNodeId } = useVisualizer3DScene({
    containerRef,
    data,
    autoOrbit: autoOrbit && !(historical && prefersReducedMotion()),
  });

  const tooltipNodeId = pinnedNodeId ?? hoveredNodeId;

  return (
    <div
      ref={containerRef}
      className="w-full h-full bg-background relative overflow-hidden"
      role="img"
      aria-label={
        historical
          ? `3D mesh network graph of stored packets: ${data.stats.nodes} nodes and ${data.stats.links} links`
          : '3D mesh network visualizer showing radio nodes as colored spheres and packet transmissions as animated arcs between them'
      }
    >
      <VisualizerControls
        showControls={showControls}
        setShowControls={setShowControls}
        fullScreen={fullScreen}
        onFullScreenChange={onFullScreenChange}
        showAmbiguousPaths={showAmbiguousPaths}
        setShowAmbiguousPaths={setShowAmbiguousPaths}
        showAmbiguousNodes={showAmbiguousNodes}
        setShowAmbiguousNodes={setShowAmbiguousNodes}
        useAdvertPathHints={useAdvertPathHints}
        setUseAdvertPathHints={setUseAdvertPathHints}
        collapseLikelyKnownSiblingRepeaters={collapseLikelyKnownSiblingRepeaters}
        setCollapseLikelyKnownSiblingRepeaters={setCollapseLikelyKnownSiblingRepeaters}
        splitAmbiguousByTraffic={splitAmbiguousByTraffic}
        setSplitAmbiguousByTraffic={setSplitAmbiguousByTraffic}
        observationWindowSec={observationWindowSec}
        setObservationWindowSec={setObservationWindowSec}
        pruneStaleNodes={pruneStaleNodes}
        setPruneStaleNodes={setPruneStaleNodes}
        pruneStaleMinutes={pruneStaleMinutes}
        setPruneStaleMinutes={setPruneStaleMinutes}
        letEmDrift={letEmDrift}
        setLetEmDrift={setLetEmDrift}
        autoOrbit={autoOrbit}
        setAutoOrbit={setAutoOrbit}
        chargeStrength={chargeStrength}
        setChargeStrength={setChargeStrength}
        particleSpeedMultiplier={particleSpeedMultiplier}
        setParticleSpeedMultiplier={setParticleSpeedMultiplier}
        nodeCount={data.stats.nodes}
        linkCount={data.stats.links}
        onExpandContract={data.expandContract}
        onClearAndReset={data.clearAndReset}
        historical={historical}
      />

      <VisualizerTooltip
        activeNodeId={tooltipNodeId}
        canonicalNodes={data.canonicalNodes}
        canonicalNeighborIds={data.canonicalNeighborIds}
        renderedNodeIds={data.renderedNodeIds}
      />
    </div>
  );
}
