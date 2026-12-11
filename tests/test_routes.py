from importlib import import_module
from json import loads
from os import environ
from pathlib import Path
from sys import modules
from tempfile import TemporaryDirectory
from types import ModuleType, SimpleNamespace
from unittest import IsolatedAsyncioTestCase
from unittest.mock import patch

from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer
from muna import MunaAPIError, Parameter, Signature

package = ModuleType("comfy_muna_test")
package.__path__ = [str(Path(__file__).resolve().parents[1] / "src")]
modules[package.__name__] = package
folders = ModuleType("folder_paths")
folders.get_system_user_directory = lambda name: str(Path(folders.directory) / f"__{name}")
with patch.dict(modules, folder_paths=folders):
    routes = import_module("comfy_muna_test.routes")


class RoutesTest(IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.directory = TemporaryDirectory()
        folders.directory = self.directory.name
        self.environment = patch.dict(environ, {}, clear=True)
        self.environment.start()
        self.sdk = SimpleNamespace(
            users=SimpleNamespace(retrieve=lambda: SimpleNamespace(username="tester")),
            beta=SimpleNamespace(deployments=SimpleNamespace(list=lambda: [
                SimpleNamespace(tag="@tester/birefnet"),
                SimpleNamespace(tag="@team/whisper"),
            ])),
            predictors=SimpleNamespace(retrieve=lambda tag: SimpleNamespace(
                description="Test", signature=Signature(
                    inputs=[Parameter(name="images", dtype="image_list")], outputs=[],
                )
            )),
        )
        self.factory = patch.object(routes, "Muna", return_value=self.sdk)
        self.factory.start()
        self.nodes_patch = patch.dict(modules, nodes=SimpleNamespace(NODE_CLASS_MAPPINGS={}))
        self.nodes_patch.start()
        self.server = SimpleNamespace(
            routes=web.RouteTableDef(),
            user_manager=SimpleNamespace(get_request_user_id=lambda request: request.headers.get("comfy-user", "default")),
        )
        routes.register_routes(self.server)
        app = web.Application()
        app.add_routes(self.server.routes)
        self.client = TestClient(TestServer(app))
        await self.client.start_server()

    async def asyncTearDown(self):
        await self.client.close()
        self.factory.stop()
        self.nodes_patch.stop()
        self.environment.stop()
        self.directory.cleanup()

    async def save(self):
        return await self.client.post("/muna/connection", json={"access_key": "test-only-secret"})

    async def test_saved_key_stays_private_and_isolated_per_user(self):
        response = await self.save()
        self.assertEqual(response.status, 200)
        self.assertNotIn("test-only-secret", await response.text())
        files = list(Path(self.directory.name).rglob("*.json"))
        self.assertEqual(files[0].stat().st_mode & 0o777, 0o600)
        self.assertEqual(loads(files[0].read_text())["access_key"], "test-only-secret")
        response = await self.client.get("/muna/connection", headers={"comfy-user": "other"})
        self.assertFalse((await response.json())["configured"])
        response = await self.client.get("/muna/deployments")
        self.assertEqual((await response.json())["deployments"], ["@team/whisper", "@tester/birefnet"])
        response = await self.client.get("/muna/signature?model=@tester/birefnet")
        self.assertEqual((await response.json())["tag"], "@tester/birefnet")
        self.assertEqual(response.headers["Cache-Control"], "no-store")

    async def test_invalid_key_does_not_replace_the_connection(self):
        await self.save()
        self.sdk.users.retrieve = lambda: None
        response = await self.client.post("/muna/connection", json={"access_key": "invalid"})
        self.assertEqual(response.status, 401)
        self.assertEqual(loads(next(Path(self.directory.name).rglob("*.json")).read_text())["access_key"], "test-only-secret")

    async def test_remove_connection_and_protect_against_cross_origin_writes(self):
        await self.save()
        response = await self.client.delete("/muna/connection", headers={"Origin": "https://unrelated.example"})
        self.assertEqual(response.status, 403)
        response = await self.client.delete("/muna/connection")
        self.assertFalse((await response.json())["configured"])
        response = await self.client.get("/muna/deployments")
        self.assertEqual(response.status, 401)
        self.assertIn("Settings", (await response.json())["error"])

    async def test_environment_key_fallback_and_api_error(self):
        environ["MUNA_ACCESS_KEY"] = "environment-test-key"
        response = await self.client.get("/muna/connection")
        self.assertEqual((await response.json())["source"], "environment")
        await self.save()
        response = await self.client.delete("/muna/connection")
        self.assertEqual((await response.json())["source"], "environment")
        def rate_limit():
            raise MunaAPIError("limited", 429)
        self.sdk.beta.deployments.list = rate_limit
        response = await self.client.get("/muna/deployments")
        self.assertEqual(response.status, 429)
