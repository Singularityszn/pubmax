// The original art paints only the front of each Pal and leaves the back blank.
// This lights the back with the same circuit lines. It must not import three.

const VARYING = "varying vec3 vPalPlace; varying vec3 vPalFacing;";

const LINES = /* glsl */ `
${VARYING}
uniform vec3 palBackGlow; uniform vec4 palBackFrame;
float palTrack(vec2 p, vec2 a, vec2 b) {
  vec2 along = b - a;
  return length(p - a - along * clamp(dot(p - a, along) / dot(along, along), 0.0, 1.0));
}
float palNode(vec2 p, vec2 at) { return abs(length(p - at) - 0.014) + 0.001; }
float palCircuit(vec2 p) {
  p.x = abs(p.x);
  float ring = min(abs(length(p) - 0.085), abs(length(p) - 0.055) + 0.003);
  float up = min(palTrack(p, vec2(0.0, 0.085), vec2(0.0, 0.33)), palNode(p, vec2(0.0, 0.345)));
  float inner = min(min(palTrack(p, vec2(0.032, 0.079), vec2(0.032, 0.2)), palTrack(p, vec2(0.032, 0.2), vec2(0.07, 0.238))),
    min(palTrack(p, vec2(0.07, 0.238), vec2(0.07, 0.28)), palNode(p, vec2(0.07, 0.294))));
  float shoulder = min(min(palTrack(p, vec2(0.06, 0.06), vec2(0.12, 0.12)), palTrack(p, vec2(0.12, 0.12), vec2(0.12, 0.17))), palNode(p, vec2(0.12, 0.184)));
  float side = min(min(palTrack(p, vec2(0.085, 0.0), vec2(0.15, 0.0)), palTrack(p, vec2(0.15, 0.0), vec2(0.195, 0.045))), palNode(p, vec2(0.205, 0.055)));
  float hip = min(min(palTrack(p, vec2(0.06, -0.06), vec2(0.115, -0.115)), palTrack(p, vec2(0.115, -0.115), vec2(0.18, -0.115))), palNode(p, vec2(0.194, -0.115)));
  float down = min(min(palTrack(p, vec2(0.0, -0.085), vec2(0.0, -0.17)), palTrack(p, vec2(0.0, -0.17), vec2(0.05, -0.22))), palNode(p, vec2(0.06, -0.23)));
  return min(min(min(ring, up), min(inner, shoulder)), min(min(side, hip), down));
}`;

const GLOW = /* glsl */ `
  float palBehind = smoothstep(0.2, 0.55, -normalize(vPalFacing).x) * smoothstep(0.02, -0.08, vPalPlace.x - palBackFrame.x);
  float palLine = palCircuit((vPalPlace.zy - palBackFrame.zy) / palBackFrame.w);
  float palSharp = max(fwidth(palLine), 0.0015);
  float palLit = palBehind * (1.0 - smoothstep(0.0045, 0.0045 + palSharp, palLine));
  float palHaze = palBehind * exp(-palLine * 42.0);
  float palEdge = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 2.6) * palBehind;
  // Light shows on a dark coat. On a pale one it would only wash the colour out.
  float palDark = 1.0 - smoothstep(0.02, 0.3, max(max(totalEmissiveRadiance.r, totalEmissiveRadiance.g), totalEmissiveRadiance.b));
  diffuseColor.rgb *= 1.0 - palLit;
  totalEmissiveRadiance = mix(totalEmissiveRadiance + palBackGlow * palHaze * mix(0.06, 0.3, palDark), palBackGlow, palLit);
  totalEmissiveRadiance += vec3(0.05, 0.3, 0.34) * palEdge * palDark;`;

/** Where the back sits: its middle, and the height that the lines scale to. The model faces +x. */
function measure(geometry) {
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox;
  const height = max.y - min.y;
  const middle = min.y + height * 0.36;
  const place = geometry.attributes.position;
  const facing = geometry.attributes.normal;
  // Measured at the shoulders, above every tail.
  let left = Infinity;
  let right = -Infinity;
  for (let index = 0; index < place.count; index += 1) {
    const level = (place.getY(index) - min.y) / height;
    if (facing.getX(index) > -0.6 || level < 0.52 || level > 0.62) continue;
    left = Math.min(left, place.getZ(index));
    right = Math.max(right, place.getZ(index));
  }
  return [(min.x + max.x) / 2, middle, left < right ? (left + right) / 2 : (min.z + max.z) / 2, height];
}

/** Adds the lines to each painted mesh. `material.userData.palBack` is their colour. */
export function lightPalBack(model, { Color, Vector4 }) {
  model.traverse((object) => {
    if (!object.isMesh || !object.geometry.attributes.normal) return;
    const colour = new Color("#ff6a5c");
    const frame = new Vector4(...measure(object.geometry));
    object.material.userData.palBack = colour;
    object.material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, { palBackGlow: { value: colour }, palBackFrame: { value: frame } });
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>\n${VARYING}`)
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvPalPlace = position; vPalFacing = normal;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\n${LINES}`)
        .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>\n${GLOW}`);
    };
    object.material.customProgramCacheKey = () => "pal-back";
  });
}
