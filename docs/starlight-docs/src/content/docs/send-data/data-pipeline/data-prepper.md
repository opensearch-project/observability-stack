---
title: "Data Prepper"
description: "Configure Data Prepper pipelines for trace and log ingestion into OpenSearch"
---

Data Prepper is the pipeline engine that receives OTLP telemetry, routes events by signal type, applies processors, and writes to OpenSearch indices. The default configuration handles traces, logs, and service map generation.

## Prerequisites

- OpenSearch Observability Stack running (see [Quickstart](/docs/get-started/quickstart/first-traces/))
- OTel Collector configured to export to Data Prepper on port 21890

## Pipeline configuration

The pipeline configuration file (`pipelines.yaml`) defines a directed acyclic graph of named pipelines. Each pipeline has a source, optional processors, optional routing rules, and one or more sinks.

### OTLP source pipeline

The entry-point pipeline receives all OTLP data and routes events by type:

```yaml
otlp-pipeline:
  delay: 10
  source:
    otlp:
      ssl: false
      port: 21890
  route:
    - logs: 'getEventType() == "LOG" and /eventName != "gen_ai.evaluation.result"'
    - evaluations: 'getEventType() == "LOG" and /eventName == "gen_ai.evaluation.result"'
    - traces: 'getEventType() == "TRACE"'
  sink:
    - pipeline:
        name: "otel-logs-pipeline"
        routes: [logs]
    - pipeline:
        name: "otel-evaluations-pipeline"
        routes: [evaluations]
    - pipeline:
        name: "otel-traces-pipeline"
        routes: [traces]
```

| Parameter | Description |
|-----------|-------------|
| `delay` | Milliseconds a worker waits between attempts to read from the buffer |
| `source.otlp.port` | Port for receiving OTLP data (default: 21893). The stack sets 21890. |
| `route` | List of named conditions. An event takes every route whose condition is true. |
| `sink.pipeline.name` | Downstream pipeline that receives the events |
| `sink.pipeline.routes` | Names of the routes that this sink accepts. A sink without `routes` receives all events. |

### Log pipeline

The log pipeline receives routed log events, copies the timestamp field, and writes to the log analytics index:

```yaml
otel-logs-pipeline:
  workers: 5
  delay: 10
  source:
    pipeline:
      name: "otlp-pipeline"
  processor:
    - copy_values:
        entries:
          - from_key: "time"
            to_key: "@timestamp"
  sink:
    - opensearch:
        hosts: ["https://opensearch:9200"]
        username: OPENSEARCH_USER
        password: OPENSEARCH_PASSWORD
        insecure: true
        index_type: log-analytics-plain
```

`workers` is the number of threads that process events in parallel. The `copy_values` processor maps the OTel `time` field to the `@timestamp` field that OpenSearch log analytics expects.

### Evaluation pipeline

Log events named `gen_ai.evaluation.result` go to their own index, which the Agent Evaluations UI reads:

```yaml
otel-evaluations-pipeline:
  delay: 10
  source:
    pipeline:
      name: "otlp-pipeline"
  processor:
    - copy_values:
        entries:
          - from_key: "time"
            to_key: "@timestamp"
  sink:
    - opensearch:
        hosts: ["https://opensearch:9200"]
        username: OPENSEARCH_USER
        password: OPENSEARCH_PASSWORD
        insecure: true
        index_type: custom
        index: otel-v1-genai-evaluation
```

The stack's pipeline file also sets an index template on this sink. See [`pipelines.template.yaml`](https://github.com/opensearch-project/observability-stack/blob/main/docker-compose/data-prepper/pipelines.template.yaml).

### Trace pipelines

Traces fan out to two downstream pipelines for parallel processing:

```yaml
otel-traces-pipeline:
  source:
    pipeline:
      name: "otlp-pipeline"
  sink:
    - pipeline:
        name: "traces-raw-pipeline"
    - pipeline:
        name: "service-map-pipeline"
```

#### Raw traces pipeline

Processes raw span data and writes to the trace analytics index:

```yaml
traces-raw-pipeline:
  source:
    pipeline:
      name: "otel-traces-pipeline"
  processor:
    - otel_traces:
  sink:
    - opensearch:
        hosts: ["https://opensearch:9200"]
        username: OPENSEARCH_USER
        password: OPENSEARCH_PASSWORD
        insecure: true
        index_type: trace-analytics-plain-raw
```

The `otel_traces` processor converts OpenTelemetry span data into the document format that the OpenSearch trace analytics UI expects.

#### Service map pipeline

Aggregates span relationships to build a service dependency map:

```yaml
service-map-pipeline:
  source:
    pipeline:
      name: "otel-traces-pipeline"
  processor:
    - otel_apm_service_map:
        group_by_attributes:
          - telemetry.sdk.language
        window_duration: "10s"
  route:
    - otel_apm_service_map_route: 'getEventType() == "SERVICE_MAP"'
    - service_processed_metrics: 'getEventType() == "METRIC"'
  sink:
    - opensearch:
        hosts: ["https://opensearch:9200"]
        username: OPENSEARCH_USER
        password: OPENSEARCH_PASSWORD
        insecure: true
        index_type: otel-v2-apm-service-map
        routes: [otel_apm_service_map_route]
    - pipeline:
        name: "service-metrics-cortex-pipeline"
        routes: [service_processed_metrics]
```

| Parameter | Description |
|-----------|-------------|
| `group_by_attributes` | Attributes to include as dimensions in the service map (e.g., `telemetry.sdk.language`) |
| `window_duration` | Time window for aggregating service relationships |

The service map pipeline has two sinks: it writes service relationship documents to OpenSearch for the service map UI, and sends the derived metrics to the service metrics pipeline.

#### Service metrics pipeline

Removes the `randomKey` label, which is different for every event, and writes the metrics to Cortex via remote write:

```yaml
service-metrics-cortex-pipeline:
  source:
    pipeline:
      name: "service-map-pipeline"
  processor:
    - delete_entries:
        with_keys:
          - "/attributes/randomKey"
          - "randomKey"
  sink:
    - prometheus:
        url: "http://prometheus:9090/api/v1/push"
        insecure: true
        threshold:
          max_events: 500
          flush_interval: 5s
```

| Parameter | Description |
|-----------|-------------|
| `url` | Remote write endpoint. The stack runs Cortex, which accepts writes at `/api/v1/push`. |
| `threshold.max_events` | Maximum events per remote write batch |
| `threshold.flush_interval` | Maximum wait before flushing a partial batch |

## Enabling experimental processors

Some processors like `otel_apm_service_map` and the Prometheus sink require explicit opt-in via `data-prepper-config.yaml`:

```yaml
ssl: false
experimental:
  enabled_plugins:
    processor:
      - otel_apm_service_map
    sink:
      - prometheus
```

## Index types reference

| Index Type | Pipeline | Description |
|-----------|----------|-------------|
| `log-analytics-plain` | otel-logs-pipeline | Plain-text log events with `@timestamp` |
| `custom` (`otel-v1-genai-evaluation`) | otel-evaluations-pipeline | GenAI evaluation results |
| `trace-analytics-plain-raw` | traces-raw-pipeline | Raw span documents for trace analytics |
| `otel-v2-apm-service-map` | service-map-pipeline | Service dependency relationships |

The `service-metrics-cortex-pipeline` writes to Cortex, not to an OpenSearch index.

## Adding custom processors

Insert processors into the `processor` list of any pipeline. Processors execute in order.

Common examples:

```yaml
# Drop events by severity
processor:
  - drop_events:
      drop_when: '/severityText == "DEBUG"'

# Add a static field
processor:
  - add_entries:
      entries:
        - key: "environment"
          value: "production"

# Truncate long fields
processor:
  - truncate:
      entries:
        - source_keys: ["body"]
          length: 10000
```

Chain multiple processors to build a transformation pipeline:

```yaml
processor:
  - copy_values:
      entries:
        - from_key: "time"
          to_key: "@timestamp"
  - add_entries:
      entries:
        - key: "cluster"
          value: "prod-us-east-1"
  - drop_events:
      drop_when: '/severityText == "DEBUG"'
```

## Credentials and hosts

Data Prepper does not expand environment variables such as `${OPENSEARCH_PASSWORD}` in pipeline files. It uses the text as the value.

The stack writes placeholders such as `OPENSEARCH_USER` and `OPENSEARCH_PASSWORD` in `docker-compose/data-prepper/pipelines.template.yaml`. When the container starts, the `data-prepper` service in `docker-compose.yml` replaces them with the values from `.env`:

```yaml
sink:
  - opensearch:
      hosts: ["OPENSEARCH_PROTOCOL://OPENSEARCH_HOST:OPENSEARCH_PORT"]
      username: OPENSEARCH_USER
      password: OPENSEARCH_PASSWORD
```

If you run Data Prepper without the stack, replace the placeholders before you start it.

## Related links

- [Pipeline Overview](/docs/send-data/data-pipeline/) -- Architecture and data flow diagram.
- [Batching & Performance](/docs/send-data/data-pipeline/batching/) -- Tune workers, batch sizes, and memory limits.
- [Data Prepper processor reference](https://opensearch.org/docs/latest/data-prepper/pipelines/configuration/processors/processors/) -- Full list of available processors.
