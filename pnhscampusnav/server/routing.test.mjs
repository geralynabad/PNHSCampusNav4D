import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("../public/js/routing.js", import.meta.url), "utf8");
const routing = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

const boundary = {
  type: "Feature",
  geometry: { type: "Polygon", coordinates: [[
    [0, 0], [0.001, 0], [0.001, 0.001], [0, 0.001], [0, 0],
  ]] },
};

test("returns no route when no walkable graph connects the endpoints", () => {
  const route = routing.planRoute({
    walkways: [],
    from: { lat: 0.0002, lng: 0.0002 },
    to: { lat: 0.0008, lng: 0.0008 },
    boundary,
  });
  assert.equal(route, null);
});

test("follows a mapped path and never returns a direct fallback", () => {
  const route = routing.planRoute({
    walkways: [[[0.0005, 0], [0.0005, 0.001]]],
    from: { lat: 0.00055, lng: 0.0001 },
    to: { lat: 0.00055, lng: 0.0009 },
    boundary,
  });
  assert.equal(route.mode, "walkway");
  assert.ok(route.coords.length >= 2);
  assert.ok(route.coords.every((point) => point.length === 2));
});

test("connects walkable paths that intersect between mapped vertices", () => {
  const route = routing.planRoute({
    walkways: [
      [[0.0005, 0.0001], [0.0005, 0.0009]],
      [[0.0001, 0.0005], [0.0009, 0.0005]],
    ],
    from: { lat: 0.0005, lng: 0.0001 },
    to: { lat: 0.0009, lng: 0.0005 },
    boundary,
  });
  assert.ok(route);
  assert.ok(route.coords.some(([lng, lat]) =>
    Math.abs(lat - 0.0005) < 1e-8 && Math.abs(lng - 0.0005) < 1e-8));
});

test("routes an outside start through the configured Main Gate", () => {
  const start = { lat: -0.0002, lng: 0.0003 };
  const destination = { lat: 0.0002, lng: 0.0007 };
  const gate = { lat: 0, lng: 0.0005 };
  const route = routing.planRoute({
    walkways: [
      [[start.lat, start.lng], [destination.lat, destination.lng]],
      [[start.lat, start.lng], [gate.lat, gate.lng], [destination.lat, destination.lng]],
    ],
    from: start,
    to: destination,
    boundary,
    mainGate: gate,
  });
  assert.ok(route);
  assert.ok(route.coords.some(([lng, lat]) => Math.abs(lat - gate.lat) < 1e-8 && Math.abs(lng - gate.lng) < 1e-8));
});

test("requires a mapped building entrance when routing to a classroom", () => {
  const building = {
    id: 7,
    footprint: [
      [-0.0001, 0.0004], [-0.0001, 0.0006], [0.0001, 0.0006],
      [0.0001, 0.0004], [-0.0001, 0.0004],
    ],
  };
  const from = { lat: 0.00005, lng: 0.0002 };
  const to = { lat: 0, lng: 0.00055, building_id: 7 };
  const walkways = [[
    [from.lat, from.lng],
    [0, 0.0004],
    [0, 0.00055],
  ]];

  assert.equal(routing.planRoute({ walkways, from, to, boundary, buildings: [building] }), null);

  const entrance = {
    id: 9,
    name: "Main Building Entrance",
    location_type: "entrance",
    building_id: 7,
    lat: 0,
    lng: 0.0004,
  };
  const route = routing.planRoute({
    walkways,
    from,
    to,
    boundary,
    buildings: [building],
    locations: [entrance],
  });
  assert.ok(route);
  assert.ok(route.coords.some(([lng, lat]) => Math.abs(lat - entrance.lat) < 1e-8 && Math.abs(lng - entrance.lng) < 1e-8));
});

test("does not connect a standalone location across a building footprint", () => {
  const building = {
    id: 12,
    footprint: [
      [0.0004, 0.0004], [0.0004, 0.0006], [0.0006, 0.0006],
      [0.0006, 0.0004], [0.0004, 0.0004],
    ],
  };
  const route = routing.planRoute({
    walkways: [[[0.0005, 0.00065], [0.0005, 0.0009]]],
    from: { lat: 0.0005, lng: 0.0007 },
    to: { lat: 0.0005, lng: 0.00035 },
    boundary,
    buildings: [building],
  });
  assert.equal(route, null);
});
