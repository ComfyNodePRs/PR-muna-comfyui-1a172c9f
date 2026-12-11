#
#   Muna
#   Copyright © 2026 NatML Inc. All Rights Reserved.
#

from muna import Parameter, Signature

INTEGERS = {"int8", "int16", "int32", "int64", "uint8", "uint16", "uint32", "uint64"}
FLOATS = {"bfloat16", "float16", "float32", "float64"}

def socket_type(
    parameter: Parameter,
    *,
    output: bool=False
) -> str:
    """
    Mirror the frontend's signature-to-socket mapping for Comfy validation.
    """
    dtype = parameter.dtype
    denotation = parameter.denotation
    match (denotation, dtype):
        case ("depth_map", _) if output:     return "IMAGE"
        case ("audio", _):                   return "AUDIO"
        case ("3d", _):                      return "MUNA_MODEL3D"
        case (_, "image" | "image_list"):    return "IMAGE"
        case (_, "array_list"):              return "MUNA_ARRAY_LIST"
        case ("depth_map" | "embedding", _): return "MUNA_ARRAY"
        case (_, "string"):                  return "STRING"
        case (_, "bool"):                    return "BOOLEAN"
        case _ if dtype in INTEGERS:         return "INT"
        case _ if dtype in FLOATS:           return "FLOAT"
        case _:                              return f"MUNA_{(dtype or 'VALUE').upper()}"

def input_types(
    tag: str,
    signature: Signature
) -> dict[str, object]:
    inputs = { "required": {"model": ([tag],)}, "optional": {} }
    for parameter in signature.inputs:
        name = parameter.name
        if name == "model":
            raise ValueError("The parameter name 'model' is reserved by the Muna node.")
        options = {
            "forceInput": True,
            "tooltip": parameter.description or name
        }
        for key, value in (("min", parameter.min), ("max", parameter.max)):
            if value is not None:
                options[key] = value
        kind = "optional" if parameter.optional else "required"
        inputs[kind][name] = (socket_type(parameter), options)
    return inputs
