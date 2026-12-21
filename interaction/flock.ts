/**
 * Starling murmuration model for the eastern field (Ballerini et al., 2008).
 * Pure, deterministic 3D flocking comparing fixed-neighbour (topological, k = 7)
 * against fixed-radius (metric) interaction with explicit collision avoidance,
 * meadow/altitude bounds, roost descent, and fragmentation metrics.
 */

export type FlockMode = "topological" | "metric";

export type Vec3 = [number, number, number];

export type FlockBounds = {
  x: [number, number];
  y: [number, number];
  z: [number, number];
};

export type Perturbation = {
  startS: number;
  endS: number;
  origin: Vec3;
  velocity: Vec3;
  radiusM: number;
  strength: number;
};

export type FlockConfig = {
  count: number;
  mode: FlockMode;
  neighbors: number;
  metricRadiusM: number;
  separationRadiusM: number;
  minSpeed: number;
  maxSpeed: number;
  maxSteer: number;
  separationWeight: number;
  alignmentWeight: number;
  cohesionWeight: number;
  boundaryWeight: number;
  orbitalWeight: number;
  bounds: FlockBounds;
  roostTarget: Vec3;
  roostPull: number;
  perturbation?: Perturbation;
};

export type FlockState = {
  timeS: number;
  count: number;
  positions: Float64Array;
  velocities: Float64Array;
};

export type FlockMetrics = {
  timeS: number;
  polarization: number;
  components: number;
  largestFraction: number;
  spanM: number;
  centroid: Vec3;
  anisotropy: number;
};

export const DEFAULT_FIELD_BOUNDS: FlockBounds = {
  x: [49.0, 68.0],
  y: [5.0, 19.0],
  z: [-11.5, 9.0],
};

export const DEFAULT_ROOST_TARGET: Vec3 = [70.5, 6.2, -1.2];

export function defaultFlockConfig(overrides: Partial<FlockConfig> = {}): FlockConfig {
  return {
    count: 128,
    mode: "topological",
    neighbors: 7,
    metricRadiusM: 2.8,
    separationRadiusM: 1.05,
    minSpeed: 6.5,
    maxSpeed: 12.0,
    maxSteer: 26.0,
    separationWeight: 2.2,
    alignmentWeight: 1.9,
    cohesionWeight: 1.75,
    boundaryWeight: 6.5,
    orbitalWeight: 0.65,
    bounds: DEFAULT_FIELD_BOUNDS,
    roostTarget: DEFAULT_ROOST_TARGET,
    roostPull: 0,
    ...overrides,
  };
}

/** Mulberry32 deterministic PRNG in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createFlock(seed = 2008, overrides: Partial<FlockConfig> = {}): FlockState {
  const cfg = defaultFlockConfig(overrides);
  const rand = mulberry32(seed);
  const count = cfg.count;
  const positions = new Float64Array(count * 3);
  const velocities = new Float64Array(count * 3);

  const halfX = (cfg.bounds.x[1] - cfg.bounds.x[0]) * 0.5;
  const halfZ = (cfg.bounds.z[1] - cfg.bounds.z[0]) * 0.5;
  const cx = (cfg.bounds.x[0] + cfg.bounds.x[1]) * 0.5;
  const cy = (cfg.bounds.y[0] + cfg.bounds.y[1]) * 0.52;
  const cz = (cfg.bounds.z[0] + cfg.bounds.z[1]) * 0.5 - Math.min(4.0, halfZ * 0.42);
  const radius = Math.min(3.8, halfX * 0.25, halfZ * 0.25);

  for (let i = 0; i < count; i++) {
    const u = rand() * 2 - 1;
    const theta = rand() * Math.PI * 2;
    const r = radius * Math.cbrt(rand());
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    const idx = i * 3;
    positions[idx] = cx + r * s * Math.cos(theta);
    positions[idx + 1] = cy + r * u * 0.55;
    positions[idx + 2] = cz + r * s * Math.sin(theta);

    // Initial heading aligned tangentially along the counter-clockwise orbit (+x at z < midZ)
    const speed = cfg.minSpeed + (cfg.maxSpeed - cfg.minSpeed) * 0.4;
    velocities[idx] = speed * (0.97 + (rand() - 0.5) * 0.08);
    velocities[idx + 1] = speed * ((rand() - 0.5) * 0.08);
    velocities[idx + 2] = speed * ((rand() - 0.5) * 0.08);
  }

  return { timeS: 0, count, positions, velocities };
}

export function cloneFlock(state: FlockState): FlockState {
  return {
    timeS: state.timeS,
    count: state.count,
    positions: new Float64Array(state.positions),
    velocities: new Float64Array(state.velocities),
  };
}

/** Median distance to the k-th nearest neighbour across the flock, useful for calibrating metric vs. topological runs. */
export function medianKthDistance(state: FlockState, k: number): number {
  const n = state.count;
  if (n < 2) return 0;
  const kth = Math.max(1, Math.min(k, n - 1));
  const d2 = new Float64Array(n - 1);
  const samples: number[] = [];
  for (let i = 0; i < n; i++) {
    const ix = i * 3;
    let m = 0;
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const jx = j * 3;
      const dx = state.positions[jx]! - state.positions[ix]!;
      const dy = state.positions[jx + 1]! - state.positions[ix + 1]!;
      const dz = state.positions[jx + 2]! - state.positions[ix + 2]!;
      d2[m++] = dx * dx + dy * dy + dz * dz;
    }
    d2.subarray(0, m).sort();
    samples.push(Math.sqrt(d2[kth - 1]!));
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

/** Advance the flock in place by dt seconds under cfg. */
export function stepFlock(state: FlockState, dt: number, cfg: FlockConfig): void {
  if (!(dt > 0) || state.count === 0) return;
  const n = state.count;
  const pos = state.positions;
  const vel = state.velocities;
  const k = Math.max(1, Math.min(cfg.neighbors, n - 1));
  const sepR2 = cfg.separationRadiusM * cfg.separationRadiusM;
  const metricR2 = cfg.metricRadiusM * cfg.metricRadiusM;

  const steer = new Float64Array(n * 3);
  const bestD2 = new Float64Array(k);
  const bestIdx = new Int32Array(k);

  const cx = (cfg.bounds.x[0] + cfg.bounds.x[1]) * 0.5;
  const cy = (cfg.bounds.y[0] + cfg.bounds.y[1]) * 0.5;
  const cz = (cfg.bounds.z[0] + cfg.bounds.z[1]) * 0.5;

  const pert = cfg.perturbation && state.timeS >= cfg.perturbation.startS && state.timeS <= cfg.perturbation.endS
    ? cfg.perturbation
    : null;
  const pElapsed = pert ? state.timeS - pert.startS : 0;
  const pxPert = pert ? pert.origin[0] + pert.velocity[0] * pElapsed : 0;
  const pyPert = pert ? pert.origin[1] + pert.velocity[1] * pElapsed : 0;
  const pzPert = pert ? pert.origin[2] + pert.velocity[2] * pElapsed : 0;

  for (let i = 0; i < n; i++) {
    const ix = i * 3;
    const px = pos[ix]!;
    const py = pos[ix + 1]!;
    const pz = pos[ix + 2]!;
    const vx = vel[ix]!;
    const vy = vel[ix + 1]!;
    const vz = vel[ix + 2]!;

    let sepX = 0, sepY = 0, sepZ = 0;
    let alignX = 0, alignY = 0, alignZ = 0;
    let cohX = 0, cohY = 0, cohZ = 0;
    let used = 0;

    if (cfg.mode === "topological") {
      bestD2.fill(Infinity);
      bestIdx.fill(-1);
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const jx = j * 3;
        const dx = pos[jx]! - px;
        const dy = pos[jx + 1]! - py;
        const dz = pos[jx + 2]! - pz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < sepR2) {
          const inv = 1.0 / (d2 + 0.04);
          sepX -= dx * inv;
          sepY -= dy * inv;
          sepZ -= dz * inv;
        }
        if (d2 < bestD2[k - 1]!) {
          let slot = k - 1;
          while (slot > 0 && d2 < bestD2[slot - 1]!) {
            bestD2[slot] = bestD2[slot - 1]!;
            bestIdx[slot] = bestIdx[slot - 1]!;
            slot--;
          }
          bestD2[slot] = d2;
          bestIdx[slot] = j;
        }
      }
      for (let m = 0; m < k; m++) {
        const j = bestIdx[m]!;
        if (j < 0) continue;
        const jx = j * 3;
        alignX += vel[jx]!;
        alignY += vel[jx + 1]!;
        alignZ += vel[jx + 2]!;
        cohX += pos[jx]!;
        cohY += pos[jx + 1]!;
        cohZ += pos[jx + 2]!;
        used++;
      }
    } else {
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const jx = j * 3;
        const dx = pos[jx]! - px;
        const dy = pos[jx + 1]! - py;
        const dz = pos[jx + 2]! - pz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < sepR2) {
          const inv = 1.0 / (d2 + 0.04);
          sepX -= dx * inv;
          sepY -= dy * inv;
          sepZ -= dz * inv;
        }
        if (d2 <= metricR2) {
          alignX += vel[jx]!;
          alignY += vel[jx + 1]!;
          alignZ += vel[jx + 2]!;
          cohX += pos[jx]!;
          cohY += pos[jx + 1]!;
          cohZ += pos[jx + 2]!;
          used++;
        }
      }
    }

    let fx = sepX * cfg.separationWeight;
    let fy = sepY * cfg.separationWeight;
    let fz = sepZ * cfg.separationWeight;

    if (used > 0) {
      const invU = 1 / used;
      fx += ((alignX * invU - vx) / cfg.maxSpeed) * cfg.alignmentWeight * 6.0;
      fy += ((alignY * invU - vy) / cfg.maxSpeed) * cfg.alignmentWeight * 6.0;
      fz += ((alignZ * invU - vz) / cfg.maxSpeed) * cfg.alignmentWeight * 6.0;

      const cxN = cohX * invU - px;
      const cyN = cohY * invU - py;
      const czN = cohZ * invU - pz;
      const cLen = Math.hypot(cxN, cyN, czN);
      if (cLen > 1e-6) {
        const pull = Math.min(1.6, cLen * 0.45) * cfg.cohesionWeight * 4.2 / cLen;
        fx += cxN * pull;
        fy += cyN * pull;
        fz += czN * pull;
      }
    }

    // Gentle orbital curl + mild centering over the meadow so the flock wheels together over the field.
    const pull = Math.max(0, Math.min(1, cfg.roostPull));
    if (pull < 1) {
      const ox = px - cx;
      const oz = pz - cz;
      const rHoriz = Math.hypot(ox, oz) + 1e-4;
      const tangX = -oz / rHoriz;
      const tangZ = ox / rHoriz;
      const ow = cfg.orbitalWeight * (1 - pull) * 3.0;
      fx += tangX * ow - (ox / rHoriz) * ow * 0.72;
      fz += tangZ * ow - (oz / rHoriz) * ow * 0.72;
    }

    // Soft boundary keeping the flock inside the virtual meadow and altitude band.
    const bx0 = cfg.bounds.x[0] + 2.0, bx1 = cfg.bounds.x[1] - 2.0;
    const by0 = cfg.bounds.y[0] + 1.0, by1 = cfg.bounds.y[1] - 1.2;
    const bz0 = cfg.bounds.z[0] + 2.0, bz1 = cfg.bounds.z[1] - 2.0;
    const bw = cfg.boundaryWeight * 1.6;
    let bfx = 0, bfy = 0, bfz = 0;
    if (px < bx0) bfx += (bx0 - px) * bw;
    else if (px > bx1) bfx -= (px - bx1) * bw;
    if (py < by0) bfy += (by0 - py) * bw * 1.4;
    else if (py > by1) bfy -= (py - by1) * bw * 1.4;
    if (pz < bz0) bfz += (bz0 - pz) * bw;
    else if (pz > bz1) bfz -= (pz - bz1) * bw;

    // Dusk descent toward the far wood roost crowns.
    if (pull > 0) {
      const rx = cfg.roostTarget[0] - px;
      const ry = cfg.roostTarget[1] - py;
      const rz = cfg.roostTarget[2] - pz;
      const rDist = Math.hypot(rx, ry, rz) + 1e-4;
      const rGain = pull * 6.5 / rDist;
      fx += rx * rGain;
      fy += ry * rGain;
      fz += rz * rGain;
    }

    // Brief perturbation wave (hawk pass / gust) pushing birds outward from the path.
    if (pert) {
      const dxp = px - pxPert;
      const dyp = py - pyPert;
      const dzp = pz - pzPert;
      const dp = Math.hypot(dxp, dyp, dzp);
      if (dp < pert.radiusM) {
        const weight = (1 - dp / pert.radiusM) * pert.strength;
        const norm = dp > 1e-4 ? 1 / dp : 1;
        fx += dxp * norm * weight;
        fy += dyp * norm * weight * 0.6;
        fz += dzp * norm * weight;
      }
    }

    const sMag = Math.hypot(fx, fy, fz);
    if (sMag > cfg.maxSteer) {
      const scale = cfg.maxSteer / sMag;
      fx *= scale;
      fy *= scale;
      fz *= scale;
    }
    steer[ix] = fx + bfx;
    steer[ix + 1] = fy + bfy;
    steer[ix + 2] = fz + bfz;
  }

  for (let i = 0; i < n; i++) {
    const ix = i * 3;
    let nvx = vel[ix]! + steer[ix]! * dt;
    let nvy = vel[ix + 1]! + steer[ix + 1]! * dt;
    let nvz = vel[ix + 2]! + steer[ix + 2]! * dt;
    const speed = Math.hypot(nvx, nvy, nvz);
    if (speed > 1e-6) {
      const clamped = Math.max(cfg.minSpeed, Math.min(cfg.maxSpeed, speed));
      const scale = clamped / speed;
      nvx *= scale;
      nvy *= scale;
      nvz *= scale;
    } else {
      nvx = cfg.minSpeed;
    }
    vel[ix] = nvx;
    vel[ix + 1] = nvy;
    vel[ix + 2] = nvz;
    pos[ix] = pos[ix]! + nvx * dt;
    pos[ix + 1] = pos[ix + 1]! + nvy * dt;
    pos[ix + 2] = pos[ix + 2]! + nvz * dt;
  }
  state.timeS += dt;
}

/** Measure polarization, connected-component fragmentation, spatial span, and anisotropy. */
export function measureFlock(state: FlockState, linkRadiusM = 4.5): FlockMetrics {
  const n = state.count;
  if (n === 0) {
    return { timeS: state.timeS, polarization: 0, components: 0, largestFraction: 0, spanM: 0, centroid: [0, 0, 0], anisotropy: 1 };
  }
  const pos = state.positions;
  const vel = state.velocities;
  let cx = 0, cy = 0, cz = 0;
  let ux = 0, uy = 0, uz = 0;
  for (let i = 0; i < n; i++) {
    const ix = i * 3;
    cx += pos[ix]!;
    cy += pos[ix + 1]!;
    cz += pos[ix + 2]!;
    const sp = Math.hypot(vel[ix]!, vel[ix + 1]!, vel[ix + 2]!) + 1e-9;
    ux += vel[ix]! / sp;
    uy += vel[ix + 1]! / sp;
    uz += vel[ix + 2]! / sp;
  }
  cx /= n;
  cy /= n;
  cz /= n;
  const polarization = Math.hypot(ux, uy, uz) / n;

  let spanM = 0;
  let varX = 0, varY = 0, varZ = 0;
  for (let i = 0; i < n; i++) {
    const ix = i * 3;
    const dx = pos[ix]! - cx;
    const dy = pos[ix + 1]! - cy;
    const dz = pos[ix + 2]! - cz;
    const r = Math.hypot(dx, dy, dz);
    if (r > spanM) spanM = r;
    varX += dx * dx;
    varY += dy * dy;
    varZ += dz * dz;
  }
  const spreads = [Math.sqrt(varX / n), Math.sqrt(varY / n), Math.sqrt(varZ / n)].sort((a, b) => a - b);
  const anisotropy = spreads[2]! > 1e-6 ? spreads[0]! / spreads[2]! : 1;

  // Connected components under linkRadiusM
  const linkR2 = linkRadiusM * linkRadiusM;
  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);
  let components = 0;
  let largest = 0;
  for (let i = 0; i < n; i++) {
    if (visited[i]) continue;
    components++;
    let head = 0, tail = 0;
    queue[tail++] = i;
    visited[i] = 1;
    while (head < tail) {
      const u = queue[head++]!;
      const ux0 = u * 3;
      for (let v = 0; v < n; v++) {
        if (visited[v]) continue;
        const vx0 = v * 3;
        const dx = pos[vx0]! - pos[ux0]!;
        const dy = pos[vx0 + 1]! - pos[ux0 + 1]!;
        const dz = pos[vx0 + 2]! - pos[ux0 + 2]!;
        if (dx * dx + dy * dy + dz * dz <= linkR2) {
          visited[v] = 1;
          queue[tail++] = v;
        }
      }
    }
    if (tail > largest) largest = tail;
  }

  return {
    timeS: Number(state.timeS.toFixed(3)),
    polarization: Number(polarization.toFixed(4)),
    components,
    largestFraction: Number((largest / n).toFixed(4)),
    spanM: Number(spanM.toFixed(3)),
    centroid: [Number(cx.toFixed(3)), Number(cy.toFixed(3)), Number(cz.toFixed(3))],
    anisotropy: Number(anisotropy.toFixed(4)),
  };
}

export type ComparisonRun = {
  seed: number;
  count: number;
  neighbors: number;
  metricRadiusM: number;
  dtS: number;
  steps: number;
  topological: {
    initial: FlockMetrics;
    duringPerturbation: FlockMetrics;
    recovered: FlockMetrics;
    maxComponents: number;
    minLargestFraction: number;
  };
  metric: {
    initial: FlockMetrics;
    duringPerturbation: FlockMetrics;
    recovered: FlockMetrics;
    maxComponents: number;
    minLargestFraction: number;
  };
};

/** Run the Ballerini (2008) study: identical start + perturbation, k=7 topological vs matched-radius metric. */
export function compareTopologicalVsMetric(opts: {
  seed?: number;
  count?: number;
  neighbors?: number;
  metricRadiusM?: number;
  dtS?: number;
  steps?: number;
} = {}): ComparisonRun {
  const seed = opts.seed ?? 2008;
  const count = opts.count ?? 128;
  const neighbors = opts.neighbors ?? 7;
  const dtS = opts.dtS ?? 0.05;
  const steps = opts.steps ?? 360; // 18 seconds simulated

  // Larger open study arena so scattered birds actually feel metric disconnection before hitting field walls.
  const studyBounds: FlockBounds = { x: [35, 85], y: [3, 28], z: [-25, 25] };
  const initialState = createFlock(seed, { count, bounds: studyBounds });
  const calibratedRadius = opts.metricRadiusM ?? Number((medianKthDistance(initialState, neighbors) * 1.1).toFixed(2));

  const pert: Perturbation = {
    startS: 0.4,
    endS: 1.8,
    origin: [60.0, 15.5, -5.0],
    velocity: [3.5, 0.0, 1.5],
    radiusM: 8.0,
    strength: 45.0,
  };

  const linkRadiusM = Math.max(4.8, calibratedRadius * 2.1);

  const runOne = (mode: FlockMode) => {
    const state = cloneFlock(initialState);
    // Warm up briefly only at the center so both flocks take the exact same perturbation right through their middle.
    const cfg = defaultFlockConfig({
      count,
      mode,
      neighbors,
      metricRadiusM: calibratedRadius,
      bounds: studyBounds,
      orbitalWeight: 0.45,
      boundaryWeight: 4.0,
      perturbation: pert,
    });
    const initial = measureFlock(state, linkRadiusM);
    let duringPerturbation = initial;
    let maxComponents = initial.components;
    let minLargestFraction = initial.largestFraction;

    const peakStep = Math.round(2.1 / dtS);
    for (let s = 1; s <= steps; s++) {
      stepFlock(state, dtS, cfg);
      if (s === peakStep || (s > Math.round(3.0 / dtS) && s % 4 === 0)) {
        const m = measureFlock(state, linkRadiusM);
        if (m.components > maxComponents) maxComponents = m.components;
        if (m.largestFraction < minLargestFraction) minLargestFraction = m.largestFraction;
        if (s === peakStep) duringPerturbation = m;
      }
    }
    const recovered = measureFlock(state, linkRadiusM);
    return { initial, duringPerturbation, recovered, maxComponents, minLargestFraction };
  };

  return {
    seed,
    count,
    neighbors,
    metricRadiusM: calibratedRadius,
    dtS,
    steps,
    topological: runOne("topological"),
    metric: runOne("metric"),
  };
}
