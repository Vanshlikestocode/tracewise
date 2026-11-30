# Tracewise API: numpy inference only, no torch in the image.
FROM python:3.12-slim AS base
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /srv
COPY requirements.txt .
RUN pip install -r requirements.txt
COPY ai-engine/tracewise_engine ai-engine/tracewise_engine
COPY ai-engine/artifacts/drain.json ai-engine/artifacts/deeplog.npz ai-engine/artifacts/pca.npz \
     ai-engine/artifacts/calibration.npz ai-engine/artifacts/meta.json ai-engine/artifacts/eval.json ai-engine/artifacts/
COPY ai-engine/samples ai-engine/samples
COPY backend backend
RUN useradd --create-home --uid 10001 app && chown -R app /srv
USER app
WORKDIR /srv/backend
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8000/api/health')"
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
