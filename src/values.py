#
#   Muna
#   Copyright © 2026 NatML Inc. All Rights Reserved.
#

from muna import Parameter, Value
from numpy import array, asarray, float32, isfinite, ndarray, stack, uint8
from PIL.Image import Image, fromarray
from torch import from_numpy, Tensor
from typing import Any

def input_value(
    value: Any,
    parameter: Parameter
) -> Value:
    """
    Convert Comfy's values to the ordinary Python values accepted by Muna.
    """
    dtype = parameter.dtype
    match (dtype, parameter.denotation):
        case ("image" | "image_list", _):
            if not isinstance(value, Tensor) or value.ndim != 4 or value.shape[-1] not in (1, 3, 4):
                raise ValueError(f"{parameter.name} requires an IMAGE batch (B, H, W, C).")
            images = []
            for frame in value.detach().cpu():
                pixels = (frame.clamp(0, 1).numpy() * 255).round().astype(uint8)
                images.append(fromarray(pixels[..., 0] if pixels.shape[-1] == 1 else pixels))
            if not images or (dtype == "image" and len(images) != 1):
                raise ValueError(f"{parameter.name} requires {'one image' if dtype == 'image' else 'at least one image'}.")
            return images[0] if dtype == "image" else images
        case (_, "audio"):
            waveform = value["waveform"]
            rate = parameter.sample_rate
            if rate and value["sample_rate"] != rate:
                raise ValueError(f"{parameter.name} requires {rate} Hz audio. Resample it before connecting.")
            if waveform.ndim != 3 or waveform.shape[0] != 1:
                raise ValueError("Connect one audio clip per prediction.")
            # Muna audio tensors are mono samples; Comfy uses (batch, channels, samples).
            return waveform[0].mean(dim=0).detach().cpu().numpy().astype(float32)
        case _ if isinstance(value, Tensor):
            return value.detach().cpu().numpy()
        case _:
            return value


def output_value(
    value: Value,
    parameter: Parameter
) -> Any:
    """
    Convert annotated outputs to Comfy types.
    """
    dtype = parameter.dtype
    match (dtype, parameter.denotation):
        case (_, "depth_map"):
            maps = value if dtype == "array_list" else [value]
            arrays = [array(depth, dtype=float32, copy=True) for depth in maps]
            if not arrays or any(depth.ndim != 2 or not isfinite(depth).all() for depth in arrays):
                raise ValueError(f"{parameter.name} must return finite 2D depth maps.")
            if len({depth.shape for depth in arrays}) != 1:
                raise ValueError("Depth maps in one ComfyUI batch must have the same dimensions.")
            # Normalize each map independently without changing its direction or the
            # predictor's arrays. Lotus disparity consequently renders nearer as brighter.
            for depth in arrays:
                depth -= depth.min()
                maximum = depth.max()
                if maximum > 0:
                    depth /= maximum
            return from_numpy(stack(arrays)).unsqueeze(-1).repeat(1, 1, 1, 3)
        case ("image" | "image_list", _):
            images = [value] if dtype == "image" else value
            if not isinstance(images, list) or not images or not all(isinstance(image, Image) for image in images):
                raise ValueError(f"{parameter.name} did not return images.")
            mode = "RGBA" if any("A" in image.getbands() or "transparency" in image.info for image in images) else "RGB"
            arrays = [array(image.convert(mode), dtype=float32) / 255 for image in images]
            if len({image.shape for image in arrays}) != 1:
                raise ValueError("Images in one ComfyUI batch must have the same dimensions.")
            return from_numpy(stack(arrays))
        case (_, "audio"):
            rate = parameter.sample_rate
            if not rate:
                raise ValueError("The audio output signature must declare a sample rate.")
            samples = asarray(value, dtype=float32)
            if samples.ndim == 1:
                samples = samples[:, None]
            if samples.ndim != 2:
                raise ValueError("Expected audio samples with shape (samples, channels).")
            return {"waveform": from_numpy(samples.T.copy()).unsqueeze(0), "sample_rate": rate}
        case _ if isinstance(value, ndarray) and value.ndim == 0:
            return value.item()
        case _:
            return value
