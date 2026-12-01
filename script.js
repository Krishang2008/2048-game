const SIZE = 4;
const BEST_KEY = "2048-best-score";
const PLAYER_KEY = "2048-player-profile";
const API_URL = "/api/leaderboard";

let grid = [];
let score = 0;
let bestScore = Number(localStorage.getItem(BEST_KEY) || 0);
let hasWon = false;
let keepPlaying = false;
let nextTileId = 1;
let history = [];

// Player & leaderboard state
let playerProfile = loadStoredPlayer();
let playerVerified = false;
let lastSyncedScore = -1;
let lastSyncedTile = 0;
let syncTimer = null;
let isSyncing = false;
let pendingSync = false;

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

const activePlayerNameEl = document.getElementById("active-player-name");
const playerRankPillEl = document.getElementById("player-rank-pill");
const switchPlayerBtn = document.getElementById("switch-player-btn");
const leaderboardBodyEl = document.getElementById("leaderboard-body");
const leaderboardMetaEl = document.getElementById("leaderboard-meta");
const leaderboardErrorEl = document.getElementById("leaderboard-error");
const syncStatusEl = document.getElementById("sync-status");
const refreshLeaderboardBtn = document.getElementById("refresh-leaderboard-btn");

const nameGateModalEl = document.getElementById("name-gate-modal");
const nameGateFormEl = document.getElementById("name-gate-form");
const authTabRegisterEl = document.getElementById("auth-tab-register");
const authTabLoginEl = document.getElementById("auth-tab-login");
const playerNameInputEl = document.getElementById("player-name-input");
const playerPasswordInputEl = document.getElementById("player-password-input");
const nameGateErrorEl = document.getElementById("name-gate-error");
const nameSubmitBtnEl = document.getElementById("name-submit-btn");
const peekLeaderboardBtnEl = document.getElementById("peek-leaderboard-btn");
let authMode = "register";

function loadStoredPlayer() {
    try {
        const raw = localStorage.getItem(PLAYER_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (parsed?.playerName && parsed?.playerToken) return parsed;
    } catch {
        // Ignore corrupted localStorage entry.
    }
    return null;
}

function saveStoredPlayer(profile) {
    playerProfile = profile;
    if (profile) {
        localStorage.setItem(PLAYER_KEY, JSON.stringify(profile));
    } else {
        localStorage.removeItem(PLAYER_KEY);
    }
}

function isPlayerReady() {
    return Boolean(playerProfile?.playerName && playerProfile?.playerToken && playerVerified);
}

function updatePlayerBar(me = null) {
    if (isPlayerReady()) {
        activePlayerNameEl.textContent = playerProfile.playerName;
        switchPlayerBtn.textContent = "Switch Player";
        if (me?.rank) {
            playerRankPillEl.textContent = `Rank #${me.rank}`;
            playerRankPillEl.classList.remove("hidden");
        } else {
            playerRankPillEl.classList.add("hidden");
        }
    } else {
        activePlayerNameEl.textContent = "Not set";
        playerRankPillEl.classList.add("hidden");
        switchPlayerBtn.textContent = "Sign In";
    }
}

function setAuthMode(mode) {
    authMode = mode === "login" ? "login" : "register";
    const isLogin = authMode === "login";
    authTabRegisterEl.classList.toggle("active", !isLogin);
    authTabLoginEl.classList.toggle("active", isLogin);
    authTabRegisterEl.setAttribute("aria-selected", String(!isLogin));
    authTabLoginEl.setAttribute("aria-selected", String(isLogin));
    playerPasswordInputEl.autocomplete = isLogin ? "current-password" : "new-password";
    playerPasswordInputEl.placeholder = isLogin ? "Enter your password" : "At least 4 characters";
    nameSubmitBtnEl.textContent = isLogin ? "Sign In & Play" : "Create ID & Start Playing";
    nameGateErrorEl.textContent = "";
    nameGateErrorEl.classList.add("hidden");
}

function openNameGate(message = "") {
    nameGateModalEl.classList.remove("hidden");
    if (message) {
        nameGateErrorEl.textContent = message;
        nameGateErrorEl.classList.remove("hidden");
    } else {
        nameGateErrorEl.textContent = "";
        nameGateErrorEl.classList.add("hidden");
    }
    setTimeout(() => playerNameInputEl.focus(), 50);
}

function closeNameGate() {
    nameGateModalEl.classList.add("hidden");
    nameGateErrorEl.textContent = "";
    nameGateErrorEl.classList.add("hidden");
}

function showLeaderboardError(msg = "") {
    if (msg) {
        leaderboardErrorEl.textContent = msg;
        leaderboardErrorEl.classList.remove("hidden");
    } else {
        leaderboardErrorEl.textContent = "";
        leaderboardErrorEl.classList.add("hidden");
    }
}

function renderLeaderboard(data) {
    showLeaderboardError("");
    const players = data.players || [];
    const totalPlayers = data.totalPlayers ?? players.length;
    leaderboardMetaEl.textContent =
        totalPlayers === 1 ? "1 registered player" : `${totalPlayers} registered players`;

    if (data.me && isPlayerReady() && data.me.bestScore > bestScore) {
        bestScore = data.me.bestScore;
        localStorage.setItem(BEST_KEY, String(bestScore));
        bestScoreEl.textContent = bestScore;
    }
    updatePlayerBar(data.me || null);

    leaderboardBodyEl.innerHTML = "";
    if (players.length === 0) {
        const row = document.createElement("tr");
        const cell = document.createElement("td");
        cell.colSpan = 4;
        cell.className = "empty-row";
        cell.textContent = "No players yet. Be the first to claim a name!";
        row.appendChild(cell);
        leaderboardBodyEl.appendChild(row);
        return;
    }

    const activeLower = playerProfile?.playerName?.toLowerCase() || "";
    players.forEach((entry) => {
        const row = document.createElement("tr");
        if (activeLower && entry.playerName.toLowerCase() === activeLower) {
            row.className = "is-me";
        }

        const rankCell = document.createElement("td");
        rankCell.textContent = entry.rank;

        const nameCell = document.createElement("td");
        nameCell.textContent = entry.playerName;

        const tileCell = document.createElement("td");
        tileCell.textContent = entry.bestTile;

        const scoreCell = document.createElement("td");
        scoreCell.textContent = entry.bestScore.toLocaleString();

        row.append(rankCell, nameCell, tileCell, scoreCell);
        leaderboardBodyEl.appendChild(row);
    });
}

async function fetchLeaderboard({ verifyPlayer = false } = {}) {
    try {
        const params = new URLSearchParams();
        if (playerProfile?.playerName) {
            params.set("name", playerProfile.playerName);
            if (verifyPlayer && playerProfile.playerToken) {
                params.set("token", playerProfile.playerToken);
            }
        }
        const query = params.toString();
        const res = await fetch(query ? `${API_URL}?${query}` : API_URL, { cache: "no-store" });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Unable to fetch leaderboard.");

        if (verifyPlayer && playerProfile) {
            playerVerified = Boolean(data.verified);
            if (!playerVerified) {
                saveStoredPlayer(null);
                setAuthMode("login");
                openNameGate("Session expired or signed in elsewhere. Sign back in with your name and password.");
            } else {
                lastSyncedScore = data.me?.bestScore ?? 0;
                lastSyncedTile = data.me?.bestTile ?? 2;
                closeNameGate();
            }
        }

        renderLeaderboard(data);
    } catch (err) {
        console.error("Leaderboard load error:", err);
        leaderboardMetaEl.textContent = "Leaderboard unavailable";
        showLeaderboardError(err.message || "Could not load leaderboard.");
        if (verifyPlayer && !isPlayerReady()) {
            openNameGate();
        }
    }
}

async function submitPlayerAuth(rawName, rawPassword) {
    const cleanName = rawName.trim().replace(/\s+/g, " ");
    if (cleanName.length < 2 || cleanName.length > 20) {
        throw new Error("Player name must be between 2 and 20 characters.");
    }
    if (!rawPassword || rawPassword.length < 4) {
        throw new Error("Password must be at least 4 characters.");
    }

    nameSubmitBtnEl.disabled = true;
    nameSubmitBtnEl.textContent = authMode === "login" ? "Signing in..." : "Creating ID...";

    try {
        const res = await fetch(API_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                mode: authMode,
                playerName: cleanName,
                password: rawPassword
            })
        });
        const data = await res.json();
        if (!res.ok) {
            throw new Error(data.error || "Could not sign in.");
        }

        saveStoredPlayer({
            playerName: data.playerName,
            playerToken: data.playerToken
        });
        playerVerified = true;
        lastSyncedScore = data.bestScore ?? 0;
        lastSyncedTile = data.bestTile ?? 2;
        bestScore = data.bestScore ?? 0;
        localStorage.setItem(BEST_KEY, String(bestScore));
        playerPasswordInputEl.value = "";

        closeNameGate();
        startNewGame();
        renderLeaderboard(data);
        syncStatusEl.textContent = "Ready";
    } finally {
        nameSubmitBtnEl.disabled = false;
        nameSubmitBtnEl.textContent = authMode === "login" ? "Sign In & Play" : "Create ID & Start Playing";
    }
}

function getMaxTile() {
    let max = 2;
    for (let r = 0; r < SIZE; r++) {
        for (let c = 0; c < SIZE; c++) {
            const val = grid[r][c]?.value || 0;
            if (val > max) max = val;
        }
    }
    return max;
}

function scheduleScoreSync(immediate = false) {
    if (!isPlayerReady()) return;
    const maxTile = getMaxTile();
    if (score <= lastSyncedScore && maxTile <= lastSyncedTile) return;

    clearTimeout(syncTimer);
    if (immediate) {
        flushScoreSync();
    } else {
        syncStatusEl.textContent = "Saving...";
        syncTimer = setTimeout(() => flushScoreSync(), 650);
    }
}

async function flushScoreSync({ keepalive = false } = {}) {
    if (!isPlayerReady()) return;
    const maxTile = getMaxTile();
    if (score <= lastSyncedScore && maxTile <= lastSyncedTile) return;

    if (isSyncing) {
        pendingSync = true;
        return;
    }

    isSyncing = true;
    const sentScore = score;
    const sentTile = maxTile;

    try {
        const res = await fetch(API_URL, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            keepalive,
            body: JSON.stringify({
                playerName: playerProfile.playerName,
                playerToken: playerProfile.playerToken,
                score: sentScore,
                maxTile: sentTile
            })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Sync failed.");

        lastSyncedScore = Math.max(lastSyncedScore, data.bestScore ?? sentScore);
        lastSyncedTile = Math.max(lastSyncedTile, data.bestTile ?? sentTile);
        syncStatusEl.textContent = "Synced";
        renderLeaderboard(data);
    } catch (err) {
        console.error("Score sync error:", err);
        syncStatusEl.textContent = "Sync failed";
    } finally {
        isSyncing = false;
        if (pendingSync) {
            pendingSync = false;
            flushScoreSync();
        }
    }
}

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
    if (!isPlayerReady()) {
        openNameGate("Enter a unique player name first to start playing.");
        return;
    }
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

    const wonNow = hasWon && !keepPlaying;
    const gameOverNow = !wonNow && !hasAvailableMoves();
    scheduleScoreSync(wonNow || gameOverNow);

    if (wonNow) {
        showOverlay("You Win!", "You reached the 2048 tile!", true);
    } else if (gameOverNow) {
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
    if (!isPlayerReady() || history.length === 0) return;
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
    undoBtn.disabled = !isPlayerReady() || history.length === 0;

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

// Name gate handlers
authTabRegisterEl.addEventListener("click", () => setAuthMode("register"));
authTabLoginEl.addEventListener("click", () => setAuthMode("login"));

nameGateFormEl.addEventListener("submit", async (e) => {
    e.preventDefault();
    nameGateErrorEl.classList.add("hidden");
    try {
        await submitPlayerAuth(playerNameInputEl.value, playerPasswordInputEl.value);
    } catch (err) {
        nameGateErrorEl.textContent = err.message;
        nameGateErrorEl.classList.remove("hidden");
        playerNameInputEl.focus();
    }
});

peekLeaderboardBtnEl.addEventListener("click", () => {
    closeNameGate();
    document.querySelector(".leaderboard-panel").scrollIntoView({ behavior: "smooth" });
});

switchPlayerBtn.addEventListener("click", () => {
    if (!isPlayerReady()) {
        openNameGate();
        return;
    }
    saveStoredPlayer(null);
    playerVerified = false;
    lastSyncedScore = -1;
    lastSyncedTile = 0;
    bestScore = 0;
    localStorage.setItem(BEST_KEY, "0");
    playerPasswordInputEl.value = "";
    setAuthMode("login");
    updatePlayerBar();
    startNewGame();
    openNameGate();
});

refreshLeaderboardBtn.addEventListener("click", () => fetchLeaderboard());

// Keyboard controls
window.addEventListener("keydown", (e) => {
    if (!nameGateModalEl.classList.contains("hidden")) return;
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
newGameBtn.addEventListener("click", () => {
    if (!isPlayerReady()) {
        openNameGate("Enter a unique player name first to start playing.");
        return;
    }
    startNewGame();
});
retryBtn.addEventListener("click", startNewGame);
keepPlayingBtn.addEventListener("click", () => {
    keepPlaying = true;
    hideOverlay();
});

window.addEventListener("pagehide", () => {
    flushScoreSync({ keepalive: true });
});

setInterval(() => {
    if (!document.hidden) fetchLeaderboard();
}, 15000);

// Initialize
initBoardBackground();
startNewGame();
updatePlayerBar();

if (playerProfile) {
    closeNameGate();
    fetchLeaderboard({ verifyPlayer: true });
} else {
    openNameGate();
    fetchLeaderboard();
}
