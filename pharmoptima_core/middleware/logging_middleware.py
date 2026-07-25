"""
Request ID + structured logging middleware.
Every request gets a UUID that flows through logs and response headers.
"""
import time
import uuid
from loguru import logger
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import Response


class RequestLoggingMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next) -> Response:
        request_id = str(uuid.uuid4())[:8]
        request.state.request_id = request_id
        start = time.perf_counter()

        actor_name = request.headers.get("X-ACTOR-NAME", "anon")
        actor_role = request.headers.get("X-ACTOR-TYPE", "")

        with logger.contextualize(request_id=request_id, actor=actor_name, role=actor_role):
            logger.info(f"→ {request.method} {request.url.path}")
            try:
                response = await call_next(request)
            except Exception as exc:
                logger.exception(f"Unhandled exception: {exc}")
                raise
            finally:
                elapsed_ms = round((time.perf_counter() - start) * 1000)

            logger.info(f"← {response.status_code} ({elapsed_ms}ms)")

        response.headers["X-Request-ID"] = request_id
        response.headers["X-Response-Time-Ms"] = str(elapsed_ms)
        return response
