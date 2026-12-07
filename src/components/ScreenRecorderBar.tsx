import React from 'react';
import { Mic, MicOff, Pause, Play, Square, Volume2, VolumeX, X } from 'lucide-react';
import type { WhatsAppProfile, WhatsAppProfileId } from '../types/converter';
import { formatBytes, formatTimer, WHATSAPP_PROFILES } from '../utils/fileHelpers';

interface ScreenRecorderPopoverProps {
  withMic: boolean;
  withSystemAudio: boolean;
  profileId: WhatsAppProfileId;
  onChangeMic: (v: boolean) => void;
  onChangeSystemAudio: (v: boolean) => void;
  onChangeProfile: (id: WhatsAppProfileId) => void;
  onStart: () => void;
  onClose: () => void;
}

export const ScreenRecorderPopover: React.FC<ScreenRecorderPopoverProps> = ({
  withMic,
  withSystemAudio,
  profileId,
  onChangeMic,
  onChangeSystemAudio,
  onChangeProfile,
  onStart,
  onClose,
}) => {
  const activeProfile = WHATSAPP_PROFILES.find((p) => p.id === profileId) || WHATSAPP_PROFILES[0];
  const isAudioOnlyWithoutSource = activeProfile.kind === 'audio' && !withMic && !withSystemAudio;

  return (
    <div className="absolute right-0 top-12 w-80 sm:w-96 bg-slate-900 border border-emerald-500/40 rounded-2xl p-4 shadow-2xl z-50 space-y-3.5">
      <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
        <span className="text-xs font-bold text-white font-display">
          Grabación · WhatsApp y Audio MP3
        </span>
        <button
          type="button"
          onClick={onClose}
          className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 cursor-pointer"
          title="Cerrar"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Capture Profiles: MP4 (720p fijo) + MP3 (Solo Audio) */}
      <div className="space-y-1.5">
        <span className="text-[11px] font-semibold text-slate-300 block">
          Formato de captura:
        </span>
        <div className="grid grid-cols-2 gap-1.5">
          {WHATSAPP_PROFILES.map((prof: WhatsAppProfile) => {
            const active = prof.id === profileId;
            return (
              <button
                key={prof.id}
                type="button"
                onClick={() => onChangeProfile(prof.id)}
                className={`py-2 px-2.5 rounded-xl text-left border transition cursor-pointer ${
                  active
                    ? 'bg-emerald-600/20 border-emerald-500 text-emerald-100'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="text-xs font-bold leading-tight">
                  {prof.id === 'standard_720p' ? 'MP4' : 'MP3'}
                </div>
                <div className="text-[10px] opacity-80 mt-0.5 leading-tight">
                  {prof.id === 'standard_720p' ? 'Video 720p fijo' : 'Solo Audio'}
                </div>
              </button>
            );
          })}
        </div>
        <p className="text-[10px] text-slate-400 leading-snug">{activeProfile.description}</p>
      </div>

      {/* Microphone Audio Toggle */}
      <div className="space-y-1.5">
        <span className="text-[11px] font-semibold text-slate-300 block">
          Audio del ambiente (micrófono):
        </span>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => onChangeMic(true)}
            className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold border cursor-pointer transition flex items-center justify-center gap-1.5 ${
              withMic
                ? 'bg-emerald-600/20 border-emerald-500 text-emerald-200'
                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Mic className="w-3.5 h-3.5" />
            <span>Con micrófono</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeMic(false)}
            className={`py-1.5 px-2 rounded-lg text-[11px] font-medium border cursor-pointer transition flex items-center justify-center gap-1.5 ${
              !withMic
                ? 'bg-emerald-600/20 border-emerald-500 text-emerald-200'
                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            <MicOff className="w-3.5 h-3.5" />
            <span>Sin micrófono</span>
          </button>
        </div>
      </div>

      {/* System Audio Toggle */}
      <div className="space-y-1.5">
        <span className="text-[11px] font-semibold text-slate-300 block">
          Audio del sistema (equipo / pestaña):
        </span>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => onChangeSystemAudio(true)}
            className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold border cursor-pointer transition flex items-center justify-center gap-1.5 ${
              withSystemAudio
                ? 'bg-emerald-600/20 border-emerald-500 text-emerald-200'
                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Volume2 className="w-3.5 h-3.5" />
            <span>Con audio sistema</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeSystemAudio(false)}
            className={`py-1.5 px-2 rounded-lg text-[11px] font-medium border cursor-pointer transition flex items-center justify-center gap-1.5 ${
              !withSystemAudio
                ? 'bg-emerald-600/20 border-emerald-500 text-emerald-200'
                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            <VolumeX className="w-3.5 h-3.5" />
            <span>Sin audio sistema</span>
          </button>
        </div>
      </div>

      {isAudioOnlyWithoutSource && (
        <p className="text-[11px] text-amber-300">
          Activá al menos el micrófono o el audio del sistema para grabar solo audio.
        </p>
      )}

      <button
        type="button"
        disabled={isAudioOnlyWithoutSource}
        onClick={onStart}
        className="w-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold py-2.5 rounded-xl text-xs transition cursor-pointer shadow-lg shadow-emerald-950/50"
      >
        {activeProfile.kind === 'audio' && !withSystemAudio
          ? 'Iniciar grabación de audio'
          : 'Elegir pantalla e iniciar'}
      </button>

      {activeProfile.kind === 'video' && (
        <p className="text-[10px] text-slate-400 leading-snug">
          Al detener, la app detecta y recorta automáticamente el recuadro del video para quitar barras o pestañas.
        </p>
      )}
    </div>
  );
};

interface LiveRecordingBarProps {
  elapsedSeconds: number;
  estimatedBytes: number;
  isPaused: boolean;
  isAudioOnly: boolean;
  profileLabel: string;
  onTogglePause: () => void;
  onStop: () => void;
}

export const LiveRecordingBar: React.FC<LiveRecordingBarProps> = ({
  elapsedSeconds,
  estimatedBytes,
  isPaused,
  isAudioOnly,
  profileLabel,
  onTogglePause,
  onStop,
}) => {
  const mb = estimatedBytes / (1024 * 1024);
  const waTip = isAudioOnly
    ? 'Se exportará en MP3 real'
    : mb <= 16
      ? 'Apto envío directo WhatsApp'
      : 'Enviar como Documento en WhatsApp';

  return (
    <div className="bg-slate-900/95 border-b border-red-500/40 px-5 py-2.5 flex flex-wrap items-center justify-between gap-3 z-20 shrink-0">
      <div className="flex items-center gap-4">
        <div className="flex items-center gap-2">
          <span
            className={`w-2.5 h-2.5 rounded-full ${
              isPaused ? 'bg-amber-400' : 'bg-red-500'
            }`}
          />
          <span className="text-xs font-bold uppercase tracking-wider text-white">
            {isPaused ? 'Pausada' : 'Grabando'}
          </span>
          <span className="text-[11px] text-slate-400 hidden sm:inline">· {profileLabel}</span>
        </div>

        <div className="flex items-center gap-4 border-l border-slate-800 pl-4">
          <div>
            <span className="text-[10px] uppercase tracking-wider text-slate-500 block">
              Cronómetro
            </span>
            <span className="text-sm font-bold font-mono tabular-nums text-white">
              {formatTimer(elapsedSeconds)}
            </span>
          </div>

          <div>
            <span className="text-[10px] uppercase tracking-wider text-slate-500 block">
              Peso estimado
            </span>
            <span className="text-sm font-bold font-mono tabular-nums text-emerald-400">
              {formatBytes(estimatedBytes)}
            </span>
          </div>

          <span className="text-[11px] text-slate-400 hidden md:inline">{waTip}</span>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onTogglePause}
          className="px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 cursor-pointer flex items-center gap-1.5 transition whitespace-nowrap"
        >
          {isPaused ? (
            <>
              <Play className="w-3.5 h-3.5 text-emerald-400" />
              <span>Reanudar</span>
            </>
          ) : (
            <>
              <Pause className="w-3.5 h-3.5 text-amber-400" />
              <span>Pausar</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onStop}
          className="px-3.5 py-1.5 rounded-xl text-xs font-bold bg-red-600 hover:bg-red-500 text-white cursor-pointer flex items-center gap-1.5 transition whitespace-nowrap shadow-md"
        >
          <Square className="w-3.5 h-3.5 fill-current" />
          <span>Detener y Guardar</span>
        </button>
      </div>
    </div>
  );
};
