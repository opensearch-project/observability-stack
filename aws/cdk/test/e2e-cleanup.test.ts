import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { selectStacks } from './e2e/cleanup';

const now = Date.parse('2026-12-02T12:00:00Z');
const stack = (name: string, hoursAgo: number, run: string, status = 'CREATE_COMPLETE', e2e = 'true') => ({
  StackName: name, StackStatus: status, CreationTime: new Date(now - hoursAgo * 3_600_000).toISOString(),
  Tags: [{ Key: 'obs-stack-e2e', Value: e2e }, { Key: 'obs-stack-e2e-run', Value: run }],
});

describe('e2e cleanup', () => {
  const stacks = [
    stack('ObsStack-e2e-dom-aaaaaa', 5, 'r1'),
    stack('ObsStack-e2e-srv-bbbbbb', 1, 'r2'),
    stack('ObsStack-e2e-opt-cccccc', 5, 'r1', 'DELETE_IN_PROGRESS'),
    stack('ObsStack-e2e-eas-dddddd', 6, 'r3', 'DELETE_FAILED'),
    stack('ObsStack-prod', 9, 'r1'),
    stack('ObsStack-e2e-dom-eeeeee', 9, 'r1', 'CREATE_COMPLETE', 'false'),
  ];

  it('selects one run\'s stacks', () => {
    assert.deepEqual(selectStacks(stacks, { run: 'r1', now }).map((s) => s.StackName), ['ObsStack-e2e-dom-aaaaaa']);
  });

  it('selects test stacks older than the cutoff, including failed deletes', () => {
    assert.deepEqual(selectStacks(stacks, { olderThanMs: 3 * 3_600_000, now }).map((s) => s.StackName),
      ['ObsStack-e2e-dom-aaaaaa', 'ObsStack-e2e-eas-dddddd']);
  });

  it('never selects a stack without the e2e name and tag', () => {
    const names = selectStacks(stacks, { olderThanMs: 0, now }).map((s) => s.StackName);
    assert.ok(!names.includes('ObsStack-prod') && !names.includes('ObsStack-e2e-dom-eeeeee'));
  });
});
