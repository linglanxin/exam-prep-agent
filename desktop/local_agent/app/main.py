from contextlib import asynccontextmanager
import os
import socket
from typing import Any, Callable

import httpx
import uvicorn
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.exams import router as exams_router
from app.api.external import router as external_router
from app.api.notes import router as notes_router
from app.api.reading import router as reading_router
from app.api.files import files_router
from app.api.routes import router as local_router
from app.core.config import Settings
from app.core.crypto import SecretBox
from app.core.errors import register_exception_handlers
from app.db.local_store import LocalStore
from app.services.bilibili_service import BilibiliVideoService
from app.services.converter import PDFFallbackFn, PreviewConverter
from app.services.embedding_client import EmbeddingClient, EmbeddingFn
from app.services.ingestion_pipeline import IngestionPipeline
from app.services.isbn_service import ISBNService
from app.services.llm_router import LLMRouter, LLMRuntimeConfig
from app.services.question_splitter import QuestionSplitter
from app.services.quiz_service import QuizService
from app.services.tutor_agent import TutorAgent
from app.services.url_importer import ResolverFn


def create_app(
    *,
    settings: Settings | None = None,
    embed_fn: EmbeddingFn | None = None,
    pdf_fallback: PDFFallbackFn | None = None,
    allow_com: bool | None = None,
    url_resolver: ResolverFn = socket.getaddrinfo,
    url_transport: httpx.BaseTransport | None = None,
    isbn_transport: httpx.BaseTransport | None = None,
    llm_tester: Callable[[LLMRuntimeConfig], bool] | None = None,
    llm_completion_fn: Callable[[LLMRuntimeConfig, str, str, list[bytes] | None], str] | None = None,
    llm_reasoning_fn: Callable[[LLMRuntimeConfig, str, str, list[bytes] | None], str] | None = None,
    web_search_fn: Callable[[LLMRuntimeConfig, str], list[dict[str, str]]] | None = None,
    bilibili_transport: httpx.BaseTransport | None = None,
) -> FastAPI:
    if web_search_fn is None:
        from app.services.reference_search import wikipedia
        web_search_fn = wikipedia
    cfg = settings or Settings.from_env()
    store = LocalStore(cfg.data_dir)
    secret_box = SecretBox(cfg.data_dir, cfg.encryption_key)
    llm_router = LLMRouter(
        store,
        secret_box,
        tester=llm_tester,
        completion_fn=llm_completion_fn,
        reasoning_fn=llm_reasoning_fn,
        web_search_fn=web_search_fn,
    )
    embedding_client = EmbeddingClient(cfg, embed_fn=embed_fn)
    converter = PreviewConverter(cfg, pdf_fallback=pdf_fallback, allow_com=allow_com)
    isbn_service = ISBNService(transport=isbn_transport)
    question_splitter = QuestionSplitter(store)
    tutor_agent = TutorAgent(
        store=store,
        settings=cfg,
        llm_router=llm_router,
        embedding_client=embedding_client,
    )
    quiz_service = QuizService(
        store=store,
        settings=cfg,
        llm_router=llm_router,
        embedding_client=embedding_client,
    )
    bilibili_service = BilibiliVideoService(
        store=store,
        llm_router=llm_router,
        transport=bilibili_transport,
    )
    pipeline = IngestionPipeline(
        store=store,
        settings=cfg,
        llm_router=llm_router,
        embedding_client=embedding_client,
        converter=converter,
        question_splitter=question_splitter,
        url_resolver=url_resolver,
        url_transport=url_transport,
    )

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> Any:
        try:
            yield
        finally:
            store.close()

    app = FastAPI(title="Exam Prep Local Agent", version="1.0.0", lifespan=lifespan)
    app.state.settings = cfg
    app.state.store = store
    app.state.secret_box = secret_box
    app.state.llm_router = llm_router
    app.state.embedding_client = embedding_client
    app.state.converter = converter
    app.state.isbn_service = isbn_service
    app.state.question_splitter = question_splitter
    app.state.tutor_agent = tutor_agent
    app.state.quiz_service = quiz_service
    app.state.bilibili_service = bilibili_service
    app.state.pipeline = pipeline

    register_exception_handlers(app)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(cfg.allowed_origins),
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["X-Local-Token", "X-Cloud-Token", "Content-Type", "Authorization"],
    )
    app.include_router(local_router)
    app.include_router(files_router)
    app.include_router(reading_router)
    app.include_router(notes_router)
    app.include_router(external_router)
    app.include_router(exams_router)
    return app


if __name__ == "__main__":
    port = int(os.getenv("LOCAL_AGENT_PORT", "18765"))
    uvicorn.run("app.main:create_app", factory=True, host="127.0.0.1", port=port, reload=False)
