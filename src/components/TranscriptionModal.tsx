import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, FileText, X } from 'lucide-react';
import type { TranscriptSession } from '../types/converter';
import { buildRtfDocBlob, classifyFileExtension, getBaseName, getFileExtension, saveBlobWithPicker } from '../utils/fileHelpers';

interface TranscriptionModalProps {
  session: TranscriptSession;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export const TranscriptionModal: React.FC<TranscriptionModalProps> = ({
  session,
  onClose,
  onNotify,
}) => {
  const [editedText, setEditedText] = useState(session.text);
  const [copied, setCopied] = useState(false);

  const mediaUrl = useMemo(() => URL.createObjectURL(session.sourceFile), [session.sourceFile]);
  const isVideo = classifyFileExtension(getFileExtension(session.sourceName)) === 'video';
  const baseName = getBaseName(session.sourceName);

  useEffect(() => {
    return () => {
      URL.revokeObjectURL(mediaUrl);
    };
  }, [mediaUrl]);

  const wordCount = useMemo(() => {
    const trimmed = editedText.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [editedText]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(editedText);
      setCopied(true);
      onNotify('Transcripción copiada al portapapeles.');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      onNotify('No se pudo copiar automáticamente.');
    }
  };

  const handleDownloadTxt = async () => {
    const blob = new Blob([editedText], { type: 'text/plain;charset=utf-8' });
    await saveBlobWithPicker(blob, `${baseName} (transcripcion).txt`);
    onNotify('Archivo TXT guardado.');
  };

  const handleDownloadDoc = async () => {
    const blob = buildRtfDocBlob(`TRANSCRIPCIÓN: ${session.sourceName}`, editedText);
    await saveBlobWithPicker(blob, `${baseName} (transcripcion).doc`);
    onNotify('Documento DOC (OpenOffice/Word) guardado.');
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-white truncate font-display">
              Transcripción — {session.sourceName}
            </h3>
            <p className="text-[11px] text-slate-400">
              Motor: {session.engine === 'gemini' ? 'Gemini Transcribe (Español Rioplatense)' : 'Whisper Local Offline'} ·{' '}
              <span className="font-mono tabular-nums text-emerald-400">{wordCount} palabras</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer shrink-0"
            title="Cerrar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Media player for quick verification */}
        <div className="px-5 py-3 border-b border-slate-800 bg-slate-950/60">
          {isVideo ? (
            <video src={mediaUrl} controls className="w-full max-h-40 rounded-lg bg-black" />
          ) : (
            <audio src={mediaUrl} controls className="w-full h-10" />
          )}
        </div>

        {/* Editable transcript body */}
        <div className="flex-1 min-h-0 p-5 flex flex-col">
          <label className="text-[11px] font-semibold text-slate-400 mb-2 block">
            Texto editable antes de exportar (podés corregir nombres o puntuar libremente):
          </label>
          <textarea
            value={editedText}
            onChange={(e) => setEditedText(e.target.value)}
            className="flex-1 min-h-[240px] w-full bg-slate-950 border border-slate-800 rounded-xl p-4 text-sm text-slate-100 leading-relaxed focus:outline-none focus:border-emerald-500 resize-none font-sans select-text"
          />
        </div>

        {/* Export footer */}
        <div className="px-5 py-3.5 border-t border-slate-800 bg-slate-900/95 flex flex-wrap items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={handleCopy}
            className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer flex items-center gap-2 transition"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-emerald-400" />}
            <span>{copied ? 'Copiado' : 'Copiar texto'}</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadTxt}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer flex items-center gap-1.5 transition"
            >
              <FileText className="w-3.5 h-3.5 text-slate-300" />
              <span>Exportar .TXT</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadDoc}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer flex items-center gap-1.5 transition shadow-lg shadow-emerald-950/50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Exportar .DOC</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
