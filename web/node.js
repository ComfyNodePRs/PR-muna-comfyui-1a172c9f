/*
*   Muna
*   Copyright © 2026 NatML Inc. All Rights Reserved.
*/

import { socketType, validateModel, widgetConfig } from "./schema.js"
import { ParameterHelp } from "./help.js"

// Keep node state local to each instance. A slow fetch for a previous tag must never
// replace the interface of a more recently selected model.
export class ModelNode {

    constructor(node, fetchSignature, fetchDeployments, connect, fetchConnection) {
        this.node = node;
        this.fetchSignature = fetchSignature;
        this.fetchDeployments = fetchDeployments;
        this.fetchConnection = fetchConnection;
        this.connected = false;
        this.model = null;
        this.controls = new Map();
        this.request = null;
        this.deploymentRequest = null;
        this.connectionRequest = null;

        this.modelWidget = node.widgets.find((widget) => widget.name === "model");
        this.modelWidget.type = "combo";
        this.modelWidget.options = { values: this.modelWidget.value ? [this.modelWidget.value] : [""] };
        this.modelWidget.callback = () => this.refresh();
        this.refreshWidget = node.addWidget("button", "Refresh deployments", null, () => this.loadDeployments(true), { serialize: false });
        this.refreshWidget.tooltip = "Refresh deployments";
        this.connectWidget = node.addWidget("button", "Connect Muna", null, connect, { serialize: false });
        this.statusWidget = node.addWidget("text", "status", "Choose a deployment", () => {}, {
            serialize: false,
        });
        this.statusWidget.disabled = true;
        this.help = new ParameterHelp(node);
        this.connectionChanged = (event) => {
            this.connectionRequest?.abort();
            this.connectionRequest = null;
            if (event.detail) this.setConnected(event.detail.configured);
            else this.loadConnection();
            this.request?.abort();
            this.request = null;
            this.loadDeployments(true, true);
        };
        window.addEventListener("muna:connection-changed", this.connectionChanged);

        // Comfy's built-in slot help uses a fixed node definition. Muna's sockets
        // are instance-specific, so expose their live descriptions on hover too.
        const mouseMove = node.onMouseMove;
        node.onMouseMove = (event, position, canvas) => {
            const result = mouseMove?.call(node, event, position, canvas);
            const slot = node.getSlotInPosition(position[0] + node.pos[0], position[1] + node.pos[1]);
            const tooltip = slot?.input?.tooltip || slot?.output?.tooltip || "";
            if (canvas.canvas.title !== tooltip) canvas.canvas.title = tooltip;
            this.tooltipCanvas = canvas.canvas;
            return result;
        };
        const mouseLeave = node.onMouseLeave;
        node.onMouseLeave = (...args) => {
            if (this.tooltipCanvas) this.tooltipCanvas.title = "";
            return mouseLeave?.apply(node, args);
        };

        // Only wrap this node instance; other custom nodes retain their own lifecycle.
        const serialize = node.onSerialize;
        node.onSerialize = (data) => {
            serialize?.call(node, data);
            this.save();
            data.properties = { ...node.properties };
        };
        const configure = node.onConfigure;
        node.onConfigure = (data) => {
            configure?.call(node, data);
            this.restore();
        };
        const removed = node.onRemoved;
        node.onRemoved = () => {
            this.request?.abort();
            this.deploymentRequest?.abort();
            this.connectionRequest?.abort();
            if (this.tooltipCanvas) this.tooltipCanvas.title = "";
            window.removeEventListener("muna:connection-changed", this.connectionChanged);
            removed?.call(node);
        };

        node.size = [440, 160];
        queueMicrotask(() => {
            this.loadConnection();
            if (!this.request && !this.deploymentRequest) this.loadDeployments(true);
        });
    }

    async loadConnection() {
        if (!this.fetchConnection)
            return;
        this.connectionRequest?.abort();
        const request = this.connectionRequest = new AbortController();
        try {
            const connection = await this.fetchConnection(request.signal);
            if (this.connectionRequest === request) this.setConnected(connection.configured);
        } catch {
            // Keep the connection button available if the local status is unknown.
        } finally {
            if (this.connectionRequest === request) this.connectionRequest = null;
        }
    }

    setConnected(connected) {
        this.connected = !!connected;
        this.updateWidgets();
    }

    updateWidgets() {
        this.node.widgets = [this.modelWidget, this.refreshWidget,
            ...[...this.controls.values()].map((control) => control.widget),
            ...(!this.connected ? [this.connectWidget] : []), this.statusWidget];
        this.help.layout();
        this.node.setSize([Math.max(440, this.node.size[0]), this.node.computeSize()[1]]);
        this.node.setDirtyCanvas(true, true);
    }

    async loadDeployments(refresh = false, accountChanged = false) {
        this.deploymentRequest?.abort();
        const request = this.deploymentRequest = new AbortController();
        this.refreshWidget.disabled = true;
        this.setStatus("Loading your deployments…");
        try {
            const tags = await this.fetchDeployments(request.signal);
            if (this.deploymentRequest !== request) return;
            let current = this.modelWidget.value;
            if (accountChanged && !tags.includes(current)) {
                this.modelWidget.value = current = "";
                this.apply(null);
            }
            // Keep a saved workflow's selection visible; do not silently switch models.
            this.modelWidget.options.values = [...new Set([...(current ? [current] : []), ...tags])];
            if (!this.modelWidget.options.values.length) this.modelWidget.options.values = [""];
            if (!tags.length) {
                this.setStatus("No deployments. Deploy a model at muna.ai.");
                return;
            }
            if (!current) this.modelWidget.value = tags[0];
            if (refresh || !this.model || !current) await this.refresh();
            else this.setStatus("Ready");
        } catch (error) {
            if (this.deploymentRequest !== request || error.name === "AbortError") return;
            if (accountChanged) {
                this.modelWidget.value = "";
                this.apply(null);
            }
            this.modelWidget.options.values = this.modelWidget.value ? [this.modelWidget.value] : [""];
            this.setStatus(error.message);
        } finally {
            if (this.deploymentRequest === request) {
                this.deploymentRequest = null;
                this.refreshWidget.disabled = false;
                this.node.setDirtyCanvas(true, true);
            }
        }
    }

    setStatus(message) {
        this.statusWidget.value = message;
        this.node.setDirtyCanvas(true, true);
    }

    save() {
        if (!this.model) return;
        this.node.properties.muna = {
            model: this.model,
            values: Object.fromEntries([...this.controls].map(([name, control]) => [name, {
                type: control.type,
                value: control.widget.value,
                enabled: control.enabled,
            }])),
        };
    }

    restore() {
        const state = this.node.properties.muna;
        if (!state?.model) return;
        try {
            validateModel(state.model);
            this.request?.abort();
            this.request = null;
            this.modelWidget.value = state.model.tag;
            this.modelWidget.options.values = [...new Set([state.model.tag, ...this.modelWidget.options.values])];
            this.apply(state.model, state.values);
            // Saved schemas restore the canvas immediately, but execution schemas
            // are registered anew on the server after every restart.
            this.node.comfyClass = "Muna";
        } catch (error) {
            this.setStatus(error.message);
        }
    }

    async refresh() {
        const tag = String(this.modelWidget.value || "").trim().toLowerCase();
        this.request?.abort();
        if (!tag) {
            this.apply(null);
            this.setStatus("Choose a deployment. Connect your account in Settings → Muna.");
            return;
        }
        const request = this.request = new AbortController();
        this.node.comfyClass = "Muna";
        this.setStatus("Loading model signature…");
        try {
            const model = validateModel(await this.fetchSignature(tag, request.signal));
            if (this.request !== request) return;
            this.modelWidget.value = model.tag;
            this.apply(model);
        } catch (error) {
            if (this.request !== request || error.name === "AbortError") return;
            // Never leave a previous model's sockets beneath a new, invalid tag.
            this.apply(null);
            this.setStatus(error.message);
        } finally {
            if (this.request === request) this.request = null;
        }
    }

    apply(model, savedValues) {
        const node = this.node;
        const values = savedValues || Object.fromEntries([...this.controls].map(([name, control]) => [name, {
            type: control.type,
            value: control.widget.value,
            enabled: control.enabled,
        }]));
        const signature = model?.signature || { inputs: [], outputs: [] };

        this.syncSlots("inputs", signature.inputs);
        this.syncSlots("outputs", signature.outputs);

        for (const control of this.controls.values()) {
            const index = node.widgets.indexOf(control.widget);
            if (index >= 0) node.widgets.splice(index, 1);
        }
        this.controls.clear();
        for (const parameter of signature.inputs) {
            const config = widgetConfig(parameter);
            if (!config) continue;
            const previous = values[parameter.name];
            const type = socketType(parameter);
            let value = previous?.type === type ? previous.value : config.value;
            if (config.options.values && !config.options.values.includes(value)) value = config.value;
            if (typeof value === "number") {
                value = Math.max(config.options.min ?? -Infinity, Math.min(value, config.options.max ?? Infinity));
            }
            const enabled = !parameter.optional || previous?.enabled === true;
            config.options.serialize = enabled;
            const control = { type, widget: null, enabled };
            const widget = node.addWidget(config.type, parameter.name, value, () => {
                control.enabled = true;
                widget.options.serialize = true;
                this.save();
            }, config.options);
            widget.tooltip = parameter.description || parameter.name;
            control.widget = widget;
            this.controls.set(parameter.name, control);
        }

        // Keep refresh beside the model selector, followed by controls and status.
        this.updateWidgets();
        this.model = model;
        node.comfyClass = model?.executionType || "Muna";
        node.title = model ? `Muna · ${model.tag.split("/").at(-1)}` : "Muna";
        if (model) {
            node.properties.muna = { model, values: {} };
            this.save();
            const inputs = `${signature.inputs.length} input${signature.inputs.length === 1 ? "" : "s"}`;
            const outputs = `${signature.outputs.length} output${signature.outputs.length === 1 ? "" : "s"}`;
            this.setStatus(`${inputs} · ${outputs}`);
        } else {
            delete node.properties.muna;
        }
        node.setSize([Math.max(440, node.size[0]), node.computeSize()[1]]);
        node.setDirtyCanvas(true, true);
    }

    syncSlots(direction, parameters) {
        const node = this.node;
        const slots = node[direction] || [];
        const desired = new Map(parameters.map((parameter) => [parameter.name, socketType(parameter, direction === "outputs")]));
        const remove = direction === "inputs" ? "removeInput" : "removeOutput";
        const add = direction === "inputs" ? "addInput" : "addOutput";

        // Retain compatible slots (and their links). Removing a slot updates the
        // graph's link indices through LiteGraph rather than mutating arrays directly.
        for (let index = slots.length - 1; index >= 0; --index) {
            if (desired.get(slots[index].name) !== slots[index].type) node[remove](index);
        }
        for (const parameter of parameters) {
            let slot = node[direction]?.find((entry) => entry.name === parameter.name);
            if (!slot) slot = node[add](parameter.name, desired.get(parameter.name));
            slot.label = `${parameter.name}${direction === "inputs" && !parameter.optional ? " *" : ""}`;
            slot.tooltip = parameter.description || parameter.name;
            slot.description = parameter.description || "";
        }

        // Backend outputs follow signature order. Reorder retained sockets and
        // update graph links too, rather than silently swapping downstream values.
        const ordered = parameters.map((parameter) => node[direction].find((slot) => slot.name === parameter.name));
        node[direction] = ordered;
        ordered.forEach((slot, index) => {
            const links = direction === "inputs" ? [slot.link] : (slot.links || []);
            for (const id of links) {
                const link = node.graph?.links?.[id];
                if (link) link[direction === "inputs" ? "target_slot" : "origin_slot"] = index;
            }
        });
    }
}
