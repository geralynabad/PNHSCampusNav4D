const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;
const DESCRIPTION_CONTROL_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const USERNAME_PATTERN = /^[A-Za-z0-9._-]{3,50}$/;

function isValidName(value, maxLength = 150) {
  if (typeof value !== "string") return false;
  const text = value.trim();
  return text.length >= 2 && text.length <= maxLength && !CONTROL_CHARACTERS.test(text);
}

function isValidOptionalText(value, maxLength) {
  return typeof value === "string" &&
    value.trim().length <= maxLength &&
    !CONTROL_CHARACTERS.test(value);
}

function isValidDescription(value, maxLength) {
  return typeof value === "string" &&
    value.trim().length <= maxLength &&
    !DESCRIPTION_CONTROL_CHARACTERS.test(value);
}

function isValidUsername(value) {
  return typeof value === "string" && USERNAME_PATTERN.test(value);
}

function isValidLrn(value) {
  return typeof value === "string" && /^\d{12}$/.test(value);
}

function isValidStaffId(value) {
  return typeof value === "string" && /^[A-Za-z0-9-]{4,20}$/.test(value);
}

function isValidPassword(value, minLength = 8) {
  return typeof value === "string" &&
    value.length >= minLength &&
    Buffer.byteLength(value, "utf8") <= 72;
}

function isValidCoordinate(value, minimum, maximum) {
  return typeof value === "number" && Number.isFinite(value) &&
    value >= minimum && value <= maximum;
}

function parsePositiveId(value) {
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

function isValidFootprint(footprint) {
  if (!Array.isArray(footprint) || footprint.length < 3 || footprint.length > 500) return false;
  const points = new Set();
  for (const point of footprint) {
    if (!Array.isArray(point) || point.length !== 2 ||
        !isValidCoordinate(point[0], -90, 90) ||
        !isValidCoordinate(point[1], -180, 180)) {
      return false;
    }
    points.add(`${point[0]},${point[1]}`);
  }
  return points.size >= 3;
}

module.exports = {
  isValidName,
  isValidOptionalText,
  isValidDescription,
  isValidUsername,
  isValidLrn,
  isValidStaffId,
  isValidPassword,
  isValidCoordinate,
  parsePositiveId,
  isValidFootprint,
};
