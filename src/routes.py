#
#   Muna
#   Copyright © 2026 NatML Inc. All Rights Reserved.
#

from aiohttp import web
from asyncio import TimeoutError, to_thread, wait_for
from functools import wraps
from muna import Muna, MunaAPIError
from re import compile
from requests import RequestException
from urllib.parse import urlsplit

from .credentials import Credentials

MODEL_TAG = compile(r"^@[a-z0-9][a-z0-9_.-]*/[a-z0-9][a-z0-9_.-]*$")

def api_handler(handler):
    @wraps(handler)
    async def respond(request):
        try:
            data = await wait_for(handler(request), timeout=30)
            return web.json_response(data, headers={"Cache-Control": "no-store"})
        except MunaAPIError as error:
            messages = {
                401: "Your Muna access key is invalid. Update it in Settings → Muna.",
                403: "This model is not accessible with the configured Muna access key.",
                429: "Muna rate limited this request. Try again shortly.",
            }
            return web.json_response(
                { "error": messages.get(error.status_code, "Muna could not complete this request.") },
                status=error.status_code if error.status_code in messages else 502,
                headers={ "Cache-Control": "no-store" }
            )
        except (RequestException, TimeoutError):
            return web.json_response(
                { "error": "Could not reach Muna. Try again." },
                status=502
            )
        except web.HTTPException as error:
            return web.json_response(
                { "error": error.text },
                status=error.status,
                headers={ "Cache-Control": "no-store" }
            )
    return respond

def check_origin(request):
    origin = request.headers.get("Origin")
    if origin and urlsplit(origin).netloc != request.host:
        raise web.HTTPForbidden(text="Cross-origin credential changes are not allowed.")
    if request.method == "POST" and request.content_type != "application/json":
        raise web.HTTPUnsupportedMediaType()

def register_routes(server):
    routes = server.routes
    credentials = Credentials(server.user_manager)

    def client(request):
        key = credentials.read(request).get("access_key")
        if not key:
            raise web.HTTPUnauthorized(text="Connect your account in Settings → Muna.")
        return Muna(access_key=key, api_url="https://api.muna.ai/v1")

    @routes.get("/muna/connection")
    @api_handler
    async def connection(request):
        return credentials.status(request)

    @routes.post("/muna/connection")
    @api_handler
    async def save_connection(request):
        check_origin(request)
        body = await request.json()
        key = body.get("access_key") if isinstance(body, dict) else None
        if not isinstance(key, str) or not key.strip() or len(key) > 1024:
            raise web.HTTPBadRequest(text="Enter a Muna access key.")
        key = key.strip()
        # The SDK is synchronous; keep its network requests off ComfyUI's event loop.
        user = await to_thread(Muna(access_key=key, api_url="https://api.muna.ai/v1").users.retrieve)
        if not user:
            raise MunaAPIError("Invalid access key", 401)
        credentials.save(request, key, user.username)
        return credentials.status(request)

    @routes.delete("/muna/connection")
    @api_handler
    async def delete_connection(request):
        check_origin(request)
        credentials.delete(request)
        return credentials.status(request)

    @routes.get("/muna/deployments")
    @api_handler
    async def deployments(request):
        data = await to_thread(client(request).beta.deployments.list)
        return {"deployments": sorted({deployment.tag.lower() for deployment in data})}

    @routes.get("/muna/signature")
    @api_handler
    async def signature(request):
        tag = request.query.get("model", "").strip().lower()
        if not MODEL_TAG.fullmatch(tag) or len(tag) > 256:
            raise web.HTTPBadRequest(text="Choose a deployment.")
        predictor = await to_thread(client(request).predictors.retrieve, tag)
        if predictor is None or predictor.signature is None:
            raise web.HTTPNotFound(text="Model signature not found. Refresh your deployments.")
        from .runtime import register_model
        execution_type = register_model(
            tag,
            predictor.signature,
            credentials,
            server.user_manager.get_request_user_id(request)
        )
        return {
            "tag": tag,
            "description": predictor.description,
            "signature": predictor.signature.model_dump(mode="json", by_alias=True),
            "executionType": execution_type,
        }
