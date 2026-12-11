#
#   Muna
#   Copyright © 2026 NatML Inc. All Rights Reserved.
#

from asyncio import to_thread
from hashlib import sha256
from json import dumps
from muna import Muna as MunaClient
from muna import Signature

from .schema import input_types, socket_type
from .values import input_value, output_value

def register_model(
    tag: str,
    signature: Signature,
    credentials,
    user: str
) -> str:
    """
    Give Comfy an exact execution schema while the canvas keeps one Muna node.

    These private node classes are registered when the dropdown loads a signature.
    They contain no access key: queued work reads the current user's connection.
    """
    from nodes import NODE_CLASS_MAPPINGS

    identity = dumps([user, tag, signature.model_dump(mode="json", by_alias=True)], sort_keys=True).encode()
    name = "MunaModel_" + sha256(identity).hexdigest()
    if name in NODE_CLASS_MAPPINGS:
        return name
    schema = input_types(tag, signature)

    async def execute(self, model, **inputs):
        if model != tag:
            raise ValueError("The selected model changed. Refresh deployments before running.")
        # Offload serialization, HTTP, and image decoding together. None of these
        # should block ComfyUI's event loop while a remote prediction is running.
        def predict():
            key = credentials.read_user(user).get("access_key")
            if not key:
                raise ValueError("Connect your account in Settings → Muna.")
            values = {parameter.name: input_value(inputs[parameter.name], parameter)
                      for parameter in signature.inputs if parameter.name in inputs}
            if not values:
                raise ValueError("This SDK version requires at least one input for remote inference.")
            muna = MunaClient(access_key=key, api_url="https://api.muna.ai/v1")
            prediction = muna.predictions.create(tag, inputs=values, acceleration="remote_auto")
            if prediction.error:
                raise RuntimeError(prediction.error)
            results = prediction.results
            if results is None or len(results) != len(signature.outputs):
                raise ValueError("The model's outputs changed. Refresh deployments before running again.")
            return tuple(output_value(value, parameter) for value, parameter in zip(results, signature.outputs))

        return await to_thread(predict)

    NODE_CLASS_MAPPINGS[name] = type(name, (), {
        "INPUT_TYPES": classmethod(lambda cls: schema),
        "RETURN_TYPES": tuple(socket_type(parameter, output=True) for parameter in signature.outputs),
        "RETURN_NAMES": tuple(parameter.name for parameter in signature.outputs),
        "OUTPUT_TOOLTIPS": tuple(parameter.description or parameter.name for parameter in signature.outputs),
        "FUNCTION": "execute",
        "CATEGORY": "Muna",
        # Internal schemas should not clutter the node picker.
        "DEPRECATED": True,
        "API_NODE": True,
        "execute": execute,
    })
    return name
