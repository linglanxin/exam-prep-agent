"""One immutable provider configuration and one event queue per reading request."""
import asyncio
from copy import copy
from dataclasses import replace
import json
from threading import Event

from app.core.errors import AppError


async def stream_events(agent, subject_id, payload, token):
    loop = asyncio.get_running_loop()
    queue = asyncio.Queue()
    cancelled = Event()
    ids = {key: payload.pop(key) for key in ("request_id", "session_id")}

    def send(kind, **values):
        if not cancelled.is_set():
            loop.call_soon_threadsafe(queue.put_nowait, {"type": kind, **ids, **values})

    def run():
        try:
            current = copy(agent)
            router = copy(agent.llm_router)
            cfg = router.load_runtime_config()
            expected = "deepseek-flash" if payload.get("image_base64") and cfg.provider=="deepseek" else cfg.reasoning_model
            if (payload.pop("source_id") != router.source_id(cfg) or
                    (payload.pop("provider"), payload.pop("model")) != (cfg.provider, expected)):
                raise AppError(400, "INVALID_REQUEST", "AI 来源已改变，请重新打开工作台")
            cfg = replace(cfg, reasoning_model=expected)
            router.load_runtime_config = lambda: cfg
            current.llm_router = copy(router)
            def complete(system, user, images=None):
                return router.stream_reasoning(cfg, system, user, images,
                                               lambda text: send("delta", text=text), cancelled)
            current.llm_router.complete_reasoning = complete
            send("retrieval")
            result = current.chat(subject_id, **payload, cloud_token=token)
            send("result", data=result)
            send("done")
        except AppError as exc:
            send("error", error_code=exc.error_code, message=exc.message)
        except Exception:
            send("error", error_code="UPSTREAM_ERROR", message="无法完成回答，请检查模型配置或网络")

    send("start")
    worker = loop.run_in_executor(None, run)
    try:
        while True:
            event = await queue.get()
            yield json.dumps(event, ensure_ascii=False) + "\n"
            if event["type"] in ("done", "error"):
                return
    finally:
        cancelled.set()
        worker.cancel()
