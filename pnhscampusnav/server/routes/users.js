const express = require("express");
const bcrypt = require("bcryptjs");
const pool = require("../db/pool");
const { requireAuth, requireRole } = require("../middleware/auth");
const {
  isValidName,
  isValidUsername,
  isValidLrn,
  isValidStaffId,
  isValidPassword,
  parsePositiveId,
} = require("../validation");

const router = express.Router();
const ROLES = ["admin", "staff", "student"];

router.use(requireAuth, requireRole("admin"));

router.get("/", async (req, res) => {
  try {
    const [rows] = await pool.query(
      "SELECT id, full_name, username, role, id_number, approval_status, created_at FROM users ORDER BY approval_status, role, full_name"
    );
    res.json({ users: rows });
  } catch (err) {
    console.error("List users error:", err);
    res.status(500).json({ error: "Server error loading users" });
  }
});

router.post("/", async (req, res) => {
  try {
    const { full_name, username, password, role, id_number } = req.body || {};
    const cleanName = typeof full_name === "string" ? full_name.trim() : "";
    const cleanUsername = typeof username === "string" ? username.trim() : "";
    if (!isValidName(cleanName)) {
      return res.status(400).json({ error: "Enter a name between 2 and 150 characters." });
    }
    if (!isValidUsername(cleanUsername)) {
      return res.status(400).json({ error: "Username must be 3-50 characters using letters, numbers, dots, underscores or hyphens." });
    }
    if (!isValidPassword(password)) {
      return res.status(400).json({ error: "Password must be at least 8 characters and no more than 72 UTF-8 bytes." });
    }
    if (!ROLES.includes(role)) return res.status(400).json({ error: "Invalid role" });
    const idNumber = role === "admin" || typeof id_number !== "string"
      ? ""
      : id_number.trim().toUpperCase();
    if (role === "student" && !isValidLrn(idNumber)) {
      return res.status(400).json({ error: "LRN must be exactly 12 digits." });
    }
    if (role === "staff" && !isValidStaffId(idNumber)) {
      return res.status(400).json({ error: "Staff ID must be 4-20 letters, numbers, or dashes." });
    }
    const [existing] = await pool.query("SELECT id FROM users WHERE username = ?", [cleanUsername]);
    if (existing[0]) return res.status(409).json({ error: "Username already taken" });
    if (idNumber) {
      const [existingId] = await pool.query("SELECT id FROM users WHERE id_number = ?", [idNumber]);
      if (existingId[0]) {
        return res.status(409).json({ error: `This ${role === "student" ? "LRN" : "Staff ID"} is already linked to an account.` });
      }
    }
    const password_hash = await bcrypt.hash(password, 10);
    const [result] = await pool.query(
      "INSERT INTO users (full_name, username, password_hash, role, id_number) VALUES (?, ?, ?, ?, ?)",
      [cleanName, cleanUsername, password_hash, role, idNumber || null]
    );
    res.status(201).json({ id: result.insertId });
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ error: "Username or school ID already in use." });
    }
    console.error("Create user error:", err);
    res.status(500).json({ error: "Server error creating user" });
  }
});

router.put("/:id/approval", async (req, res) => {
  const userId = parsePositiveId(req.params.id);
  if (!userId) return res.status(400).json({ error: "A valid user id is required." });
  const status = req.body && req.body.status;
  if (!["approved", "rejected"].includes(status)) {
    return res.status(400).json({ error: "Approval status must be approved or rejected" });
  }
  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [rows] = await conn.query("SELECT * FROM users WHERE id = ? FOR UPDATE", [userId]);
    const user = rows[0];
    if (!user) {
      await conn.rollback();
      return res.status(404).json({ error: "User not found" });
    }
    if (user.role === "admin") {
      await conn.rollback();
      return res.status(400).json({ error: "Admin accounts do not require approval" });
    }
    if (status === "approved") {
      const idLabel = user.role === "staff" ? "Staff ID" : "LRN";
      const validId = user.role === "staff"
        ? isValidStaffId(user.id_number)
        : isValidLrn(user.id_number);
      if (!validId) {
        await conn.rollback();
        return res.status(400).json({ error: `This account needs a valid ${idLabel} before approval.` });
      }
      const idType = user.role === "staff" ? "staff" : "lrn";
      const [rosterRows] = await conn.query(
        "SELECT id, claimed_by FROM school_roster WHERE id_number = ? AND id_type = ? FOR UPDATE",
        [user.id_number, idType]
      );
      const entry = rosterRows[0];
      if (!entry) {
        await conn.rollback();
        return res.status(400).json({ error: "The submitted LRN or Staff ID is no longer in the school roster." });
      }
      if (entry.claimed_by && Number(entry.claimed_by) !== Number(user.id)) {
        await conn.rollback();
        return res.status(409).json({ error: "This LRN or Staff ID is already linked to another account." });
      }
      await conn.query("UPDATE school_roster SET claimed_by = ? WHERE id = ?", [user.id, entry.id]);
    }
    await conn.query(
      "UPDATE users SET approval_status = ?, approved_at = ?, approved_by = ? WHERE id = ?",
      [status, status === "approved" ? new Date() : null, status === "approved" ? req.user.id : null, userId]
    );
    await conn.commit();
    res.json({ ok: true, approval_status: status });
  } catch (err) {
    if (conn) { try { await conn.rollback(); } catch (rollbackErr) { console.error("Approval rollback error:", rollbackErr); } }
    console.error("Update approval error:", err);
    res.status(500).json({ error: "Server error updating account approval" });
  } finally {
    if (conn) conn.release();
  }
});

router.put("/:id/role", async (req, res) => {
  const userId = parsePositiveId(req.params.id);
  if (!userId) return res.status(400).json({ error: "A valid user id is required." });
  try {
    const { role } = req.body || {};
    if (!ROLES.includes(role)) return res.status(400).json({ error: "Invalid role" });
    if (userId === req.user.id) {
      return res.status(400).json({ error: "You cannot change your own role" });
    }
    const [existing] = await pool.query("SELECT id FROM users WHERE id = ?", [userId]);
    if (!existing.length) return res.status(404).json({ error: "User not found" });
    await pool.query("UPDATE users SET role = ? WHERE id = ?", [role, userId]);
    res.json({ ok: true });
  } catch (err) {
    console.error("Update role error:", err);
    res.status(500).json({ error: "Server error updating role" });
  }
});

router.delete("/:id", async (req, res) => {
  const userId = parsePositiveId(req.params.id);
  if (!userId) return res.status(400).json({ error: "A valid user id is required." });
  try {
    if (userId === req.user.id) {
      return res.status(400).json({ error: "You cannot delete your own account" });
    }
    const [result] = await pool.query("DELETE FROM users WHERE id = ?", [userId]);
    if (!result.affectedRows) return res.status(404).json({ error: "User not found" });
    res.json({ ok: true });
  } catch (err) {
    console.error("Delete user error:", err);
    res.status(500).json({ error: "Server error deleting user" });
  }
});

module.exports = router;
