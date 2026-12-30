import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import * as cdk from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { ObservabilityStack } from '../lib/observability-stack';

// The APM Infrastructure tab joins a service to its host on host.id (or its pods on cluster + namespace +
// workload). That needs the platform keys on the service map (Data Prepper platform_detection) and host metrics
// whose resource attributes carry the same host.id as the spans. These tests pin both halves of the stack.
function synth(opensearchType: 'managed' | 'serverless' | 'optimized', enableDemo = true) {
  const app = new cdk.App({ context: { 'aws:cdk:bundling-stacks': [] } });
  const stack = new ObservabilityStack(app, 'ObsStack-infra', {
    env: { account: '123456789012', region: 'us-east-1' },
    displayName: 'infra',
    opensearchType,
    enableDemo,
  });
  return Template.fromStack(stack).toJSON() as { Resources: Record<string, any>; Conditions: Record<string, any> };
}

const ofType = (t: { Resources: Record<string, any> }, type: string) =>
  Object.values<any>(t.Resources).filter((r) => r.Type === type);

// The pipeline body and the demo user-data are Fn::Join / Fn::Sub values, so search their JSON.
const text = (r: any) => JSON.stringify(r);

for (const opensearchType of ['managed', 'optimized', 'serverless'] as const) {
  describe(`Infrastructure tab (${opensearchType})`, () => {
    const t = synth(opensearchType);
    const [pipeline] = ofType(t, 'AWS::OSIS::Pipeline');
    const [instance] = ofType(t, 'AWS::EC2::Instance');
    const body = text(pipeline);

    it('enables platform_detection on the service map processor, exactly once', () => {
      assert.equal(body.match(/platform_detection:/g)?.length, 1);
      assert.match(body, /otel_apm_service_map:[\s\S]*?window_duration: 30s[\s\S]*?platform_detection:\\n {10}enabled: true/);
    });

    it('does not change the service identity options', () => {
      assert.ok(body.includes('telemetry.sdk.language'));
      assert.ok(!body.includes('environment_source'), 'environment_source changes service identity and stays off');
    });

    const sub = () => (instance.Properties.UserData['Fn::Base64']['Fn::Sub'] as [string, Record<string, unknown>])[0];
    const heredoc = (marker: string) => sub().match(new RegExp(`<< '${marker}'\\n([\\s\\S]*?)\\n${marker}`))![1];
    // A compose service block: from its key to the next two-space-indented key.
    const service = (compose: string, name: string) => compose.match(new RegExp(`^  ${name}:\\n((?:    .*\\n|\\n)*)`, 'm'))![1];

    it('collects host metrics in a collector of its own, reading the host through /hostfs', () => {
      const hm = heredoc('HOSTMETRICSEOF');
      assert.match(hm, /^receivers:\n {2}hostmetrics:\n {4}collection_interval: 30s\n {4}root_path: \/hostfs$/m);
      for (const scraper of ['cpu', 'memory', 'load', 'filesystem', 'network', 'disk']) {
        assert.match(hm, new RegExp(`^ {6}${scraper}:`, 'm'), `missing ${scraper} scraper`);
      }
      assert.ok(hm.includes('metrics: { receivers: [hostmetrics], processors: [memory_limiter, resourcedetection, batch], exporters: [otlphttp/osis-metrics] }'));
      assert.ok(hm.includes('resourcedetection: { detectors: [env, ec2, system] }'), 'host.id comes from the same detector as the spans');
    });

    it('limits the network scraper to the host\'s physical interfaces, not the per-container veth ones', () => {
      assert.match(heredoc('HOSTMETRICSEOF'), /network:\n {8}include:\n {10}interfaces: \['\^\(eth\|ens\)\[0-9\]\+\$'\]\n {10}match_type: regexp/);
    });

    it('turns off the host collector\'s own telemetry endpoint, since the OTLP collector owns :8888', () => {
      assert.match(heredoc('HOSTMETRICSEOF'), /telemetry:\n {4}metrics:\n {6}level: none/);
    });

    it('sends host metrics to the pipeline\'s metrics endpoint, signed for osis', () => {
      const hm = heredoc('HOSTMETRICSEOF');
      assert.ok(hm.includes('metrics_endpoint: ${OsiEndpoint}/${PipelineName}/v1/metrics'));
      assert.ok(hm.includes('service: osis'));
    });

    it('limits the memory of the host collector, first in its pipeline and below the container limit', () => {
      const hm = heredoc('HOSTMETRICSEOF');
      assert.match(hm, /memory_limiter: \{ check_interval: 1s, limit_mib: 160, spike_limit_mib: 40 \}/);
      assert.ok(hm.includes('processors: [memory_limiter,'), 'memory_limiter must come first in the pipeline');
      const limit = Number(service(heredoc('MANAGEDEOF'), 'otel-hostmetrics').match(/memory: (\d+)M/)![1]);
      assert.ok(160 < limit, 'limit_mib must stay below the container memory limit');
    });

    it('runs the host collector on the host network, so the network scraper sees the host\'s interfaces', () => {
      const svc = service(heredoc('MANAGEDEOF'), 'otel-hostmetrics');
      assert.ok(svc.includes('    network_mode: host'));
      assert.ok(svc.includes('      - /:/hostfs:ro,rslave'));
    });

    it('publishes no port from the host collector, and gives it no receiver', () => {
      const svc = service(heredoc('MANAGEDEOF'), 'otel-hostmetrics');
      assert.ok(!/^    ports:/m.test(svc));
      assert.ok(!heredoc('HOSTMETRICSEOF').includes('otlp:'));
    });

    it('leaves the OTLP-facing collector untouched: no host mount, same pipelines', () => {
      const collector = service(heredoc('MANAGEDEOF'), 'otel-collector');
      assert.ok(!collector.includes('/hostfs'), 'the collector that accepts OTLP must not see the host');
      assert.ok(!heredoc('COLLECTOREOF').includes('hostmetrics'));
      assert.ok(heredoc('COLLECTOREOF').includes('    metrics: { receivers: [otlp], processors: [resourcedetection, memory_limiter, batch], exporters: [otlphttp/osis-metrics] }'));
    });

    it('mounts the host filesystem exactly once, read-only', () => {
      const mounts = sub().match(/^\s+- \/[^:\s]*:\S+$/gm) ?? [];
      assert.deepEqual(mounts.map((m) => m.trim()), ['- /:/hostfs:ro,rslave']);
    });

    it('keeps the demo user-data Fn::Sub free of unescaped shell variables', () => {
      // A bare ${VAR} in an Fn::Sub string fails the deploy with Unresolved resource dependencies.
      const sub = instance.Properties.UserData['Fn::Base64']['Fn::Sub'] as [string, Record<string, unknown>];
      const refs = [...sub[0].matchAll(/\$\{([^!}][^}]*)\}/g)].map((m) => m[1]);
      const allowed = new Set([...Object.keys(sub[1]), 'AWS::Region']);
      for (const ref of refs) assert.ok(allowed.has(ref), `unresolved \${${ref}} in the user-data`);
    });

    it('stays under the 16 KB EC2 user-data limit', () => {
      const sub = instance.Properties.UserData['Fn::Base64']['Fn::Sub'] as [string, unknown];
      assert.ok(Buffer.byteLength(sub[0]) < 16 * 1024 * 0.75, `${Buffer.byteLength(sub[0])} bytes, close to the limit after base64`);
    });
  });
}

describe('Infrastructure tab: serverless service-map template', () => {
  const t = synth('serverless');
  const body = text(ofType(t, 'AWS::OSIS::Pipeline')[0]);
  const m = body.match(/otel-v2-apm-service-map[\s\S]*?template_content: '((?:[^'\\]|\\.)*)'/);
  const template = JSON.parse(JSON.parse(`"${m![1]}"`));

  it('maps *.keyAttributes.* strings as keyword with a keyword subfield', () => {
    const d = template.template.mappings.dynamic_templates.find((x: any) => x.string_key_attributes);
    assert.deepEqual(d.string_key_attributes, {
      path_match: '*.keyAttributes.*',
      match_mapping_type: 'string',
      mapping: { type: 'keyword', fields: { keyword: { type: 'keyword' } } },
    });
  });

  it('bumps the template version, since the sink only updates a lower version', () => {
    assert.ok(template.version >= 1);
  });

  it('keeps the explicit name and environment key mappings', () => {
    for (const side of ['sourceNode', 'targetNode']) {
      assert.deepEqual(template.template.mappings.properties[side].properties.keyAttributes.properties,
        { environment: { type: 'keyword' }, name: { type: 'keyword' } });
    }
  });
});

describe('Infrastructure tab: without the demo workload', () => {
  const t = synth('managed', false);

  it('still enables platform_detection, since the pipeline serves any collector', () => {
    assert.equal(text(ofType(t, 'AWS::OSIS::Pipeline')[0]).match(/platform_detection:/g)?.length, 1);
  });

  it('keeps the demo instance, and so the host mount, behind the DeployDemoWorkload condition', () => {
    const [instance] = ofType(t, 'AWS::EC2::Instance');
    assert.ok(instance.Condition, 'the instance must stay conditional');
    assert.ok(t.Conditions[instance.Condition], 'the condition exists');
  });
});
