import type { AlertChannels, ChangeSummary } from './types.js';

async function postJson(url: string, body: unknown): Promise<void> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Alert endpoint returned HTTP ${response.status}`);
}

export async function sendChangeAlert(args: {
  actorKey: string;
  scopeHash: string;
  summary: ChangeSummary;
  notableChanges?: unknown[];
  channels: AlertChannels;
}): Promise<string[]> {
  const { actorKey, scopeHash, summary, notableChanges = [], channels } = args;
  const message = `${actorKey}: ${summary.new} new, ${summary.updated} updated, ${summary.removed} removed, ${summary.unchanged} unchanged.`;
  const payload = { actorKey, scopeHash, summary, notableChanges: notableChanges.slice(0, 50), message };
  const jobs: Array<{ name: string; run: () => Promise<void> }> = [];
  if (channels.slackWebhookUrl) jobs.push({ name: 'Slack', run: () => postJson(channels.slackWebhookUrl!, { text: message }) });
  if (channels.discordWebhookUrl) jobs.push({ name: 'Discord', run: () => postJson(channels.discordWebhookUrl!, { content: message }) });
  if (channels.genericWebhookUrl) jobs.push({ name: 'generic webhook', run: () => postJson(channels.genericWebhookUrl!, payload) });

  const failures: string[] = [];
  await Promise.all(jobs.map(async ({ name, run }) => {
    try {
      await run();
    } catch (error) {
      failures.push(`${name}: ${(error as Error).message}`);
    }
  }));
  return failures;
}
