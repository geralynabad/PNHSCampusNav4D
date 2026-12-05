const express = require("express");
const multer = require("multer");
const sharp = require("sharp");
const pool = require("../db/pool");
const { requireAuth, requireRole } = require("../middleware/auth");
const { isValidDescription, parsePositiveId } = require("../validation");

const router = express.Router();
const MAX_IMAGE_BYTES = 16_777_215;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 30 * 1024 * 1024, files: 1, fields: 4, fieldSize: 8192 },
  fileFilter(req, file, callback) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) {
      return callback(httpError(400, "Upload an equirectangular JPEG, PNG, or WebP image."));
    }
    callback(null, true);
  },
});

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function parseUpload(req, res, next) {
  upload.single("image")(req, res, (error) => {
    if (!error) return next();
    const status = error.code === "LIMIT_FILE_SIZE" ? 413 : (error.status || 400);
    res.status(status).json({ error: status === 413 ? "Image upload must be 30 MB or smaller." : error.message });
  });
}

function validateFields(body) {
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const description = body.description === undefined || body.description === null
    ? ""
    : typeof body.description === "string" ? body.description.trim() : null;
  const hasCoordinates = [body.lat, body.lng].every((value) =>
    (typeof value === "number" || (typeof value === "string" && value.trim() !== "")) &&
    Number.isFinite(Number(value)));
  const lat = hasCoordinates ? Number(body.lat) : NaN;
  const lng = hasCoordinates ? Number(body.lng) : NaN;

  if (!title || title.length > 150 || /[\u0000-\u001f\u007f]/.test(title)) {
    throw httpError(400, "Title is required, must be 150 characters or fewer, and cannot contain control characters.");
  }
  if (description === null || !isValidDescription(description, 4000)) {
    throw httpError(400, "Description must be text of 4000 characters or fewer.");
  }
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    throw httpError(400, "Valid latitude and longitude are required. Pin the panorama on the map.");
  }
  return { title, description: description || null, lat, lng };
}

async function normalizeImage(file) {
  if (!file) return null;

  try {
    const metadata = await sharp(file.buffer).metadata();
    if (!["jpeg", "png", "webp"].includes(metadata.format) || !metadata.width || !metadata.height || metadata.pages > 1) {
      throw httpError(400, "Upload a single-frame equirectangular JPEG, PNG, or WebP image.");
    }
    if (Math.abs(metadata.width / metadata.height - 2) > 0.02) {
      throw httpError(400, "The 360° panorama must be equirectangular, with a 2:1 width-to-height ratio.");
    }

    const image = await sharp(file.buffer)
      .resize({ width: 4096, height: 2048, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 80 })
      .toBuffer();
    if (image.length > MAX_IMAGE_BYTES) {
      throw httpError(413, "The compressed panorama is too large to store in the database.");
    }
    return image;
  } catch (error) {
    if (error.status) throw error;
    throw httpError(400, "Could not decode the uploaded image. Please use a valid equirectangular panorama.");
  }
}

function respondError(res, error, action) {
  if (error.status) return res.status(error.status).json({ error: error.message });
  console.error(`${action} panorama error:`, error);
  return res.status(500).json({ error: `Server error ${action} panorama` });
}

router.get("/", async (req, res) => {
  try {
    const [panoramas] = await pool.query(
      "SELECT id, title, description, lat, lng, created_at FROM panoramas ORDER BY created_at DESC, id DESC"
    );
    res.json({ panoramas });
  } catch (error) {
    respondError(res, error, "listing");
  }
});

router.get("/:id/image", async (req, res) => {
  const id = parsePositiveId(req.params.id);
  if (!id) return res.status(400).json({ error: "A valid panorama id is required." });

  try {
    const [rows] = await pool.query("SELECT image FROM panoramas WHERE id = ?", [id]);
    if (!rows.length) return res.status(404).json({ error: "Panorama not found." });
    res.set("Content-Type", "image/jpeg");
    res.set("Cache-Control", "no-store");
    res.send(rows[0].image);
  } catch (error) {
    respondError(res, error, "loading");
  }
});

router.post("/", requireAuth, requireRole("admin"), parseUpload, async (req, res) => {
  try {
    const fields = validateFields(req.body || {});
    if (!req.file) throw httpError(400, "Choose a 360° panorama image to upload.");
    const image = await normalizeImage(req.file);
    const [result] = await pool.query(
      "INSERT INTO panoramas (title, description, lat, lng, image) VALUES (?, ?, ?, ?, ?)",
      [fields.title, fields.description, fields.lat, fields.lng, image]
    );
    res.status(201).json({ id: result.insertId });
  } catch (error) {
    respondError(res, error, "creating");
  }
});

router.put("/:id", requireAuth, requireRole("admin"), parseUpload, async (req, res) => {
  const id = parsePositiveId(req.params.id);
  if (!id) return res.status(400).json({ error: "A valid panorama id is required." });

  try {
    const fields = validateFields(req.body || {});
    const [existing] = await pool.query("SELECT id FROM panoramas WHERE id = ?", [id]);
    if (!existing.length) return res.status(404).json({ error: "Panorama not found." });
    const image = await normalizeImage(req.file);
    await pool.query(
      "UPDATE panoramas SET title = ?, description = ?, lat = ?, lng = ?, image = COALESCE(?, image) WHERE id = ?",
      [fields.title, fields.description, fields.lat, fields.lng, image, id]
    );
    res.json({ ok: true });
  } catch (error) {
    respondError(res, error, "updating");
  }
});

router.delete("/:id", requireAuth, requireRole("admin"), async (req, res) => {
  const id = parsePositiveId(req.params.id);
  if (!id) return res.status(400).json({ error: "A valid panorama id is required." });

  try {
    const [result] = await pool.query("DELETE FROM panoramas WHERE id = ?", [id]);
    if (!result.affectedRows) return res.status(404).json({ error: "Panorama not found." });
    res.json({ ok: true });
  } catch (error) {
    respondError(res, error, "deleting");
  }
});

module.exports = router;
