const express = require("express");
const pool = require("../db/pool");
const { requireAuth, requireRole } = require("../middleware/auth");
const { parsePositiveId } = require("../validation");

const router = express.Router();

router.post("/destinations", requireAuth, requireRole("student", "staff"), async (req, res) => {
  const classroomId = req.body && req.body.classroom_id;
  if (!Number.isSafeInteger(classroomId) || classroomId < 1) {
    return res.status(400).json({ error: "A valid classroom id is required." });
  }

  try {
    const [rooms] = await pool.query(
      `SELECT c.id, c.name, c.room_number, c.lat, c.lng, b.name AS building_name
       FROM classrooms c JOIN buildings b ON b.id = c.building_id
       WHERE c.id = ?`,
      [classroomId]
    );
    const room = rooms[0];
    if (!room) return res.status(404).json({ error: "Destination room not found." });

    const destinationName = room.name || `Room ${room.room_number}`;
    await pool.query(
      `INSERT INTO destination_logs
       (user_id, classroom_id, destination_name, building_name, lat, lng)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [req.user.id, room.id, destinationName, room.building_name, room.lat, room.lng]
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
      `SELECT id, classroom_id, destination_name, building_name, lat, lng, requested_at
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
