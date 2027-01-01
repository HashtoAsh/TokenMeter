import { useEffect, useRef, useCallback } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useStore } from './stores/useStore';
import { HOVER_COOLDOWN, HOVER_HIDE_DELAY, SLIDE_DURATION } from './layout';
import { computeTargetRect, detectDockSide } from './lib/windowGeometry';
import { animateToRect, getWorkArea, readRect } from './lib/windowTauri';
import FloatingBar from './components/FloatingBar';
import QuickInfo from './components/QuickInfo';
import DetailPanel from './components/DetailPanel';
import ErrorBoundary from './components/ErrorBoundary';

function App() {
  const {
    edgeState,
    setEdgeState,
    dockSide,
    setDockSide,
    fetchConfig,
    fetchPresets,
    fetchOverview,
    fetchRequests,
    fetchBalances,
    fetchProxyStatus,
    fetchPricing,
    fetchAutostart,
    subscribeEvents,
  } = useStore();
  const leaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastDockAtRef = useRef(0);
  const hoverArmedRef = useRef(true);
  const prevEdgeStateRef = useRef<typeof edgeState | null>(null);
  const firstApplyRef = useRef(true);

  useEffect(() => {
    void fetchConfig();
    void fetchPresets();
    void fetchOverview();
    void fetchRequests();
    void fetchBalances();
    void fetchProxyStatus();
    void fetchPricing();
    void fetchAutostart();
    const unsub = subscribeEvents();
    return () => {
      unsub();
    };
  }, [
    fetchConfig,
    fetchPresets,
    fetchOverview,
    fetchRequests,
    fetchBalances,
    fetchProxyStatus,
    fetchPricing,
    fetchAutostart,
    subscribeEvents,
  ]);

  useEffect(() => {
    const app = getCurrentWindow();
    let cancelled = false;
    (async () => {
      const from = await readRect(app);
      if (!from) return;
      const area = await getWorkArea(app);
      if (cancelled) return;

      const detected = detectDockSide(from, area);
      const side = detected ?? dockSide;
      if (detected && detected !== dockSide) setDockSide(detected);

      const isFirstApply = prevEdgeStateRef.current === null;
      prevEdgeStateRef.current = edgeState;
      if (edgeState === 'docked' && !isFirstApply) {
        lastDockAtRef.current = Date.now();
        hoverArmedRef.current = false;
      }

      const to = computeTargetRect(edgeState, side, from, area);
      const duration = firstApplyRef.current ? 0 : SLIDE_DURATION;
      firstApplyRef.current = false;
      await animateToRect(app, from, to, () => cancelled, duration);
    })();
    return () => {
      cancelled = true;
    };
  }, [edgeState, dockSide, setDockSide]);

  const handleMouseEnter = useCallback(() => {
    if (leaveTimerRef.current) {
      clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
    const st = useStore.getState();
    if (st.edgeState !== 'docked' || st.dragging) return;
    if (!hoverArmedRef.current) return;
    if (Date.now() - lastDockAtRef.current < HOVER_COOLDOWN) return;
    setEdgeState('hovering');
  }, [setEdgeState]);

  const handleMouseLeave = useCallback(() => {
    if (leaveTimerRef.current) {
      clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
    const st = useStore.getState();
    if (st.edgeState === 'docked') {
      hoverArmedRef.current = true;
      return;
    }
    leaveTimerRef.current = setTimeout(() => {
      const s = useStore.getState();
      if (s.dragging) return;
      s.setEdgeState('docked');
    }, HOVER_HIDE_DELAY);
  }, []);

  const handleClick = useCallback(() => {
    const st = useStore.getState();
    if (st.edgeState === 'hovering') st.setEdgeState('expanded');
  }, []);

  useEffect(() => {
    return () => {
      if (leaveTimerRef.current) {
        clearTimeout(leaveTimerRef.current);
      }
    };
  }, []);

  return (
    <ErrorBoundary>
      <div
        className="w-full h-screen bg-transparent"
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        {edgeState === 'docked' && <FloatingBar edge={dockSide} />}
        {edgeState === 'hovering' && <QuickInfo onClick={handleClick} />}
        {edgeState === 'expanded' && <DetailPanel />}
      </div>
    </ErrorBoundary>
  );
}

export default App;
