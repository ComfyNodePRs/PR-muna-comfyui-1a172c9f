#
#   Muna
#   Copyright © 2026 NatML Inc. All Rights Reserved.
#

from folder_paths import get_system_user_directory
from hashlib import sha256
from json import dump, loads
from os import environ, fdopen, replace
from pathlib import Path
from tempfile import mkstemp

class Credentials:
    def __init__(self, user_manager):
        self.user_manager = user_manager

    def path(self, request):
        user = self.user_manager.get_request_user_id(request)
        return self.user_path(user)

    def user_path(self, user):
        filename = sha256(user.encode()).hexdigest() + ".json"
        # System-user directories cannot be read through ComfyUI's userdata API.
        return Path(get_system_user_directory("muna")) / filename

    def read(self, request):
        return self.read_user(self.user_manager.get_request_user_id(request))

    def read_user(self, user):
        path = self.user_path(user)
        if path.exists():
            return loads(path.read_text())
        key = environ.get("MUNA_ACCESS_KEY")
        return {"access_key": key, "source": "environment"} if key else {}

    def status(self, request):
        data = self.read(request)
        return {
            "configured": bool(data.get("access_key")),
            "username": data.get("username"),
            "source": data.get("source", "saved") if data else None,
        }

    def save(self, request, access_key, username):
        path = self.path(request)
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        descriptor, temporary = mkstemp(dir=path.parent)
        try:
            with fdopen(descriptor, "w") as file:
                dump({"access_key": access_key, "username": username}, file)
            replace(temporary, path)
        finally:
            Path(temporary).unlink(missing_ok=True)

    def delete(self, request):
        self.path(request).unlink(missing_ok=True)
