// AABB 分轴碰撞 + 自动台阶
export function moveEntity(pos, vel, dt, radius, height, colliders, stepUp = 0.45) {
  let grounded = false;
  let hitWall = false;
  const eps = 0.001;

  const overlaps = (c) =>
    pos.x + radius > c.x0 && pos.x - radius < c.x1 &&
    pos.y + height > c.y0 && pos.y < c.y1 &&
    pos.z + radius > c.z0 && pos.z - radius < c.z1;

  // X / Z 轴
  for (const axis of ['x', 'z']) {
    pos[axis] += vel[axis] * dt;
    for (const c of colliders) {
      if (!overlaps(c)) continue;
      const top = c.y1;
      if (top - pos.y <= stepUp && top - pos.y > 0 && vel.y <= 0.01) {
        // 台阶：确认头顶无遮挡后抬升
        const oldY = pos.y;
        pos.y = top + eps;
        let blocked = false;
        for (const c2 of colliders) {
          if (c2 === c) continue;
          if (pos.x + radius > c2.x0 && pos.x - radius < c2.x1 &&
              pos.y + height > c2.y0 && pos.y < c2.y1 &&
              pos.z + radius > c2.z0 && pos.z - radius < c2.z1) { blocked = true; break; }
        }
        if (!blocked) { grounded = true; continue; }
        pos.y = oldY;
      }
      hitWall = true;
      if (vel[axis] > 0) pos[axis] = c[axis + '0'] - radius - eps;
      else if (vel[axis] < 0) pos[axis] = c[axis + '1'] + radius + eps;
      vel[axis] = 0;
    }
  }

  // Y 轴
  pos.y += vel.y * dt;
  for (const c of colliders) {
    if (!overlaps(c)) continue;
    if (vel.y <= 0) { pos.y = c.y1 + eps; grounded = true; }
    else pos.y = c.y0 - height - eps;
    vel.y = 0;
  }
  if (pos.y <= 0) { pos.y = 0; if (vel.y <= 0) { grounded = true; vel.y = 0; } }

  return { grounded, hitWall };
}

// 射线 vs AABB（slab 法），返回最近命中距离或 Infinity
export function rayBox(ox, oy, oz, dx, dy, dz, c) {
  let tmin = 0, tmax = Infinity;
  const o = [ox, oy, oz], d = [dx, dy, dz];
  const lo = [c.x0, c.y0, c.z0], hi = [c.x1, c.y1, c.z1];
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-8) {
      if (o[i] < lo[i] || o[i] > hi[i]) return Infinity;
    } else {
      let t1 = (lo[i] - o[i]) / d[i];
      let t2 = (hi[i] - o[i]) / d[i];
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return Infinity;
    }
  }
  return tmin;
}

export function raycastWorld(origin, dir, colliders, maxDist = 200) {
  let best = maxDist;
  for (const c of colliders) {
    const t = rayBox(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, c);
    if (t < best) best = t;
  }
  return best < maxDist ? best : null;
}

export function raySphere(ox, oy, oz, dx, dy, dz, cx, cy, cz, r) {
  const lx = cx - ox, ly = cy - oy, lz = cz - oz;
  const tca = lx * dx + ly * dy + lz * dz;
  if (tca < 0) return Infinity;
  const d2 = lx * lx + ly * ly + lz * lz - tca * tca;
  if (d2 > r * r) return Infinity;
  return tca - Math.sqrt(r * r - d2);
}

// 视线检测
export function hasLOS(a, b, colliders) {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
  const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (dist < 0.01) return true;
  const t = raycastWorld(a, { x: dx / dist, y: dy / dist, z: dz / dist }, colliders, dist);
  return t === null;
}