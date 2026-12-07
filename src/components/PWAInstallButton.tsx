import React from 'react';
import { MonitorDown, WifiOff } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  onOpenInstallModal: () => void;
  onInstalled?: () => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  onOpenInstallModal,
  onInstalled,
}) => {
  const { isInstallable, isInstalled, install } = usePWAInstall();

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const ok = await install();
      if (ok && onInstalled) {
        onInstalled();
      }
      return;
    }
    onOpenInstallModal();
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      title="Instalar Irujo Legal Tools en Windows con un clic (sin archivos .bat ni consola)"
      className="bg-emerald-600/20 hover:bg-emerald-600/35 text-emerald-300 border border-emerald-500/40 px-3 py-2 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0"
    >
      <MonitorDown className="w-3.5 h-3.5 text-emerald-400" />
      <span>Instalar App</span>
    </button>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-xl bg-amber-600/95 border border-amber-400/40 px-3 py-1.5 text-xs font-semibold text-white shadow-xl">
      <WifiOff className="w-3.5 h-3.5" />
      <span>Modo sin conexión · Funciones locales activas</span>
    </div>
  );
};
