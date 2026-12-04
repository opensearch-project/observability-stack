FROM python:3.12-slim

WORKDIR /app
COPY . .

RUN pip install --no-cache-dir \
    fastapi \
    uvicorn \
    httpx \
    requests \
    boto3 \
    "opensearch-genai-observability-sdk-py>=0.3.0" \
    opentelemetry-exporter-otlp-proto-grpc \
    opentelemetry-instrumentation-httpx \
    opentelemetry-instrumentation-asgi \
    opentelemetry-instrumentation-logging

EXPOSE 8000
CMD ["python", "main.py"]
