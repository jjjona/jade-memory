import pytest
from fastapi.testclient import TestClient
from main import app


@pytest.fixture(scope="module")
def client():
    # Triggers startup event which loads model
    with TestClient(app) as c:
        yield c


def test_health(client):
    res = client.get("/health")
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "ok"
    assert data["ready"] is True


def test_embed_single(client):
    res = client.post("/embed", json={"text": "hello world"})
    assert res.status_code == 200
    data = res.json()
    assert len(data["embeddings"]) == 1
    assert len(data["embeddings"][0]) == 768


def test_embed_batch(client):
    res = client.post("/embed", json={"text": ["hello", "world", "test"]})
    assert res.status_code == 200
    data = res.json()
    assert len(data["embeddings"]) == 3
    for emb in data["embeddings"]:
        assert len(emb) == 768


def test_embeddings_normalized(client):
    res = client.post("/embed", json={"text": "normalization test"})
    data = res.json()
    emb = data["embeddings"][0]
    # L2 norm should be ~1.0 for normalized embeddings
    norm = sum(x * x for x in emb) ** 0.5
    assert abs(norm - 1.0) < 0.01


def test_similar_texts_closer(client):
    res = client.post("/embed", json={
        "text": ["the cat sat on the mat", "a cat is sitting on a rug", "quantum physics is complex"]
    })
    data = res.json()
    e1, e2, e3 = data["embeddings"]

    def cosine_sim(a, b):
        dot = sum(x * y for x, y in zip(a, b))
        return dot  # Already normalized, so dot product = cosine similarity

    sim_close = cosine_sim(e1, e2)
    sim_far = cosine_sim(e1, e3)
    assert sim_close > sim_far, f"Similar texts should be closer: {sim_close} vs {sim_far}"
