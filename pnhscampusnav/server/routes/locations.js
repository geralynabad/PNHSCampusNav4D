const express = require("express");
const pool = require("../db/pool");
const { requireAuth, requireRole } = require("../middleware/auth");
const {
  isValidName,
  isValidCoordinate,
  parsePositiveId,
} = require("../validation");

const router = express.Router();

function parsePlaceId(value) {
  if (typeof value === "number") return Number.isSafeInteger(value) && value > 0 ? value : null;
  return parsePositiveId(value);
}

router.get("/places", async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT l.id, l.name, l.location_type, l.building_id, l.classroom_id, l.lat, l.lng,
              b.name AS building_name, c.room_number,
              COALESCE(l.building_id, c.building_id) AS route_building_id
       FROM campus_locations l
       LEFT JOIN buildings b ON b.id = l.building_id
       LEFT JOIN classrooms c ON c.id = l.classroom_id
       ORDER BY l.name`
    );
    res.json({ locations: rows });
  } catch (err) {
    console.error("List campus locations error:", err);
    res.status(500).json({ error: "Server error loading campus locations" });
  }
});

async function validatePlace(body, existing = null) {
  const name = Object.hasOwn(body, "name")
    ? (typeof body.name === "string" ? body.name.trim() : "")
    : (existing ? existing.name : "");
  const locationType = Object.hasOwn(body, "location_type")
    ? body.location_type
    : (existing ? existing.location_type : "landmark");
  const buildingId = Object.hasOwn(body, "building_id")
    ? (body.building_id === null || body.building_id === "" ? null : parsePlaceId(body.building_id))
    : existing && existing.building_id;
  const classroomId = Object.hasOwn(body, "classroom_id")
    ? (body.classroom_id === null || body.classroom_id === "" ? null : parsePlaceId(body.classroom_id))
    : existing && existing.classroom_id;
  const lat = Object.hasOwn(body, "lat") ? body.lat : existing && existing.lat;
  const lng = Object.hasOwn(body, "lng") ? body.lng : existing && existing.lng;

  if (!isValidName(name)) return { error: "Location name must be 2-150 characters." };
  if (!["landmark", "entrance"].includes(locationType)) {
    return { error: "Choose a valid location type." };
  }
  if (Object.hasOwn(body, "building_id") && body.building_id !== null && body.building_id !== "" && !buildingId) {
    return { error: "Choose a valid building or leave it blank." };
  }
  if (Object.hasOwn(body, "classroom_id") && body.classroom_id !== null && body.classroom_id !== "" && !classroomId) {
    return { error: "Choose a valid classroom or leave it blank." };
  }
  if (locationType === "entrance" && !buildingId) {
    return { error: "Building entrances must be associated with a building." };
  }
  if (!isValidCoordinate(lat, -90, 90) || !isValidCoordinate(lng, -180, 180)) {
    return { error: "Enter valid latitude and longitude coordinates." };
  }

  if (buildingId) {
    const [buildings] = await pool.query("SELECT id FROM buildings WHERE id = ?", [buildingId]);
    if (!buildings.length) return { error: "Selected building was not found." };
  }
  if (classroomId) {
    const [classrooms] = await pool.query("SELECT id, building_id FROM classrooms WHERE id = ?", [classroomId]);
    if (!classrooms.length) return { error: "Selected classroom was not found." };
    if (buildingId && classrooms[0].building_id !== buildingId) {
      return { error: "The selected classroom does not belong to that building." };
    }
  }
  return { place: { name, locationType, buildingId, classroomId, lat, lng } };
}

router.post("/places", requireAuth, requireRole("admin"), async (req, res) => {
  try {
    const { place, error } = await validatePlace(req.body || {});
    if (error) return res.status(400).json({ error });
    const [result] = await pool.query(
      `INSERT INTO campus_locations (name, location_type, building_id, classroom_id, lat, lng)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [place.name, place.locationType, place.buildingId, place.classroomId, place.lat, place.lng]
    );
    res.status(201).json({ id: result.insertId });
  } catch (err) {
    console.error("Create campus location error:", err);
    res.status(500).json({ error: "Server error creating campus location" });
  }
});

router.put("/places/:id", requireAuth, requireRole("admin"), async (req, res) => {
  const locationId = parsePositiveId(req.params.id);
  if (!locationId) return res.status(400).json({ error: "A valid campus location id is required." });
  try {
    const [rows] = await pool.query("SELECT * FROM campus_locations WHERE id = ?", [locationId]);
    const existing = rows[0];
    if (!existing) return res.status(404).json({ error: "Campus location not found." });
    if (!Object.keys(req.body || {}).length) {
      return res.status(400).json({ error: "Provide at least one location field to update." });
    }
    const { place, error } = await validatePlace(req.body || {}, existing);
    if (error) return res.status(400).json({ error });
    await pool.query(
      `UPDATE campus_locations
       SET name = ?, location_type = ?, building_id = ?, classroom_id = ?, lat = ?, lng = ?
       WHERE id = ?`,
      [place.name, place.locationType, place.buildingId, place.classroomId, place.lat, place.lng, locationId]
    );
    res.json({ ok: true });
  } catch (err) {
    console.error("Update campus location error:", err);
    res.status(500).json({ error: "Server error updating campus location" });
  }
});

router.delete("/places/:id", requireAuth, requireRole("admin"), async (req, res) => {
  const locationId = parsePositiveId(req.params.id);
  if (!locationId) return res.status(400).json({ error: "A valid campus location id is required." });
  try {
    const [result] = await pool.query("DELETE FROM campus_locations WHERE id = ?", [locationId]);
    if (!result.affectedRows) return res.status(404).json({ error: "Campus location not found." });
    res.json({ ok: true });
  } catch (err) {
    console.error("Delete campus location error:", err);
    res.status(500).json({ error: "Server error deleting campus location" });
  }
});

router.post("/destinations", requireAuth, requireRole("student", "staff"), async (req, res) => {
  const classroomId = req.body && req.body.classroom_id;
  const campusLocationId = req.body && req.body.campus_location_id;
  const hasClassroom = classroomId !== undefined && classroomId !== null;
  const hasCampusLocation = campusLocationId !== undefined && campusLocationId !== null;
  if (hasClassroom === hasCampusLocation) {
    return res.status(400).json({ error: "Choose exactly one valid classroom or campus location." });
  }
  if (hasClassroom && (!Number.isSafeInteger(classroomId) || classroomId < 1)) {
    return res.status(400).json({ error: "A valid classroom id is required." });
  }
  if (hasCampusLocation && (!Number.isSafeInteger(campusLocationId) || campusLocationId < 1)) {
    return res.status(400).json({ error: "A valid campus location id is required." });
  }

  try {
    let destination;
    if (hasClassroom) {
      const [rooms] = await pool.query(
      `SELECT c.id, c.name, c.room_number, c.lat, c.lng, b.name AS building_name
       FROM classrooms c JOIN buildings b ON b.id = c.building_id
       WHERE c.id = ?`,
        [classroomId]
      );
      const room = rooms[0];
      if (!room) return res.status(404).json({ error: "Destination room not found." });
      destination = {
        classroomId: room.id,
        campusLocationId: null,
        name: room.name || `Room ${room.room_number}`,
        buildingName: room.building_name,
        lat: room.lat,
        lng: room.lng,
      };
    } else {
      const [locations] = await pool.query(
        `SELECT l.id, l.name, l.lat, l.lng, COALESCE(b.name, cBuilding.name) AS building_name
         FROM campus_locations l
         LEFT JOIN buildings b ON b.id = l.building_id
         LEFT JOIN classrooms c ON c.id = l.classroom_id
         LEFT JOIN buildings cBuilding ON cBuilding.id = c.building_id
         WHERE l.id = ?`,
        [campusLocationId]
      );
      const location = locations[0];
      if (!location) return res.status(404).json({ error: "Destination campus location not found." });
      destination = {
        classroomId: null,
        campusLocationId: location.id,
        name: location.name,
        buildingName: location.building_name || "Campus location",
        lat: location.lat,
        lng: location.lng,
      };
    }

    await pool.query(
      `INSERT INTO destination_logs
       (user_id, classroom_id, campus_location_id, destination_name, building_name, lat, lng)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        req.user.id,
        destination.classroomId,
        destination.campusLocationId,
        destination.name,
        destination.buildingName,
        destination.lat,
        destination.lng,
      ]
    );
    res.status(201).json({ ok: true });
  } catch (err) {
    console.error("Save destination history error:", err);
    res.status(500).json({ error: "Server error saving destination history" });
  }
});

router.get("/history/:userId", requireAuth, requireRole("admin"), async (req, res) => {
  const userId = parsePositiveId(req.params.userId);
  if (!userId) return res.status(400).json({ error: "A valid user id is required." });
  try {
    const [rows] = await pool.query(
      `SELECT l.id, l.lat, l.lng, l.accuracy, l.logged_at, u.full_name, u.role
       FROM location_logs l JOIN users u ON u.id = l.user_id
       WHERE l.user_id = ? ORDER BY l.logged_at DESC LIMIT 200`,
      [userId]
    );
    const [destinations] = await pool.query(
      `SELECT id, classroom_id, campus_location_id, destination_name, building_name, lat, lng, requested_at
       FROM destination_logs
       WHERE user_id = ?
       ORDER BY requested_at DESC, id DESC
       LIMIT 100`,
      [userId]
    );
    res.json({ history: rows, destinations });
  } catch (err) {
    console.error("Location history error:", err);
    res.status(500).json({ error: "Server error loading location history" });
  }
});

module.exports = router;
