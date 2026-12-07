export type TargetId =
  | 'pdf'
  | 'jpg'
  | 'png'
  | 'webp'
  | 'txt'
  | 'doc'
  | 'xls'
  | 'ppt'
  | 'html'
  | 'mp4'
  | 'avi'
  | 'flv'
  | 'mp3'
  | 'gif'
  | 'zip_pack';

export type FileCategory =
  | 'video'
  | 'audio'
  | 'pdf'
  | 'image'
  | 'word'
  | 'excel'
  | 'text'
  | 'other';

export interface TargetDefinition {
  id: TargetId;
  label: string;
  ext: string;
  description: string;
  accentClass: string;
  borderHoverClass: string;
}

export type TranscriptionMode = 'literal' | 'timestamps' | 'clean';

export interface ConversionSettings {
  quality: number; // 30 - 100
  dpiScale: number; // 1.5 | 2.0 | 3.0
  mergeImagesToPdf: boolean;
  autoZip: boolean;
  autoSaveCapture: boolean;
  transcriptionMode: TranscriptionMode;
}

export interface GeneratedOutput {
  name: string;
  blob: Blob;
  previewUrl?: string;
}

export interface HistoryEntry {
  id: string;
  name: string;
  size: number;
  targetLabel: string;
  createdAt: string;
  blob: Blob;
}

export interface TranscriptSession {
  sourceName: string;
  sourceFile: File;
  text: string;
  engine: 'gemini' | 'whisper-offline';
  mode: TranscriptionMode;
}

export type WhatsAppProfileId = 'standard_720p' | 'audio_only';

export interface WhatsAppProfile {
  id: WhatsAppProfileId;
  kind: 'video' | 'audio';
  label: string;
  shortLabel: string;
  width: number;
  height: number;
  fps: number;
  videoBitsPerSecond: number;
  audioBitsPerSecond: number;
  description: string;
}

export type MediaDownloadQuality = '720' | '1080' | 'best';

export type RemoteResourceKind = 'video' | 'audio' | 'pdf' | 'file';

export interface DiscoveredPageAsset {
  url: string;
  label: string;
  kind: RemoteResourceKind;
}

export interface RemoteMediaInfo {
  originalUrl: string;
  resolvedUrl: string;
  title: string;
  extractor: string;
  kind?: RemoteResourceKind;
  fileExt?: string;
  durationSeconds?: number;
  thumbnail?: string;
  discoveredAssets?: DiscoveredPageAsset[];
  clientVideoUrl?: string;
  clientAudioUrl?: string;
  isDashSplit?: boolean;
  resolvedByExtension?: boolean;
}

