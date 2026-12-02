/**
 * Deletes end-to-end test stacks that a run left behind, for example after a cancelled or timed-out job.
 *
 *   npx ts-node test/e2e/cleanup.ts --run <id>               the stacks of one run.ts --run <id>
 *   npx ts-node test/e2e/cleanup.ts --older-than-hours <n>   every test stack created more than n hours ago
 *     [--wait]
 *
 * Only stacks named ObsStack-e2e-* and tagged obs-stack-e2e=true are touched. A stack whose delete failed is deleted
 * again. Without --wait the deletes are started and the script returns; with it, it waits and exits non-zero if a
 * stack is still there.
 */
import { execFileSync } from 'child_process';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

const run = arg('run');
const olderThanHours = arg('older-than-hours');
const wait = process.argv.includes('--wait');
const region = process.env.AWS_REGION;

function aws(...args: string[]): any {
  const out = execFileSync('aws', [...args, '--region', region!, '--output', 'json'],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  return out.trim() ? JSON.parse(out) : {};
}

interface Stack { StackName: string; StackStatus: string; CreationTime: string; Tags?: { Key: string; Value: string }[] }

/** The test stacks to delete: by run tag, or by age. */
export function selectStacks(stacks: Stack[], opts: { run?: string; olderThanMs?: number; now: number }): Stack[] {
  return stacks.filter((s) => {
    const tags = Object.fromEntries((s.Tags ?? []).map((t) => [t.Key, t.Value]));
    if (!s.StackName.startsWith('ObsStack-e2e-') || tags['obs-stack-e2e'] !== 'true') return false;
    if (s.StackStatus === 'DELETE_IN_PROGRESS' || s.StackStatus === 'DELETE_COMPLETE') return false;
    if (opts.run !== undefined) return tags['obs-stack-e2e-run'] === opts.run;
    return opts.now - Date.parse(s.CreationTime) > opts.olderThanMs!;
  });
}

async function main() {
  if (!region) throw new Error('Set AWS_REGION');
  if (!run === !olderThanHours) throw new Error('Pass exactly one of --run <id> or --older-than-hours <n>');
  const stacks = selectStacks(aws('cloudformation', 'describe-stacks').Stacks ?? [],
    { run, olderThanMs: olderThanHours ? Number(olderThanHours) * 3_600_000 : undefined, now: Date.now() });
  if (!stacks.length) {
    console.log('no test stacks to delete');
    return;
  }
  for (const s of stacks) {
    console.log(`deleting ${s.StackName} (${s.StackStatus}, created ${s.CreationTime})`);
    aws('cloudformation', 'delete-stack', '--stack-name', s.StackName);
  }
  if (!wait) return;
  const deadline = Date.now() + 45 * 60_000;
  let left = stacks.map((s) => s.StackName);
  while (left.length && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 30_000));
    left = left.filter((name) => {
      try {
        const status = aws('cloudformation', 'describe-stacks', '--stack-name', name).Stacks[0].StackStatus;
        if (status === 'DELETE_FAILED') aws('cloudformation', 'delete-stack', '--stack-name', name);
        return true;
      } catch {
        return false;
      }
    });
  }
  if (left.length) {
    console.error(`still there: ${left.join(', ')}`);
    process.exitCode = 1;
  } else {
    console.log('deleted');
  }
}

if (require.main === module) main().catch((e) => { console.error(e); process.exitCode = 1; });
