import type {
  CreateExportResponse,
  CreateSiteBody,
  CreateSiteResponse,
  GetPreviewInfoResponse,
  GetStudioResponse,
  ListFilesResponse,
  SaveFileResponse,
  SyncThemeResponse,
  UpdateExportLimitsBody,
  UpdateExportRetentionBody,
  UpdateSettingsBody,
  UpdateSiteBody,
  ValidateFileResponse,
} from '@workspace/api-zod';
import type { z } from 'zod';
import type {
  InternalScript,
  RuntimeStatus,
  ScriptResult,
  PHPRequest,
  PHPResponse,
} from '@workspace/wordpress-runtime';

/** Tipos del contrato (derivados de los esquemas Zod generados). */
export type StudioState = z.infer<typeof GetStudioResponse>;
export type StudioSettings = z.infer<typeof UpdateSettingsBody>;
export type ExportRecord = z.infer<typeof CreateExportResponse>;
export type ExportType = ExportRecord['type'];
export type SqlTarget = NonNullable<ExportRecord['sqlTarget']>;
export type ExportLimits = z.infer<typeof UpdateExportLimitsBody>;
export type ExportRetention = z.infer<typeof UpdateExportRetentionBody>;
export type ActivityEntry = StudioState['activity'][number];
export type ActivityKind = ActivityEntry['kind'];
export type FileTreeList = z.infer<typeof ListFilesResponse>;
export type FileNode = FileTreeList['trees'][number]['nodes'][number];
export type SaveFileResult = z.infer<typeof SaveFileResponse>;
export type ValidationResult = z.infer<typeof ValidateFileResponse>;
export type SyncResult = z.infer<typeof SyncThemeResponse>;
export type PreviewInfo = z.infer<typeof GetPreviewInfoResponse>;
export type SourceRoot = 'theme' | 'plugin';
export type Site = z.infer<typeof CreateSiteResponse>;
export type CreateSiteInput = z.infer<typeof CreateSiteBody>;
export type UpdateSiteInput = z.infer<typeof UpdateSiteBody>;

/**
 * Lo que la API necesita del runtime de WordPress. `WordPressRuntime` lo cumple;
 * las pruebas usan un doble sin PHP.
 */
export interface StudioRuntime {
  readonly siteUrl: string;
  getStatus(): RuntimeStatus;
  isReady(): boolean;
  request(request: PHPRequest): Promise<PHPResponse>;
  runScript(script: InternalScript, args?: Record<string, unknown>): Promise<ScriptResult>;
  exclusive<T>(label: string, task: () => Promise<T>): Promise<T>;
}

/** Runtime que la API puede arrancar y detener al cambiar de sitio. */
export interface ManagedRuntime extends StudioRuntime {
  start(): Promise<void>;
  stop(): Promise<void>;
}
