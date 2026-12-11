/*
*   Muna
*   Copyright © 2026 NatML Inc. All Rights Reserved.
*/

import { api } from "../../scripts/api.js"

export async function request(path, options) {
    const response = await api.fetchApi(`/muna/${path}`, options);
    const data = await response.json();
    if (!response.ok)
        throw new Error(data.error || "Could not connect to Muna.");
    return data;
}

let dialog;

export async function showConnectionDialog() {
    if (dialog) {
        dialog.focus();
        return;
    }
    dialog = document.createElement("dialog");
    dialog.setAttribute("aria-label", "Connect Muna");
    dialog.style.cssText = "position:fixed;inset:0;margin:auto;width:min(460px,calc(100vw - 48px));max-height:calc(100vh - 48px);overflow:auto;box-sizing:border-box;padding:28px;border:1px solid var(--border-color,#444);border-radius:14px;background:var(--comfy-menu-bg,#202020);color:var(--input-text,#eee);font:14px system-ui;";
    dialog.innerHTML = `
        <form style="display:flex;flex-direction:column;gap:16px">
            <h2 style="margin:0;font-size:22px">Connect Muna</h2>
            <p style="margin:0;line-height:1.5;color:#aaa">Choose your deployments directly from the Muna node.</p>
            <label style="display:flex;flex-direction:column;gap:8px">
                Access key
                <input name="access_key" type="password" autocomplete="off" spellcheck="false"
                    placeholder="Paste your Muna access key" aria-label="Muna access key"
                    style="box-sizing:border-box;width:100%;border:1px solid #555;border-radius:7px;padding:11px;background:#141414;color:#eee;font:inherit">
            </label>
            <p role="status" style="min-height:20px;margin:0;line-height:1.5;color:#aaa">Checking connection…</p>
            <p style="margin:0;font-size:12px;line-height:1.5;color:#999">Saved locally on this ComfyUI server. Your access key is never included in workflows.</p>
            <div style="display:flex;gap:8px;justify-content:flex-end">
                <button type="button" name="remove">Remove key</button>
                <button type="button" name="close">Close</button>
                <button type="submit">Save connection</button>
            </div>
        </form>`;
    const element = dialog;
    const form = element.querySelector("form");
    const input = form.elements.access_key;
    const status = element.querySelector('[role="status"]');
    const remove = form.elements.remove;
    const save = element.querySelector('[type="submit"]');
    for (const button of element.querySelectorAll("button")) {
        button.style.cssText = "border:1px solid #555;border-radius:7px;padding:9px 12px;background:#303030;color:#eee;cursor:pointer;font:inherit;";
    }
    save.style.background = "#6961b6";
    function showStatus(connection) {
        status.style.color = "#aaa";
        status.textContent = connection.configured
            ? connection.username ? `Connected as @${connection.username}.` : "Connected using MUNA_ACCESS_KEY."
            : "No account connected yet.";
        remove.disabled = connection.source !== "saved";
    }
    function busy(value) {
        save.disabled = remove.disabled = input.disabled = value;
    }
    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!input.value.trim()) {
            status.textContent = "Paste an access key first.";
            input.focus();
            return;
        }
        busy(true);
        status.textContent = "Checking your access key…";
        try {
            const connection = await request("connection", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ access_key: input.value.trim() }),
            });
            input.value = "";
            busy(false);
            showStatus(connection);
            window.dispatchEvent(new CustomEvent("muna:connection-changed", { detail: connection }));
        } catch (error) {
            busy(false);
            status.textContent = error.message;
            status.style.color = "#f99";
        }
    });
    remove.addEventListener("click", async () => {
        busy(true);
        try {
            const connection = await request("connection", { method: "DELETE" });
            input.value = "";
            busy(false);
            showStatus(connection);
            window.dispatchEvent(new CustomEvent("muna:connection-changed", { detail: connection }));
        } catch (error) {
            busy(false);
            status.textContent = error.message;
            status.style.color = "#f99";
        }
    });
    form.elements.close.addEventListener("click", () => element.close());
    element.addEventListener("close", () => {
        input.value = "";
        element.remove();
        if (dialog === element) dialog = null;
    });
    document.body.append(element);
    element.showModal();
    try {
        showStatus(await request("connection"));
    } catch (error) {
        status.textContent = error.message;
    }
}

// A custom setting renders a button only. Never pass the secret to the settings
// store, whose values are persisted and may be included in settings telemetry.
export const connectionSetting = {
    id: "Muna.Account.Connection",
    name: "Muna account",
    category: ["Muna", "Account", "Connection"],
    defaultValue: null,
    telemetry: { trackChanges: false },
    type() {
        const button = document.createElement("button");
        button.textContent = "Connect account";
        button.style.cssText = "cursor:pointer;padding:8px 14px;border:1px solid #555;border-radius:6px;background:#303030;color:#eee;";
        button.addEventListener("click", showConnectionDialog);
        return button;
    },
};
