import type {
  ChangeMetadata,
  ChangedField,
  DiffConfig,
  DiffResult,
  RemovedRecord,
  SnapshotEntry,
  SnapshotMap,
  TrackedRecord,
} from './types.js';
import { cloneSerializable, hashValue } from './utils.js';

function resolveId<T extends Record<string, unknown>>(record: T, idField: DiffConfig<T>['idField']): string {
  const raw = typeof idField === 'function' ? idField(record) : record[idField];
  const id = String(raw ?? '').trim();
  if (!id) throw new Error('Every record must have a non-empty stable ID.');
  return id;
}

function watchedValues<T extends Record<string, unknown>>(record: T, fields: DiffConfig<T>['watchedFields']): Record<string, unknown> {
  return Object.fromEntries(fields.map((field) => [field, cloneSerializable(record[field])]));
}

function changedFields(
  previous: Record<string, unknown>,
  current: Record<string, unknown>,
  watchedFields: string[],
  numericFields: Set<string>,
): ChangedField[] {
  const changed: ChangedField[] = [];
  for (const field of watchedFields) {
    const oldValue = previous[field];
    const newValue = current[field];
    if (hashValue(oldValue) === hashValue(newValue)) continue;
    const item: ChangedField = { field, oldValue, newValue };
    if (numericFields.has(field) && typeof oldValue === 'number' && typeof newValue === 'number') {
      item.delta = Number((newValue - oldValue).toFixed(6));
      item.deltaPercent = oldValue === 0 ? null : Number((((newValue - oldValue) / oldValue) * 100).toFixed(4));
    }
    changed.push(item);
  }
  return changed;
}

export function diffSnapshots<T extends Record<string, unknown>>(
  records: T[],
  previousSnapshot: SnapshotMap,
  config: DiffConfig<T>,
  now = new Date().toISOString(),
): DiffResult<T> {
  const removalGuardRatio = Math.min(Math.max(config.removalGuardRatio ?? 0.5, 0), 1);
  const numericFields = new Set<string>((config.numericFields ?? []).map(String));
  const watchedFields = config.watchedFields.map(String);
  const currentIds = new Set<string>();
  const currentEntries: SnapshotMap = {};
  const trackedRecords: Array<TrackedRecord<T>> = [];
  let created = 0;
  let updated = 0;
  let unchanged = 0;

  for (const record of records) {
    const id = resolveId(record, config.idField);
    if (currentIds.has(id)) throw new Error(`Duplicate stable ID in current records: ${id}`);
    currentIds.add(id);
    const values = watchedValues(record, config.watchedFields);
    const hash = hashValue(values);
    const previous = previousSnapshot[id];
    const changes = previous ? changedFields(previous.watchedValues, values, watchedFields, numericFields) : [];
    const status = !previous ? 'new' : changes.length > 0 ? 'updated' : 'unchanged';
    if (status === 'new') created += 1;
    else if (status === 'updated') updated += 1;
    else unchanged += 1;

    const firstSeenAt = previous?.firstSeenAt ?? now;
    const enrichedBase: T & ChangeMetadata = {
      ...record,
      firstSeenAt,
      lastSeenAt: now,
      changeStatus: status,
      changedFields: changes,
    };
    const enriched = enrichedBase as TrackedRecord<T>;
    const dynamicFields = enriched as Record<string, unknown>;
    for (const change of changes) {
      if (change.delta !== undefined) {
        dynamicFields[`${change.field}Change`] = change.delta;
        dynamicFields[`${change.field}ChangePct`] = change.deltaPercent ?? null;
      }
    }
    trackedRecords.push(enriched);
    currentEntries[id] = { hash, watchedValues: values, firstSeenAt, lastSeenAt: now };
  }

  const previousCount = Object.keys(previousSnapshot).length;
  const currentCount = currentIds.size;
  const ratio = previousCount === 0 ? 1 : currentCount / previousCount;
  let removalDetectionSkipped = false;
  let removalDetectionSkippedReason: string | null = null;
  if (config.completeRun !== true) {
    removalDetectionSkipped = true;
    removalDetectionSkippedReason = 'The run was not explicitly marked complete.';
  } else if (previousCount > 0 && ratio < removalGuardRatio) {
    removalDetectionSkipped = true;
    removalDetectionSkippedReason = `Current ID count is ${(ratio * 100).toFixed(1)}% of the previous snapshot, below the ${(removalGuardRatio * 100).toFixed(1)}% guard.`;
  }

  const removedRecords: RemovedRecord[] = [];
  if (!removalDetectionSkipped) {
    for (const [id, previous] of Object.entries(previousSnapshot)) {
      if (currentIds.has(id)) continue;
      removedRecords.push({
        recordId: id,
        previousValues: cloneSerializable(previous.watchedValues),
        firstSeenAt: previous.firstSeenAt,
        lastSeenAt: previous.lastSeenAt,
        removedAt: now,
        changeStatus: 'removed',
        changedFields: [],
      });
    }
  }

  const nextSnapshot: SnapshotMap = removalDetectionSkipped
    ? { ...previousSnapshot, ...currentEntries }
    : currentEntries;

  return {
    records: trackedRecords,
    removedRecords,
    nextSnapshot,
    summary: {
      new: created,
      updated,
      unchanged,
      removed: removedRecords.length,
      previousSnapshotCount: previousCount,
      currentRecordCount: currentCount,
      removalDetectionSkipped,
      removalDetectionSkippedReason,
    },
  };
}
