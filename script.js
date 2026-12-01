const SIZE = 4;
const BEST_KEY = "2048-best-score";

let grid = [];
let score = 0;
let bestScore = Number(localStorage.getItem(BEST_KEY) || 0);
let hasWon = false;
let keepPlaying = false;
let nextTileId = 1;
let history = [];

const gridBgEl = document.getElementById("grid-bg");
const tileLayerEl = document.getElementById("tile-layer");
const scoreEl = document.getElementById("score");
const bestScoreEl = document.getElementById("best-score");
const undoBtn = document.getElementById("undo-btn");
const newGameBtn = document.getElementById("new-game-btn");
const overlayEl = document.getElementById("overlay");
const overlayTitleEl = document.getElementById("overlay-title");
const overlaySubtitleEl = document.getElementById("overlay-subtitle");
const keepPlayingBtn = document.getElementById("keep-playing-btn");
const retryBtn = document.getElementById("retry-btn");

function initBoardBackground() {
    gridBgEl.innerHTML = "";
    for (let i = 0; i < SIZE * SIZE; i++) {
        const cell = document.createElement("div");
        cell.className = "grid-cell";
        gridBgEl.appendChild(cell);
    }
}

function createEmptyGrid() {
    return Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
}

function cloneGrid(source) {
    return source.map((row) => row.map((cell) => (cell ? { ...cell } : null)));
}

function spawnTile() {
    const empty = [];
    for (let r = 0; r < SIZE; r++) {
        for (let c = 0; c < SIZE; c++) {
            if (!grid[r][c]) empty.push({ r, c });
        }
    }
    if (empty.length === 0) return false;
    const { r, c } = empty[Math.floor(Math.random() * empty.length)];
    grid[r][c] = {
        id: nextTileId++,
        value: Math.random() < 0.9 ? 2 : 4,
        isNew: true,
        merged: false
    };
    return true;
}

function startNewGame() {
    grid = createEmptyGrid();
    score = 0;
    hasWon = false;
    keepPlaying = false;
    history = [];
    hideOverlay();
    spawnTile();
    spawnTile();
    render();
}

function slideLine(line) {
    const nonZero = line.filter(Boolean);
    const result = [];
    let gained = 0;

    for (let i = 0; i < nonZero.length; i++) {
        const current = nonZero[i];
        const next = nonZero[i + 1];
        if (next && current.value === next.value) {
            const mergedValue = current.value * 2;
            gained += mergedValue;
            if (mergedValue === 2048) hasWon = true;
            result.push({
                id: nextTileId++,
                value: mergedValue,
                isNew: false,
                merged: true
            });
            i++;
        } else {
            result.push({ ...current, isNew: false, merged: false });
        }
    }

    while (result.length < SIZE) result.push(null);
    return { result, gained };
}

function getLineCoords(index, direction) {
    const coords = [];
    for (let i = 0; i < SIZE; i++) {
        if (direction === "left") coords.push([index, i]);
        else if (direction === "right") coords.push([index, SIZE - 1 - i]);
        else if (direction === "up") coords.push([i, index]);
        else coords.push([SIZE - 1 - i, index]);
    }
    return coords;
}

function move(direction) {
    if (!overlayEl.classList.contains("hidden")) return;

    const prevGrid = cloneGrid(grid);
    const prevScore = score;
    const prevHasWon = hasWon;
    let moved = false;

    for (let idx = 0; idx < SIZE; idx++) {
        const coords = getLineCoords(idx, direction);
        const line = coords.map(([r, c]) => grid[r][c]);
        const { result, gained } = slideLine(line);

        coords.forEach(([r, c], pos) => {
            const before = line[pos];
            const after = result[pos];
            if ((before?.value || 0) !== (after?.value || 0)) moved = true;
            grid[r][c] = after;
        });

        score += gained;
    }

    if (!moved) return;

    history.push({ grid: prevGrid, score: prevScore, hasWon: prevHasWon });
    if (history.length > 20) history.shift();

    if (score > bestScore) {
        bestScore = score;
        localStorage.setItem(BEST_KEY, String(bestScore));
    }

    spawnTile();
    render();

    if (hasWon && !keepPlaying) {
        showOverlay("You Win!", "You reached the 2048 tile!", true);
    } else if (!hasAvailableMoves()) {
        showOverlay("Game Over!", `Final Score: ${score}`, false);
    }
}

function hasAvailableMoves() {
    for (let r = 0; r < SIZE; r++) {
        for (let c = 0; c < SIZE; c++) {
            const cell = grid[r][c];
            if (!cell) return true;
            if (r + 1 < SIZE && grid[r + 1][c]?.value === cell.value) return true;
            if (c + 1 < SIZE && grid[r][c + 1]?.value === cell.value) return true;
        }
    }
    return false;
}

function undo() {
    if (history.length === 0) return;
    const prev = history.pop();
    grid = prev.grid;
    score = prev.score;
    hasWon = prev.hasWon;
    hideOverlay();
    render();
}

function showOverlay(title, subtitle, isWin) {
    overlayTitleEl.textContent = title;
    overlaySubtitleEl.textContent = subtitle;
    overlayEl.classList.toggle("won", isWin);
    keepPlayingBtn.classList.toggle("hidden", !isWin);
    overlayEl.classList.remove("hidden");
}

function hideOverlay() {
    overlayEl.classList.add("hidden");
    overlayEl.classList.remove("won");
}

function render() {
    scoreEl.textContent = score;
    bestScoreEl.textContent = bestScore;
    undoBtn.disabled = history.length === 0;

    const existingNodes = new Map();
    tileLayerEl.querySelectorAll(".tile").forEach((el) => {
        existingNodes.set(Number(el.dataset.id), el);
    });

    const activeIds = new Set();

    for (let r = 0; r < SIZE; r++) {
        for (let c = 0; c < SIZE; c++) {
            const tile = grid[r][c];
            if (!tile) continue;

            activeIds.add(tile.id);
            let el = existingNodes.get(tile.id);

            if (!el) {
                el = document.createElement("div");
                el.dataset.id = String(tile.id);
                const inner = document.createElement("div");
                inner.className = "tile-inner";
                inner.textContent = tile.value;
                el.appendChild(inner);
                tileLayerEl.appendChild(el);
            }

            const valueClass = tile.value <= 2048 ? `tile-${tile.value}` : "tile-super";
            el.className = `tile ${valueClass}${tile.isNew ? " tile-new" : ""}${tile.merged ? " tile-merged" : ""}`;
            el.style.setProperty("--row", r);
            el.style.setProperty("--col", c);
        }
    }

    existingNodes.forEach((el, id) => {
        if (!activeIds.has(id)) el.remove();
    });
}

// Keyboard controls
window.addEventListener("keydown", (e) => {
    const keyMap = {
        ArrowLeft: "left", a: "left", A: "left",
        ArrowRight: "right", d: "right", D: "right",
        ArrowUp: "up", w: "up", W: "up",
        ArrowDown: "down", s: "down", S: "down"
    };
    const dir = keyMap[e.key];
    if (!dir) return;
    e.preventDefault();
    move(dir);
});

// Touch swipe controls
let touchStartX = 0;
let touchStartY = 0;
const boardEl = document.querySelector(".board-wrapper");

boardEl.addEventListener("touchstart", (e) => {
    const touch = e.touches[0];
    touchStartX = touch.clientX;
    touchStartY = touch.clientY;
}, { passive: true });

boardEl.addEventListener("touchend", (e) => {
    const touch = e.changedTouches[0];
    const dx = touch.clientX - touchStartX;
    const dy = touch.clientY - touchStartY;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
    if (Math.abs(dx) > Math.abs(dy)) {
        move(dx > 0 ? "right" : "left");
    } else {
        move(dy > 0 ? "down" : "up");
    }
}, { passive: true });

undoBtn.addEventListener("click", undo);
newGameBtn.addEventListener("click", startNewGame);
retryBtn.addEventListener("click", startNewGame);
keepPlayingBtn.addEventListener("click", () => {
    keepPlaying = true;
    hideOverlay();
});

initBoardBackground();
startNewGame();
