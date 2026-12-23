import { useEffect, useState } from 'react';
import { Maximize, Minimize } from 'lucide-react';

export default function FullscreenButton() {
  const [full, setFull] = useState(!!document.fullscreenElement);
  const [error, setError] = useState(false);
  useEffect(() => {
    const update = () => setFull(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', update);
    return () => document.removeEventListener('fullscreenchange', update);
  }, []);

  if (!document.fullscreenEnabled) return null;
  const label = full ? '退出全屏' : '进入全屏';
  return <button type="button" className="live-icon" title={label} aria-label={label}
    onClick={async () => {
      setError(false);
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen();
      } catch { setError(true); }
    }}>
    {full ? <Minimize size={19} /> : <Maximize size={19} />}
    {error && <span role="alert" className="absolute right-4 top-full bg-theme-card p-2 text-sm">浏览器未允许切换全屏</span>}
  </button>;
}
