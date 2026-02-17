from contextlib import asynccontextmanager
from fastapi import FastAPI
from pydantic import BaseModel
from sentence_transformers import SentenceTransformer
import numpy as np
import os

MODEL_NAME = os.environ.get("MODEL_NAME", "Alibaba-NLP/gte-multilingual-base")
CACHE_DIR = os.environ.get("MODEL_CACHE", "/model_cache")

model: SentenceTransformer | None = None


class EmbedRequest(BaseModel):
    text: str | list[str]


class EmbedResponse(BaseModel):
    embeddings: list[list[float]]


@asynccontextmanager
async def lifespan(app: FastAPI):
    global model
    model = SentenceTransformer(MODEL_NAME, cache_folder=CACHE_DIR, trust_remote_code=True)
    yield


app = FastAPI(lifespan=lifespan)


@app.get("/health")
async def health():
    return {"status": "ok", "model": MODEL_NAME, "ready": model is not None}


@app.post("/embed", response_model=EmbedResponse)
async def embed(req: EmbedRequest):
    texts = [req.text] if isinstance(req.text, str) else req.text
    embeddings = model.encode(texts, normalize_embeddings=True)
    return EmbedResponse(
        embeddings=[e.tolist() for e in embeddings]
    )
