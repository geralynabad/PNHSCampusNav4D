const JOIN_M = 1.5;
const MAX_CONNECTOR_M = 35;
const NETWORK_PIN_TOLERANCE_M = 5;
const SEGMENT_GRID_M = 5;
const WALK_SPEED_MPS = 1.3;

export function distanceM(a, b) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function walkMinutes(meters) {
  return Math.max(1, Math.round(meters / WALK_SPEED_MPS / 60));
}

function makeProjector(origin) {
  const kx = 111320 * Math.cos((origin.lat * Math.PI) / 180);
  const ky = 111320;
  return {
    toXY: (p) => ({ x: (p.lng - origin.lng) * kx, y: (p.lat - origin.lat) * ky }),
    toLL: (p) => ({ lat: origin.lat + p.y / ky, lng: origin.lng + p.x / kx }),
  };
}

function projectOnSegment(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = Math.max(0, Math.min(1, len2 === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  const point = { x: a.x + t * dx, y: a.y + t * dy };
  return { point, t, dist: Math.hypot(p.x - point.x, p.y - point.y) };
}

function pointOnSegment(p, a, b) {
  const projection = projectOnSegment(p, a, b);
  return projection.dist < 0.1;
}

function pointInPolygon(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    if (pointOnSegment(point, a, b)) return true;
    const crosses = (a.y > point.y) !== (b.y > point.y) &&
      point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x;
    if (crosses) inside = !inside;
  }
  return inside;
}

function segmentIntersectionPoints(a, b, c, d) {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const denominator = rx * sy - ry * sx;
  if (Math.abs(denominator) < 1e-8) {
    return [a, b, c, d].filter((point) =>
      pointOnSegment(point, a, b) && pointOnSegment(point, c, d));
  }
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / denominator;
  const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / denominator;
  if (t < -1e-8 || t > 1 + 1e-8 || u < -1e-8 || u > 1 + 1e-8) return [];
  return [{ x: a.x + t * rx, y: a.y + t * ry }];
}

function isBuildingEntrance(point, buildingId, entrances) {
  return entrances.some((entrance) => entrance.building_id === buildingId &&
    Math.hypot(point.x - entrance.x, point.y - entrance.y) <= 2);
}

function segmentIsWalkable(a, b, obstacles, entrances) {
  for (const obstacle of obstacles) {
    const aInside = pointInPolygon(a, obstacle.points);
    const bInside = pointInPolygon(b, obstacle.points);
    const intersections = [];
    for (let i = 0; i < obstacle.points.length; i++) {
      intersections.push(...segmentIntersectionPoints(
        a,
        b,
        obstacle.points[i],
        obstacle.points[(i + 1) % obstacle.points.length]
      ));
    }

    if (aInside && bInside) continue;
    if (!aInside && !bInside && intersections.length) return false;
    if (aInside !== bInside &&
        !intersections.some((point) => isBuildingEntrance(point, obstacle.id, entrances))) return false;
  }
  return true;
}

function connectorIsClear(a, b, obstacles, buildingId, isEntrance, entrances) {
  if (!segmentIsWalkable(a, b, obstacles, entrances)) return false;
  if (isEntrance && isBuildingEntrance(a, buildingId, entrances)) return true;
  if (isEntrance && isBuildingEntrance(b, buildingId, entrances)) return true;
  for (const obstacle of obstacles) {
    const aInside = pointInPolygon(a, obstacle.points);
    const bInside = pointInPolygon(b, obstacle.points);
    if ((aInside || bInside) && !(obstacle.id === buildingId && aInside && bInside)) return false;
  }
  return true;
}

function buildGraph(walkways, project, obstacles, entrances) {
  const nodes = [];
  const adjacency = [];
  const segments = [];
  const pathNodes = [];

  const addNode = (point) => {
    nodes.push({ x: point.x, y: point.y });
    adjacency.push([]);
    return nodes.length - 1;
  };
  const link = (a, b) => {
    if (a === b || !segmentIsWalkable(nodes[a], nodes[b], obstacles, entrances)) return false;
    const weight = Math.hypot(nodes[a].x - nodes[b].x, nodes[a].y - nodes[b].y);
    adjacency[a].push({ to: b, weight });
    adjacency[b].push({ to: a, weight });
    return true;
  };

  walkways.forEach((path, pathIndex) => {
    if (!Array.isArray(path) || path.length < 2) return;
    const ids = path.map(([lat, lng]) => addNode(project.toXY({ lat, lng })));
    pathNodes.push({ pathIndex, ids });
    for (let i = 0; i < ids.length - 1; i++) {
      if (link(ids[i], ids[i + 1])) segments.push({ a: ids[i], b: ids[i + 1], pathIndex });
    }
  });

  const vertices = pathNodes.flatMap(({ pathIndex, ids }) =>
    ids.map((id) => ({ id, pathIndex }))
  );
  const segmentBuckets = new Map();
  const addSegmentBucket = (key, index) => {
    if (!segmentBuckets.has(key)) segmentBuckets.set(key, []);
    segmentBuckets.get(key).push(index);
  };
  segments.forEach((segment, index) => {
    const a = nodes[segment.a];
    const b = nodes[segment.b];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.ceil(length / JOIN_M));
    for (let step = 0; step <= steps; step++) {
      const ratio = step / steps;
      const x = a.x + (b.x - a.x) * ratio;
      const y = a.y + (b.y - a.y) * ratio;
      addSegmentBucket(`${Math.floor(x / SEGMENT_GRID_M)}:${Math.floor(y / SEGMENT_GRID_M)}`, index);
    }
  });

  segments.forEach((segment, index) => {
    const a = nodes[segment.a];
    const b = nodes[segment.b];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.ceil(length / JOIN_M));
    const candidates = new Set();
    for (let step = 0; step <= steps; step++) {
      const ratio = step / steps;
      const x = a.x + (b.x - a.x) * ratio;
      const y = a.y + (b.y - a.y) * ratio;
      const cellX = Math.floor(x / SEGMENT_GRID_M);
      const cellY = Math.floor(y / SEGMENT_GRID_M);
      for (let offsetX = -1; offsetX <= 1; offsetX++) {
        for (let offsetY = -1; offsetY <= 1; offsetY++) {
          for (const candidate of segmentBuckets.get(
            `${cellX + offsetX}:${cellY + offsetY}`
          ) || []) {
            if (candidate > index) candidates.add(candidate);
          }
        }
      }
    }

    for (const candidateIndex of candidates) {
      const other = segments[candidateIndex];
      if (segment.a === other.a || segment.a === other.b ||
          segment.b === other.a || segment.b === other.b) continue;
      for (const point of segmentIntersectionPoints(
        a,
        b,
        nodes[other.a],
        nodes[other.b]
      )) {
        const junction = addNode(point);
        link(junction, segment.a);
        link(junction, segment.b);
        link(junction, other.a);
        link(junction, other.b);
      }
    }
  });

  for (const vertex of vertices) {
    const point = nodes[vertex.id];
    const cellX = Math.floor(point.x / SEGMENT_GRID_M);
    const cellY = Math.floor(point.y / SEGMENT_GRID_M);
    const candidateIndexes = new Set();
    for (let x = cellX - 1; x <= cellX + 1; x++) {
      for (let y = cellY - 1; y <= cellY + 1; y++) {
        for (const index of segmentBuckets.get(`${x}:${y}`) || []) candidateIndexes.add(index);
      }
    }
    for (const index of candidateIndexes) {
      const segment = segments[index];
      if (segment.pathIndex === vertex.pathIndex) continue;
      const a = nodes[segment.a];
      const b = nodes[segment.b];
      if (
        point.x < Math.min(a.x, b.x) - JOIN_M ||
        point.x > Math.max(a.x, b.x) + JOIN_M ||
        point.y < Math.min(a.y, b.y) - JOIN_M ||
        point.y > Math.max(a.y, b.y) + JOIN_M
      ) continue;
      const projection = projectOnSegment(point, a, b);
      if (projection.dist > JOIN_M) continue;
      const junction = addNode(projection.point);
      link(junction, segment.a);
      link(junction, segment.b);
      link(vertex.id, junction);
    }
  }

  const buckets = new Map();
  for (const vertex of vertices) {
    const point = nodes[vertex.id];
    const cellX = Math.floor(point.x / JOIN_M);
    const cellY = Math.floor(point.y / JOIN_M);
    for (let x = cellX - 1; x <= cellX + 1; x++) {
      for (let y = cellY - 1; y <= cellY + 1; y++) {
        const bucket = buckets.get(`${x}:${y}`) || [];
        for (const other of bucket) {
          if (other.pathIndex !== vertex.pathIndex &&
              Math.hypot(point.x - nodes[other.id].x, point.y - nodes[other.id].y) <= JOIN_M) {
            link(vertex.id, other.id);
          }
        }
      }
    }
    const key = `${cellX}:${cellY}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(vertex);
  }

  return { nodes, adjacency, segments, addNode, link };
}

function attach(graph, point, obstacles, entrances, endpoint) {
  let best = null;
  const maxDistance = endpoint.location_type === "entrance" || endpoint.isMainGate
    ? NETWORK_PIN_TOLERANCE_M
    : MAX_CONNECTOR_M;
  for (const segment of graph.segments) {
    const a = graph.nodes[segment.a];
    const b = graph.nodes[segment.b];
    const projection = projectOnSegment(point, a, b);
    if (projection.dist > maxDistance || (best && projection.dist >= best.projection.dist)) continue;
    if (!connectorIsClear(
      point,
      projection.point,
      obstacles,
      endpoint.building_id,
      endpoint.location_type === "entrance",
      entrances
    )) continue;
    best = { segment, projection };
  }
  if (!best) return null;

  const endpointNode = graph.addNode(point);
  const projectionNode = graph.addNode(best.projection.point);
  graph.link(endpointNode, projectionNode);
  graph.link(projectionNode, best.segment.a);
  graph.link(projectionNode, best.segment.b);
  return { node: endpointNode, segment: best.segment, projectionNode };
}

function attachObstacle(point, obstacles) {
  return obstacles.find((obstacle) => pointInPolygon(point, obstacle.points)) || null;
}

class MinHeap {
  constructor() {
    this.items = [];
  }

  push(item) {
    this.items.push(item);
    let index = this.items.length - 1;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (this.items[parent].distance <= item.distance) break;
      this.items[index] = this.items[parent];
      index = parent;
    }
    this.items[index] = item;
  }

  pop() {
    if (!this.items.length) return null;
    const first = this.items[0];
    const last = this.items.pop();
    if (this.items.length && last) {
      let index = 0;
      while (true) {
        const left = index * 2 + 1;
        const right = left + 1;
        if (left >= this.items.length) break;
        const child = right < this.items.length &&
          this.items[right].distance < this.items[left].distance ? right : left;
        if (this.items[child].distance >= last.distance) break;
        this.items[index] = this.items[child];
        index = child;
      }
      this.items[index] = last;
    }
    return first;
  }
}

function shortestPath(graph, from, to) {
  const distances = new Array(graph.nodes.length).fill(Infinity);
  const previous = new Array(graph.nodes.length).fill(-1);
  const heap = new MinHeap();
  distances[from] = 0;
  heap.push({ node: from, distance: 0 });

  while (heap.items.length) {
    const current = heap.pop();
    if (!current || current.distance !== distances[current.node]) continue;
    if (current.node === to) break;
    for (const edge of graph.adjacency[current.node]) {
      const nextDistance = current.distance + edge.weight;
      if (nextDistance >= distances[edge.to]) continue;
      distances[edge.to] = nextDistance;
      previous[edge.to] = current.node;
      heap.push({ node: edge.to, distance: nextDistance });
    }
  }

  if (!Number.isFinite(distances[to])) return null;
  const nodes = [];
  for (let node = to; node !== -1; node = previous[node]) nodes.push(node);
  return { nodes: nodes.reverse(), distance: distances[to] };
}

function boundaryRing(boundary) {
  const geometry = boundary && boundary.type === "Feature" ? boundary.geometry : boundary;
  if (!geometry || geometry.type !== "Polygon" || !Array.isArray(geometry.coordinates)) return null;
  const ring = geometry.coordinates[0];
  return Array.isArray(ring) && ring.length >= 4 ? ring : null;
}

function isOutside(point, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const cross = (point.lng - xi) * (yj - yi) - (point.lat - yi) * (xj - xi);
    if (Math.abs(cross) < 1e-10 &&
        point.lng >= Math.min(xi, xj) - 1e-10 && point.lng <= Math.max(xi, xj) + 1e-10 &&
        point.lat >= Math.min(yi, yj) - 1e-10 && point.lat <= Math.max(yi, yj) + 1e-10) return false;
    const crosses = (yi > point.lat) !== (yj > point.lat) &&
      point.lng < ((xj - xi) * (point.lat - yi)) / (yj - yi) + xi;
    if (crosses) inside = !inside;
  }
  return !inside;
}

function appendPath(result, path) {
  if (!path) return result;
  const next = path.nodes.slice();
  if (result.length && next[0] === result[result.length - 1]) next.shift();
  return result.concat(next);
}

export function planRoute({ walkways, from, to, boundary, mainGate, buildings = [], locations = [] }) {
  const ring = boundaryRing(boundary);
  if (!ring || !Array.isArray(walkways) || !from || !to) return null;

  const project = makeProjector(from);
  const obstacles = buildings
    .filter((building) => Array.isArray(building.footprint) && building.footprint.length >= 3)
    .map((building) => ({
      id: building.id,
      points: building.footprint.map(([lat, lng]) => project.toXY({ lat, lng })),
    }));
  const entrances = locations
    .filter((location) => location.location_type === "entrance" && location.building_id)
    .map((location) => ({
      building_id: location.building_id,
      ...project.toXY(location),
    }));
  const graph = buildGraph(walkways, project, obstacles, entrances);
  if (!graph.segments.length) return null;
  const fromXY = project.toXY(from);
  const toXY = project.toXY(to);
  const fromBuilding = from.building_id || (attachObstacle(fromXY, obstacles) || {}).id;
  const toBuilding = to.building_id || (attachObstacle(toXY, obstacles) || {}).id;
  const fromNode = attach(graph, fromXY, obstacles, entrances, { ...from, building_id: fromBuilding });
  const toNode = attach(graph, toXY, obstacles, entrances, { ...to, building_id: toBuilding });
  if (!fromNode || !toNode) return null;

  if (fromNode.segment === toNode.segment) {
    graph.link(fromNode.projectionNode, toNode.projectionNode);
  }

  const checkpoints = [];
  const passesMainGate = isOutside(from, ring) || isOutside(to, ring);

  if (fromBuilding && fromBuilding !== toBuilding) {
    const entrances = locations.filter((location) =>
      location.location_type === "entrance" && location.building_id === fromBuilding);
    const entranceNodes = entrances
      .map((entrance) => attach(graph, project.toXY(entrance), obstacles, entrances, entrance))
      .filter(Boolean)
      .map((entrance) => entrance.node);
    if (!entranceNodes.length) return null;
    checkpoints.push(entranceNodes);
  }

  if (passesMainGate) {
    if (!mainGate || !Number.isFinite(mainGate.lat) || !Number.isFinite(mainGate.lng)) return null;
    const gate = attach(graph, project.toXY(mainGate), obstacles, entrances, { isMainGate: true });
    if (!gate) return null;
    checkpoints.push([gate.node]);
  }

  if (toBuilding && toBuilding !== fromBuilding) {
    const entrances = locations.filter((location) =>
      location.location_type === "entrance" && location.building_id === toBuilding);
    const entranceNodes = entrances
      .map((entrance) => attach(graph, project.toXY(entrance), obstacles, entrances, entrance))
      .filter(Boolean)
      .map((entrance) => entrance.node);
    if (!entranceNodes.length) return null;
    checkpoints.push(entranceNodes);
  }

  let states = [{ node: fromNode.node, path: [fromNode.node], distance: 0 }];
  for (const candidates of checkpoints) {
    const nextStates = new Map();
    for (const state of states) {
      for (const candidate of candidates) {
        const segment = shortestPath(graph, state.node, candidate);
        if (!segment) continue;
        const distance = state.distance + segment.distance;
        const existing = nextStates.get(candidate);
        if (!existing || distance < existing.distance) {
          nextStates.set(candidate, {
            node: candidate,
            path: appendPath(state.path, segment),
            distance,
          });
        }
      }
    }
    states = Array.from(nextStates.values());
    if (!states.length) return null;
  }

  let best = null;
  for (const state of states) {
    const segment = shortestPath(graph, state.node, toNode.node);
    if (!segment) continue;
    const distance = state.distance + segment.distance;
    if (!best || distance < best.distance) {
      best = { path: appendPath(state.path, segment), distance };
    }
  }
  if (!best) return null;

  const coords = best.path.map((node) => {
    const point = project.toLL(graph.nodes[node]);
    return [point.lng, point.lat];
  });
  return { coords, distanceM: best.distance, mode: "walkway", passesMainGate };
}
