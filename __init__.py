#
#   Muna
#   Copyright © 2026 NatML Inc. All Rights Reserved.
#

from server import PromptServer

from .src.node import Muna
from .src.routes import register_routes

NODE_CLASS_MAPPINGS = {"Muna": Muna}
NODE_DISPLAY_NAME_MAPPINGS = {"Muna": "Muna"}
WEB_DIRECTORY = "./web"

register_routes(PromptServer.instance)

__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]
