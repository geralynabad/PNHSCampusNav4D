const express = require("express");
const pool = require("../db/pool");
const { requireAuth, requireRole } = require("../middleware/auth");
const {
  isValidName,
  isValidOptionalText,
  isValidDescription,
  isValidCoordinate,
  isValidFootprint,
  parsePositiveId,
} = require("../validation");

const router = express.Router();

router.get("/", async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT c.id, c.room_number, c.name, c.floor, c.lat, c.lng,
              b.id AS building_id, b.name AS building_name
       FROM classrooms c JOIN buildings b ON b.id = c.building_id
       ORDER BY b.name, c.room_number`
    );
    res.json({ classrooms: rows });
  } catch (err) {
    console.error("List rooms error:", err);
    res.status(500).json({ error: "Server error loading rooms" });
  }
});

function parseFootprint(v) {
  if (typeof v === "string") { try { return JSON.parse(v); } catch (e) { return null; } }
  return v ?? null;
}

function serializeFootprint(footprint) {
  if (!Array.isArray(footprint) || footprint.length < 3) return null;
  return JSON.stringify(footprint);
}

router.get("/buildings", async (req, res) => {
  try {
    const [rows] = await pool.query("SELECT * FROM buildings ORDER BY name");
    res.json({ buildings: rows.map((b) => ({ ...b, footprint: parseFootprint(b.footprint) })) });
  } catch (err) {
    console.error("List buildings error:", err);
    res.status(500).json({ error: "Server error loading buildings" });
  }
});

router.post("/buildings", requireAuth, requireRole("admin"), async (req, res) => {
  try {
    const body = req.body || {};
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const description = body.description ?? null;
    const footprint = body.footprint ?? null;
    const height = body.height_m ?? 9;
    if (!isValidName(name)) return res.status(400).json({ error: "Building name must be 2-150 characters." });
    if (description !== null && !isValidDescription(description, 4000)) {
      return res.status(400).json({ error: "Building description must be 4000 characters or fewer." });
    }
    if (footprint !== null && !isValidFootprint(footprint)) {
      return res.status(400).json({ error: "Building footprint must contain 3-500 valid [latitude, longitude] points." });
    }
    if (!isValidCoordinate(height, 2, 60)) {
      return res.status(400).json({ error: "Building height must be between 2 and 60 meters." });
    }
    const [result] = await pool.query(
      "INSERT INTO buildings (name, description, footprint, height_m) VALUES (?, ?, ?, ?)",
      [name, description ? description.trim() : null, serializeFootprint(footprint), height]
    );
    res.status(201).json({ id: result.insertId });
  } catch (err) {
    console.error("Create building error:", err);
    res.status(500).json({ error: "Server error creating building" });
  }
});

// PUT /api/classrooms/buildings/:id -> admin only. Used to attach/redraw a
// building's 3D footprint (polygon) and extrusion height after the fact.
router.put("/buildings/:id", requireAuth, requireRole("admin"), async (req, res) => {
  const buildingId = parsePositiveId(req.params.id);
  if (!buildingId) return res.status(400).json({ error: "A valid building id is required." });
  try {
    const body = req.body || {};
    const [rows] = await pool.query("SELECT * FROM buildings WHERE id = ?", [buildingId]);
    const existing = rows[0];
    if (!existing) return res.status(404).json({ error: "Building not found" });

    const name = Object.hasOwn(body, "name") ? (typeof body.name === "string" ? body.name.trim() : null) : existing.name;
    const description = Object.hasOwn(body, "description") ? body.description : existing.description;
    const footprint = Object.hasOwn(body, "footprint") ? body.footprint : parseFootprint(existing.footprint);
    const height = Object.hasOwn(body, "height_m") ? body.height_m : existing.height_m;
    if (!isValidName(name)) return res.status(400).json({ error: "Building name must be 2-150 characters." });
    if (description !== null && !isValidDescription(description, 4000)) {
      return res.status(400).json({ error: "Building description must be 4000 characters or fewer." });
    }
    if (footprint !== null && !isValidFootprint(footprint)) {
      return res.status(400).json({ error: "Building footprint must contain 3-500 valid [latitude, longitude] points." });
    }
    if (!isValidCoordinate(height, 2, 60)) {
      return res.status(400).json({ error: "Building height must be between 2 and 60 meters." });
    }
    await pool.query(
      "UPDATE buildings SET name = ?, description = ?, footprint = ?, height_m = ? WHERE id = ?",
      [
        name,
        description === null ? null : description.trim(),
        serializeFootprint(footprint),
        height,
        buildingId,
      ]
    );
    res.json({ ok: true });
  } catch (err) {
    console.error("Update building error:", err);
    res.status(500).json({ error: "Server error updating building" });
  }
});

router.delete("/buildings/:id", requireAuth, requireRole("admin"), async (req, res) => {
  const buildingId = parsePositiveId(req.params.id);
  if (!buildingId) return res.status(400).json({ error: "A valid building id is required." });
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    await connection.query(
      "DELETE FROM campus_locations WHERE building_id = ? AND location_type = 'entrance'",
      [buildingId]
    );
    const [result] = await connection.query("DELETE FROM buildings WHERE id = ?", [buildingId]);
    if (!result.affectedRows) {
      await connection.rollback();
      return res.status(404).json({ error: "Building not found" });
    }
    await connection.commit();
    res.json({ ok: true });
  } catch (err) {
    if (connection) {
      try {
        await connection.rollback();
      } catch (rollbackError) {
        console.error("Rollback building delete error:", rollbackError);
      }
    }
    console.error("Delete building error:", err);
    res.status(500).json({ error: "Server error deleting building" });
  } finally {
    if (connection) connection.release();
  }
});

router.post("/", requireAuth, requireRole("admin"), async (req, res) => {
  try {
    const body = req.body || {};
    const buildingId = body.building_id;
    const roomNumber = typeof body.room_number === "string" ? body.room_number.trim() : "";
    const name = body.name ?? null;
    const floor = body.floor ?? null;
    if (!Number.isSafeInteger(buildingId) || buildingId < 1) {
      return res.status(400).json({ error: "Choose a valid building." });
    }
    if (roomNumber.length < 1 || roomNumber.length > 50 || !isValidOptionalText(roomNumber, 50)) {
      return res.status(400).json({ error: "Room number must be 1-50 characters." });
    }
    if (name !== null && !isValidOptionalText(name, 150)) {
      return res.status(400).json({ error: "Room name must be 150 characters or fewer." });
    }
    if (floor !== null && !isValidOptionalText(floor, 50)) {
      return res.status(400).json({ error: "Floor must be 50 characters or fewer." });
    }
    if (!isValidCoordinate(body.lat, -90, 90) || !isValidCoordinate(body.lng, -180, 180)) {
      return res.status(400).json({ error: "Enter valid latitude and longitude coordinates." });
    }
    const [result] = await pool.query(
      "INSERT INTO classrooms (building_id, room_number, name, floor, lat, lng) VALUES (?, ?, ?, ?, ?, ?)",
      [buildingId, roomNumber, name ? name.trim() || null : null, floor ? floor.trim() || null : null, body.lat, body.lng]
    );
    res.status(201).json({ id: result.insertId });
  } catch (err) {
    console.error("Create room error:", err);
    res.status(500).json({ error: "Server error creating room" });
  }
});

router.put("/:id", requireAuth, requireRole("admin"), async (req, res) => {
  const roomId = parsePositiveId(req.params.id);
  if (!roomId) return res.status(400).json({ error: "A valid room id is required." });
  try {
    const body = req.body || {};
    const [rows] = await pool.query("SELECT * FROM classrooms WHERE id = ?", [roomId]);
    const existing = rows[0];
    if (!existing) return res.status(404).json({ error: "Room not found" });
    const roomNumber = Object.hasOwn(body, "room_number")
      ? (typeof body.room_number === "string" ? body.room_number.trim() : "")
      : existing.room_number;
    const name = Object.hasOwn(body, "name") ? body.name : existing.name;
    const floor = Object.hasOwn(body, "floor") ? body.floor : existing.floor;
    const lat = Object.hasOwn(body, "lat") ? body.lat : existing.lat;
    const lng = Object.hasOwn(body, "lng") ? body.lng : existing.lng;
    if (roomNumber.length < 1 || roomNumber.length > 50 || !isValidOptionalText(roomNumber, 50)) {
      return res.status(400).json({ error: "Room number must be 1-50 characters." });
    }
    if (name !== null && !isValidOptionalText(name, 150)) {
      return res.status(400).json({ error: "Room name must be 150 characters or fewer." });
    }
    if (floor !== null && !isValidOptionalText(floor, 50)) {
      return res.status(400).json({ error: "Floor must be 50 characters or fewer." });
    }
    if (!isValidCoordinate(lat, -90, 90) || !isValidCoordinate(lng, -180, 180)) {
      return res.status(400).json({ error: "Enter valid latitude and longitude coordinates." });
    }
    if (Object.keys(body).length === 0) {
      return res.status(400).json({ error: "Provide at least one room field to update." });
    }
    await pool.query(
      "UPDATE classrooms SET room_number = ?, name = ?, floor = ?, lat = ?, lng = ? WHERE id = ?",
      [
        roomNumber,
        name === null ? null : name.trim() || null,
        floor === null ? null : floor.trim() || null,
        lat,
        lng,
        roomId,
      ]
    );
    res.json({ ok: true });
  } catch (err) {
    console.error("Update room error:", err);
    res.status(500).json({ error: "Server error updating room" });
  }
});

router.delete("/:id", requireAuth, requireRole("admin"), async (req, res) => {
  const roomId = parsePositiveId(req.params.id);
  if (!roomId) return res.status(400).json({ error: "A valid room id is required." });
  try {
    const [result] = await pool.query("DELETE FROM classrooms WHERE id = ?", [roomId]);
    if (!result.affectedRows) return res.status(404).json({ error: "Room not found" });
    res.json({ ok: true });
  } catch (err) {
    console.error("Delete room error:", err);
    res.status(500).json({ error: "Server error deleting room" });
  }
});

module.exports = router;
