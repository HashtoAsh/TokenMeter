import { useStore } from '../stores/useStore';
import { useWindowDrag } from '../hooks/useWindowDrag';
import { formatMoney } from '../utils/money';

interface QuickInfoProps {
  onClick?: () => void;
}

export default function QuickInfo({ onClick }: QuickInfoProps) {
  const { overview, proxyStatus } = useStore();
  const dragProps = useWindowDrag();
  const primaryTotal = overview?.totalsByCurrency[0];

  return (
    <div
      onPointerDown={dragProps}
      className="h-screen w-full bg-gray-800/95 backdrop-blur-md text-white p-4 animate-slide-in cursor-pointer"
      onClick={onClick}
    >
      <div className="flex items-center justify-between mb-4 cursor-move">
        <h3 className="text-sm font-medium text-gray-300">TokenMeter</h3>
        <div
          className={`w-2 h-2 rounded-full ${proxyStatus.running ? 'bg-green-400' : 'bg-gray-500'}`}
        />
      </div>

      {primaryTotal ? (
        <div className="bg-gray-700/50 rounded p-2">
          <div className="text-xs text-gray-400">今日费用</div>
          <div className="text-xl font-mono text-yellow-400">
            {formatMoney(primaryTotal.cost, primaryTotal.currency)}
          </div>
        </div>
      ) : (
        <div className="text-center text-gray-500 text-sm mt-8">
          暂无请求记录
        </div>
      )}

      <div className="absolute bottom-4 left-4 right-4 text-xs text-gray-500 text-center">
        点击查看详情
      </div>
    </div>
  );
}
