import React, { useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FolderArchive,
  Globe,
  Loader2,
  MonitorDown,
  Puzzle,
  Sparkles,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { isExtensionVersionAtLeast } from '../utils/fileHelpers';

export type InstallModalTab = 'app' | 'extension';

interface InstallCenterModalProps {
  initialTab?: InstallModalTab;
  isExtensionInstalled?: boolean;
  extensionVersion?: string;
  extensionAutoDownloaded?: boolean;
  onClose: () => void;
  onNotify: (msg: string) => void;
  onExportHtml?: () => void;
  isExportingHtml?: boolean;
  onExportNetlifyZip?: () => void;
  isExportingNetlifyZip?: boolean;
  onExportChromeExtension?: () => void;
  isExportingChromeExtension?: boolean;
}

export const InstallCenterModal: React.FC<InstallCenterModalProps> = ({
  initialTab = 'app',
  isExtensionInstalled = false,
  extensionVersion = '',
  extensionAutoDownloaded = false,
  onClose,
  onNotify,
  onExportHtml,
  isExportingHtml,
  onExportNetlifyZip,
  isExportingNetlifyZip,
  onExportChromeExtension,
  isExportingChromeExtension,
}) => {
  const { isInstallable, isInstalled, isIOS, isInIframe, install } = usePWAInstall();
  const [activeTab, setActiveTab] = useState<InstallModalTab>(initialTab);

  const isLocalFile =
    typeof window !== 'undefined' && window.location.protocol === 'file:';
  const extUpToDate =
    isExtensionInstalled && isExtensionVersionAtLeast(extensionVersion, '1.9.2');

  const handleInstallClick = async () => {
    const ok = await install();
    if (ok) {
      onNotify('Irujo Legal Tools quedó instalada en tu equipo.');
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl w-full max-w-xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-600/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400">
              <MonitorDown className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white font-display">
                {activeTab === 'app' ? 'Instalar App de Escritorio' : 'Instalar Extensión Chrome'}
              </h3>
              <p className="text-[11px] text-slate-400">
                Configuración guiada rápida · Sin consola ni archivos de sistema
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-3 flex gap-2 border-b border-slate-800 bg-slate-900/60">
          <button
            type="button"
            onClick={() => setActiveTab('app')}
            className={`px-3 py-2 text-xs font-semibold rounded-t-xl border-b-2 transition cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'app'
                ? 'border-emerald-400 text-white bg-slate-950/60'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
            <span>App de Escritorio</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('extension')}
            className={`px-3 py-2 text-xs font-semibold rounded-t-xl border-b-2 transition cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'extension'
                ? 'border-violet-400 text-white bg-slate-950/60'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Puzzle className="w-3.5 h-3.5 text-violet-400" />
            <span>Extensión Chrome (v1.9.2)</span>
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 text-xs text-slate-300 leading-relaxed max-h-[75vh] overflow-y-auto">
          {activeTab === 'app' ? (
            <>
              {isInstalled ? (
                <div className="bg-slate-950 border border-emerald-500/40 rounded-xl p-4 flex items-center gap-2.5 text-emerald-300">
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  <span className="font-semibold">
                    ¡Irujo Legal Tools ya está instalada en modo aplicación! Podés fijarla en la barra de tareas de Windows.
                  </span>
                </div>
              ) : isLocalFile ? (
                <div className="bg-slate-950 border border-amber-500/40 rounded-xl p-4 space-y-2 text-amber-100">
                  <div className="font-bold text-white flex items-center gap-1.5">
                    <Globe className="w-4 h-4 text-amber-400" />
                    <span>Estás usando una copia HTML local (file://)</span>
                  </div>
                  <p className="text-[11px] text-slate-300">
                    Para enviar videos desde Chrome a este HTML local, activá <strong className="text-white">Permitir acceso a las URL de archivo</strong> en los detalles de la extensión dentro de <span className="font-mono text-emerald-300">chrome://extensions</span>, o usá <strong className="text-white">Instalar App</strong> desde la versión HTTPS publicada.
                  </p>
                </div>
              ) : isInstallable ? (
                <div className="bg-slate-950 border border-emerald-500/40 rounded-xl p-4 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-bold text-white text-sm">Lista para instalar en 1 clic</div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      Se instala como ventana independiente de Windows fijable en la barra de tareas.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleInstallClick}
                    className="px-4 py-2.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white flex items-center gap-1.5 transition cursor-pointer shrink-0 shadow-lg shadow-emerald-950/50"
                  >
                    <MonitorDown className="w-4 h-4" />
                    <span>Instalar ahora</span>
                  </button>
                </div>
              ) : isIOS ? (
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-2">
                  <div className="font-bold text-white">En iPhone / iPad (Safari):</div>
                  <p>1. Tocá el botón <strong className="text-white">Compartir</strong> abajo.</p>
                  <p>2. Elegí <strong className="text-emerald-300">Agregar a pantalla de inicio</strong>.</p>
                </div>
              ) : (
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-3">
                  {isInIframe && (
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800">
                      <div>
                        <div className="font-bold text-white">Paso previo (vista previa):</div>
                        <div className="text-[11px] text-slate-400">
                          Abrí la app en su propia pestaña HTTPS para activar el botón directo de instalación.
                        </div>
                      </div>
                      <a
                        href={typeof window !== 'undefined' ? window.location.href : '/'}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white flex items-center gap-1.5 transition shrink-0"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Abrir en pestaña propia</span>
                      </a>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <div className="font-bold text-white">Instalación rápida en Chrome o Edge:</div>
                    <p>
                      <strong className="text-emerald-300">1.</strong> En la pestaña HTTPS, tocá el ícono de instalar en la barra de direcciones (o el menú <strong className="text-white">⋮</strong>).
                    </p>
                    <p>
                      <strong className="text-emerald-300">2.</strong> Elegí{' '}
                      <strong className="text-white">Instalar página como aplicación…</strong> y confirmá <strong className="text-white">Instalar</strong>.
                    </p>
                  </div>
                </div>
              )}

              {(onExportNetlifyZip || onExportHtml) && (
                <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-white">Exportar paquete estático</div>
                    <div className="text-[11px] text-slate-400">
                      ZIP listo para Netlify Drop o HTML portátil.
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {onExportNetlifyZip && (
                      <button
                        type="button"
                        disabled={isExportingNetlifyZip}
                        onClick={onExportNetlifyZip}
                        className="px-3 py-1.5 rounded-lg text-[11px] font-bold bg-sky-600 hover:bg-sky-500 text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        {isExportingNetlifyZip ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <FolderArchive className="w-3.5 h-3.5" />
                        )}
                        <span>{isExportingNetlifyZip ? 'Compilando...' : 'ZIP Netlify (PWA)'}</span>
                      </button>
                    )}
                    {onExportHtml && (
                      <button
                        type="button"
                        disabled={isExportingHtml}
                        onClick={onExportHtml}
                        className="px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/30 flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        {isExportingHtml ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <FileCode2 className="w-3 h-3" />
                        )}
                        <span>HTML portátil</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              {extUpToDate ? (
                <div className="bg-emerald-950/40 border border-emerald-500/40 rounded-xl p-3.5 flex items-center gap-2.5 text-emerald-200">
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                  <div>
                    <div className="font-bold text-white">
                      ¡Extensión Irujo Legal Tools v{extensionVersion} activa!
                    </div>
                    <p className="text-[11px] text-emerald-200/80 mt-0.5">
                      Puente ancho activo para videos pesados (hasta 550 MB directo en la app de escritorio o descarga directa Chrome si supera ese límite). Al cerrar Irujo se apaga sola.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="bg-violet-950/35 border border-violet-500/40 rounded-xl p-3.5 flex items-start gap-2.5">
                  <Puzzle className="w-4 h-4 text-violet-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-white">
                      {extensionAutoDownloaded
                        ? 'ZIP descargado y dirección copiada al portapapeles'
                        : isExtensionInstalled
                          ? `Actualizá tu extensión (v${extensionVersion} → v1.9.2)`
                          : 'Instalá la extensión v1.9.2 en 20 segundos'}
                    </div>
                    <p className="text-[11px] text-slate-300 mt-0.5">
                      {extensionAutoDownloaded
                        ? 'Chrome bloquea instalar extensiones sin tu confirmación: solo descomprimí el ZIP y cargalo en chrome://extensions (ya copiado con Ctrl+V).'
                        : 'Descomprimí el ZIP y cargalo en chrome://extensions. Se comunica con la app de escritorio mediante puente ancho y se apaga al cerrarla.'}
                    </p>
                  </div>
                </div>
              )}

              {onExportChromeExtension && (
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-bold text-white text-xs">
                      Paquete Extensión Chrome (v1.9.2)
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      Incluye puente ancho para videos pesados hacia Windows App.
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isExportingChromeExtension}
                    onClick={onExportChromeExtension}
                    className="px-3.5 py-2 rounded-xl text-xs font-bold bg-violet-600 hover:bg-violet-500 disabled:opacity-60 text-white flex items-center gap-1.5 cursor-pointer shrink-0 shadow-lg shadow-violet-950/40"
                  >
                    {isExportingChromeExtension ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Download className="w-4 h-4" />
                    )}
                    <span>
                      {isExportingChromeExtension
                        ? 'Generando ZIP...'
                        : extUpToDate
                          ? 'Descargar ZIP nuevamente'
                          : 'Descargar ZIP (.zip)'}
                    </span>
                  </button>
                </div>
              )}

              {!extUpToDate && (
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-2.5">
                  <div className="font-bold text-white">Pasos rápidos en Chrome:</div>
                  <p>
                    <strong className="text-violet-300">1.</strong> Descomprimí{' '}
                    <strong className="text-white">Irujo_Legal_Tools_Extension_Chrome.zip</strong> en una carpeta.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <span>
                      <strong className="text-violet-300">2.</strong> Abrí una pestaña nueva, pegá{' '}
                      <span className="font-mono text-emerald-300 select-text">chrome://extensions</span> y activá{' '}
                      <strong className="text-white">Modo de desarrollador</strong>.
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText('chrome://extensions');
                        onNotify('Copiado "chrome://extensions". Abrí una pestaña nueva y pegalo con Ctrl+V.');
                      }}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-700 text-emerald-300 flex items-center gap-1 cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      <span>Copiar dirección</span>
                    </button>
                  </div>
                  <p>
                    <strong className="text-violet-300">3.</strong> Tocá{' '}
                    <strong className="text-white">Cargar descomprimida</strong> (o el ícono de actualizar 🔄 si ya estaba cargada) y elegí la carpeta.
                  </p>
                </div>
              )}

              <p className="text-[11px] text-slate-400">
                Cuando cerrás la Ventana Irujo o la app fijada en la barra de tareas, la extensión apaga sus menús y scripts automáticamente para que navegues 100% rápido.
              </p>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-800 bg-slate-900/95 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 cursor-pointer"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
};
