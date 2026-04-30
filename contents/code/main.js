const EDGE_TOLERANCE = 48;
const SIZE_TOLERANCE = 48;
const RATIO_TOLERANCE = 0.05;

// Circular sequence used by Meta+Right (+1) and Meta+Left (-1).
const STATE_SEQUENCE = [
    { id: "max", type: "maximize" },
    { id: "r23", type: "tile", anchor: "right", fraction: 2.0 / 3.0 },
    { id: "r35", type: "tile", anchor: "right", fraction: 3.0 / 5.0 },
    { id: "r12", type: "tile", anchor: "right", fraction: 1.0 / 2.0 },
    { id: "r25", type: "tile", anchor: "right", fraction: 2.0 / 5.0 },
    { id: "r13", type: "tile", anchor: "right", fraction: 1.0 / 3.0 },
    { id: "c13", type: "tile", anchor: "center", fraction: 1.0 / 3.0 },
    { id: "l13", type: "tile", anchor: "left", fraction: 1.0 / 3.0 },
    { id: "l25", type: "tile", anchor: "left", fraction: 2.0 / 5.0 },
    { id: "l12", type: "tile", anchor: "left", fraction: 1.0 / 2.0 },
    { id: "l35", type: "tile", anchor: "left", fraction: 3.0 / 5.0 },
    { id: "l23", type: "tile", anchor: "left", fraction: 2.0 / 3.0 }
];

const memory = Object.create(null);

function activeNormalWindow() {
    const w = workspace.activeWindow;
    if (!w || w.specialWindow) {
        return null;
    }
    return w;
}

function windowKey(w) {
    if (typeof w.internalId !== "undefined") {
        return String(w.internalId);
    }
    if (typeof w.windowId !== "undefined") {
        return String(w.windowId);
    }
    return String(w.caption || "window");
}

function maximizeArea(w) {
    // Prefer output-scoped area so size/position is stable across steps.
    try {
        if (typeof w.output !== "undefined" && w.output && workspace.currentDesktop) {
            return workspace.clientArea(KWin.MaximizeArea, w.output, workspace.currentDesktop);
        }
    } catch (e) {
    }
    return workspace.clientArea(KWin.MaximizeArea, w);
}

function clearTileState(w) {
    // Detach from KWin tiling state before manual geometry changes.
    try {
        if (typeof w.tile !== "undefined" && w.tile !== null) {
            w.tile = null;
        }
    } catch (e) {
    }
    try {
        if (typeof w.quickTileMode !== "undefined") {
            w.quickTileMode = 0;
        }
    } catch (e) {
    }
}

function near(a, b, tolerance) {
    return Math.abs(a - b) <= tolerance;
}

function expectedX(area, width, anchor) {
    if (anchor === "left") {
        return area.x;
    }
    if (anchor === "right") {
        return area.x + area.width - width;
    }
    return area.x + Math.round((area.width - width) / 2);
}

function isMaximizedGeometry(g, area) {
    return near(g.x, area.x, EDGE_TOLERANCE)
        && near(g.y, area.y, EDGE_TOLERANCE)
        && near(g.width, area.width, SIZE_TOLERANCE)
        && near(g.height, area.height, SIZE_TOLERANCE);
}

function detectIndex(w, area) {
    const g = w.frameGeometry;

    if (isMaximizedGeometry(g, area)) {
        return 0;
    }

    if (!near(g.y, area.y, EDGE_TOLERANCE) || !near(g.height, area.height, SIZE_TOLERANCE)) {
        return -1;
    }

    const ratio = g.width / area.width;
    let idx = -1;
    let minDiff = Number.POSITIVE_INFINITY;

    for (let i = 1; i < STATE_SEQUENCE.length; i += 1) {
        const state = STATE_SEQUENCE[i];
        const x = expectedX(area, g.width, state.anchor);
        if (!near(g.x, x, EDGE_TOLERANCE)) {
            continue;
        }

        const diff = Math.abs(ratio - state.fraction);
        if (diff < minDiff) {
            minDiff = diff;
            idx = i;
        }
    }

    if (idx >= 0 && minDiff <= RATIO_TOLERANCE) {
        return idx;
    }

    return -1;
}

function applyState(w, area, state) {
    if (w.fullScreen) {
        w.fullScreen = false;
    }
    clearTileState(w);

    if (state.type === "maximize") {
        w.setMaximize(true, true);
        return;
    }

    w.setMaximize(false, false);
    clearTileState(w);

    const width = Math.max(1, Math.min(Math.round(area.width * state.fraction), Math.round(area.width)));
    const height = Math.max(1, Math.round(area.height));
    const left = area.x;
    const right = area.x + area.width - width;
    const x = Math.max(left, Math.min(expectedX(area, width, state.anchor), right));

    w.frameGeometry = {
        x: x,
        y: area.y,
        width: width,
        height: height
    };
}

function cycle(step) {
    const w = activeNormalWindow();
    if (!w) {
        return;
    }

    const area = maximizeArea(w);
    const key = windowKey(w);

    let idx = detectIndex(w, area);
    if (idx < 0 && typeof memory[key] === "number") {
        idx = memory[key];
    }
    if (idx < 0) {
        idx = 0;
    }

    const next = (idx + step + STATE_SEQUENCE.length) % STATE_SEQUENCE.length;
    applyState(w, area, STATE_SEQUENCE[next]);
    memory[key] = next;
}

registerShortcut("TileWindowLeftCycle", "Tile Window Left Cycle", "Meta+Left", function () {
    cycle(-1);
});

registerShortcut("TileWindowRightCycle", "Tile Window Right Cycle", "Meta+Right", function () {
    cycle(1);
});
