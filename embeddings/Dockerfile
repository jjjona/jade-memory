FROM python:3.11-slim

WORKDIR /app

# Install dependencies first for layer caching
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Pre-download model during build
ARG MODEL_NAME=Alibaba-NLP/gte-multilingual-base
ENV MODEL_CACHE=/model_cache
RUN python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('${MODEL_NAME}', cache_folder='${MODEL_CACHE}', trust_remote_code=True)"

COPY main.py .

ENV MODEL_NAME=${MODEL_NAME}
EXPOSE 3102

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "3102"]
