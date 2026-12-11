/*
*   Muna
*   Copyright © 2026 NatML Inc. All Rights Reserved.
*/

const integers = new Set(["int8", "int16", "int32", "int64", "uint8", "uint16", "uint32", "uint64"]);
const floats = new Set(["bfloat16", "float16", "float32", "float64"]);

// IMAGE is a batch of images in ComfyUI, so image_list naturally has one IMAGE socket.
// Unrecognized values keep a distinct socket type instead of pretending to be images.
export function socketType(parameter, output = false) {
    if (output && parameter.denotation === "depth_map")
        return "IMAGE";
    if (parameter.denotation === "audio")
        return "AUDIO";
    if (parameter.denotation === "3d")
        return "MUNA_MODEL3D";
    if (parameter.dtype === "image" || parameter.dtype === "image_list")
        return "IMAGE";
    if (parameter.dtype === "array_list")
        return "MUNA_ARRAY_LIST";
    if (parameter.denotation === "depth_map" || parameter.denotation === "embedding")
        return "MUNA_ARRAY";
    if (parameter.dtype === "string")
        return "STRING";
    if (parameter.dtype === "bool")
        return "BOOLEAN";
    if (integers.has(parameter.dtype))
        return "INT";
    if (floats.has(parameter.dtype))
        return "FLOAT";
    return `MUNA_${(parameter.dtype || "VALUE").toUpperCase()}`;
}

export function widgetConfig(parameter) {
    const type = socketType(parameter);
    const options = { tooltip: parameter.description || parameter.name };
    const choices = parameter.enumeration?.map((member) => member.value);
    if (choices?.length && ["STRING", "INT", "FLOAT"].includes(type)) {
        return {
            type: "combo",
            value: choices[0],
            options: { ...options, values: choices }
        };
    }
    if (type === "STRING")
        return { type: "text", value: "", options };
    if (type === "BOOLEAN")
        return { type: "toggle", value: false, options };
    if (type !== "INT" && type !== "FLOAT")
        return null;
    if (Number.isFinite(parameter.min))
        options.min = parameter.min;
    if (Number.isFinite(parameter.max))
        options.max = parameter.max;
    options.precision = type === "INT" ? 0 : 3;
    options.step = type === "INT" ? 10 : 0.1;
    const value = Math.max(parameter.min ?? 0, Math.min(0, parameter.max ?? 0));
    return { type: "number", value, options };
}

export function validateModel(model) {
    if (!model?.signature || !Array.isArray(model.signature.inputs) || !Array.isArray(model.signature.outputs)) {
        throw new Error("This model does not have a valid signature.");
    }
    for (const direction of ["inputs", "outputs"]) {
        const names = new Set();
        for (const parameter of model.signature[direction]) {
            if (typeof parameter.name !== "string" || !parameter.name || names.has(parameter.name)) {
                throw new Error(`The model has invalid or duplicate ${direction}.`);
            }
            names.add(parameter.name);
        }
    }
    return model;
}
