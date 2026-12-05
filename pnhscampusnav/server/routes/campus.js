const express = require("express");
const pool = require("../db/pool");
const { requireAuth, requireRole } = require("../middleware/auth");
const { isValidCoordinate } = require("../validation");

const router = express.Router();

// GET /api/campus/boundary -> everyone (the map needs it to hide the surroundings)
router.get("/boundary", async (req, res) => {
  try {
    const [rows] = await pool.query("SELECT geojson FROM school_boundary WHERE id = 1");
    const boundary = rows[0]
      ? (typeof rows[0].geojson === "string" ? JSON.parse(rows[0].geojson) : rows[0].geojson)
      : null;
    res.json({ boundary });
  } catch (err) {
    console.error("Get boundary error:", err);
    res.status(500).json({ error: "Server error loading campus boundary" });
  }
});

function validateBoundary(input) {
  const geometry = input && input.type === "Feature" ? input.geometry : input;
  if (!geometry || geometry.type !== "Polygon" || !Array.isArray(geometry.coordinates) || geometry.coordinates.length !== 1) {
    return null;
  }

  const ring = geometry.coordinates[0];
  if (!Array.isArray(ring) || ring.length < 4 || ring.length > 500) return null;
  const validPoint = (point) =>
    Array.isArray(point) && point.length === 2 &&
    isValidCoordinate(point[0], -180, 180) &&
    isValidCoordinate(point[1], -90, 90);
  if (!ring.every(validPoint)) return null;

  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) return null;
  const corners = new Set(ring.slice(0, -1).map(([lng, lat]) => `${lng},${lat}`));
  if (corners.size < 3) return null;

  return {
    type: "Feature",
    properties: {},
    geometry: { type: "Polygon", coordinates: [ring] },
  };
}

async function saveBoundary(req, res, createOnly) {
  const geojson = validateBoundary(req.body && req.body.geojson);
  if (!geojson) {
    return res.status(400).json({
      error: "geojson must be a Polygon with one closed ring containing at least 3 valid [longitude, latitude] corners.",
    });
  }

  try {
    if (createOnly) {
      try {
        await pool.query("INSERT INTO school_boundary (id, geojson) VALUES (1, ?)", [JSON.stringify(geojson)]);
      } catch (err) {
        if (err.code === "ER_DUP_ENTRY") return res.status(409).json({ error: "A school boundary already exists. Update it instead." });
        throw err;
      }
      return res.status(201).json({ ok: true });
    }

    await pool.query(
      "INSERT INTO school_boundary (id, geojson) VALUES (1, ?) ON DUPLICATE KEY UPDATE geojson = VALUES(geojson)",
      [JSON.stringify(geojson)]
    );
    res.json({ ok: true });
  } catch (err) {
    console.error("Save boundary error:", err);
    res.status(500).json({ error: "Server error saving campus boundary" });
  }
}

// POST /api/campus/boundary -> admin only; create the single school polygon.
router.post("/boundary", requireAuth, requireRole("admin"), (req, res) => saveBoundary(req, res, true));

// PUT /api/campus/boundary -> admin only; replace or edit the polygon.
router.put("/boundary", requireAuth, requireRole("admin"), (req, res) => saveBoundary(req, res, false));

// DELETE /api/campus/boundary -> admin only.
router.delete("/boundary", requireAuth, requireRole("admin"), async (req, res) => {
  try {
    await pool.query("DELETE FROM school_boundary WHERE id = 1");
    res.json({ ok: true });
  } catch (err) {
    console.error("Delete boundary error:", err);
    res.status(500).json({ error: "Server error deleting campus boundary" });
  }
});

// ---------- Walkways (used to draw the route guide) ----------
const WALKWAYS_KEY = "campus_walkways";
const MAIN_GATE_KEY = "campus_main_gate";

router.get("/main-gate", async (req, res) => {
  try {
    const [rows] = await pool.query("SELECT value FROM settings WHERE key_name = ?", [MAIN_GATE_KEY]);
    const mainGate = rows[0] && rows[0].value
      ? (typeof rows[0].value === "string" ? JSON.parse(rows[0].value) : rows[0].value)
      : null;
    res.json({ mainGate });
  } catch (err) {
    console.error("Get Main Gate error:", err);
    res.status(500).json({ error: "Server error loading Main Gate location" });
  }
});

router.put("/main-gate", requireAuth, requireRole("admin"), async (req, res) => {
  const body = req.body || {};
  if (!isValidCoordinate(body.lat, -90, 90) || !isValidCoordinate(body.lng, -180, 180)) {
    return res.status(400).json({ error: "Enter valid Main Gate latitude and longitude coordinates." });
  }
  try {
    await pool.query(
      "INSERT INTO settings (key_name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)",
      [MAIN_GATE_KEY, JSON.stringify({ lat: body.lat, lng: body.lng })]
    );
    res.json({ ok: true });
  } catch (err) {
    console.error("Save Main Gate error:", err);
    res.status(500).json({ error: "Server error saving Main Gate location" });
  }
});

router.delete("/main-gate", requireAuth, requireRole("admin"), async (req, res) => {
  try {
    await pool.query("DELETE FROM settings WHERE key_name = ?", [MAIN_GATE_KEY]);
    res.json({ ok: true });
  } catch (err) {
    console.error("Delete Main Gate error:", err);
    res.status(500).json({ error: "Server error removing Main Gate location" });
  }
});

// GET /api/campus/walkways -> everyone (the student map routes along these)
router.get("/walkways", async (req, res) => {
  try {
    const [rows] = await pool.query("SELECT value FROM settings WHERE key_name = ?", [WALKWAYS_KEY]);
    let walkways = [];
    if (rows[0] && rows[0].value) {
      walkways = typeof rows[0].value === "string" ? JSON.parse(rows[0].value) : rows[0].value;
    }
    res.json({ walkways });
  } catch (err) {
    console.error("Get walkways error:", err);
    res.status(500).json({ error: "Server error loading walkways" });
  }
});

// PUT /api/campus/walkways -> admin only. Body: { walkways: [ [[lat,lng], ...], ... ] }
router.put("/walkways", requireAuth, requireRole("admin"), async (req, res) => {
  try {
    const { walkways } = req.body || {};
    const validPoint = (p) =>
      Array.isArray(p) && p.length === 2 &&
      isValidCoordinate(p[0], -90, 90) &&
      isValidCoordinate(p[1], -180, 180);
    const valid =
      Array.isArray(walkways) &&
      walkways.length <= 200 &&
      walkways.every((w) => Array.isArray(w) && w.length >= 2 && w.length <= 500 && w.every(validPoint));
    if (!valid) return res.status(400).json({ error: "walkways must be a list of paths, each with at least 2 [lat, lng] points" });
    await pool.query(
      "INSERT INTO settings (key_name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)",
      [WALKWAYS_KEY, JSON.stringify(walkways)]
    );
    res.json({ ok: true });
  } catch (err) {
    console.error("Save walkways error:", err);
    res.status(500).json({ error: "Server error saving walkways" });
  }
});

module.exports = router;
