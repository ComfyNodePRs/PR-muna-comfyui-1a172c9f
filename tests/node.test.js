import assert from "node:assert/strict";
import test from "node:test";
import { ModelNode } from "../web/node.js";
import { socketType, widgetConfig } from "../web/schema.js";

globalThis.window = new EventTarget();
const deployments = async () => [image.tag, audio.tag];

const image = {
    tag: "@example/images",
    signature: {
        inputs: [
            { name: "images", dtype: "image_list", optional: false },
            { name: "prompt", dtype: "string", optional: true },
            { name: "strength", dtype: "float32", min: 0, max: 1, optional: true },
        ],
        outputs: [{ name: "output0", dtype: "image_list" }],
    },
};
const audio = {
    tag: "@example/audio",
    signature: {
        inputs: [{ name: "audio", dtype: "float32", denotation: "audio" }],
        outputs: [{ name: "output0", dtype: "string" }],
    },
};

function fakeNode() {
    return {
        widgets: [{ name: "model", value: image.tag }],
        inputs: [],
        outputs: [],
        properties: {},
        size: [440, 160],
        addWidget(type, name, value, callback, options) {
            const widget = { type, name, value, callback, options };
            this.widgets.push(widget);
            return widget;
        },
        addInput(name, type) {
            const slot = { name, type, link: null };
            this.inputs.push(slot);
            return slot;
        },
        addOutput(name, type) {
            const slot = { name, type, links: [] };
            this.outputs.push(slot);
            return slot;
        },
        removeInput(index) { this.inputs.splice(index, 1); },
        removeOutput(index) { this.outputs.splice(index, 1); },
        setDirtyCanvas() {},
        setSize(size) { this.size = size; },
        computeSize() { return [440, 160 + this.widgets.length * 25]; },
    };
}

test("explicit denotations override numeric storage types", () => {
    assert.equal(socketType(audio.signature.inputs[0]), "AUDIO");
    assert.equal(widgetConfig(audio.signature.inputs[0]), null);
    assert.equal(socketType({ dtype: "float32", denotation: "embedding" }), "MUNA_ARRAY");
    assert.equal(socketType({ dtype: "binary", denotation: "3d" }), "MUNA_MODEL3D");
    assert.equal(socketType({ dtype: "image_list" }), "IMAGE");
    assert.equal(socketType({ dtype: "dict" }), "MUNA_DICT");
});

test("depth outputs connect directly to image nodes without changing array inputs", () => {
    const depth = { name: "depth", dtype: "array_list", denotation: "depth_map" };
    assert.equal(socketType(depth, true), "IMAGE");
    assert.equal(socketType(depth), "MUNA_ARRAY_LIST");
    assert.equal(socketType({ dtype: "array_list", denotation: "embedding" }, true), "MUNA_ARRAY_LIST");
    const node = fakeNode();
    new ModelNode(node, async () => image, deployments).apply({
        ...image, signature: { inputs: [depth], outputs: [depth] },
    });
    assert.equal(node.inputs[0].type, "MUNA_ARRAY_LIST");
    assert.equal(node.outputs[0].type, "IMAGE");
});

test("model changes remove old sockets and controls, retaining compatible links", () => {
    const node = fakeNode();
    const controller = new ModelNode(node, async () => image, deployments);
    controller.apply(image);
    node.inputs[0].link = 42;
    node.widgets.find((widget) => widget.name === "prompt").value = "Keep this";
    controller.apply(image);
    assert.equal(node.inputs[0].link, 42);
    assert.equal(node.widgets.find((widget) => widget.name === "prompt").value, "Keep this");
    controller.apply(audio);
    assert.deepEqual(node.inputs.map((slot) => [slot.name, slot.type]), [["audio", "AUDIO"]]);
    assert.equal(node.outputs[0].type, "STRING");
    assert.equal(node.widgets.some((widget) => widget.name === "prompt"), false);
});

test("workflow restore rebuilds controls and retains values without a network request", () => {
    const original = fakeNode();
    new ModelNode(original, async () => image, deployments).apply(image);
    original.widgets.find((widget) => widget.name === "strength").value = 0.7;
    const serialized = {};
    original.onSerialize(serialized);

    let requests = 0;
    const restored = fakeNode();
    new ModelNode(restored, async () => { ++requests; return image; }, deployments);
    restored.properties = structuredClone(serialized.properties);
    restored.onConfigure({});
    assert.equal(restored.widgets.find((widget) => widget.name === "strength").value, 0.7);
    assert.equal(restored.outputs[0].type, "IMAGE");
    assert.equal(requests, 0);
});

test("the most recent model selection wins even when an earlier response arrives last", async () => {
    const pending = [];
    const node = fakeNode();
    const controller = new ModelNode(node, () => new Promise((resolve) => pending.push(resolve)), deployments);
    const first = controller.refresh();
    controller.modelWidget.value = audio.tag;
    const second = controller.refresh();
    pending[1](audio);
    await second;
    pending[0](image);
    await first;
    assert.equal(controller.model.tag, audio.tag);
    assert.equal(node.outputs[0].type, "STRING");
});

test("an inaccessible model never keeps a previous model's interface", async () => {
    const node = fakeNode();
    const controller = new ModelNode(node, async () => { throw new Error("Model not found"); }, deployments);
    controller.apply(image);
    controller.modelWidget.value = "@example/missing";
    await controller.refresh();
    assert.equal(node.inputs.length, 0);
    assert.equal(node.outputs.length, 0);
    assert.equal(controller.statusWidget.value, "Model not found");
});

test("deployment dropdown refresh preserves a saved selection and its connections", async () => {
    const node = fakeNode();
    const controller = new ModelNode(node, async () => image, deployments);
    controller.apply(image);
    node.inputs[0].link = 42;
    await controller.loadDeployments(true);
    assert.equal(controller.modelWidget.type, "combo");
    assert.deepEqual(controller.modelWidget.options.values, [image.tag, audio.tag]);
    assert.equal(node.inputs[0].link, 42);
});

test("disconnecting clears stale deployment choices and signatures", async () => {
    const node = fakeNode();
    const controller = new ModelNode(node, async () => image, async () => {
        throw new Error("Connect your account");
    });
    controller.apply(image);
    await controller.loadDeployments(true, true);
    assert.equal(controller.modelWidget.value, "");
    assert.deepEqual(controller.modelWidget.options.values, [""]);
    assert.equal(node.outputs.length, 0);
    assert.equal(controller.statusWidget.value, "Connect your account");
});

test("optional controls preserve predictor defaults until explicitly edited", () => {
    const node = fakeNode();
    const controller = new ModelNode(node, async () => image, deployments);
    controller.apply({ ...image, executionType: "MunaModel_test" });
    assert.equal(node.comfyClass, "MunaModel_test");
    const prompt = node.widgets.find((widget) => widget.name === "prompt");
    assert.equal(prompt.options.serialize, false);
    prompt.value = "";
    prompt.callback();
    assert.equal(prompt.options.serialize, true);
    controller.apply(image);
    assert.equal(node.widgets.find((widget) => widget.name === "prompt").options.serialize, true);
});

test("reordered outputs retain their links and update graph slot indices", () => {
    const node = fakeNode();
    node.graph = { links: { 11: { origin_slot: 0 }, 12: { origin_slot: 1 } } };
    const controller = new ModelNode(node, async () => image, deployments);
    const outputs = [{ name: "left", dtype: "image" }, { name: "right", dtype: "image" }];
    controller.apply({ ...image, signature: { ...image.signature, outputs } });
    node.outputs[0].links = [11];
    node.outputs[1].links = [12];
    controller.apply({ ...image, signature: { ...image.signature, outputs: [...outputs].reverse() } });
    assert.deepEqual(node.outputs.map(slot => slot.name), ["right", "left"]);
    assert.equal(node.graph.links[11].origin_slot, 1);
    assert.equal(node.graph.links[12].origin_slot, 0);
});

test("connection state hides the shortcut without losing model controls", async () => {
    const node = fakeNode();
    const controller = new ModelNode(node, async () => image, deployments, () => {},
        async () => ({ configured: true }));
    controller.apply(image);
    await controller.loadConnection();
    assert.equal(node.widgets.includes(controller.connectWidget), false);
    assert.equal(node.widgets.some((widget) => widget.name === "prompt"), true);
    controller.apply(audio);
    assert.equal(node.widgets.includes(controller.connectWidget), false);
    controller.setConnected(false);
    assert.equal(node.widgets.filter((widget) => widget.name === "Connect Muna").length, 1);
    node.onRemoved();
});

test("signature descriptions appear on input and output pins and primitive controls", () => {
    const node = fakeNode();
    node.pos = [100, 200];
    const controller = new ModelNode(node, async () => image, deployments);
    controller.apply({ ...image, signature: {
        inputs: [{ name: "prompt", dtype: "string", description: "Describe the image to generate." }],
        outputs: [{ name: "image", dtype: "image", description: "The generated image." }],
    } });
    assert.equal(node.widgets.find((widget) => widget.name === "prompt").tooltip,
        "Describe the image to generate.");
    const canvas = { canvas: { title: "" } };
    node.getSlotInPosition = (x, y) => {
        assert.deepEqual([x, y], [110, 220]);
        return { input: node.inputs[0] };
    };
    node.onMouseMove({}, [10, 20], canvas);
    assert.equal(canvas.canvas.title, "Describe the image to generate.");
    node.getSlotInPosition = () => ({ output: node.outputs[0] });
    node.onMouseMove({}, [10, 20], canvas);
    assert.equal(canvas.canvas.title, "The generated image.");
    node.onMouseLeave();
    assert.equal(canvas.canvas.title, "");
    node.onRemoved();
});
