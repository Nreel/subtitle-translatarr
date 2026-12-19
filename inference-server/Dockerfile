FROM python:3.12-slim AS console
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 HF_HOME=/cache
RUN mkdir /config /cache /models && chown 10001:10001 /config /cache
COPY server.py engine.py tasks.py index.html ui.css ui.js ./
USER 10001:10001
EXPOSE 5761
ENTRYPOINT ["python", "server.py", "--host", "0.0.0.0", "--config", "/config", "--model", "/models"]

FROM console AS runtime
USER root
ARG TORCH_INDEX=https://download.pytorch.org/whl/cpu
COPY requirements.txt ./
RUN pip install --no-cache-dir --index-url "$TORCH_INDEX" torch==2.10.0 torchaudio==2.10.0 && \
    pip install --no-cache-dir -r requirements.txt
USER 10001:10001
