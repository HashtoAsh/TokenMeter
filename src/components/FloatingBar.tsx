import { useStore } from '../stores/useStore';
import { useWindowDrag } from '../hooks/useWindowDrag';
import type { DockSide } from '../types';

interface FloatingBarProps {
  edge: DockSide;
}

export default function FloatingBar({ edge }: FloatingBarProps) {
  const { config } = useStore();
  const dragProps = useWindowDrag();

  return (
    <div
      onPointerDown={dragProps}
      className="h-screen w-full bg-transparent cursor-move relative"
    >
      <div
        className={`
          absolute top-0 h-full w-[22px]
          bg-gray-800/90 backdrop-blur-sm
          flex flex-col items-center justify-center gap-2
          hover:bg-gray-700/90 transition-colors
          ${edge === 'right' ? 'right-0' : 'left-0'}`}
      >
        <div className="w-1 h-6 bg-blue-400 rounded-full" />
        <div className="w-1 h-6 bg-green-400 rounded-full opacity-60" />

        {config.providers.length > 0 && (
          <div className="absolute bottom-2 w-4 h-4 bg-blue-500 rounded-full flex items-center justify-center text-[10px] text-white">
            {config.providers.length}
          </div>
        )}
      </div>
    </div>
  );
}
