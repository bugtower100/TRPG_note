import { useRef, useState } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import { useCampaignSession } from '../../context/CampaignContext';
import DocumentWorkspace from './DocumentWorkspace';
import './documentPane.css';

interface DocumentPaneProps {
  hidden: boolean;
  compact: boolean;
  maximized: boolean;
  onUpload: (files: File[]) => void;
  onToggleMaximize: () => void;
}

const MIN_WIDTH = 35;
const MAX_WIDTH = 60;
const clampWidth = (percent: number) => Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, percent));

export default function DocumentPane({ hidden, compact, maximized, onToggleMaximize, onUpload }: DocumentPaneProps) {
  const { currentCampaignId, user } = useCampaignSession();
  const [width, setWidth] = useState(50);
  const drag = useRef<{ x: number; width: number; container: number } | null>(null);
  const full = compact || maximized;

  return (
    <section
      aria-label="模组原文"
      hidden={hidden}
      className="prep-document"
      style={{ width: full ? '100%' : `${width}%` }}
    >
      {!full && (
        <div
          className="prep-divider"
          role="separator"
          tabIndex={0}
          aria-label="调整原文宽度"
          aria-orientation="vertical"
          aria-valuemin={MIN_WIDTH}
          aria-valuemax={MAX_WIDTH}
          aria-valuenow={Math.round(width)}
          aria-valuetext={`原文占 ${Math.round(width)}%`}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { x: event.clientX, width, container: event.currentTarget.closest('.app-panels')!.clientWidth };
          }}
          onPointerMove={(event) => {
            const start = drag.current;
            if (!start || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
            setWidth(clampWidth(start.width + (start.x - event.clientX) * 100 / start.container));
          }}
          onLostPointerCapture={() => { drag.current = null; }}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            setWidth(clampWidth(width + (event.key === 'ArrowLeft' ? 2 : -2)));
          }}
        />
      )}
      {currentCampaignId && user && (
        <DocumentWorkspace key={JSON.stringify([currentCampaignId, user.id])} campaignId={currentCampaignId} user={user} onUpload={onUpload} hidden={hidden}>
          {!compact && (
            <button type="button" className="prep-size" onClick={onToggleMaximize} title={maximized ? '还原双栏' : '最大化原文'}>
              {maximized ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>
          )}
        </DocumentWorkspace>
      )}
    </section>
  );
}
