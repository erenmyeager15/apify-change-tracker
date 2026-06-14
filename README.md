# Apify Change Tracker

A reusable TypeScript package for adding input-scoped snapshots, change detection, history metadata, guarded removal detection, alerts, and lightweight self-health records to Apify Actors.

This folder is a shared library, not an Actor and not a Store product.

## Why Snapshots Are Input-Scoped

Different searches, cities, countries, filters, and selected sources must never share one snapshot. Pass the normalized actor input through `scope` so each comparable run gets its own history:

```ts
const changes = await trackChanges(records, {
  actorKey: 'india-ecommerce-price-tracker',
  scope: {
    sources: input.sources,
    searchQueries: input.searchQueries,
    city: input.city,
    brands: [...input.brands].sort(),
  },
  idField: (record) => `${record.source}:${record.productId}`,
  watchedFields: ['price', 'mrp', 'inStock'],
  numericFields: ['price', 'mrp'],
  completeRun: completedAllPagesWithoutBlocking,
});
```

## Integration

```ts
import { shouldCharge, trackChanges } from '@fascinating-lentil/apify-change-tracker';

const changes = await trackChanges(records, config);
for (const record of changes.records) {
  await Actor.pushData(record);
  if (shouldCharge(record)) await Actor.charge({ eventName: 'product-scraped' });
}
```

`shouldCharge(record)` returns `false` for unchanged records. Pass `true` as its second argument only when an actor intentionally charges for unchanged output.

Removed items are returned separately in `removedRecords`. This protects existing dataset schemas from incomplete synthetic records. Store them in a separate dataset or emit them only after the actor's schema explicitly supports removal events.

## Removal Safety

Missing IDs become `removed` only when both conditions are true:

1. The integration explicitly sets `completeRun: true` after all expected pages and sources completed without blocking.
2. The current ID count passes `removalGuardRatio`, which defaults to 50% of the previous snapshot.

If either condition fails, missing IDs remain in the next snapshot and no removal events are emitted. Do not set `completeRun` from input alone; derive it from actual source completion.

## Snapshot Persistence

- Stores compact IDs, watched values, hashes, and timestamps rather than full records.
- Splits snapshots by entry count and serialized size.
- Keeps each KV record below a conservative 7.5 MB target.
- Writes a new generation first and the manifest last.
- Cleans previous chunks only after the manifest commit.
- Uses a best-effort per-scope lease to reject overlapping updates.

Avoid concurrent runs for the exact same actor and input scope. Apify Key-Value Store does not provide compare-and-swap transactions, so the lease reduces concurrency risk but cannot provide a distributed transaction guarantee.

## Output Metadata

Every current record receives:

- `firstSeenAt`
- `lastSeenAt`
- `changeStatus`: `new`, `updated`, or `unchanged`
- `changedFields`
- Numeric deltas such as `priceChange` and `priceChangePct`

## Recommended Configurations

| Actor family | Stable ID | Watched fields |
|---|---|---|
| Global/India tenders | `source:tenderId` | `status`, `closingDate`, `tenderValue`, `corrigendumCount` |
| India price tracker | `source:productId` | `price`, `mrp`, `discountPercent`, `inStock` |
| App intelligence | `source:appId` | `ratingValue`, `ratingCount`, `version`, `lastUpdated` |
| Company registry | `source:entityId` | `status`, `lastFilingDate`, `accountsNextDue` |
| Clinical trials | `source:recordId` | `status`, `phase`, `enrollmentCount`, `completionDate` |
| Jobs aggregator | `source:sourceJobId` | `availability`, `postedAt`, `salary` |
| Telecom plans | `source:planName:circle` | `price`, `validity`, `data`, `benefits` |
| Restaurants | `source:restaurantId` | `rating`, `reviewCount`, `costForTwo`, `openClosedStatus` |
| Shopify products | `store:productId:variantId` | `price`, `compareAtPrice`, `available` |

## Alerts

`sendChangeAlert()` supports Slack, Discord, and generic JSON webhooks. Keep webhook URLs in secret actor inputs and never include them in logs or output.

## Self Health

`selfCheck()` stores a small per-scope history of success, item count, duration, and a non-sensitive error code. The private Portfolio Monitor should still rely primarily on its own controlled smoke tests.

## Installation Options

For local development:

```powershell
npm install "E:\Apify Change Tracker"
```

For an Apify-deployed actor, package the library and keep the archive inside that actor repository:

```powershell
cd "E:\Apify Change Tracker"
npm run pack:local
```

Copy the generated `.tgz` into the actor's `vendor/` folder and reference it in that actor's `package.json`:

```json
{
  "dependencies": {
    "@fascinating-lentil/apify-change-tracker": "file:vendor/fascinating-lentil-apify-change-tracker-1.0.0.tgz"
  }
}
```

This keeps Apify cloud builds reproducible without requiring a public npm package.

## Verification

```powershell
npm install
npm test
npm run pack:local
```

## License

Apache-2.0
