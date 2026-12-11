/*
*   Muna
*   Copyright © 2026 NatML Inc. All Rights Reserved.
*/

import { app } from "../../scripts/app.js"
import { connectionSetting, request, showConnectionDialog } from "./connection.js"
import { ModelNode } from "./node.js"

app.registerExtension({
    name: "Muna.SignaturePreview",
    settings: [connectionSetting],

    nodeCreated(node) {
        if (node.comfyClass !== "Muna")
            return;
        new ModelNode(
            node,
            (tag, signal) => request(`signature?model=${encodeURIComponent(tag)}`, { signal }),
            async (signal) => (await request("deployments", { signal })).deployments,
            showConnectionDialog,
            (signal) => request("connection", { signal })
        );
    },
});
