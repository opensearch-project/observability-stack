import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { DataSource, DataSourceApi, PrometheusSource, ensureDataSource } from '../custom-resources/dqs-datasource/ensure';

const ARN = 'arn:aws:opensearch:us-east-1:123456789012:datasource/demo_prometheus';
const OURS: PrometheusSource = {
  RoleArn: 'arn:aws:iam::123456789012:role/ObsStack-demo-DqsRole',
  WorkspaceArn: 'arn:aws:aps:us-east-1:123456789012:workspace/ws-ours',
};
const THEIRS: PrometheusSource = {
  RoleArn: 'arn:aws:iam::123456789012:role/someone-elses-role',
  WorkspaceArn: 'arn:aws:aps:us-east-1:123456789012:workspace/ws-theirs',
};
// What the service returns for a name that is taken: HTTP 400, "Datasource already exists."
const taken = () => Object.assign(new Error('Datasource already exists.'), { name: 'ValidationException' });

/** An account's data sources by name, with the calls made against them. */
function account(existing: Record<string, PrometheusSource> = {}) {
  const sources = new Map(Object.entries(existing));
  const calls: string[] = [];
  const api: DataSourceApi = {
    add: async (name, prometheus) => {
      calls.push(`add ${name}`);
      if (sources.has(name)) throw taken();
      sources.set(name, prometheus);
      return { DataSourceArn: ARN };
    },
    get: async (name): Promise<DataSource> => {
      calls.push(`get ${name}`);
      return { DataSourceArn: ARN, DataSourceType: { Prometheus: sources.get(name) } };
    },
  };
  return { api, calls, sources };
}

describe('ensureDataSource', () => {
  it('creates the data source when the name is free', async () => {
    const { api, calls, sources } = account();
    assert.equal(await ensureDataSource(api, 'demo_prometheus', OURS, 'd', false), ARN);
    assert.deepEqual(calls, ['add demo_prometheus']);
    assert.deepEqual(sources.get('demo_prometheus'), OURS);
  });

  it('fails a create whose name belongs to a data source of another workspace, and leaves that one alone', async () => {
    const { api, sources } = account({ demo_prometheus: THEIRS });
    await assert.rejects(
      ensureDataSource(api, 'demo_prometheus', OURS, 'd', false),
      /'demo_prometheus' already exists and connects to another Prometheus workspace \(arn:aws:aps:us-east-1:123456789012:workspace\/ws-theirs\)/,
    );
    assert.deepEqual(sources.get('demo_prometheus'), THEIRS);
  });

  it('accepts a data source an earlier attempt of the same create left: same role and workspace', async () => {
    const { api, calls } = account({ demo_prometheus: OURS });
    assert.equal(await ensureDataSource(api, 'demo_prometheus', OURS, 'd', false), ARN);
    assert.deepEqual(calls, ['add demo_prometheus', 'get demo_prometheus']);
  });

  it('returns the stack\'s own data source on an update that keeps the name', async () => {
    const { api } = account({ demo_prometheus: OURS });
    const changed = { ...OURS, WorkspaceArn: 'arn:aws:aps:us-east-1:123456789012:workspace/ws-new' };
    assert.equal(await ensureDataSource(api, 'demo_prometheus', changed, 'd', true), ARN);
  });

  it('fails on a data source whose settings cannot be read, instead of assuming it is the stack\'s', async () => {
    const { api } = account({ demo_prometheus: {} });
    await assert.rejects(ensureDataSource(api, 'demo_prometheus', OURS, 'd', false), /another Prometheus workspace \(unknown\)/);
  });

  it('passes on any other error from the service', async () => {
    const api: DataSourceApi = {
      add: async () => { throw Object.assign(new Error('The limit for number of DataSources allowed has been exceeded'), { name: 'LimitExceededException' }); },
      get: async () => { throw new Error('get must not be called'); },
    };
    await assert.rejects(ensureDataSource(api, 'demo_prometheus', OURS, 'd', false), /limit for number of DataSources/);
  });
});
