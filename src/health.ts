import { Actor } from 'apify';
import type { SelfCheckInput, SelfCheckSample } from './types.js';
import { hashValue, storageKeyPart } from './utils.js';

export async function selfCheck(input: SelfCheckInput): Promise<SelfCheckSample[]> {
  const storeName = input.storeName ?? `${storageKeyPart(input.actorKey)}-health`;
  const store = await Actor.openKeyValueStore(storeName);
  const scopeHash = hashValue({ actorKey: input.actorKey, scope: input.scope ?? 'default' }).slice(0, 20);
  const key = `HEALTH_${storageKeyPart(input.actorKey)}_${scopeHash}`;
  const history = (await store.getValue<SelfCheckSample[]>(key)) ?? [];
  const sample: SelfCheckSample = {
    checkedAt: new Date().toISOString(),
    success: input.success,
    itemCount: Math.max(Math.floor(input.itemCount), 0),
    durationMillis: Math.max(Math.floor(input.durationMillis), 0),
    errorCode: input.errorCode ?? null,
  };
  const next = [...history, sample].slice(-Math.min(Math.max(input.historyLimit ?? 30, 1), 200));
  await store.setValue(key, next);
  return next;
}
