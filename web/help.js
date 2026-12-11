/*
*   Muna
*   Copyright © 2026 NatML Inc. All Rights Reserved.
*/

const FONT = "12px sans-serif";
const LINE_HEIGHT = 16;

export function wrapDescription(text, width, measure) {
    const lines = [];
    for (const paragraph of text.split(/\r?\n/)) {
        let line = "";
        for (const word of paragraph.split(/\s+/).filter(Boolean)) {
            if (line && measure(`${line} ${word}`) > width) {
                lines.push(line);
                line = "";
            }
            // URLs and identifiers can be longer than an entire column.
            for (const character of `${line ? " " : ""}${word}`) {
                if (line && measure(line + character) > width) {
                    lines.push(line);
                    line = "";
                }
                line += character;
            }
        }
        lines.push(line);
    }
    return lines;
}

// Reserve space below each socket's label. Moving the actual sockets, rather
// than just drawing extra text, keeps links and hit testing in the same place.
export class ParameterHelp {
    constructor(node) {
        this.node = node;
        this.context = globalThis.document?.createElement("canvas").getContext("2d");
        this.lines = [];

        if (globalThis.document) {
            if (!document.getElementById("muna-parameter-help")) {
                const stylesheet = document.createElement("link");
                stylesheet.id = "muna-parameter-help";
                stylesheet.rel = "stylesheet";
                stylesheet.href = new URL("./help.css", import.meta.url).href;
                document.head.append(stylesheet);
            }
            // Vue mounts and replaces socket elements asynchronously. Attach only
            // description attributes; let its own layout keep the anchors aligned.
            this.observer = new MutationObserver(() => {
                if (this.frame) return;
                this.frame = requestAnimationFrame(() => {
                    this.frame = null;
                    this.updateDOM();
                });
            });
            this.observer.observe(document.body, { childList: true, subtree: true });
        }
        const removed = node.onRemoved;
        node.onRemoved = (...args) => {
            this.observer?.disconnect();
            if (this.frame) cancelAnimationFrame(this.frame);
            return removed?.apply(node, args);
        };

        const resize = node.onResize;
        node.onResize = (size) => {
            resize?.call(node, size);
            this.layout(size[0]);
            const height = node.computeSize()[1];
            if (size[1] < height) node.size = [size[0], height];
        };
        const draw = node.onDrawForeground;
        node.onDrawForeground = (context, ...args) => {
            draw?.call(node, context, ...args);
            if (node.flags?.collapsed) return;
            context.save();
            context.font = FONT;
            context.fillStyle = "#9ca3af";
            context.textBaseline = "top";
            for (const { text, x, y, align } of this.lines) {
                context.textAlign = align;
                context.fillText(text, x, y);
            }
            context.restore();
        };
    }

    layout(width = this.node.size[0]) {
        const { inputs = [], outputs = [] } = this.node;
        const columns = inputs.length && outputs.length ? 2 : 1;
        const available = Math.max(40, (width - 40 - (columns - 1) * 24) / columns);
        if (this.context) this.context.font = FONT;
        const measure = (text) => this.context?.measureText(text).width ?? text.length * 7;
        this.lines = [];
        let y = 16;
        for (let index = 0; index < Math.max(inputs.length, outputs.length); ++index) {
            let lineCount = 0;
            for (const [slots, output] of [[inputs, false], [outputs, true]]) {
                const slot = slots[index];
                if (!slot) continue;
                slot.pos = [output ? width - 10 : 10, y];
                const lines = slot.description ? wrapDescription(slot.description, available, measure) : [];
                lines.forEach((text, index) => this.lines.push({
                    text, x: output ? width - 20 : 20, y: y + 14 + index * LINE_HEIGHT,
                    align: output ? "right" : "left",
                }));
                lineCount = Math.max(lineCount, lines.length);
            }
            y += 28 + lineCount * LINE_HEIGHT;
        }
        this.node.widgets_start_y = y + 4;
        this.updateDOM();
    }

    updateDOM() {
        if (!globalThis.document || this.node.id == null) return;
        const element = document.querySelector(`.lg-node[data-node-id="${CSS.escape(String(this.node.id))}"]`);
        if (!element) return;
        element.setAttribute("data-muna-help", "");
        for (const [direction, suffix] of [["inputs", "in"], ["outputs", "out"]]) {
            this.node[direction].forEach((slot, index) => {
                const key = CSS.escape(`${this.node.id}-${suffix}-${index}`);
                const pin = element.querySelector(`[data-slot-key="${key}"]`)?.closest(".lg-slot");
                if (!pin) return;
                if (slot.description) pin.setAttribute("data-muna-description", slot.description);
                else pin.removeAttribute("data-muna-description");
                pin.setAttribute("data-node-tooltip", slot.tooltip || slot.name);
            });
        }
    }
}
