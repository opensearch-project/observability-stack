import { useState } from 'react';

type TabId = 'quick' | 'standard' | 'custom' | 'ebpf';

interface Tab {
  id: TabId;
  label: string;
  timing: string;
  title: string;
  description: string;
  code: string;
  language: string;
  filename: string;
  benefits: string[];
}

const tabs: Tab[] = [
  {
    id: 'quick',
    label: 'Quickest',
    timing: '5 min',
    title: 'GenAI SDK',
    description: 'One-line setup with automatic OpenTelemetry instrumentation. Decorators for agents, tools, and workflows.',
    language: 'python',
    filename: 'example.py',
    code: `from opensearch_genai_sdk_py import register, agent, tool

# One-line setup — configures OTel pipeline automatically
register(service_name="my-app")

@tool(name="get_weather")
def get_weather(city: str) -> dict:
    return {"city": city, "temp": 22, "condition": "sunny"}

@agent(name="weather_assistant")
def assistant(query: str) -> str:
    data = get_weather("Paris")
    return f"{data['condition']}, {data['temp']}C"

# Automatic OTel traces, metrics, and logs
result = assistant("What's the weather?")`,
    benefits: [
      'Zero configuration required',
      'Automatic instrumentation of popular frameworks',
      'Instant OTel traces and metrics',
      'Works with existing code',
      'Production-ready in 5 minutes',
    ],
  },
  {
    id: 'standard',
    label: 'Standard',
    timing: '15 min',
    title: 'Manual OTel Instrumentation',
    description: 'Full control over your observability. Use standard OTel APIs directly.',
    language: 'python',
    filename: 'example.py',
    code: `from opentelemetry import trace
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from opentelemetry.exporter.otlp.proto.grpc.trace_exporter import OTLPSpanExporter

# Configure OTel with Observability Stack
provider = TracerProvider()
exporter = OTLPSpanExporter(endpoint="http://localhost:4317")
provider.add_span_processor(BatchSpanProcessor(exporter))
trace.set_tracer_provider(provider)

# Use standard OTel APIs
tracer = trace.get_tracer(__name__)

with tracer.start_as_current_span("agent_task"):
    response = llm.generate(prompt)
    span = trace.get_current_span()
    span.set_attribute("gen_ai.request.model", "gpt-4")
    span.set_attribute("gen_ai.usage.output_tokens", 150)`,
    benefits: [
      'Standard OTel APIs - no vendor lock-in',
      'Full control over spans and attributes',
      'Custom instrumentation for your use case',
      'Works with any OTel-compatible backend',
      'Easy migration to/from other OTel tools',
    ],
  },
  {
    id: 'custom',
    label: 'Custom OTel',
    timing: 'Flexible',
    title: 'Bring Your Own OTel Setup',
    description: 'Already using OTel? Just point your exporter to Observability Stack. Keep your existing setup.',
    language: 'python',
    filename: 'example.py',
    code: `from opentelemetry.sdk.trace.export import BatchSpanProcessor
from opentelemetry.exporter.otlp.proto.grpc.trace_exporter import OTLPSpanExporter

# Add Observability Stack as an additional exporter
# Keep your existing OTel configuration
exporter = OTLPSpanExporter(
    endpoint="http://localhost:4317"
)

# Add to your existing trace provider
trace_provider.add_span_processor(
    BatchSpanProcessor(exporter)
)

# Your existing OTel instrumentation continues to work
# Traces now flow to both your existing backend AND Observability Stack`,
    benefits: [
      'Keep your existing OTel setup',
      'Multi-backend support (send to multiple destinations)',
      'No code changes required',
      'Works with any OTel collector',
      'Gradual migration path',
    ],
  },
  {
    id: 'ebpf',
    label: 'Zero-code',
    timing: 'Helm',
    title: 'eBPF Instrumentation (OBI)',
    description: 'Traces and RED metrics from running services with no SDK or code changes. OpenTelemetry eBPF Instrumentation runs as a DaemonSet on Linux nodes.',
    language: 'yaml',
    filename: 'obi-values.yaml',
    code: `# helm install obi open-telemetry/opentelemetry-ebpf-instrumentation -f obi-values.yaml
config:
  data:
    ebpf:
      # Required for connected service maps; OBI defaults to disabled
      context_propagation: all
    discovery:
      instrument:
        - k8s_namespace: my-apps
    otel_traces_export:
      endpoint: http://obs-opentelemetry-collector.default.svc.cluster.local:4318
    otel_metrics_export:
      endpoint: http://obs-opentelemetry-collector.default.svc.cluster.local:4318`,
    benefits: [
      'No SDK or code changes in the service',
      'HTTP/S, HTTP/2, gRPC, Kafka, and database calls',
      'Spans show up on the Application Map alongside SDK traces',
      'Skips processes that already export their own OTel telemetry',
    ],
  },
];

export default function IntegrationPathsTabs() {
  const [activeTab, setActiveTab] = useState<TabId>('quick');

  const currentTab = tabs.find((tab) => tab.id === activeTab) || tabs[0];

  return (
    <div className="max-w-6xl mx-auto">
      {/* Tab Buttons */}
      <div className="flex flex-wrap gap-4 mb-8 justify-center">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            aria-selected={activeTab === tab.id}
            className={`
              px-6 py-3 rounded-lg font-semibold transition-all duration-200
              ${
                activeTab === tab.id
                  ? 'bg-cyan-500 text-slate-900 border-2 border-cyan-500'
                  : 'bg-slate-800 text-slate-300 border-2 border-slate-700 hover:border-slate-600'
              }
            `}
          >
            <div className="flex flex-col items-center gap-1">
              <span>{tab.label}</span>
              <span className="text-xs opacity-80">({tab.timing})</span>
            </div>
          </button>
        ))}
      </div>

      {/* Tab Content with Fade-in Animation */}
      <div
        key={activeTab}
        className="animate-fade-in"
        style={{ animationFillMode: 'forwards' }}
      >
        {/* Title and Description */}
        <div className="text-center mb-8">
          <h3 className="text-3xl font-bold text-white mb-3">
            {currentTab.title}
          </h3>
          <p className="text-lg text-slate-300 max-w-2xl mx-auto">
            {currentTab.description}
          </p>
        </div>

        {/* Code Example and Benefits Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          {/* Code Block */}
          <div className="bg-slate-900 rounded-lg border border-slate-800 overflow-hidden">
            <div className="bg-slate-950 px-4 py-2 border-b border-slate-800 flex items-center justify-between">
              <span className="text-sm text-slate-400 font-mono">{currentTab.filename}</span>
              <span className="text-xs text-slate-500 uppercase">{currentTab.language}</span>
            </div>
            <div className="p-6 overflow-x-auto">
              <pre className="text-sm font-mono">
                <code className={`language-${currentTab.language}`}>
                  {currentTab.code.split('\n').map((line, i) => {
                    // Simple syntax highlighting
                    let highlightedLine = line;
                    
                    // Comments
                    if (line.trim().startsWith('#')) {
                      return (
                        <div key={i} className="text-slate-500">
                          {line}
                        </div>
                      );
                    }
                    
                    // Keywords
                    const keywords = ['from', 'import', 'def', 'return', 'with', 'as'];
                    keywords.forEach((keyword) => {
                      const regex = new RegExp(`\\b${keyword}\\b`, 'g');
                      if (regex.test(line)) {
                        return;
                      }
                    });
                    
                    return (
                      <div key={i} className="text-slate-200">
                        {line}
                      </div>
                    );
                  })}
                </code>
              </pre>
            </div>
          </div>

          {/* Benefits List */}
          <div className="bg-slate-900 rounded-lg border border-slate-800 p-6">
            <h4 className="text-xl font-semibold text-white mb-4">Key Benefits</h4>
            <ul className="space-y-3">
              {currentTab.benefits.map((benefit, index) => (
                <li key={index} className="flex items-start gap-3">
                  <svg
                    className="w-6 h-6 text-green-400 flex-shrink-0 mt-0.5"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth="2"
                      d="M5 13l4 4L19 7"
                    />
                  </svg>
                  <span className="text-slate-300">{benefit}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
