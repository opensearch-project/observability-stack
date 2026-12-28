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

    it('adds a hostmetrics receiver that reads the host through /hostfs, with a pipeline of its own', () => {
      const ud = text(instance);
      assert.ok(ud.includes('hostmetrics:'));
      assert.ok(ud.includes('root_path: /hostfs'));
      assert.ok(ud.includes('metrics/hostmetrics: { receivers: [hostmetrics]'));
      assert.ok(ud.includes('exporters: [otlphttp/osis-metrics] }'));
    });

    it('leaves the otlp metrics pipeline as it was', () => {
      assert.ok(text(instance).includes('metrics: { receivers: [otlp], processors: [resourcedetection, memory_limiter, batch], exporters: [otlphttp/osis-metrics] }'));
    });

    it('detects host.id with the ec2 detector, so spans and host metrics carry the same key', () => {
      assert.ok(text(instance).includes('resourcedetection: { detectors: [env, ec2, system] }'));
    });

    it('mounts the host filesystem into the collector read-only, and nothing else from the host', () => {
      const ud = text(instance);
      assert.ok(ud.includes('- /:/hostfs:ro,rslave'));
      assert.equal(ud.match(/- \/[^:\s"\\]*:/g)?.length, 1, 'only the /hostfs mount reaches into the host');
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
