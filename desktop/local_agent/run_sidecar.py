import logging
import multiprocessing
import os
import sys

import uvicorn

from app.main import create_app


def main() -> None:
    multiprocessing.freeze_support()
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
        stream=sys.stderr if sys.stderr is not None else None,
    )
    port = int(os.getenv("LOCAL_AGENT_PORT", "18765"))
    app = create_app()
    uvicorn.run(
        app,
        host="127.0.0.1",
        port=port,
        log_config=None,
        access_log=False,
    )


if __name__ == "__main__":
    main()
