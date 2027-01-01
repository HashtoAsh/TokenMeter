import { useStore } from '../stores/useStore';
import { useWindowDrag } from '../hooks/useWindowDrag';
import { formatMoney } from '../utils/money';

export default function DetailPanel() {
  const { config, overview, proxyStatus, autostart, setAutostart, setEdgeState } = useStore();
  const dragProps = useWindowDrag();

  return (
    <div
      onPointerDown={dragProps}
      className="h-screen w-full bg-gray-900/95 backdrop-blur-md text-white flex flex-col animate-slide-in"
    >
      <div className="flex items-center justify-between p-4 border-b border-gray-700/50 cursor-move">
        <h2 className="text-sm font-medium">TokenMeter v0.2</h2>
        <button
          onClick={() => setEdgeState('docked')}
          className="px-2 py-1 text-xs bg-gray-700 hover:bg-gray-600 rounded"
        >
          收起
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
        <div className="bg-gray-800 rounded p-3 space-y-1">
          <div className="text-gray-400">Proxy</div>
          <div>
            {proxyStatus.running ? 'Running' : 'Stopped'} · 127.0.0.1:{config.proxy.port}
          </div>
        </div>

        <div className="bg-gray-800 rounded p-3 space-y-1">
          <div className="text-gray-400">Today Overview</div>
          <div>Requests: {overview?.totalRequests ?? 0}</div>
          {overview?.totalsByCurrency.map((t) => (
            <div key={t.currency}>
              {t.currency}: {formatMoney(t.cost, t.currency)}
            </div>
          ))}
        </div>

        <div className="bg-gray-800 rounded p-3 flex items-center justify-between">
          <span>Autostart</span>
          <button
            onClick={() => { void setAutostart(!autostart); }}
            className="px-2 py-1 bg-gray-700 hover:bg-gray-600 rounded"
          >
            {autostart ? 'Enabled' : 'Disabled'}
          </button>
        </div>
      </div>
    </div>
  );
}
