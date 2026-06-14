import { randomUUID } from 'node:crypto';
import { Actor } from 'apify';
import { diffSnapshots } from './diff.js';
import type {
  ChangeMetadata,
  SnapshotChunk,
  SnapshotLease,
  SnapshotManifest,
  SnapshotMap,
  SnapshotStore,
  TrackChangesConfig,
  TrackChangesResult,
} from './types.js';
import { hashValue, storageKeyPart } from './utils.js';

const MAX_CHUNK_BYTES = 7_500_000;

async function defaultStore(name: string): Promise<SnapshotStore> {
  return Actor.openKeyValueStore(name);
}

function prefix(actorKey: string, scopeHash: string): string {
  return `CT_${storageKeyPart(actorKey)}_${scopeHash.slice(0, 20)}`;
}

async function loadSnapshot(store: SnapshotStore, manifestKey: string): Promise<{ manifest: SnapshotManifest | null; snapshot: SnapshotMap }> {
  const manifest = await store.getValue<SnapshotManifest>(manifestKey);
  if (!manifest) return { manifest: null, snapshot: {} };
  if (manifest.version !== 1 || !Array.isArray(manifest.chunks)) throw new Error('Unsupported or invalid change-tracker manifest.');

  const snapshot: SnapshotMap = {};
  for (const key of manifest.chunks) {
    const chunk = await store.getValue<SnapshotChunk>(key);
    if (!chunk || chunk.version !== 1 || !chunk.entries) throw new Error(`Snapshot chunk is missing or invalid: ${key}`);
    Object.assign(snapshot, chunk.entries);
  }
  return { manifest, snapshot };
}

function splitSnapshot(snapshot: SnapshotMap, maxEntriesPerChunk: number): SnapshotMap[] {
  const chunks: SnapshotMap[] = [];
  let current: SnapshotMap = {};
  let count = 0;
  let bytes = 0;

  for (const [id, entry] of Object.entries(snapshot).sort(([a], [b]) => a.localeCompare(b))) {
    const entryBytes = Buffer.byteLength(JSON.stringify({ [id]: entry }), 'utf8');
    if (entryBytes > MAX_CHUNK_BYTES) throw new Error(`Snapshot entry ${id} is too large for safe Key-Value Store persistence.`);
    if (count > 0 && (count >= maxEntriesPerChunk || bytes + entryBytes > MAX_CHUNK_BYTES)) {
      chunks.push(current);
      current = {};
      count = 0;
      bytes = 0;
    }
    current[id] = entry;
    count += 1;
    bytes += entryBytes;
  }
  if (count > 0) chunks.push(current);
  return chunks;
}

async function acquireLease(store: SnapshotStore, lockKey: string, ttlSecs: number): Promise<string> {
  const now = Date.now();
  const existing = await store.getValue<SnapshotLease>(lockKey);
  if (existing && new Date(existing.expiresAt).getTime() > now) {
    throw new Error('Another change-tracker run is already updating this actor/input scope.');
  }
  const owner = randomUUID();
  const lease: SnapshotLease = { owner, expiresAt: new Date(now + ttlSecs * 1000).toISOString() };
  await store.setValue(lockKey, lease);
  const verified = await store.getValue<SnapshotLease>(lockKey);
  if (verified?.owner !== owner) throw new Error('Could not acquire the snapshot update lease.');
  return owner;
}

async function releaseLease(store: SnapshotStore, lockKey: string, owner: string): Promise<void> {
  const lease = await store.getValue<SnapshotLease>(lockKey);
  if (lease?.owner === owner) await store.setValue(lockKey, null);
}

async function commitSnapshot(args: {
  store: SnapshotStore;
  manifestKey: string;
  keyPrefix: string;
  actorKey: string;
  scopeHash: string;
  snapshot: SnapshotMap;
  previousManifest: SnapshotManifest | null;
  now: string;
  maxEntriesPerChunk: number;
}): Promise<void> {
  const generation = randomUUID().replace(/-/g, '');
  const chunks = splitSnapshot(args.snapshot, args.maxEntriesPerChunk);
  const chunkKeys: string[] = [];
  for (const [index, entries] of chunks.entries()) {
    const chunkKey = `${args.keyPrefix}_G_${generation}_${String(index).padStart(4, '0')}`;
    await args.store.setValue(chunkKey, { version: 1, entries } satisfies SnapshotChunk);
    chunkKeys.push(chunkKey);
  }

  const manifest: SnapshotManifest = {
    version: 1,
    actorKey: args.actorKey,
    scopeHash: args.scopeHash,
    generation,
    chunks: chunkKeys,
    recordCount: Object.keys(args.snapshot).length,
    updatedAt: args.now,
  };
  await args.store.setValue(args.manifestKey, manifest);

  if (args.previousManifest) {
    await Promise.allSettled(args.previousManifest.chunks
      .filter((key) => !chunkKeys.includes(key))
      .map((key) => args.store.setValue(key, null)));
  }
}

export async function trackChanges<T extends Record<string, unknown>>(
  records: T[],
  config: TrackChangesConfig<T>,
): Promise<TrackChangesResult<T>> {
  if (!config.actorKey.trim()) throw new Error('actorKey is required.');
  if (config.watchedFields.length === 0) throw new Error('At least one watched field is required.');

  const scopeHash = hashValue({ actorKey: config.actorKey, scope: config.scope ?? 'default' });
  const snapshotStoreName = config.snapshotStoreName ?? `${storageKeyPart(config.actorKey)}-change-tracker`;
  const store = config.store ?? await defaultStore(snapshotStoreName);
  const keyPrefix = prefix(config.actorKey, scopeHash);
  const manifestKey = `${keyPrefix}_MANIFEST`;
  const lockKey = `${keyPrefix}_LOCK`;
  const leaseOwner = await acquireLease(store, lockKey, Math.min(Math.max(config.lockTtlSecs ?? 900, 60), 7200));

  try {
    const now = new Date().toISOString();
    const { manifest, snapshot } = await loadSnapshot(store, manifestKey);
    const result = diffSnapshots(records, snapshot, config, now);
    await commitSnapshot({
      store,
      manifestKey,
      keyPrefix,
      actorKey: config.actorKey,
      scopeHash,
      snapshot: result.nextSnapshot,
      previousManifest: manifest,
      now,
      maxEntriesPerChunk: Math.min(Math.max(config.maxEntriesPerChunk ?? 500, 10), 5000),
    });
    return { ...result, scopeHash, snapshotStoreName };
  } finally {
    await releaseLease(store, lockKey, leaseOwner);
  }
}

export function shouldCharge(record: Pick<ChangeMetadata, 'changeStatus'>, chargeUnchanged = false): boolean {
  return chargeUnchanged || record.changeStatus !== 'unchanged';
}
