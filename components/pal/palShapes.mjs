/**
 * The parts of three that the renderer already loaded. It hands them over when
 * a Pal is dressed. Importing three here, or using its shape classes, would add
 * about 28 KB to the script that every Pal downloads, dressed or not.
 */
export const engine = {};

/** `at(i, j)` returns a position, then a normal. The i direction crossed with the j direction faces out. */
function surface(rows, columns, at, into) {
  const start = into.position.length / 3;
  for (let i = 0; i <= rows; i += 1) {
    for (let j = 0; j <= columns; j += 1) {
      const [x, y, z, nx, ny, nz] = at(i, j);
      into.position.push(x, y, z);
      into.normal.push(nx, ny, nz);
      if (i === rows || j === columns) continue;
      const a = start + i * (columns + 1) + j;
      const b = a + columns + 1;
      into.index.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
}

function build(fill) {
  const into = { position: [], normal: [], index: [] };
  fill(into);
  return new engine.BufferGeometry()
    .setAttribute("position", new engine.BufferAttribute(new Float32Array(into.position), 3))
    .setAttribute("normal", new engine.BufferAttribute(new Float32Array(into.normal), 3))
    .setIndex(new engine.BufferAttribute(new Uint16Array(into.index), 1));
}

/** Turns outlines of [radius, y, normalOut, normalUp] points round the y axis. Each outline runs top to bottom. */
const turned = (outlines, sides, from = 0, sweep = Math.PI * 2) => build((into) => {
  for (const outline of outlines) {
    surface(outline.length - 1, sides, (i, j) => {
      const [radius, y, out, up] = outline[i];
      const angle = from + (j / sides) * sweep;
      return [radius * Math.sin(angle), y, radius * Math.cos(angle), out * Math.sin(angle), up, out * Math.cos(angle)];
    }, into);
  }
});

const arc = (centre, y, radius, from, to, steps) => Array.from({ length: steps + 1 }, (_, i) => {
  const angle = from + (i / steps) * (to - from);
  return [centre + radius * Math.sin(angle), y + radius * Math.cos(angle), Math.sin(angle), Math.cos(angle)];
});

export const sphere = (radius, sides = 24, steps = 16) => turned([arc(0, 0, radius, 0, Math.PI, steps)], sides);
export const dome = (radius) => turned([arc(0, 0, radius, 0, Math.PI / 2, 16)], 32);
/** A ring that faces the viewer. */
export const torus = (radius, tube) => turned([arc(radius, 0, tube, 0, Math.PI * 2, 12)], 48).rotateX(Math.PI / 2);
export const disc = (radius, sides) => turned([[[0, 0, 0, 1], [radius, 0, 0, 1]]], sides).rotateX(Math.PI / 2);
export const capsule = (radius, length) => turned([[
  ...arc(0, length / 2, radius, 0, Math.PI / 2, 6), ...arc(0, -length / 2, radius, Math.PI / 2, Math.PI, 6),
]], 16);

export function cylinder(top, bottom, height, sides, { open = false, from, sweep } = {}) {
  const slope = Math.hypot(height, bottom - top);
  const out = height / slope;
  const up = (bottom - top) / slope;
  const y = height / 2;
  const wall = [[top, y, out, up], [bottom, -y, out, up]];
  const caps = open ? [] : [[[0, y, 0, 1], [top, y, 0, 1]], [[bottom, -y, 0, -1], [0, -y, 0, -1]]];
  return turned([wall, ...caps], sides, from, sweep);
}

/** A wire through three points that lie almost flat to the viewer. */
export const wire = ([a, b, c], radius) => build((into) => {
  const along = (t) => a.map((_, k) => a[k] * (1 - t) * (1 - 2 * t) + b[k] * 4 * t * (1 - t) + c[k] * t * (2 * t - 1));
  surface(8, 18, (i, j) => {
    const t = j / 18;
    const [x, y, z] = along(t);
    const [before, after] = [along(t - 0.01), along(t + 0.01)];
    const length = Math.hypot(after[0] - before[0], after[1] - before[1]);
    const angle = (i / 8) * Math.PI * 2;
    const nx = -Math.cos(angle) * (after[1] - before[1]) / length;
    const ny = Math.cos(angle) * (after[0] - before[0]) / length;
    const nz = Math.sin(angle);
    return [x + nx * radius, y + ny * radius, z + nz * radius, nx, ny, nz];
  }, into);
});

/** A round bowl, open at the top. `from` is the angle of its rim. */
export const bowl = (radius, from) => turned([arc(0, 0, radius, from, Math.PI, 14)], 32);

// The scene's lights are set for the original art, so a plain material needs more of them.
export function cloth(hex, options = {}) {
  const colour = new engine.Color(hex);
  return new engine.MeshStandardMaterial({
    color: colour.clone().multiplyScalar(options.lit ?? 2.1), emissive: colour, emissiveIntensity: options.glow ?? 0.24,
    roughness: options.roughness ?? 0.85, metalness: 0, side: options.side ?? engine.FrontSide,
    transparent: options.opacity !== undefined, opacity: options.opacity ?? 1,
  });
}
export const part = (geometry, material, position = [0, 0, 0], rotation = [0, 0, 0], scale = [1, 1, 1]) => {
  const mesh = new engine.Mesh(geometry, material);
  mesh.position.set(...position);
  mesh.rotation.set(...rotation);
  mesh.scale.set(...scale);
  return mesh;
};
export const group = (...parts) => new engine.Group().add(...parts);
export const FLAT = [Math.PI / 2, 0, 0];
