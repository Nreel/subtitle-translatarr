FROM python:3.12-slim AS console
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 HF_HOME=/cache
RUN mkdir /config /cache /models && chown 10001:10001 /config /cache
COPY server.py engine.py speech.py tasks.py standby.py check_polystrata.py index.html favicon.svg ui.css ui.js ./
USER 10001:10001
EXPOSE 5761
ENTRYPOINT ["python", "server.py", "--host", "0.0.0.0", "--config", "/config", "--model", "/models"]

FROM console AS runtime
USER root
ARG TORCH_INDEX=https://download.pytorch.org/whl/cpu
ARG WITH_ASR=0
COPY requirements.txt requirements-asr.txt ./
RUN pip install --no-cache-dir --index-url "$TORCH_INDEX" torch==2.10.0 torchaudio==2.10.0 && \
    pip install --no-cache-dir -r requirements.txt && \
    if [ "$WITH_ASR" = 1 ]; then pip install --no-cache-dir -r requirements.txt -r requirements-asr.txt; fi
# Torch resolves the current username when initializing its compilation cache.
RUN useradd --uid 10001 --user-group --home-dir /cache --no-create-home inference
ENV HOME=/cache
USER 10001:10001
RUN pip check && python -c "import soundfile, torch; from pyannote.audio import Pipeline"
