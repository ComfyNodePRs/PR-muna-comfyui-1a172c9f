#
#   Muna
#   Copyright © 2026 NatML Inc. All Rights Reserved.
#

class Muna:
    """
    One canvas node; its selected signature supplies the execution schema.
    """

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "model": ([""], {
                    "tooltip": "Choose one of your Muna deployments. Connect your account in Settings → Muna.",
                }),
            },
        }

    CATEGORY = "Muna"
    DESCRIPTION = "Run a deployed Muna model remotely. Inputs and outputs follow its signature."
    FUNCTION = "execute"
    RETURN_TYPES = ()

    def execute(self, **kwargs):
        raise RuntimeError("Wait for the model signature to load, then run again. Use Refresh deployments if needed.")
