import { neon } from "@neondatabase/serverless";
import { metric } from "@vercel/functions";
import { randomUUID } from "node:crypto";

const LEADERBOARD_LIMIT = 50;
let schemaReadyPromise = null;

function getDatabaseUrl() {
    const direct =
        process.env.DATABASE_URL ||
        process.env.POSTGRES_URL ||
        process.env.DATABASE_URL_UNPOOLED ||
        process.env.POSTGRES_URL_NON_POOLING ||
        process.env.POSTGRES_PRISMA_URL ||
        process.env.NEON_DATABASE_URL;
    if (direct) return direct;

    for (const [key, value] of Object.entries(process.env)) {
        if (
            value &&
            (key.endsWith("_DATABASE_URL") || key.endsWith("_POSTGRES_URL"))
        ) {
            return value;
        }
    }
    return "";
}

function getSql() {
    const url = getDatabaseUrl();
    if (!url) {
        const err = new Error("Database is not configured. Connect Neon Postgres in Vercel Stores.");
        err.statusCode = 503;
        throw err;
    }
    return neon(url);
}

async function ensureSchema(sql) {
    if (!schemaReadyPromise) {
        schemaReadyPromise = (async () => {
            await sql`
                CREATE TABLE IF NOT EXISTS leaderboard_players (
                    name_key TEXT PRIMARY KEY,
                    player_name TEXT NOT NULL,
                    player_token TEXT NOT NULL,
                    best_score INTEGER NOT NULL DEFAULT 0,
                    best_tile INTEGER NOT NULL DEFAULT 2,
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
            `;
            await sql`
                CREATE INDEX IF NOT EXISTS leaderboard_players_rank_idx
                ON leaderboard_players (best_score DESC, best_tile DESC, updated_at ASC)
            `;
        })().catch((err) => {
            schemaReadyPromise = null;
            throw err;
        });
    }
    return schemaReadyPromise;
}

function normalizePlayerName(raw) {
    const displayName = String(raw || "").trim().replace(/\s+/g, " ");
    if (displayName.length < 2 || displayName.length > 20) {
        return { error: "Player name must be between 2 and 20 characters." };
    }
    if (!/^[a-zA-Z0-9 _.-]+$/.test(displayName)) {
        return { error: "Use only letters, numbers, spaces, dots, hyphens, or underscores." };
    }
    return {
        displayName,
        nameKey: displayName.toLowerCase()
    };
}

function parseNonNegativeInt(value, fallback = 0) {
    const num = Number(value);
    if (!Number.isFinite(num) || num < 0) return fallback;
    return Math.min(Math.floor(num), 100000000);
}

async function fetchLeaderboardPayload(sql, nameKey = null, verifyToken = null) {
    const players = await sql`
        SELECT
            ROW_NUMBER() OVER (ORDER BY best_score DESC, best_tile DESC, updated_at ASC)::INTEGER AS rank,
            player_name AS "playerName",
            best_score AS "bestScore",
            best_tile AS "bestTile",
            updated_at AS "updatedAt"
        FROM leaderboard_players
        ORDER BY best_score DESC, best_tile DESC, updated_at ASC
        LIMIT ${LEADERBOARD_LIMIT}
    `;

    const countRows = await sql`
        SELECT COUNT(*)::INTEGER AS total FROM leaderboard_players
    `;
    const totalPlayers = countRows[0]?.total || 0;

    let me = null;
    let verified = false;

    if (nameKey) {
        const meRows = await sql`
            WITH ranked AS (
                SELECT
                    name_key,
                    player_name,
                    player_token,
                    best_score,
                    best_tile,
                    ROW_NUMBER() OVER (ORDER BY best_score DESC, best_tile DESC, updated_at ASC)::INTEGER AS rank
                FROM leaderboard_players
            )
            SELECT
                player_name AS "playerName",
                best_score AS "bestScore",
                best_tile AS "bestTile",
                rank,
                player_token AS "playerToken"
            FROM ranked
            WHERE name_key = ${nameKey}
            LIMIT 1
        `;

        if (meRows.length > 0) {
            const row = meRows[0];
            verified = Boolean(verifyToken && row.playerToken === verifyToken);
            me = {
                playerName: row.playerName,
                bestScore: row.bestScore,
                bestTile: row.bestTile,
                rank: row.rank
            };
        }
    }

    return { players, totalPlayers, me, verified };
}

function jsonResponse(body, status = 200) {
    return Response.json(body, {
        status,
        headers: {
            "Cache-Control": "no-store"
        }
    });
}

export async function GET(request) {
    const startedAt = performance.now();
    try {
        const sql = getSql();
        await ensureSchema(sql);

        const url = new URL(request.url);
        const rawName = url.searchParams.get("name");
        const verifyToken = url.searchParams.get("token");
        const nameKey = rawName ? rawName.trim().replace(/\s+/g, " ").toLowerCase() : null;

        const payload = await fetchLeaderboardPayload(sql, nameKey, verifyToken);
        metric("leaderboard.fetch", 1, { outcome: "success" });
        return jsonResponse(payload, 200);
    } catch (error) {
        console.error("GET /api/leaderboard failed:", error);
        metric("leaderboard.fetch", 1, { outcome: "error" });
        return jsonResponse(
            { error: error.message || "Failed to load leaderboard." },
            error.statusCode || 500
        );
    } finally {
        metric("leaderboard.db_duration_ms", Math.round(performance.now() - startedAt), { method: "GET" });
    }
}

export async function POST(request) {
    const startedAt = performance.now();
    try {
        const body = await request.json().catch(() => ({}));
        const parsed = normalizePlayerName(body.playerName);
        if (parsed.error) {
            return jsonResponse({ error: parsed.error }, 400);
        }

        const sql = getSql();
        await ensureSchema(sql);

        const playerToken = randomUUID();
        const inserted = await sql`
            INSERT INTO leaderboard_players (name_key, player_name, player_token, best_score, best_tile)
            VALUES (${parsed.nameKey}, ${parsed.displayName}, ${playerToken}, 0, 2)
            ON CONFLICT (name_key) DO NOTHING
            RETURNING player_name AS "playerName", best_score AS "bestScore", best_tile AS "bestTile"
        `;

        if (inserted.length === 0) {
            metric("leaderboard.register", 1, { outcome: "duplicate" });
            return jsonResponse(
                { error: "This player name is already taken. Choose another unique name." },
                409
            );
        }

        const payload = await fetchLeaderboardPayload(sql, parsed.nameKey, playerToken);
        metric("leaderboard.register", 1, { outcome: "success" });
        return jsonResponse(
            {
                playerName: inserted[0].playerName,
                playerToken,
                bestScore: inserted[0].bestScore,
                bestTile: inserted[0].bestTile,
                ...payload
            },
            201
        );
    } catch (error) {
        console.error("POST /api/leaderboard failed:", error);
        metric("leaderboard.register", 1, { outcome: "error" });
        return jsonResponse(
            { error: error.message || "Could not register player name." },
            error.statusCode || 500
        );
    } finally {
        metric("leaderboard.db_duration_ms", Math.round(performance.now() - startedAt), { method: "POST" });
    }
}

export async function PUT(request) {
    const startedAt = performance.now();
    try {
        const body = await request.json().catch(() => ({}));
        const parsed = normalizePlayerName(body.playerName);
        if (parsed.error) {
            return jsonResponse({ error: parsed.error }, 400);
        }

        const playerToken = String(body.playerToken || "").trim();
        if (!playerToken) {
            return jsonResponse({ error: "Missing player session token." }, 401);
        }

        const score = parseNonNegativeInt(body.score, 0);
        const maxTile = Math.max(2, parseNonNegativeInt(body.maxTile, 2));

        const sql = getSql();
        await ensureSchema(sql);

        const updated = await sql`
            UPDATE leaderboard_players
            SET
                best_score = GREATEST(best_score, ${score}),
                best_tile = GREATEST(best_tile, ${maxTile}),
                updated_at = CASE
                    WHEN ${score} > best_score OR ${maxTile} > best_tile THEN NOW()
                    ELSE updated_at
                END
            WHERE name_key = ${parsed.nameKey} AND player_token = ${playerToken}
            RETURNING player_name AS "playerName", best_score AS "bestScore", best_tile AS "bestTile"
        `;

        if (updated.length === 0) {
            const existing = await sql`
                SELECT 1 FROM leaderboard_players WHERE name_key = ${parsed.nameKey} LIMIT 1
            `;
            if (existing.length === 0) {
                return jsonResponse({ error: "Player registration not found." }, 404);
            }
            return jsonResponse({ error: "This player name is locked to another session." }, 403);
        }

        const payload = await fetchLeaderboardPayload(sql, parsed.nameKey, playerToken);
        metric("leaderboard.score_update", 1, { outcome: "success" });
        return jsonResponse(
            {
                playerName: updated[0].playerName,
                bestScore: updated[0].bestScore,
                bestTile: updated[0].bestTile,
                ...payload
            },
            200
        );
    } catch (error) {
        console.error("PUT /api/leaderboard failed:", error);
        metric("leaderboard.score_update", 1, { outcome: "error" });
        return jsonResponse(
            { error: error.message || "Failed to update score." },
            error.statusCode || 500
        );
    } finally {
        metric("leaderboard.db_duration_ms", Math.round(performance.now() - startedAt), { method: "PUT" });
    }
}
