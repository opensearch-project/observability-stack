import * as cdk from 'aws-cdk-lib';
import * as osis from 'aws-cdk-lib/aws-osis';
import { Construct } from 'constructs';
import * as fs from 'fs';
import * as path from 'path';

// GenAI evaluation index: write alias (managed) or index (serverless) for gen_ai.evaluation.result
// log events. Same template as the CLI installer and the local compose stack.
export const EVALUATION_INDEX = 'otel-v1-genai-evaluation';
const EVALUATION_DIR = path.join(__dirname, 'genai-evaluation');
export const EVALUATION_TEMPLATE_JSON = fs.readFileSync(path.join(EVALUATION_DIR, 'otel-v1-genai-evaluation-index-template.json'), 'utf8');
export const EVALUATION_POLICY_JSON = fs.readFileSync(path.join(EVALUATION_DIR, 'otel-v1-genai-evaluation-policy.json'), 'utf8');
// Traces on the Optimized engine: a custom index with Data Prepper's v2 span mappings; see optimized/README.md.
export const OPTIMIZED_SPAN_INDEX = 'otel-v2-apm-span';
const OPTIMIZED_SPAN_TEMPLATE = JSON.stringify(JSON.parse(
  fs.readFileSync(path.join(__dirname, 'optimized', 'otel-v2-apm-span-index-template.json'), 'utf8')));

/** Days before evaluation indices are deleted on a managed domain; the local stack also defaults to 7. */
export const DEFAULT_EVALUATION_RETENTION_DAYS = 7;

/**
 * The evaluation ISM policy as JSON: the rollover policy plus a delete state once an index is
 * `retentionDays` old (0 keeps the rollover-only policy). Same shape as the CLI installer's.
 */
export function evaluationPolicyJson(retentionDays: number = DEFAULT_EVALUATION_RETENTION_DAYS): string {
  if (!Number.isInteger(retentionDays) || retentionDays < 0) {
    throw new Error(`evaluationRetentionDays must be a whole number of days, 0 or more: ${retentionDays}`);
  }
  if (retentionDays === 0) return EVALUATION_POLICY_JSON;
  const policy = JSON.parse(EVALUATION_POLICY_JSON);
  const p = policy.policy;
  p.description = `Rollover and ${retentionDays}-day retention for GenAI evaluation results`;
  const first = p.states.find((s: { name: string }) => s.name === p.default_state);
  first.transitions = [{ state_name: 'delete', conditions: { min_index_age: `${retentionDays}d` } }];
  p.states.push({ name: 'delete', actions: [{ delete: {} }], transitions: [] });
  return JSON.stringify(policy);
}

/**
 * Template for a sink's template_content, one line. Managed: the frozen template without
 * index_patterns (the sink sets them). Serverless (no ISM or aliases): the same mappings for the
 * single index named like the alias, with `settings` replacing the ISM rollover setting.
 */
function evaluationTemplateContent(settings?: Record<string, unknown>): string {
  const { index_patterns: _ignored, ...rest } = JSON.parse(EVALUATION_TEMPLATE_JSON);
  if (!settings) return JSON.stringify(rest);
  return JSON.stringify({
    version: rest.version,
    index_patterns: [EVALUATION_INDEX],
    priority: rest.priority,
    template: { ...rest.template, settings },
  });
}

// Evaluation results go only to the evaluation index, never to the logs index.
const LOG_ROUTES = `\
    - logs: 'getEventType() == "LOG" and /eventName != "gen_ai.evaluation.result"'
    - evaluations: 'getEventType() == "LOG" and /eventName == "gen_ai.evaluation.result"'`;

export interface IngestionPipelineProps {
  /** The domain runs the OpenSearch Optimized engine; traces go to a custom otel-v2-apm-span index. */
  optimizedEngine?: boolean;
  domainEndpoint: string;
  prometheusWorkspaceArn: string;
  prometheusWorkspaceId: string;
  pipelineRoleArn: string;
  region: string;
  /** OSIS pipeline name, obs-<display name>-ingest. */
  pipelineName: string;
  minOcu: number;
  maxOcu: number;
  serverless?: boolean;
}

export class IngestionPipeline extends Construct {
  public readonly pipeline: osis.CfnPipeline;
  public readonly pipelineName: string;

  constructor(scope: Construct, id: string, props: IngestionPipelineProps) {
    super(scope, id);

    const stack = cdk.Stack.of(this);
    this.pipelineName = props.pipelineName;

    // CollectionEndpoint includes the scheme; DomainEndpoint doesn't. Both are
    // unresolved tokens at synth time, so the prefix can't be detected.
    const opensearchEndpoint = props.serverless ? props.domainEndpoint : `https://${props.domainEndpoint}`;
    const prometheusUrl = `https://aps-workspaces.${props.region}.${cdk.Aws.URL_SUFFIX}/workspaces/${props.prometheusWorkspaceId}/api/v1/remote_write`;

    const renderFn = props.serverless ? renderServerlessPipelineYaml : renderManagedPipelineYaml;

    this.pipeline = new osis.CfnPipeline(this, 'Pipeline', {
      pipelineName: this.pipelineName,
      minUnits: props.minOcu,
      maxUnits: props.maxOcu,
      pipelineConfigurationBody: renderFn({
        pipelineName: this.pipelineName,
        opensearchEndpoint,
        prometheusUrl,
        region: props.region,
        roleArn: props.pipelineRoleArn,
        optimizedEngine: props.optimizedEngine,
      }),
      pipelineRoleArn: props.pipelineRoleArn,
    });
  }
}

interface PipelineConfig {
  pipelineName: string;
  opensearchEndpoint: string;
  prometheusUrl: string;
  region: string;
  roleArn: string;
  /** The domain runs the OpenSearch Optimized engine. */
  optimizedEngine?: boolean;
}

// ── Managed (AOS) pipeline ──────────────────────────────────────────────────

function renderManagedPipelineYaml(cfg: PipelineConfig): string {
  return `\
version: '2'
otlp-pipeline:
  source:
    otlp:
      logs_path: '/${cfg.pipelineName}/v1/logs'
      traces_path: '/${cfg.pipelineName}/v1/traces'
      metrics_path: '/${cfg.pipelineName}/v1/metrics'
  route:
${LOG_ROUTES}
    - traces: 'getEventType() == "TRACE"'
    - metrics: 'getEventType() == "METRIC"'
  processor: []
  sink:
    - pipeline:
        name: otel-logs-pipeline
        routes:
          - logs
    - pipeline:
        name: otel-evaluations-pipeline
        routes:
          - evaluations
    - pipeline:
        name: otel-traces-pipeline
        routes:
          - traces
    - pipeline:
        name: otel-metrics-pipeline
        routes:
          - metrics

otel-logs-pipeline:
  source:
    pipeline:
      name: otlp-pipeline
  processor:
    - copy_values:
        entries:
          - from_key: "time"
            to_key: "@timestamp"
  sink:
    - opensearch:
        hosts:
          - '${cfg.opensearchEndpoint}'
        index_type: log-analytics-plain
        aws:
          region: '${cfg.region}'
          sts_role_arn: "${cfg.roleArn}"

# The EvaluationIndex custom resource creates the rollover policy, template and write alias
# before this pipeline starts; template_content gives a single index the same mappings otherwise.
otel-evaluations-pipeline:
  source:
    pipeline:
      name: otlp-pipeline
  processor:
    - copy_values:
        entries:
          - from_key: "time"
            to_key: "@timestamp"
  sink:
    - opensearch:
        hosts:
          - '${cfg.opensearchEndpoint}'
        index_type: custom
        index: '${EVALUATION_INDEX}'
        template_type: 'index-template'
        template_content: '${evaluationTemplateContent()}'
        aws:
          region: '${cfg.region}'
          sts_role_arn: "${cfg.roleArn}"

otel-traces-pipeline:
  source:
    pipeline:
      name: otlp-pipeline
  processor: []
  sink:
    - pipeline:
        name: traces-raw-pipeline
        routes: []
    - pipeline:
        name: service-map-pipeline
        routes: []

traces-raw-pipeline:
  source:
    pipeline:
      name: otel-traces-pipeline
  processor:
    - otel_traces:
${cfg.optimizedEngine ? `    # The engine accepts no array of objects, so span events and links are stored as JSON strings.
    - write_json:
        source: events
    - write_json:
        source: links
` : ''}  sink:
    - opensearch:
        hosts:
          - '${cfg.opensearchEndpoint}'
${cfg.optimizedEngine ? `        index_type: custom
        index: ${OPTIMIZED_SPAN_INDEX}
        template_type: index-template
        template_content: '${OPTIMIZED_SPAN_TEMPLATE}'` : '        index_type: trace-analytics-plain-raw'}
        aws:
          region: '${cfg.region}'
          sts_role_arn: "${cfg.roleArn}"

service-map-pipeline:
  source:
    pipeline:
      name: otel-traces-pipeline
  processor:
    - otel_apm_service_map:
        db_path: /tmp/otel-apm-service-map
        group_by_attributes:
          - telemetry.sdk.language
        window_duration: 30s
        # Copies the platform keys already on each service's spans (k8s.cluster.name, k8s.namespace.name,
        # the workload name, host.id, cloud.*) onto the service map nodes as descriptive keyAttributes,
        # so the APM Infrastructure tab can join a service to its pods or hosts. Identity (name,
        # environment) and nodeConnectionHash are unchanged. Needs Data Prepper with
        # opensearch-project/data-prepper#7249.
        platform_detection:
          enabled: true
  route:
    - otel_apm_service_map_route: 'getEventType() == "SERVICE_MAP"'
    - service_processed_metrics: 'getEventType() == "METRIC"'
  sink:
    - opensearch:
        hosts:
          - '${cfg.opensearchEndpoint}'
        aws:
          region: '${cfg.region}'
          sts_role_arn: "${cfg.roleArn}"
        routes:
          - otel_apm_service_map_route
        index_type: otel-v2-apm-service-map
    - prometheus:
        url: '${cfg.prometheusUrl}'
        aws:
          region: '${cfg.region}'
        routes:
          - service_processed_metrics

otel-metrics-pipeline:
  source:
    pipeline:
      name: otlp-pipeline
  processor:
    - otel_metrics:
  sink:
    - prometheus:
        url: '${cfg.prometheusUrl}'
        aws:
          region: '${cfg.region}'
`;
}

// ── Serverless (AOSS) pipeline ──────────────────────────────────────────────

// Time series collections require every document to carry the index timestamp field
// (`@timestamp` by default). Each template points `index.timestamp_field` at the time field the
// signal already has, so no copy into `@timestamp` is needed.
export const SERVERLESS_TIMESTAMP_FIELDS = { logs: 'time', traces: 'endTime', serviceMap: 'timestamp', evaluations: 'time' } as const;

function withTimestampField(template: { version: number; template: Record<string, unknown> }, field: string): string {
  return JSON.stringify({ ...template, template: { ...template.template, settings: { 'index.timestamp_field': field } } });
}

const LOGS_TEMPLATE = withTimestampField({"version":1,"template":{"mappings":{"date_detection":false,"_source":{"enabled":true},"dynamic_templates":[{"long_resource_attributes":{"mapping":{"type":"long"},"path_match":"resource.attributes.*","match_mapping_type":"long"}},{"double_resource_attributes":{"mapping":{"type":"double"},"path_match":"resource.attributes.*","match_mapping_type":"double"}},{"string_resource_attributes":{"mapping":{"type":"keyword","ignore_above":256},"path_match":"resource.attributes.*","match_mapping_type":"string"}},{"long_scope_attributes":{"mapping":{"type":"long"},"path_match":"instrumentationScope.attributes.*","match_mapping_type":"long"}},{"double_scope_attributes":{"mapping":{"type":"double"},"path_match":"instrumentationScope.attributes.*","match_mapping_type":"double"}},{"string_scope_attributes":{"mapping":{"type":"keyword","ignore_above":256},"path_match":"instrumentationScope.attributes.*","match_mapping_type":"string"}},{"long_attributes":{"mapping":{"type":"long"},"path_match":"attributes.*","match_mapping_type":"long"}},{"double_attributes":{"mapping":{"type":"double"},"path_match":"attributes.*","match_mapping_type":"double"}},{"string_attributes":{"mapping":{"type":"keyword","ignore_above":256},"path_match":"attributes.*","match_mapping_type":"string"}}],"properties":{"droppedAttributesCount":{"type":"integer"},"instrumentationScope":{"properties":{"droppedAttributesCount":{"type":"integer"},"schemaUrl":{"type":"keyword","ignore_above":256},"name":{"type":"keyword","ignore_above":128},"version":{"type":"keyword","ignore_above":64}}},"resource":{"properties":{"droppedAttributesCount":{"type":"integer"},"schemaUrl":{"type":"keyword","ignore_above":256}}},"severity":{"properties":{"number":{"type":"integer"},"text":{"type":"keyword","ignore_above":32}}},"body":{"type":"text"},"@timestamp":{"type":"date_nanos"},"time":{"type":"date_nanos"},"observedTime":{"type":"date_nanos"},"traceId":{"type":"keyword","ignore_above":32},"spanId":{"type":"keyword","ignore_above":16},"flags":{"type":"long"}}}}}, SERVERLESS_TIMESTAMP_FIELDS.logs);

const TRACES_TEMPLATE = withTimestampField({"version":1,"template":{"mappings":{"date_detection":false,"_source":{"enabled":true},"dynamic_templates":[{"long_resource_attributes":{"mapping":{"type":"long"},"path_match":"resource.attributes.*","match_mapping_type":"long"}},{"double_resource_attributes":{"mapping":{"type":"double"},"path_match":"resource.attributes.*","match_mapping_type":"double"}},{"string_resource_attributes":{"mapping":{"type":"keyword","ignore_above":256},"path_match":"resource.attributes.*","match_mapping_type":"string"}},{"long_scope_attributes":{"mapping":{"type":"long"},"path_match":"instrumentationScope.attributes.*","match_mapping_type":"long"}},{"double_scope_attributes":{"mapping":{"type":"double"},"path_match":"instrumentationScope.attributes.*","match_mapping_type":"double"}},{"string_scope_attributes":{"mapping":{"type":"keyword","ignore_above":256},"path_match":"instrumentationScope.attributes.*","match_mapping_type":"string"}},{"long_attributes":{"mapping":{"type":"long"},"path_match":"attributes.*","match_mapping_type":"long"}},{"double_attributes":{"mapping":{"type":"double"},"path_match":"attributes.*","match_mapping_type":"double"}},{"string_attributes":{"mapping":{"type":"keyword","ignore_above":256},"path_match":"attributes.*","match_mapping_type":"string"}}],"properties":{"droppedAttributesCount":{"type":"integer"},"instrumentationScope":{"properties":{"droppedAttributesCount":{"type":"integer"},"schemaUrl":{"type":"keyword","ignore_above":256},"name":{"type":"keyword","ignore_above":128},"version":{"type":"keyword","ignore_above":64}}},"resource":{"properties":{"droppedAttributesCount":{"type":"integer"},"schemaUrl":{"type":"keyword","ignore_above":256}}},"traceId":{"type":"keyword","ignore_above":32},"spanId":{"type":"keyword","ignore_above":16},"parentSpanId":{"type":"keyword","ignore_above":16},"name":{"ignore_above":1024,"type":"keyword"},"traceState":{"ignore_above":1024,"type":"keyword"},"traceGroup":{"ignore_above":1024,"type":"keyword"},"traceGroupFields":{"properties":{"endTime":{"type":"date_nanos"},"durationInNanos":{"type":"long"},"statusCode":{"type":"integer"}}},"kind":{"type":"keyword","ignore_above":32},"serviceName":{"type":"keyword","ignore_above":256},"startTime":{"type":"date_nanos"},"endTime":{"type":"date_nanos"},"@timestamp":{"type":"date_nanos"},"time":{"type":"date_nanos"},"status":{"properties":{"code":{"type":"integer"},"message":{"type":"keyword","ignore_above":2048}}},"durationInNanos":{"type":"long"},"events":{"type":"nested","properties":{"name":{"type":"keyword","ignore_above":256},"attributes":{"type":"object"},"droppedAttributesCount":{"type":"integer"},"time":{"type":"date_nanos"}}},"droppedEventsCount":{"type":"integer"},"links":{"type":"nested","properties":{"traceId":{"type":"keyword","ignore_above":32},"spanId":{"type":"keyword","ignore_above":16},"traceState":{"ignore_above":1024,"type":"keyword"},"attributes":{"type":"object"},"droppedAttributesCount":{"type":"integer"}}},"droppedLinksCount":{"type":"integer"}}}}}, SERVERLESS_TIMESTAMP_FIELDS.traces);

const SERVICE_MAP_TEMPLATE = withTimestampField({"version":1,"template":{"mappings":{"date_detection":false,"dynamic_templates":[{"long_group_by_attributes":{"path_match":"*.groupByAttributes.*","match_mapping_type":"long","mapping":{"type":"long"}}},{"double_group_by_attributes":{"path_match":"*.groupByAttributes.*","match_mapping_type":"double","mapping":{"type":"double"}}},{"string_group_by_attributes":{"path_match":"*.groupByAttributes.*","match_mapping_type":"string","mapping":{"type":"keyword"}}},{"string_key_attributes":{"path_match":"*.keyAttributes.*","match_mapping_type":"string","mapping":{"type":"keyword","fields":{"keyword":{"type":"keyword"}}}}},{"long_operation_attributes":{"path_match":"*.attributes.*","match_mapping_type":"long","mapping":{"type":"long"}}},{"double_operation_attributes":{"path_match":"*.attributes.*","match_mapping_type":"double","mapping":{"type":"double"}}},{"string_operation_attributes":{"path_match":"*.attributes.*","match_mapping_type":"string","mapping":{"type":"keyword"}}}],"_source":{"enabled":true},"properties":{"sourceNode":{"properties":{"type":{"type":"keyword"},"keyAttributes":{"properties":{"environment":{"type":"keyword"},"name":{"type":"keyword"}}},"groupByAttributes":{"type":"object","dynamic":"true"}}},"targetNode":{"properties":{"type":{"type":"keyword"},"keyAttributes":{"properties":{"environment":{"type":"keyword"},"name":{"type":"keyword"}}},"groupByAttributes":{"type":"object","dynamic":"true"}}},"sourceOperation":{"properties":{"name":{"type":"keyword"},"attributes":{"type":"object","dynamic":"true"}}},"targetOperation":{"properties":{"name":{"type":"keyword"},"attributes":{"type":"object","dynamic":"true"}}},"nodeConnectionHash":{"type":"keyword"},"operationConnectionHash":{"type":"keyword"},"timestamp":{"type":"date","format":"strict_date_optional_time||epoch_millis"}}}}}, SERVERLESS_TIMESTAMP_FIELDS.serviceMap);

const EVALUATION_TEMPLATE = evaluationTemplateContent({ 'index.timestamp_field': SERVERLESS_TIMESTAMP_FIELDS.evaluations });

function renderServerlessPipelineYaml(cfg: PipelineConfig): string {
  return `\
version: '2'
otlp-pipeline:
  source:
    otlp:
      logs_path: '/${cfg.pipelineName}/v1/logs'
      traces_path: '/${cfg.pipelineName}/v1/traces'
      metrics_path: '/${cfg.pipelineName}/v1/metrics'
  route:
${LOG_ROUTES}
    - traces: 'getEventType() == "TRACE"'
    - metrics: 'getEventType() == "METRIC"'
  processor: []
  sink:
    - pipeline:
        name: otel-logs-pipeline
        routes:
          - logs
    - pipeline:
        name: otel-evaluations-pipeline
        routes:
          - evaluations
    - pipeline:
        name: otel-traces-pipeline
        routes:
          - traces
    - pipeline:
        name: otel-metrics-pipeline
        routes:
          - metrics

otel-logs-pipeline:
  source:
    pipeline:
      name: otlp-pipeline
  processor: []
  sink:
    - opensearch:
        hosts:
          - '${cfg.opensearchEndpoint}'
        index: 'logs-otel-v1'
        index_type: custom
        template_type: 'index-template'
        template_content: '${LOGS_TEMPLATE}'
        aws:
          serverless: true
          region: '${cfg.region}'
          sts_role_arn: "${cfg.roleArn}"

# One evaluation index on serverless (no ISM or aliases)
otel-evaluations-pipeline:
  source:
    pipeline:
      name: otlp-pipeline
  # The Agent Evaluations UI filters on @timestamp; the collection sorts on time.
  processor:
    - copy_values:
        entries:
          - from_key: "time"
            to_key: "@timestamp"
  sink:
    - opensearch:
        hosts:
          - '${cfg.opensearchEndpoint}'
        index: '${EVALUATION_INDEX}'
        index_type: custom
        template_type: 'index-template'
        template_content: '${EVALUATION_TEMPLATE}'
        aws:
          serverless: true
          region: '${cfg.region}'
          sts_role_arn: "${cfg.roleArn}"

otel-traces-pipeline:
  source:
    pipeline:
      name: otlp-pipeline
  processor: []
  sink:
    - pipeline:
        name: traces-raw-pipeline
        routes: []
    - pipeline:
        name: service-map-pipeline
        routes: []

traces-raw-pipeline:
  source:
    pipeline:
      name: otel-traces-pipeline
  processor:
    - otel_traces:
  sink:
    - opensearch:
        hosts:
          - '${cfg.opensearchEndpoint}'
        index: 'otel-v1-apm-span'
        index_type: custom
        template_type: 'index-template'
        template_content: '${TRACES_TEMPLATE}'
        aws:
          serverless: true
          region: '${cfg.region}'
          sts_role_arn: "${cfg.roleArn}"

service-map-pipeline:
  source:
    pipeline:
      name: otel-traces-pipeline
  processor:
    - otel_apm_service_map:
        db_path: /tmp/otel-apm-service-map
        group_by_attributes:
          - telemetry.sdk.language
        window_duration: 30s
        # Copies the platform keys already on each service's spans (k8s.cluster.name, k8s.namespace.name,
        # the workload name, host.id, cloud.*) onto the service map nodes as descriptive keyAttributes,
        # so the APM Infrastructure tab can join a service to its pods or hosts. Identity (name,
        # environment) and nodeConnectionHash are unchanged. Needs Data Prepper with
        # opensearch-project/data-prepper#7249.
        platform_detection:
          enabled: true
  route:
    - otel_apm_service_map_route: 'getEventType() == "SERVICE_MAP"'
    - service_processed_metrics: 'getEventType() == "METRIC"'
  sink:
    - opensearch:
        hosts:
          - '${cfg.opensearchEndpoint}'
        aws:
          serverless: true
          region: '${cfg.region}'
          sts_role_arn: "${cfg.roleArn}"
        routes:
          - otel_apm_service_map_route
        index: 'otel-v2-apm-service-map'
        index_type: custom
        template_type: 'index-template'
        template_content: '${SERVICE_MAP_TEMPLATE}'
    - prometheus:
        url: '${cfg.prometheusUrl}'
        aws:
          region: '${cfg.region}'
        routes:
          - service_processed_metrics

otel-metrics-pipeline:
  source:
    pipeline:
      name: otlp-pipeline
  processor:
    - otel_metrics:
  sink:
    - prometheus:
        url: '${cfg.prometheusUrl}'
        aws:
          region: '${cfg.region}'
`;
}
