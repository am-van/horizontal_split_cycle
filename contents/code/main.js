const EDGE_TOLERANCE = 48;
const SIZE_TOLERANCE = 48;
const RATIO_TOLERANCE = 0.05;
const ANIMATION_DURATION_MS = 160;
const ANIMATION_FRAME_MS = 16;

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
const animations = Object.create(null);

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

function clampGeometry(g) {
    return {
        x: Math.round(g.x),
        y: Math.round(g.y),
        width: Math.max(1, Math.round(g.width)),
        height: Math.max(1, Math.round(g.height))
    };
}

function targetGeometry(area, state) {
    if (state.type === "maximize") {
        return clampGeometry(area);
    }

    const width = Math.max(1, Math.min(Math.round(area.width * state.fraction), Math.round(area.width)));
    const height = Math.max(1, Math.round(area.height));
    const left = area.x;
    const right = area.x + area.width - width;
    const x = Math.max(left, Math.min(expectedX(area, width, state.anchor), right));

    return {
        x: x,
        y: area.y,
        width: width,
        height: height
    };
}

function setFrameGeometry(w, geometry) {
    w.frameGeometry = clampGeometry(geometry);
}

function easeOutCubic(t) {
    const remaining = 1 - t;
    return 1 - remaining * remaining * remaining;
}

function mix(from, to, progress) {
    return from + (to - from) * progress;
}

function interpolateGeometry(from, to, progress) {
    return {
        x: mix(from.x, to.x, progress),
        y: mix(from.y, to.y, progress),
        width: mix(from.width, to.width, progress),
        height: mix(from.height, to.height, progress)
    };
}

function geometryDelta(from, to) {
    return Math.max(
        Math.abs(from.x - to.x),
        Math.abs(from.y - to.y),
        Math.abs(from.width - to.width),
        Math.abs(from.height - to.height)
    );
}

function stopAnimation(key) {
    const animation = animations[key];
    if (!animation) {
        return;
    }

    try {
        animation.cancelled = true;
        animation.timer.stop();
    } catch (e) {
    }
    delete animations[key];
}

function finishState(w, target, state) {
    if (state.type === "maximize") {
        setFrameGeometry(w, target);
        w.setMaximize(true, true);
        return;
    }

    w.setMaximize(false, false);
    clearTileState(w);
    setFrameGeometry(w, target);
}

function animationSupported() {
    return typeof QTimer !== "undefined" && ANIMATION_DURATION_MS > 0;
}

function animateFrameGeometry(w, key, from, target, state) {
    if (!animationSupported() || geometryDelta(from, target) <= 2) {
        finishState(w, target, state);
        return;
    }

    let timer;
    try {
        timer = new QTimer();
    } catch (e) {
        finishState(w, target, state);
        return;
    }

    const startedAt = Date.now();
    const animation = {
        timer: timer,
        tick: null,
        cancelled: false
    };

    animation.tick = function () {
        if (animation.cancelled || animations[key] !== animation) {
            return;
        }

        const elapsed = Date.now() - startedAt;
        const t = Math.min(1, elapsed / ANIMATION_DURATION_MS);
        const progress = easeOutCubic(t);

        try {
            if (t >= 1) {
                stopAnimation(key);
                finishState(w, target, state);
                return;
            }

            setFrameGeometry(w, interpolateGeometry(from, target, progress));
        } catch (e) {
            stopAnimation(key);
        }
    };

    animations[key] = animation;
    timer.singleShot = false;
    timer.timeout.connect(animation.tick);
    timer.start(ANIMATION_FRAME_MS);
    animation.tick();
}

function applyState(w, area, state, key) {
    if (w.fullScreen) {
        w.fullScreen = false;
    }

    stopAnimation(key);
    clearTileState(w);

    const from = clampGeometry(w.frameGeometry);
    const target = targetGeometry(area, state);

    if (state.type !== "maximize") {
        w.setMaximize(false, false);
        clearTileState(w);
        setFrameGeometry(w, from);
    }

    animateFrameGeometry(w, key, from, target, state);
}

function cycle(step) {
    const w = activeNormalWindow();
    if (!w) {
        return;
    }

    const area = maximizeArea(w);
    const key = windowKey(w);

    let idx = -1;
    if (animations[key] && typeof memory[key] === "number") {
        idx = memory[key];
    } else {
        idx = detectIndex(w, area);
        if (idx < 0 && typeof memory[key] === "number") {
            idx = memory[key];
        }
    }
    if (idx < 0) {
        idx = 0;
    }

    const next = (idx + step + STATE_SEQUENCE.length) % STATE_SEQUENCE.length;
    applyState(w, area, STATE_SEQUENCE[next], key);
    memory[key] = next;
}

registerShortcut("TileWindowLeftCycle", "Tile Window Left Cycle", "Meta+Left", function () {
    cycle(-1);
});

registerShortcut("TileWindowRightCycle", "Tile Window Right Cycle", "Meta+Right", function () {
    cycle(1);
});
