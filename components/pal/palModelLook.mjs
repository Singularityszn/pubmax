import { PAL_COAT_COLOURS, PAL_GLOW_COLOURS } from "../../lib/palLookColours.mjs";
import { drink } from "./palDrinks.mjs";
import { capsule, cloth, cylinder, disc, dome, engine as THREE, FLAT, group, part, sphere, torus, wire } from "./palShapes.mjs";

// Recolours and dresses the original models at run time. The GLB files never change.
// All positions are in the model's own space, facing the viewer: x right, y up, z forward.

/** Eyes, head top and neck, measured on each original model. Angles are in degrees. */
const FIT = {
  robin: { eyes: [[-0.07, 0.164, 0.392], [0.189, 0.156, 0.354]], lens: 0.075, hat: [0.02, 0.375, 0.07, 0.225, 0, 0], neck: [0.015, 0.03, 0.07, 0.36, 0.375], drink: [0.36, -0.49, 0.36] },
  greyhound: { eyes: [[-0.185, 0.307, 0.188], [-0.014, 0.293, 0.261]], lens: 0.055, hat: [-0.045, 0.42, 0.06, 0.135, 0, -20], neck: [-0.01, 0.03, -0.01, 0.175, 0.18], drink: [0.3, -0.5, 0.38] },
  cat: { eyes: [[-0.251, 0.167, 0.302], [0.01, 0.165, 0.331]], lens: 0.075, hat: [-0.09, 0.385, 0.09, 0.17, 0, 0], neck: [-0.08, -0.03, 0.085, 0.285, 0.265], drink: [0.26, -0.48, 0.4] },
  fox: { eyes: [[-0.229, 0.08, 0.364], [-0.044, 0.015, 0.366]], lens: 0.055, hat: [-0.08, 0.27, 0.17, 0.15, -19, 0], neck: [-0.14, -0.11, 0.09, 0.175, 0.21], drink: [0.22, -0.54, 0.36] },
  pigeon: { eyes: [[-0.207, 0.275, 0.206], [0.026, 0.23, 0.289]], lens: 0.065, hat: [-0.02, 0.425, 0.05, 0.185, -4, -18], neck: [-0.015, 0.06, 0.02, 0.275, 0.265], drink: [0.32, -0.49, 0.32] },
  badger: { eyes: [[-0.126, 0.102, 0.361], [0.125, 0.141, 0.349]], lens: 0.065, hat: [-0.03, 0.42, 0.09, 0.165, 7, 0], neck: [0, -0.09, 0.045, 0.315, 0.3], drink: [0.4, -0.49, 0.3] },
  corgi: { eyes: [[-0.204, 0.02, 0.417], [-0.006, 0.017, 0.41]], lens: 0.06, hat: [-0.105, 0.23, 0.2, 0.145, 0, 0], neck: [-0.12, -0.18, 0.11, 0.245, 0.27], drink: [0.24, -0.46, 0.4] },
};
FIT.hound = FIT.greyhound;

// Hue in turns, then how much of the original saturation to keep.
const GLOW = { gin: [0.43, 0.85], rum: [0.06, 1], whisky: [0.125, 1.05], brandy: [0.93, 0.95], vodka: [0.6, 0.55] };
const EYES = { green: [0.33, 0.9], gold: [0.13, 1.05], violet: [0.75, 0.75], rose: [0.94, 0.75] };
const FINISH = { hologram: 0, chrome: 1, glass: 2 };

const PAL_TINT = /* glsl */ `
uniform vec4 palCoat; uniform vec3 palGlow; uniform vec3 palEyes; uniform float palFinish;
vec3 palHsv(vec3 c) {
  vec4 p = mix(vec4(c.bg, -1.0, 2.0 / 3.0), vec4(c.gb, 0.0, -1.0 / 3.0), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + 1e-6)), d / (q.x + 1e-6), q.x);
}
vec3 palRgb(vec3 c) {
  return c.z * mix(vec3(1.0), clamp(abs(fract(c.xxx + vec3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0), c.y);
}
// The family has three parts: a warm glow, bright cyan eyes and a dark coat. Pale markings are none of them.
vec4 palTint(vec3 linear) {
  vec3 s = pow(max(linear, vec3(0.0)), vec3(1.0 / 2.2));
  vec3 hsv = palHsv(s);
  float saturated = smoothstep(0.35, 0.5, hsv.y);
  float warm = smoothstep(0.1, 0.24, s.r - s.b) * smoothstep(0.24, 0.36, hsv.y);
  float cyan = smoothstep(0.15, 0.35, min(s.g, s.b) - s.r) * smoothstep(0.38, 0.55, hsv.z) * saturated;
  float coat = (1.0 - warm) * (1.0 - cyan) * (1.0 - smoothstep(0.42, 0.62, hsv.z));
  vec3 result = mix(s, palCoat.rgb * clamp(0.72 + hsv.z * 1.75, 0.6, 1.35), coat * palCoat.a);
  float fromCoral = fract(hsv.x - 0.01 + 0.5) - 0.5;
  result = mix(result, palRgb(vec3(fract(palGlow.x + fromCoral * 0.6), min(1.0, hsv.y * palGlow.y), hsv.z)), warm * palGlow.z);
  result = mix(result, palRgb(vec3(palEyes.x, min(1.0, hsv.y * palEyes.y), hsv.z)), cyan * palEyes.z);
  return vec4(pow(result, vec3(2.2)), coat);
}`;

const PAL_LIGHT = /* glsl */ `
#ifdef USE_EMISSIVEMAP
  vec4 palPart = palTint(texture2D(emissiveMap, vEmissiveMapUv).rgb);
  // A pale coat needs its own soft light, because the original art paints its shading in the dark.
  float palForm = mix(0.5, 1.02, 0.5 + 0.5 * dot(normal, normalize(vec3(0.35, 0.8, 0.5))));
  totalEmissiveRadiance *= palPart.rgb * mix(1.0, palForm, palPart.a * palCoat.a);
  float palRim = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 2.4);
  if (palFinish > 1.5) {
    vec3 pearl = 0.5 + 0.5 * cos(6.2832 * (normal.x * 0.45 + normal.y * 0.6 + vec3(0.0, 0.33, 0.67)));
    totalEmissiveRadiance += pearl * (palRim * 0.55 + 0.05) * palPart.a;
  } else if (palFinish > 0.5) {
    float sky = smoothstep(-0.05, 0.12, normal.y) * (1.0 - smoothstep(0.35, 0.95, normal.y));
    float glint = pow(max(0.0, dot(normal, normalize(vec3(-0.45, 0.6, 0.65)))), 22.0);
    totalEmissiveRadiance += (vec3(0.62, 0.72, 0.8) * sky * 0.17 + vec3(palRim * 0.28 + glint * 0.75)) * palPart.a;
  }
#endif`;

function recolour(material) {
  const uniforms = {
    palCoat: { value: new THREE.Vector4() },
    palGlow: { value: new THREE.Vector3() },
    palEyes: { value: new THREE.Vector3() },
    palFinish: { value: 0 },
  };
  const lightBack = material.onBeforeCompile;
  material.onBeforeCompile = (shader) => {
    lightBack.call(material, shader);
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${PAL_TINT}`)
      .replace("#include <map_fragment>", "#include <map_fragment>\ndiffuseColor.rgb = palTint(diffuseColor.rgb).rgb;")
      .replace("#include <emissivemap_fragment>", PAL_LIGHT);
  };
  material.customProgramCacheKey = () => "pal-look";
  material.needsUpdate = true;
  return (look) => {
    const coat = PAL_COAT_COLOURS[look.coat];
    if (coat) {
      const colour = new THREE.Color(coat).convertLinearToSRGB();
      uniforms.palCoat.value.set(colour.r, colour.g, colour.b, 1);
    } else uniforms.palCoat.value.set(0, 0, 0, 0);
    const glow = GLOW[look.glow];
    uniforms.palGlow.value.set(...(glow ?? [0, 0]), glow ? 1 : 0);
    const eyes = EYES[look.eyes];
    uniforms.palEyes.value.set(...(eyes ?? [0, 0]), eyes ? 1 : 0);
    uniforms.palFinish.value = FINISH[look.finish] ?? 0;
    material.userData.palBack.set(PAL_GLOW_COLOURS[look.glow]);
  };
}

const radians = (degrees) => degrees * Math.PI / 180;

// Every hat is drawn for a head one unit wide at the brim.
const HATS = {
  "flat-cap": () => {
    const tweed = cloth("#94805f");
    const peak = cylinder(0.86, 0.9, 0.09, 40, { from: -1.15, sweep: 2.3 });
    return group(
      part(sphere(1), tweed, [0, 0.3, -0.02], [0.14, 0, 0], [1.3, 0.56, 1.3]),
      part(peak, cloth("#6f5d45"), [0, 0.16, 0.6], [0.26, 0, 0], [1.2, 1, 1.15]),
      part(sphere(0.09), cloth("#6f5d45"), [0, 0.86, -0.05], [0, 0, 0], [1, 0.6, 1]),
    );
  },
  "bobble-hat": () => {
    const wool = cloth("#c8443c");
    const cream = cloth("#efe3cb");
    return group(
      part(dome(1.04), wool, [0, 0.12, 0], [0, 0, 0], [1, 1.02, 1]),
      part(torus(1.02, 0.17), cream, [0, 0.12, 0], FLAT, [1, 1, 1.15]),
      part(torus(0.86, 0.055), cream, [0, 0.72, 0], FLAT),
      part(sphere(0.3), cream, [0, 1.36, 0]),
    );
  },
  bowler: () => {
    const felt = cloth("#3b3440", { glow: 0.5 });
    return group(
      part(cylinder(0.93, 0.98, 0.45, 40), felt, [0, 0.27, 0]),
      part(dome(0.93), felt, [0, 0.48, 0], [0, 0, 0], [1, 0.62, 1]),
      part(torus(1.18, 0.09), felt, [0, 0.07, 0], FLAT, [1, 1, 0.8]),
      part(cylinder(1.2, 1.1, 0.06, 40), felt, [0, 0.04, 0]),
      part(cylinder(0.97, 1, 0.17, 40, { open: true }), cloth("#b0603a"), [0, 0.2, 0]),
    );
  },
  "party-hat": () => {
    const height = 1.75;
    const dots = [];
    for (let index = 0; index < 11; index += 1) {
      const level = 0.14 + (index / 11) * 0.62;
      const angle = index * 2.4;
      const radius = 0.86 * (1 - level) + 0.02;
      dots.push(part(sphere(0.09), cloth(index % 2 ? "#ffd34d" : "#fdf4e3"), [Math.sin(angle) * radius, level * height, Math.cos(angle) * radius]));
    }
    return group(
      part(cylinder(0, 0.88, height, 40), cloth("#2f8f8a"), [0, height / 2, 0]),
      part(torus(0.87, 0.07), cloth("#ffd34d"), [0, 0.04, 0], FLAT),
      part(sphere(0.24), cloth("#ffd34d"), [0, height + 0.06, 0]),
      ...dots,
    );
  },
  crown: () => {
    const gold = cloth("#d9a429", { side: THREE.DoubleSide, glow: 0.38, roughness: 0.35 });
    const points = [];
    for (let index = 0; index < 6; index += 1) {
      const angle = (index / 6) * Math.PI * 2;
      const at = [Math.sin(angle) * 0.94, 0.62, Math.cos(angle) * 0.94];
      points.push(part(cylinder(0, 0.33, 0.62, 4), gold, at, [0, angle + Math.PI / 4, 0], [1, 1, 1]));
      points.push(part(sphere(0.1), cloth(index % 2 ? "#e2455a" : "#3aa7a0", { glow: 0.5 }), [at[0] * 1.03, 0.98, at[2] * 1.03]));
      points.push(part(sphere(0.09), cloth(index % 2 ? "#3aa7a0" : "#e2455a", { glow: 0.5 }), [Math.sin(angle) * 1.03, 0.2, Math.cos(angle) * 1.03]));
    }
    return group(
      part(cylinder(1, 0.98, 0.42, 40, { open: true }), gold, [0, 0.21, 0]),
      part(torus(1, 0.06), gold, [0, 0.02, 0], FLAT),
      ...points,
    );
  },
};

function halo([x, y, z, size, roll], look) {
  const lean = Math.sin(radians(roll)) * 0.17;
  return part(torus(Math.max(0.15, size * 0.85), 0.013), new THREE.MeshBasicMaterial({ color: PAL_GLOW_COLOURS[look.glow] }), [x - lean, y + 0.17, z], [Math.PI / 2 - 0.22, 0, 0]);
}

function hat(fit, look) {
  if (look.hat === "halo") return halo(fit.hat, look);
  const make = HATS[look.hat];
  if (!make) return null;
  const [x, y, z, size, roll, yaw] = fit.hat;
  const worn = make();
  worn.position.set(x, y, z);
  worn.rotation.set(radians(-5), radians(yaw), radians(roll), "ZYX");
  worn.scale.setScalar(size);
  return worn;
}

function glasses(fit, look) {
  if (look.glasses === "none") return null;
  const [left, right] = fit.eyes.map((eye) => new THREE.Vector3(...eye));
  const across = right.clone().sub(left);
  const gap = across.length();
  across.normalize();
  const forward = across.clone().cross(new THREE.Vector3(0, 1, 0)).normalize();
  const up = forward.clone().cross(across).normalize();
  const worn = new THREE.Group();
  worn.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(across, up, forward));
  worn.position.copy(left).add(right).multiplyScalar(0.5).addScaledVector(forward, 0.045);
  const half = gap / 2;
  const size = Math.min(fit.lens, half * 0.8);
  const shades = look.glasses === "shades";
  const frame = cloth(look.glasses === "monocle" ? "#d9a429" : shades ? "#2b2530" : "#e8c27a", { glow: 0.5, roughness: 0.4 });
  const lens = shades
    ? cloth("#141a26", { opacity: 0.94, glow: 0.8, roughness: 0.1 })
    : cloth("#dff6ff", { opacity: 0.16, roughness: 0.1 });
  for (const side of look.glasses === "monocle" ? [1] : [-1, 1]) {
    const x = side * half;
    const shape = shades ? [1.2, 0.92, 1] : [1, 1, 1];
    worn.add(part(torus(size, size * 0.13), frame, [x, 0, 0], [0, 0, 0], shape));
    worn.add(part(disc(size, 40), lens, [x, 0, 0], [0, 0, 0], shape));
    if (shades) worn.add(part(disc(size * 0.2, 20), cloth("#ffffff", { opacity: 0.4 }), [x - size * 0.42, size * 0.35, 0.003], [0, 0, 0.6], [1.9, 0.7, 1]));
    if (look.glasses === "monocle") {
      const chain = [[x + size, 0, 0], [x + size * 1.5, -size * 1.4, 0], [x + size * 1.1, -size * 2.8, -0.01]];
      worn.add(new THREE.Mesh(wire(chain, size * 0.05), frame));
    } else worn.add(part(cylinder(size * 0.1, size * 0.1, 0.2, 8), frame, [x + side * size * shape[0], 0, -0.1], FLAT));
  }
  if (look.glasses !== "monocle") {
    const inner = half - size * (shades ? 1.2 : 1);
    const bridge = [[-inner, 0.005, 0], [0, size * 0.3, 0.012], [inner, 0.005, 0]];
    worn.add(new THREE.Mesh(wire(bridge, size * 0.11), frame));
  }
  return worn;
}

function neck(fit, look) {
  if (look.neck === "none") return null;
  const [x, y, z, wide, deep] = fit.neck;
  const front = z + deep;
  const band = (tube, material, height = 1, tilt = 0.06) => part(torus(1, tube / wide), material, [x, y, z], [Math.PI / 2 + tilt, 0, 0], [wide, deep, wide * height]);
  if (look.neck === "scarf") {
    const wool = cloth("#2f6f8f");
    const stripe = cloth("#efe3cb");
    const thick = wide * 0.14 + 0.012;
    const tail = (offset, tilt, long) => group(
      part(capsule(thick * 0.72, long), wool, [0, -long / 2, 0], [0, 0, 0], [1.15, 1, 0.45]),
      part(cylinder(thick * 0.84, thick * 0.84, thick * 0.4, 20), stripe, [0, -long * 0.78, 0], [0, 0, 0], [1.02, 1, 0.47]),
    ).translateX(x + offset).translateY(y - thick * 0.6).translateZ(front + thick * 0.35).rotateZ(tilt).rotateX(-0.12);
    return group(band(thick, wool, 1.25, 0.16), part(sphere(thick * 1.05), wool, [x + wide * 0.28, y - thick * 0.2, front * 0.96]),
      tail(wide * 0.22, -0.16, 0.13), tail(wide * 0.36, 0.2, 0.09));
  }
  if (look.neck === "bow-tie") {
    const silk = cloth("#b3263f", { glow: 0.34 });
    const size = wide * 0.15 + 0.022;
    const wing = (side) => part(cylinder(0, size * 0.95, size * 1.7, 24), silk, [x + side * size * 0.85, y - 0.005, front + 0.028], [0, 0, side * Math.PI / 2], [1, 1, 0.5]);
    return group(band(0.009, cloth("#2b2530")), wing(1), wing(-1), part(sphere(size * 0.42), cloth("#8d1c31", { glow: 0.34 }), [x, y - 0.005, front + 0.04]));
  }
  return group(band(0.02, cloth("#7a4527", { glow: 0.4 })), part(torus(0.022, 0.006), cloth("#d9a429", { glow: 0.5 }), [x, y - 0.028, front + 0.018]),
    part(cylinder(0.036, 0.036, 0.01, 28), cloth("#d9a429", { glow: 0.5 }), [x, y - 0.075, front + 0.02], [Math.PI / 2 - 0.1, 0, 0]));
}

function disposeWorn(worn) {
  worn.traverse((object) => {
    object.geometry?.dispose();
    object.material?.dispose();
  });
}

/** Dresses a loaded model. `parts` are the renderer's own classes from three. `model` faces +x, so its accessories sit in `body`, which faces the viewer. */
export function createPalLook(parts, model, body) {
  Object.assign(THREE, parts);
  const paint = [];
  model.traverse((object) => {
    if (object.isMesh && object.material.emissiveMap) paint.push(recolour(object.material));
  });
  let worn = null;
  let dressed = "";
  return {
    apply(look) {
      for (const colour of paint) colour(look);
      const wearing = [look.species, look.hat, look.glasses, look.neck, look.drink, look.hat === "halo" ? look.glow : ""].join();
      if (wearing !== dressed) {
        dressed = wearing;
        if (worn) {
          worn.removeFromParent();
          disposeWorn(worn);
          worn = null;
        }
        const fit = FIT[look.species];
        const items = fit ? [hat(fit, look), glasses(fit, look), neck(fit, look), drink(fit.drink, look)].filter(Boolean) : [];
        if (items.length) {
          worn = group(...items);
          body.add(worn);
        }
      }
      // The frame is a circle cut close to the original art. Step back for a hat, and aside for a drink.
      const tall = look.hat !== "none";
      const drinking = look.drink !== "none";
      body.scale.setScalar(tall ? 0.84 : drinking ? 0.85 : 1);
      body.position.x = drinking ? -0.06 : 0;
      body.position.y = tall ? -0.075 : 0;
    },
    dispose() {
      if (worn) disposeWorn(worn);
    },
  };
}
