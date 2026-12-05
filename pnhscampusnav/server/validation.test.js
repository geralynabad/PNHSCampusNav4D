const test = require("node:test");
const assert = require("node:assert/strict");
const {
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
} = require("./validation");

test("validates names and optional text", () => {
  assert.equal(isValidName("Palo National High School"), true);
  assert.equal(isValidName("  "), false);
  assert.equal(isValidName("x".repeat(151)), false);
  assert.equal(isValidOptionalText("", 50), true);
  assert.equal(isValidOptionalText("x".repeat(51), 50), false);
  assert.equal(isValidOptionalText("bad\u0000text", 50), false);
  assert.equal(isValidDescription("First line\nSecond line", 50), true);
  assert.equal(isValidDescription("bad\u0000text", 50), false);
});

test("validates usernames and bcrypt-compatible passwords", () => {
  assert.equal(isValidUsername("student_01"), true);
  assert.equal(isValidUsername("two words"), false);
  assert.equal(isValidUsername("x".repeat(51)), false);
  assert.equal(isValidPassword("correct horse"), true);
  assert.equal(isValidPassword("short"), false);
  assert.equal(isValidPassword("é".repeat(37)), false);
  assert.equal(isValidPassword("existing", 1), true);
});

test("validates student LRNs and staff IDs", () => {
  assert.equal(isValidLrn("012345678901"), true);
  assert.equal(isValidLrn("12345678901"), false);
  assert.equal(isValidLrn("12345678901a"), false);
  assert.equal(isValidStaffId("AB12-34"), true);
  assert.equal(isValidStaffId("A12"), false);
  assert.equal(isValidStaffId("A".repeat(21)), false);
  assert.equal(isValidStaffId("ID 1234"), false);
});

test("validates coordinate bounds, ids and building footprints", () => {
  assert.equal(isValidCoordinate(90, -90, 90), true);
  assert.equal(isValidCoordinate(90.1, -90, 90), false);
  assert.equal(isValidCoordinate("11", -90, 90), false);
  assert.equal(parsePositiveId("12"), 12);
  assert.equal(parsePositiveId("0"), null);
  assert.equal(parsePositiveId("1.2"), null);
  assert.equal(isValidFootprint([[11, 124], [11.1, 124], [11, 124.1]]), true);
  assert.equal(isValidFootprint([[11, 124], [11, 124]]), false);
  assert.equal(isValidFootprint([[91, 124], [11, 124], [11, 124.1]]), false);
});
