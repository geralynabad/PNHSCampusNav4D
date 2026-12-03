const express = require("express");

const router = express.Router();

router.get("/metadata", async (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    return res.status(400).json({ error: "Valid latitude and longitude are required." });
  }

  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  if (!apiKey) {
    return res.status(503).json({ error: "Street View is not configured on this server." });
  }

  const url = new URL("https://maps.googleapis.com/maps/api/streetview/metadata");
  url.searchParams.set("location", `${lat},${lng}`);
  url.searchParams.set("key", apiKey);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const requestOptions = { signal: controller.signal };
    const requestReferrer = req.get("referer");
    if (requestReferrer) {
      try {
        const parsedReferrer = new URL(requestReferrer);
        if ((parsedReferrer.protocol === "http:" || parsedReferrer.protocol === "https:") && parsedReferrer.host === req.get("host")) {
          requestOptions.headers = { Referer: parsedReferrer.origin + "/" };
        }
      } catch {
        // Ignore malformed referrers.
      }
    }

    const response = await fetch(url, requestOptions);
    if (!response.ok) {
      console.error(`Street View metadata request failed with HTTP ${response.status}.`);
      return res.status(502).json({ error: "Unable to check Street View coverage." });
    }

    const metadata = await response.json();
    if (metadata.status === "ZERO_RESULTS" || metadata.status === "NOT_FOUND") {
      return res.json({ available: false, apiKey });
    }
    if (metadata.status !== "OK" || !metadata.pano_id) {
      console.error("Street View metadata returned status:", metadata.status);
      return res.status(502).json({ error: "Unable to check Street View coverage." });
    }

    res.json({
      available: true,
      panoId: metadata.pano_id,
      captureDate: metadata.date || null,
      apiKey,
    });
  } catch (err) {
    console.error("Street View metadata request error:", err.message);
    res.status(502).json({ error: "Unable to check Street View coverage." });
  } finally {
    clearTimeout(timeout);
  }
});

module.exports = router;
