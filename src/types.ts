export type ChangeStatus = 'new' | 'updated' | 'unchanged';

export interface ChangedField {
  field: string;
  oldValue: unknown;
  newValue: unknown;
  delta?: number;
  deltaPercent?: number | null;
}

export interface ChangeMetadata {
  firstSeenAt: string;
  lastSeenAt: string;
  changeStatus: ChangeStatus;
  changedFields: ChangedField[];
}

export type TrackedRecord<T extends Record<string, unknown>> = T & ChangeMetadata & Record<string, unknown>;

export interface RemovedRecord {
  recordId: string;
  previousValues: Record<string, unknown>;
  firstSeenAt: string;
  lastSeenAt: string;
  removedAt: string;
  changeStatus: 'removed';
  changedFields: [];
}

export interface SnapshotEntry {
  hash: string;
  watchedValues: Record<string, unknown>;
  firstSeenAt: string;
  lastSeenAt: string;
}

export type SnapshotMap = Record<string, SnapshotEntry>;

export interface SnapshotManifest {
  version: 1;
  actorKey: string;
  scopeHash: string;
  generation: string;
  chunks: string[];
  recordCount: number;
  updatedAt: string;
}

export interface SnapshotChunk {
  version: 1;
  entries: SnapshotMap;
}

export interface SnapshotLease {
  owner: string;
  expiresAt: string;
}

export interface SnapshotStore {
  getValue<T>(key: string): Promise<T | null>;
  setValue(key: string, value: unknown | null): Promise<void>;
}

export interface DiffConfig<T extends Record<string, unknown>> {
  idField: keyof T & string | ((record: T) => string);
  watchedFields: Array<keyof T & string>;
  numericFields?: Array<keyof T & string>;
  completeRun?: boolean;
  removalGuardRatio?: number;
}

export interface TrackChangesConfig<T extends Record<string, unknown>> extends DiffConfig<T> {
  actorKey: string;
  scope?: unknown;
  snapshotStoreName?: string;
  store?: SnapshotStore;
  lockTtlSecs?: number;
  maxEntriesPerChunk?: number;
}

export interface ChangeSummary {
  new: number;
  updated: number;
  unchanged: number;
  removed: number;
  previousSnapshotCount: number;
  currentRecordCount: number;
  removalDetectionSkipped: boolean;
  removalDetectionSkippedReason: string | null;
}

export interface DiffResult<T extends Record<string, unknown>> {
  records: Array<TrackedRecord<T>>;
  removedRecords: RemovedRecord[];
  nextSnapshot: SnapshotMap;
  summary: ChangeSummary;
}

export interface TrackChangesResult<T extends Record<string, unknown>> extends DiffResult<T> {
  scopeHash: string;
  snapshotStoreName: string;
}

export interface AlertChannels {
  slackWebhookUrl?: string;
  discordWebhookUrl?: string;
  genericWebhookUrl?: string;
}

export interface SelfCheckInput {
  actorKey: string;
  success: boolean;
  itemCount: number;
  durationMillis: number;
  scope?: unknown;
  errorCode?: string | null;
  storeName?: string;
  historyLimit?: number;
}

export interface SelfCheckSample {
  checkedAt: string;
  success: boolean;
  itemCount: number;
  durationMillis: number;
  errorCode: string | null;
}
