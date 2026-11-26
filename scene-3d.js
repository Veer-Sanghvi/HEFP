// HEFP 3D scene: a procedural inline-4 engine (block, head, valve cover, oil
// pan) carrying a cast-iron 4-into-1 exhaust manifold, downpipe and a stainless
// heat shield, lit as a studio piece. The manifold's surface colour is a heat
// ramp evaluated per vertex from the page's live 1D model: each vertex carries
// a "heat" coordinate (1 at the exhaust ports, falling along the flow path to
// about 0 at the outlet flange) and the shader maps it to a temperature anchored
// so the runner wall reads exactly the model's outer surface temperature Ts.
// Exhaust pulses (firing order 1-3-4-2), underhood air streaks (speed from the
// outer convection coefficient h2) and radiative rays (rate from emissivity and
// Ts) are illustrative; nothing here is a CFD result. The physics stays in
// thermal.js: this file only reads the sliders and calls HEFP.solveSteadyState
// for the bare case, exactly as app.js does for the TBC case.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const LIME = 0xC6F432;
const HAZ_LOW = 311, HAZ_HIGH = 450; // the paper's autoignition band, deg C
const T_MIN = 20, T_MAX = 800;         // legend span, deg C
// heat ramp over temperature; the legend's CSS gradient is built from the same list
const RAMP = [[20, 0x2b2e34], [150, 0x3b383a], [311, 0x5a1c0e], [450, 0xb5340f], [600, 0xff7a14], [800, 0xffe27a]];
const H_REF = 0.75;                    // heat coordinate whose temperature equals the model's Ts (mid runner)
const FIRING_ORDER = [0, 2, 3, 1];     // 1-3-4-2, zero-indexed
const FIRING_INTERVAL = 0.42;          // s, illustrative idle cadence

// ---- geometry constants (mm) ----
const BLOCK_W = 400, BLOCK_D = 200, BLOCK_H = 200;
const HEAD_H = 80, HEAD_Z0 = BLOCK_H, HEAD_Z1 = BLOCK_H + HEAD_H;
const PORT_X = [-135, -45, 45, 135], PORT_Z = 240, PORT_R = 22, RUN_R = 23;
const FACE_Y = BLOCK_D / 2;            // exhaust face of the head
const FLOOR_Z = -76;

const X_AXIS = new THREE.Vector3(1, 0, 0), Y_AXIS = new THREE.Vector3(0, 1, 0), Z_AXIS = new THREE.Vector3(0, 0, 1);

export function tempToColor(T) {
  const c = new THREE.Color();
  if (T <= RAMP[0][0]) return c.setHex(RAMP[0][1]);
  for (let i = 0; i < RAMP.length - 1; i++) {
    const [t0, c0] = RAMP[i], [t1, c1] = RAMP[i + 1];
    if (T <= t1) return c.setHex(c0).lerp(new THREE.Color(c1), (T - t0) / (t1 - t0));
  }
  return c.setHex(RAMP[RAMP.length - 1][1]);
}
const fmtT = (T) => `${T.toFixed(1)} °C`;
function bandText(T) {
  if (T > HAZ_HIGH) return "above the 450 °C band";
  if (T >= HAZ_LOW) return "inside the 311 to 450 °C autoignition band";
  return "below 311 °C";
}

function radialTexture(inner, outer, size = 128, hold = 0) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, inner);
  if (hold > 0) grad.addColorStop(hold, inner);
  grad.addColorStop(1, outer);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function grainTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 256;
  const g = c.getContext("2d"), img = g.createImageData(256, 256);
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < img.data.length; i += 4) { const v = 150 + rnd() * 105; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255; }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(4, 4); return t;
}
function rampTexture() {
  const n = 256, data = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const c = tempToColor(T_MIN + (i / (n - 1)) * (T_MAX - T_MIN));
    data[i * 4] = c.r; data[i * 4 + 1] = c.g; data[i * 4 + 2] = c.b; data[i * 4 + 3] = 1;
  }
  const t = new THREE.DataTexture(data, n, 1, THREE.RGBAFormat, THREE.FloatType);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

// ---- shape helpers ----
function roundedRect(w, h, r) {
  const s = new THREE.Shape();
  s.moveTo(-w / 2 + r, -h / 2);
  s.lineTo(w / 2 - r, -h / 2); s.absarc(w / 2 - r, -h / 2 + r, r, -Math.PI / 2, 0, false);
  s.lineTo(w / 2, h / 2 - r); s.absarc(w / 2 - r, h / 2 - r, r, 0, Math.PI / 2, false);
  s.lineTo(-w / 2 + r, h / 2); s.absarc(-w / 2 + r, h / 2 - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(-w / 2, -h / 2 + r); s.absarc(-w / 2 + r, -h / 2 + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}
function hole(x, y, r) { const p = new THREE.Path(); p.absarc(x, y, r, 0, Math.PI * 2, true); return p; }
// a rounded box with its own axis-aligned extrude; depth along +z from z=0
function roundedBox(w, d, h, r, bevel = 2) {
  return new THREE.ExtrudeGeometry(roundedRect(w, d, r), { depth: h - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 12 }).translate(0, 0, bevel);
}
// a plate standing in the X-Z plane (normal +y), thickness along +y from y=0
function plateXZ(shape, thick, curveSegments = 32) {
  const g = new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: true, bevelThickness: 1, bevelSize: 1, bevelSegments: 2, curveSegments });
  g.rotateX(Math.PI / 2); // extrude +z -> -y, flip below
  g.scale(1, -1, 1);
  g.computeVertexNormals();
  return g;
}
function withHeat(geo, fn) {
  const n = geo.attributes.position.count, a = new Float32Array(n), p = new THREE.Vector3();
  for (let i = 0; i < n; i++) { p.fromBufferAttribute(geo.attributes.position, i); a[i] = fn(i, p); }
  geo.setAttribute("heat", new THREE.BufferAttribute(a, 1));
  return geo;
}
const tubeHeat = (segs, rad, h0, h1) => (i) => { const t = Math.floor(i / (rad + 1)) / segs; return h0 + (h1 - h0) * t; };

export function buildScene(host) {
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const $ = (id) => document.getElementById(id);
  const canvas = host.querySelector("canvas") || host.appendChild(document.createElement("canvas"));
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.debug.checkShaderErrors = false;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  const scene = new THREE.Scene();

  // ---- live model state ----
  const state = { Tgas: 650, Tamb: 80, hOut: 35, h1: 180, eps: 0.85, Lm: 6, Lt: 350, TsTbc: 477.5, TsBare: 484.1, caseName: "tbc", running: true };
  const uTs = { value: state.TsTbc }, uSpread = { value: 0 }, uGlow = { value: 1.0 };
  const activeTs = () => (state.caseName === "bare" ? state.TsBare : state.TsTbc);
  // how far the illustrative gradient spreads around Ts: wider with a hotter gas,
  // never letting the ports exceed the gas temperature, zero once the engine is
  // off and the wall cools as one lump
  const spread = () => Math.max(0, Math.min(0.45 * (state.Tgas - state.Tamb), (state.Tgas - activeTs()) / 0.3));
  const tempAt = (h) => activeTs() + (h - H_REF) * spread();

  // ---- studio ----
  const key = new THREE.DirectionalLight(0xfff0dc, 2.0);
  key.position.set(520, 760, 980);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.radius = 4;
  key.shadow.bias = -0.0006;
  Object.assign(key.shadow.camera, { left: -620, right: 620, top: 620, bottom: -620, near: 200, far: 2800 });
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xbcd0ff, 1.5);
  rim.position.set(-760, -520, 520);
  scene.add(rim);
  const fill = new THREE.DirectionalLight(0xffffff, 0.4);
  fill.position.set(-300, 900, 200);
  scene.add(fill);
  const portGlow = new THREE.PointLight(0xff9a30, 0, 520, 2); // intensity follows Ts
  portGlow.position.set(0, 170, 250);
  scene.add(portGlow);

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(2400, 72),
    new THREE.MeshStandardMaterial({ color: 0x0d0d0f, roughness: 0.96, metalness: 0, transparent: true, alphaMap: radialTexture("#ffffff", "#000000", 512, 0.16), envMapIntensity: 0.08 })
  );
  floor.position.z = FLOOR_Z;
  floor.receiveShadow = true;
  scene.add(floor);
  const contact = new THREE.Mesh(new THREE.PlaneGeometry(900, 700), new THREE.MeshBasicMaterial({ map: radialTexture("rgba(0,0,0,0.8)", "rgba(0,0,0,0)"), transparent: true, depthWrite: false }));
  contact.position.set(20, 90, FLOOR_Z + 0.5);
  scene.add(contact);
  {
    // calibration grid, 100 mm cells, plus the engine footprint in lime
    const pts = [];
    for (let v = -1200; v <= 1200; v += 100) pts.push(v, -1200, FLOOR_Z + 1, v, 1200, FLOOR_Z + 1, -1200, v, FLOOR_Z + 1, 1200, v, FLOOR_Z + 1);
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    scene.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.045 })));
    const fp = [-210, -110, 210, -110, 210, 110, -210, 110].flatMap((v, i, a) => (i % 2 ? [] : [a[i], a[i + 1], FLOOR_Z + 1.2, a[(i + 2) % 8], a[(i + 3) % 8], FLOOR_Z + 1.2]));
    const fg = new THREE.BufferGeometry(); fg.setAttribute("position", new THREE.Float32BufferAttribute(fp, 3));
    scene.add(new THREE.LineSegments(fg, new THREE.LineBasicMaterial({ color: LIME, transparent: true, opacity: 0.14 })));
  }

  // ---- materials ----
  const grain = grainTexture();
  const ramp = rampTexture();
  const iron = new THREE.MeshStandardMaterial({ color: 0x2c2c2f, roughness: 0.78, metalness: 0.5, envMapIntensity: 0.9, roughnessMap: grain, bumpMap: grain, bumpScale: 1.6 });
  iron.onBeforeCompile = (s) => {
    s.uniforms.uTs = uTs; s.uniforms.uSpread = uSpread; s.uniforms.uGlow = uGlow; s.uniforms.uRamp = { value: ramp };
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float heat; varying float vHeat;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvHeat = heat;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying float vHeat; uniform float uTs, uSpread, uGlow; uniform sampler2D uRamp;
        float heatTemp(){ return uTs + (vHeat - ${H_REF.toFixed(3)}) * uSpread; }
        vec3 heatColor(float T){ return texture2D(uRamp, vec2(clamp((T - ${T_MIN.toFixed(1)}) / ${(T_MAX - T_MIN).toFixed(1)}, 0.0, 1.0), 0.5)).rgb; }`)
      .replace("#include <color_fragment>", "#include <color_fragment>\nfloat T_ = heatTemp(); vec3 hc = heatColor(T_);\ndiffuseColor.rgb = mix(diffuseColor.rgb, hc, 0.62);")
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.5, smoothstep(300.0, 700.0, T_));")
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += hc * uGlow * 0.55 * pow(smoothstep(330.0, 820.0, T_), 1.7);");
  };
  const blockMat = new THREE.MeshStandardMaterial({ color: 0x3a3b3f, roughness: 0.6, metalness: 0.55, envMapIntensity: 0.7, roughnessMap: grain, bumpMap: grain, bumpScale: 0.5 });
  const alu = new THREE.MeshStandardMaterial({ color: 0x8e9196, roughness: 0.46, metalness: 0.7, envMapIntensity: 0.8 });
  const crackle = new THREE.MeshPhysicalMaterial({ color: 0x1b1b1e, roughness: 0.62, metalness: 0.1, clearcoat: 0.35, clearcoatRoughness: 0.5 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x121214, roughness: 0.92, metalness: 0.05 });
  const graphite = new THREE.MeshStandardMaterial({ color: 0x242427, roughness: 0.34, metalness: 0.85, envMapIntensity: 0.9 });
  const steel = new THREE.MeshPhysicalMaterial({ color: 0xb9bdc3, roughness: 0.32, metalness: 0.95, envMapIntensity: 1.0, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false });
  const outlineMat = new THREE.MeshBasicMaterial({ color: LIME, side: THREE.BackSide, transparent: true, opacity: 0.9 });
  outlineMat.onBeforeCompile = (s) => { s.vertexShader = s.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\ntransformed += normal * 2.6;"); };

  // ---- parts registry ----
  // each part: a group (so the exploded view can move it as one), its pickable
  // meshes, lime outline clones, a label anchor, a role line and a temperature
  const parts = [];
  const pickMeshes = [];
  function part({ name, role, label = name, anchor, explode = [0, 0, 0], temp = null, minor = false, outline = true }) {
    const group = new THREE.Group();
    scene.add(group);
    const p = { name, role, label, group, meshes: [], outlines: [], anchor: new THREE.Object3D(), explode: new THREE.Vector3(...explode), temp, minor, hover: false };
    p.anchor.position.set(...anchor);
    group.add(p.anchor);
    p.add = (geo, mat, { pos, quat, rotX, castShadow = true, pick = true } = {}) => {
      const m = new THREE.Mesh(geo, mat);
      if (pos) m.position.copy(pos);
      if (quat) m.quaternion.copy(quat);
      if (rotX) m.rotation.x = rotX;
      m.castShadow = castShadow; m.receiveShadow = true;
      m.userData.part = p;
      group.add(m);
      p.meshes.push(m);
      if (pick) pickMeshes.push(m);
      if (outline) {
        const o = new THREE.Mesh(geo, outlineMat);
        o.position.copy(m.position); o.quaternion.copy(m.quaternion); o.visible = false;
        group.add(o); p.outlines.push(o);
      }
      return m;
    };
    parts.push(p);
    return p;
  }

  // block + oil pan + crank pulley
  const block = part({ name: "Engine block", role: "cast-iron block, coolant jacketed; outside the 1D wall model", anchor: [-200, 100, 100], outline: true });
  block.add(roundedBox(BLOCK_W, BLOCK_D, BLOCK_H, 10), blockMat);
  block.add(roundedBox(360, 164, 70, 14).translate(0, 0, -70), blockMat);
  block.add(new THREE.CylinderGeometry(68, 68, 26, 48).rotateZ(Math.PI / 2).translate(-BLOCK_W / 2 - 13, 0, 78), graphite);
  block.add(new THREE.CylinderGeometry(18, 18, 30, 24).rotateZ(Math.PI / 2).translate(-BLOCK_W / 2 - 15, 0, 78), rubber);
  [-150, -60, 30, 120].forEach((x) => block.add(new THREE.CylinderGeometry(16, 16, 3, 24).rotateX(Math.PI / 2).translate(x, FACE_Y + 1.2, 110), graphite, { pick: false }));
  block.add(new THREE.BoxGeometry(BLOCK_W + 2, BLOCK_D + 2, 3).translate(0, 0, HEAD_Z0 - 0.5), rubber, { pick: false }); // head gasket line

  // cylinder head with four exhaust port bosses on the +y face
  const head = part({ name: "Cylinder head", role: "aluminium head; exhaust gas leaves through four ports", anchor: [-202, 92, HEAD_Z1 - 12], explode: [0, 0, 70], minor: true });
  head.add(roundedBox(BLOCK_W, BLOCK_D, HEAD_H, 8).translate(0, 0, HEAD_Z0), alu);
  [-180, -90, 0, 90, 180].forEach((x) => head.add(new THREE.CylinderGeometry(7, 7, 6, 6).translate(x, 72, HEAD_Z1 + 3), graphite, { pick: false }));
  const ports = PORT_X.map((x, k) => {
    const pp = part({ name: `Exhaust port ${k + 1}`, label: `Port ${k + 1}`, role: "hot exhaust gas enters the manifold here (hottest wall)", anchor: [x, FACE_Y + 14, PORT_Z + 20], explode: [0, 0, 70], temp: () => tempAt(1.0), minor: k > 0 });
    pp.add(new THREE.CylinderGeometry(PORT_R + 6, PORT_R + 6, 13, 32).rotateX(Math.PI / 2).translate(x, FACE_Y + 6.5, PORT_Z), alu);
    pp.add(new THREE.CircleGeometry(PORT_R - 1, 32).rotateX(-Math.PI / 2).scale(1, -1, 1).translate(x, FACE_Y + 13.2, PORT_Z), new THREE.MeshBasicMaterial({ color: 0x050505 }), { castShadow: false, pick: false });
    return pp;
  });

  // valve cover and its gasket (the classic leak source)
  const cover = part({ name: "Valve cover", role: "rocker cover; its gasket is a classic oil leak source", anchor: [120, 70, HEAD_Z1 + 50], explode: [0, 0, 150] });
  cover.add(roundedBox(350, 140, 56, 16).translate(0, 0, HEAD_Z1 + 3), crackle);
  cover.add(roundedBox(356, 146, 4, 17, 1).translate(0, 0, HEAD_Z1), rubber, { pick: false });
  [-120, -40, 40, 120].forEach((x) => cover.add(new THREE.CylinderGeometry(6, 6, 5, 6).translate(x, 0, HEAD_Z1 + 61), graphite, { pick: false }));
  cover.add(new THREE.CylinderGeometry(14, 14, 8, 24).translate(130, 30, HEAD_Z1 + 62), graphite, { pick: false }); // oil fill cap

  // manifold gasket (graphite, between head face and flange)
  const gasket = part({ name: "Manifold gasket", role: "multi-layer steel gasket; seals the head-to-manifold joint", anchor: [190, FACE_Y + 13, PORT_Z], explode: [0, 50, 70], outline: true });
  {
    const shape = roundedRect(386, 70, 10);
    PORT_X.forEach((x) => shape.holes.push(hole(x, 0, PORT_R + 1)));
    gasket.add(plateXZ(shape, 3).translate(0, FACE_Y + 12.5, PORT_Z), rubber);
  }

  // the manifold: flange with bolts, four runners into a collector cone
  const manifold = part({ name: "Runner", role: "cast-iron runner; its outer wall is the surface the 1D model solves for", anchor: [0, 0, 0], explode: [0, 120, 70], temp: () => tempAt(H_REF) });
  const runnerCurves = [];
  const MERGE = new THREE.Vector3(14, 262, 104);
  {
    const shape = roundedRect(392, 74, 12);
    PORT_X.forEach((x) => shape.holes.push(hole(x, 0, PORT_R + 2)));
    [-182, -90, 0, 90, 182].forEach((x) => shape.holes.push(hole(x, 0, 6)));
    const g = plateXZ(shape, 14);
    g.translate(0, FACE_Y + 15.5, PORT_Z);
    withHeat(g, (i, p) => { const d = Math.min(...PORT_X.map((x) => Math.hypot(p.x - x, p.z - PORT_Z))); return 0.92 - Math.min(0.3, Math.max(0, d - PORT_R) / 70 * 0.3); });
    manifold.add(g, iron);
    [-182, -90, 0, 90, 182].forEach((x) => {
      const b = new THREE.CylinderGeometry(9, 9, 10, 6).rotateX(Math.PI / 2).translate(x, FACE_Y + 34.5, PORT_Z);
      withHeat(b, () => 0.62);
      manifold.add(b, graphite, { pick: false });
    });
    PORT_X.forEach((x, k) => {
      const inner = k === 1 || k === 2;
      const cut = k === 3; // runner 4 carries the section cut, so its first 72 mm is a straight pipe built below
      const end = MERGE.clone().add(new THREE.Vector3(x < 0 ? -20 : 20, 0, inner ? 18 : -18));
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(x, FACE_Y + (cut ? 92 : 20), PORT_Z),
        new THREE.Vector3(x, FACE_Y + (cut ? 112 : 92), PORT_Z - 4 + (inner ? 6 : 0)),
        new THREE.Vector3(x * 0.6, FACE_Y + 150, 196 + (inner ? 16 : 0)),
        new THREE.Vector3(x * 0.3 + 10, FACE_Y + 170, 146 + (inner ? 10 : -4)),
        end,
        end.clone().add(new THREE.Vector3(0, 0, -14)),
      ], false, "catmullrom", 0.35);
      runnerCurves.push(curve);
      const segs = 72, rad = 20;
      const g = new THREE.TubeGeometry(curve, segs, RUN_R, rad, false);
      withHeat(g, tubeHeat(segs, rad, cut ? 0.9 : 1.0, 0.5));
      manifold.add(g, iron);
      const collar = new THREE.CylinderGeometry(RUN_R + 6, RUN_R + 3, 14, 32).rotateX(Math.PI / 2).translate(x, FACE_Y + 36, PORT_Z);
      withHeat(collar, () => 0.97);
      manifold.add(collar, iron, { pick: false });
    });
  }
  manifold.anchor.position.copy(runnerCurves[3].getPoint(0.5));

  // Section A-A: the first 72 mm of runner 4 is a straight pipe with a wedge cut
  // out toward the camera, exposing the wall. The cast-iron wall thickness is
  // the L_metal slider at true scale; the TBC layer is the L_TBC slider drawn
  // ten times thicker, because 350 um on a 23 mm radius pipe is sub-pixel. The
  // overlay tag states both numbers and the magnification.
  const TBC_MAG = 10;
  const ceramic = new THREE.MeshStandardMaterial({ color: 0xd8cdb2, roughness: 0.92, metalness: 0.0, side: THREE.DoubleSide });
  const ironCut = iron.clone(); ironCut.side = THREE.DoubleSide; ironCut.onBeforeCompile = iron.onBeforeCompile;
  const CUT_X = PORT_X[3], CUT_Y0 = FACE_Y + 20, CUT_LEN = 72, CUT_DIR = Math.PI / 4, CUT_HALF = 0.62;
  const cutMeshes = [];
  const cutState = { Lm: NaN, Lt: NaN, tbc: null };
  function cutQuad(r0, r1, theta) {
    // a radial strip in the cut plane at angle theta, running the section's length
    const sx = Math.sin(theta), sz = Math.cos(theta);
    const pts = [r0 * sx, 0, r0 * sz, r1 * sx, 0, r1 * sz, r1 * sx, CUT_LEN, r1 * sz, r0 * sx, CUT_LEN, r0 * sz];
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.computeVertexNormals();
    return g;
  }
  function buildCutaway(Lm, Lt, withTbc) {
    if (cutState.Lm === Lm && cutState.Lt === Lt && cutState.tbc === withTbc) return;
    Object.assign(cutState, { Lm, Lt, tbc: withTbc });
    cutMeshes.forEach((m) => { manifold.group.remove(m); m.geometry.dispose(); const i = pickMeshes.indexOf(m); if (i >= 0) pickMeshes.splice(i, 1); });
    cutMeshes.length = 0;
    const rOut = RUN_R, rIn = RUN_R - Lm, rTbc = rIn - (withTbc ? Lt * TBC_MAG : 0);
    const th0 = CUT_DIR + CUT_HALF, thLen = Math.PI * 2 - 2 * CUT_HALF;
    const add = (geo, mat, heat) => {
      if (heat !== undefined) withHeat(geo, () => heat);
      geo.translate(CUT_X, CUT_Y0, PORT_Z);
      const m = manifold.add(geo, mat);
      cutMeshes.push(m);
      return m;
    };
    const shellTranslate = (geo) => geo.translate(0, CUT_LEN / 2, 0);
    add(shellTranslate(new THREE.CylinderGeometry(rOut, rOut, CUT_LEN, 56, 1, true, th0, thLen)), ironCut, 0.93);
    add(shellTranslate(new THREE.CylinderGeometry(rIn, rIn, CUT_LEN, 56, 1, true, th0, thLen)), withTbc ? ceramic : ironCut, 0.96);
    if (withTbc) add(shellTranslate(new THREE.CylinderGeometry(rTbc, rTbc, CUT_LEN, 56, 1, true, th0, thLen)), ceramic);
    [CUT_DIR - CUT_HALF, CUT_DIR + CUT_HALF].forEach((th) => {
      add(cutQuad(rIn, rOut, th), ironCut, 0.93);
      if (withTbc) add(cutQuad(rTbc, rIn, th), ceramic);
    });
    cutaway.anchor.position.set(CUT_X + Math.sin(CUT_DIR) * (rOut - Lm / 2), CUT_Y0 + CUT_LEN * 0.5, PORT_Z + Math.cos(CUT_DIR) * (rOut - Lm / 2));
    gasSide.anchor.position.set(CUT_X + Math.sin(CUT_DIR) * (rTbc - 6), CUT_Y0 + CUT_LEN * 0.72, PORT_Z + Math.cos(CUT_DIR) * (rTbc - 6));
    needsRender = true;
  }
  // label-only annotation anchors (no meshes of their own)
  const cutaway = part({ name: "Section A-A", role: "runner wall section: cast iron at true thickness, TBC drawn 10x", anchor: [0, 0, 0], explode: [0, 120, 70], outline: false });
  const gasSide = part({ name: "Gas side", role: "forced convection from the exhaust gas into the coating (h1)", anchor: [0, 0, 0], explode: [0, 120, 70], outline: false, minor: true });
  const airSide = part({ name: "Air side", role: "convection to underhood air (h2) plus radiation (emissivity) off the outer wall", anchor: runnerCurves[2].getPoint(0.42).add(new THREE.Vector3(0, 0, RUN_R)).toArray(), explode: [0, 120, 70], outline: false, minor: true });
  const collector = part({ name: "Collector", role: "four runners merge into one; the gas has already given up heat to the runner walls", anchor: [MERGE.x + 52, MERGE.y, MERGE.z - 34], explode: [0, 120, 70], temp: () => tempAt(0.44) });
  {
    const cone = new THREE.CylinderGeometry(34, 56, 62, 40).rotateX(Math.PI).translate(MERGE.x, MERGE.y, MERGE.z - 36);
    withHeat(cone, (i, p) => 0.38 + (p.z - (MERGE.z - 67)) / 62 * 0.12);
    collector.add(cone, iron);
  }
  // downpipe: down out of the collector, then back along the block to a flange
  const downpipe = part({ name: "Downpipe", role: "carries the gas aft; coolest part of the assembly", anchor: [0, 0, 0], explode: [0, 150, 30], temp: () => tempAt(0.2) });
  let downCurve;
  {
    const start = new THREE.Vector3(MERGE.x, MERGE.y, MERGE.z - 67);
    downCurve = new THREE.CatmullRomCurve3([
      start,
      start.clone().add(new THREE.Vector3(6, 2, -42)),
      start.clone().add(new THREE.Vector3(70, -14, -96)),
      start.clone().add(new THREE.Vector3(170, -34, -112)),
      start.clone().add(new THREE.Vector3(262, -46, -114)),
    ], false, "catmullrom", 0.4);
    const segs = 64, rad = 28;
    const g = new THREE.TubeGeometry(downCurve, segs, 34, rad, false);
    withHeat(g, tubeHeat(segs, rad, 0.38, 0.08));
    downpipe.add(g, iron);
    const shape = roundedRect(112, 112, 46);
    shape.holes.push(hole(0, 0, 34));
    for (let j = 0; j < 3; j++) { const a = j * Math.PI * 2 / 3 + Math.PI / 6; shape.holes.push(hole(Math.cos(a) * 46, Math.sin(a) * 46, 6)); }
    const fg = new THREE.ExtrudeGeometry(shape, { depth: 12, bevelEnabled: true, bevelThickness: 1, bevelSize: 1, bevelSegments: 2, curveSegments: 40 });
    withHeat(fg, () => 0.05);
    const endP = downCurve.getPoint(1), tan = downCurve.getTangent(1).normalize();
    downpipe.add(fg, iron, { pos: endP.clone().addScaledVector(tan, -12), quat: new THREE.Quaternion().setFromUnitVectors(Z_AXIS, tan) });
    downpipe.anchor.position.copy(downCurve.getPoint(0.55)).add(new THREE.Vector3(0, 36, 0));
  }

  // heat shield: a stamped stainless hood over the runners, drawn translucent so the runners stay visible
  const shield = part({ name: "Heat shield", role: "stamped stainless sheet; blocks radiation from the runners toward the oil path and cover", anchor: [40, FACE_Y + 92, 288], explode: [0, 230, 120], temp: null, minor: true });
  {
    const g = new THREE.CylinderGeometry(112, 112, 284, 56, 1, true, 0, Math.PI * 0.58);
    g.rotateZ(Math.PI / 2);        // axis along x
    g.rotateX(Math.PI / 2);        // open side faces the head
    g.translate(-52, FACE_Y + 86, 168);
    shield.add(g, steel);
    [-170, 66].forEach((x) => shield.add(new THREE.CylinderGeometry(5, 5, 26, 12).rotateX(Math.PI / 2).translate(x, FACE_Y + 86 + 108, 168 + 6), graphite, { pick: false }));
  }

  // oil leak path: from the valve cover gasket, across the head ledge, over the flange onto runner 2
  const landing = runnerCurves[1].getPoint(0.14).add(new THREE.Vector3(0, 0, RUN_R));
  const oilCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-45, 72, HEAD_Z1 + 1),
    new THREE.Vector3(-45, 86, HEAD_Z1 + 0.5),
    new THREE.Vector3(-45, FACE_Y + 1, HEAD_Z1 - 2),
    new THREE.Vector3(-45, FACE_Y + 2, PORT_Z + 38),
    new THREE.Vector3(-45, FACE_Y + 30, PORT_Z + 38),
    landing,
  ], false, "catmullrom", 0.5);
  const oil = part({ name: "Oil leak path", role: "where leaked oil would run and land; hot-surface ignition needs no spark", anchor: landing.toArray(), explode: [0, 0, 0], temp: () => tempAt(0.95), outline: false });
  const oilMat = new THREE.MeshPhysicalMaterial({ color: 0x8a5a12, roughness: 0.15, metalness: 0, clearcoat: 1, transparent: true, opacity: 0.9, emissive: 0x3a2200, emissiveIntensity: 0.4 });
  oil.add(new THREE.TubeGeometry(oilCurve, 48, 2.2, 10, false), oilMat, { castShadow: false });
  const dropTex = radialTexture("rgba(255,190,80,0.95)", "rgba(255,150,40,0)");
  const drops = [0, 0.33, 0.66].map((phase) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: dropTex, transparent: true, depthWrite: false, opacity: 0.9 }));
    s.scale.set(12, 12, 1); oil.group.add(s);
    return { s, t: phase };
  });
  const sizzle = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTexture("rgba(255,210,120,0.95)", "rgba(255,120,30,0)"), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
  sizzle.scale.set(60, 60, 1); sizzle.position.copy(landing); oil.group.add(sizzle);
  let sizzleLife = 0;

  // ---- exhaust pulses and port flashes ----
  const pulseTex = radialTexture("rgba(255,200,120,1)", "rgba(255,120,30,0)");
  const flashes = PORT_X.map((x) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: pulseTex, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, opacity: 0 }));
    s.scale.set(90, 90, 1); s.position.set(x, FACE_Y + 30, PORT_Z); manifold.group.add(s);
    return { s, life: 0 };
  });
  const pulses = Array.from({ length: 28 }, () => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: pulseTex, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, opacity: 0 }));
    s.scale.set(44, 44, 1); s.visible = false; scene.add(s);
    return { s, active: false, t: 0, cyl: 0 };
  });
  function spawnPulse(cyl) {
    const p = pulses.find((q) => !q.active);
    if (!p) return;
    p.active = true; p.t = 0; p.cyl = cyl; p.s.visible = true;
  }
  const pulseColor = new THREE.Color();
  function pulsePos(p, t) {
    // t 0..1 along the runner, 1..2 down the collector and downpipe
    if (t < 1) return runnerCurves[p.cyl].getPointAt(Math.min(t, 0.999));
    const u = Math.min(t - 1, 0.999);
    if (u < 0.2) return new THREE.Vector3().lerpVectors(MERGE, downCurve.getPoint(0), u / 0.2);
    return downCurve.getPointAt((u - 0.2) / 0.8);
  }

  // ---- underhood air: faint streamlines along the crank axis, streaks whose speed follows h2 ----
  const streaks = [];
  {
    const lineMat = new THREE.LineBasicMaterial({ color: 0x58a6ff, transparent: true, opacity: 0.08 });
    const streakMat = new THREE.LineBasicMaterial({ color: 0x7fb8ff, transparent: true, opacity: 0.6 });
    const seeds = [[160, 60], [230, 130], [150, 330], [250, 300], [320, 200], [340, 70], [300, 340], [380, 150], [200, 400]];
    seeds.forEach(([y0, z0], k) => {
      const pts = [];
      for (let x = -520; x <= 520; x += 104) {
        const near = Math.exp(-((x / 220) ** 2));
        pts.push(new THREE.Vector3(x, y0 + 46 * near * (y0 < 260 ? 1 : 0.5) + 16 * Math.sin(x / 260 + k), z0 + 22 * Math.sin(x / 300 + k * 1.7) + 30 * near * (z0 > 200 ? 1 : 0)));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(60)), lineMat));
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
      const line = new THREE.Line(geo, streakMat.clone()); scene.add(line);
      streaks.push({ curve, geo, line, t: (k * 0.37) % 1 });
    });
  }

  // ---- radiative rays: short lines leaving the manifold surface, rate from eps and Ts ----
  const rays = Array.from({ length: 60 }, () => {
    const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    const mat = new THREE.LineBasicMaterial({ color: 0xffcf8a, transparent: true, opacity: 0 });
    const line = new THREE.Line(geo, mat); scene.add(line);
    return { line, geo, mat, active: false, life: 0, origin: new THREE.Vector3(), dir: new THREE.Vector3() };
  });
  const rayCurves = [...runnerCurves, downCurve];
  function spawnRay() {
    const r = rays.find((q) => !q.active);
    if (!r) return;
    const curve = rayCurves[Math.floor(Math.random() * rayCurves.length)];
    const t = Math.random();
    const pos = curve.getPointAt(t), tan = curve.getTangentAt(t);
    const arb = Math.abs(tan.z) < 0.9 ? Z_AXIS : X_AXIS;
    const n = new THREE.Vector3().crossVectors(tan, arb).normalize().applyAxisAngle(tan, Math.random() * Math.PI * 2);
    pos.addScaledVector(n, (curve === downCurve ? 34 : RUN_R) * 1.05);
    pos.add(explodeOffsetFor(curve === downCurve ? downpipe : manifold));
    r.active = true; r.life = 0; r.origin.copy(pos); r.dir.copy(n);
  }
  function explodeOffsetFor(p) { return p.group.position; }

  // ---- camera ----
  const camera = new THREE.PerspectiveCamera(30, 1, 10, 8000);
  camera.up.copy(Z_AXIS);
  const TARGET = new THREE.Vector3(10, 120, 120);
  const VIEW_DIR = new THREE.Vector3(0.5, 0.72, 0.5).normalize();
  const controls = new OrbitControls(camera, host);
  controls.target.copy(TARGET);
  controls.enablePan = false;
  controls.enableDamping = !reduceMotion.matches;
  controls.dampingFactor = 0.07;
  controls.rotateSpeed = 0.55;
  controls.minDistance = 600;
  controls.maxDistance = 2200;
  controls.minPolarAngle = 0.5;
  controls.maxPolarAngle = 1.45;
  let viewDist = 1150;
  let flyT = reduceMotion.matches ? 1 : 0; // cinematic fly-in progress
  const flyFrom = new THREE.Vector3(), flyTo = new THREE.Vector3();
  function placeCamera() {
    flyTo.copy(TARGET).addScaledVector(VIEW_DIR, viewDist);
    flyFrom.copy(TARGET).add(new THREE.Vector3(VIEW_DIR.x * 0.2, VIEW_DIR.y, VIEW_DIR.z * 2.2).normalize().multiplyScalar(viewDist * 1.9));
    if (flyT >= 1) { if (!userMoved) camera.position.copy(flyTo); }
    else camera.position.copy(flyFrom);
  }
  let userMoved = false;
  controls.addEventListener("start", () => { userMoved = true; flyT = 1; });

  // ---- overlay: tags, leaders, legend, tooltip ----
  const labelled = parts.filter((p) => p.name !== "Engine block" && p.name !== "Valve cover" && p.name !== "Manifold gasket");
  const tagsEl = host.querySelector(".viewer-tags"), leadersEl = host.querySelector(".viewer-leaders");
  const tipEl = host.querySelector(".viewer-tip");
  const legendEl = host.querySelector(".viewer-legend");
  const tags = labelled.map((p) => {
    const el = document.createElement("div");
    el.className = "viewer-tag" + (p.minor ? " is-minor" : "");
    el.innerHTML = `<span>${p.label}</span><b></b>`;
    el.dataset.part = p.name;
    tagsEl && tagsEl.appendChild(el);
    const line = leadersEl ? leadersEl.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "line")) : null;
    const dot = leadersEl ? leadersEl.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "circle")) : null;
    if (dot) dot.setAttribute("r", "3.5");
    return { p, el, line, dot, x: NaN, y: NaN };
  });
  if (legendEl) {
    const bar = legendEl.querySelector(".legend-bar");
    if (bar) bar.style.background = `linear-gradient(to top, ${RAMP.map(([t, c]) => `#${c.toString(16).padStart(6, "0")} ${(((t - T_MIN) / (T_MAX - T_MIN)) * 100).toFixed(1)}%`).join(", ")})`;
    const pct = (T) => `${(((T - T_MIN) / (T_MAX - T_MIN)) * 100).toFixed(1)}%`;
    const band = legendEl.querySelector(".legend-band");
    if (band) { band.style.bottom = pct(HAZ_LOW); band.style.height = `calc(${pct(HAZ_HIGH)} - ${pct(HAZ_LOW)})`; }
    legendEl.querySelectorAll("[data-t]").forEach((el) => { el.style.bottom = pct(+el.dataset.t); });
  }
  const legendMark = legendEl && legendEl.querySelector(".legend-mark");
  function valueText(p) {
    if (p.temp) return p.name === "Oil leak path" ? `lands at ${fmtT(p.temp())}` : fmtT(p.temp());
    switch (p.name) {
      case "Section A-A": return state.caseName === "tbc" ? `wall ${state.Lm.toFixed(1)} mm · TBC ${state.Lt.toFixed(0)} µm (×${TBC_MAG})` : `wall ${state.Lm.toFixed(1)} mm · bare`;
      case "Gas side": return `h₁ ${state.h1} W/m²K · Tgas ${state.Tgas.toFixed(0)} °C`;
      case "Air side": return `h₂ ${state.hOut} W/m²K · ε ${state.eps.toFixed(2)}`;
      case "Heat shield": return "blocks radiation";
      default: return "coolant side";
    }
  }
  // drawing-style dimensions: feature points fa/fb, dimension line a/b, all in the manifold's frame (mm)
  const DIMS = [
    { fa: [-196, FACE_Y + 22, PORT_Z + 37], fb: [196, FACE_Y + 22, PORT_Z + 37], a: [-196, FACE_Y + 22, PORT_Z + 84], b: [196, FACE_Y + 22, PORT_Z + 84], text: "392 mm" },
    { fa: [PORT_X[0], FACE_Y + 22, PORT_Z + 37], fb: [PORT_X[1], FACE_Y + 22, PORT_Z + 37], a: [PORT_X[0], FACE_Y + 22, PORT_Z + 58], b: [PORT_X[1], FACE_Y + 22, PORT_Z + 58], text: "90" },
    { fa: [CUT_X - RUN_R, CUT_Y0 + CUT_LEN + 4, PORT_Z], fb: [CUT_X + RUN_R, CUT_Y0 + CUT_LEN + 4, PORT_Z], a: [CUT_X - RUN_R, CUT_Y0 + CUT_LEN + 4, PORT_Z + 62], b: [CUT_X + RUN_R, CUT_Y0 + CUT_LEN + 4, PORT_Z + 62], text: `Ø${RUN_R * 2}` },
  ].map((d) => {
    const mk = (tag) => leadersEl ? leadersEl.appendChild(document.createElementNS("http://www.w3.org/2000/svg", tag)) : null;
    const g = { ...d, lines: [mk("line"), mk("line"), mk("line")], ticks: [mk("line"), mk("line")], label: mk("text") };
    g.lines.concat(g.ticks).forEach((l) => l && l.setAttribute("class", "dim"));
    if (g.label) { g.label.setAttribute("class", "dim-text"); g.label.textContent = d.text; }
    return g;
  });
  const dTmp = new THREE.Vector3();
  function project(arr, W, H) { dTmp.set(arr[0], arr[1], arr[2]).add(manifold.group.position).project(camera); return [(dTmp.x * 0.5 + 0.5) * W, (-dTmp.y * 0.5 + 0.5) * H]; }
  function updateDims(W, H) {
    DIMS.forEach((d) => {
      if (!d.label) return;
      const a = project(d.a, W, H), b = project(d.b, W, H), fa = project(d.fa, W, H), fb = project(d.fb, W, H);
      const setL = (l, p, q) => { l.setAttribute("x1", p[0]); l.setAttribute("y1", p[1]); l.setAttribute("x2", q[0]); l.setAttribute("y2", q[1]); };
      setL(d.lines[0], a, b); setL(d.lines[1], fa, a); setL(d.lines[2], fb, b);
      const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1, nx = -dy / len * 4, ny = dx / len * 4;
      setL(d.ticks[0], [a[0] - nx, a[1] - ny], [a[0] + nx, a[1] + ny]); setL(d.ticks[1], [b[0] - nx, b[1] - ny], [b[0] + nx, b[1] + ny]);
      d.label.setAttribute("x", (a[0] + b[0]) / 2 + nx * 2.4); d.label.setAttribute("y", (a[1] + b[1]) / 2 + ny * 2.4 - 3);
    });
  }
  function updateLabels() {
    tags.forEach((t) => { t.el.lastElementChild.textContent = valueText(t.p); });
    if (legendMark) {
      const Ts = activeTs();
      legendMark.style.bottom = `${(((THREE.MathUtils.clamp(Ts, T_MIN, T_MAX) - T_MIN) / (T_MAX - T_MIN)) * 100).toFixed(1)}%`;
      legendMark.textContent = `Ts ${Ts.toFixed(0)}`;
      const title = legendEl.querySelector(".legend-title");
      if (title) title.textContent = `surface °C · ${state.caseName === "bare" ? "bare" : "TBC"}`;
    }
    if (hovered) showTip(hovered, lastTipHit);
  }
  const vTmp = new THREE.Vector3();
  let glide = 1;
  function updateOverlay() {
    if (!tagsEl) return;
    const W = host.clientWidth, H = host.clientHeight;
    updateDims(W, H);
    const screen = tags.map((t) => { t.p.anchor.getWorldPosition(vTmp).project(camera); return [(vTmp.x * 0.5 + 0.5) * W, (-vTmp.y * 0.5 + 0.5) * H]; });
    const pad = 16, tagH = tags[0].el.offsetHeight || 22, pitch = tagH + 6;
    const top = 14, bottom = H - 14 - tagH;
    const legendH = legendEl && W > 640 ? legendEl.offsetHeight + 24 : 0;
    const byX = screen.map((s, j) => [s[0], j]).sort((a, b) => a[0] - b[0]).map(([, j]) => j);
    const cap = Math.max(1, Math.floor((bottom - top) / pitch) + 1);
    let split = byX.findIndex((j) => screen[j][0] >= W / 2); if (split < 0) split = byX.length;
    split = Math.min(Math.max(split, byX.length - cap), cap);
    [byX.slice(0, split), byX.slice(split)].forEach((side, s) => {
      const left = s === 0;
      side.sort((a, b) => screen[a][1] - screen[b][1]);
      const bot = left ? bottom : bottom - legendH;
      const ys = side.map((j) => Math.min(bot, Math.max(top, screen[j][1] - tagH / 2)));
      for (let k = 1; k < ys.length; k++) ys[k] = Math.max(ys[k], ys[k - 1] + pitch);
      ys[ys.length - 1] = Math.min(ys[ys.length - 1], bot);
      for (let k = ys.length - 2; k >= 0; k--) ys[k] = Math.min(ys[k], ys[k + 1] - pitch);
      side.forEach((j, k) => {
        const t = tags[j], tagW = t.el.offsetWidth || 90;
        const tx = left ? pad : W - pad - tagW, ty = ys[k];
        if (Number.isNaN(t.x) || reduceMotion.matches) { t.x = tx; t.y = ty; } else { t.x += (tx - t.x) * glide; t.y += (ty - t.y) * glide; }
        t.el.style.transform = `translate(${t.x.toFixed(1)}px,${t.y.toFixed(1)}px)`;
        const [x, y] = screen[j];
        if (t.line) { t.line.setAttribute("x1", left ? t.x + tagW + 4 : t.x - 4); t.line.setAttribute("y1", t.y + tagH / 2); t.line.setAttribute("x2", x); t.line.setAttribute("y2", y); }
        if (t.dot) { t.dot.setAttribute("cx", x); t.dot.setAttribute("cy", y); }
      });
    });
  }

  // ---- pointer: hover and tap highlight with a tooltip ----
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let hovered = null, lastTipHit = null, pointerDown = null, dragging = false, pinned = false;
  function pick(ev) {
    const r = host.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hits = ray.intersectObjects(pickMeshes, false);
    return hits.length ? hits[0] : null;
  }
  function hitTemp(hit) {
    const p = hit.object.userData.part;
    const heat = hit.object.geometry.attributes.heat;
    if (heat && hit.face) return tempAt((heat.getX(hit.face.a) + heat.getX(hit.face.b) + heat.getX(hit.face.c)) / 3);
    return p.temp ? p.temp() : null;
  }
  function showTip(p, hit) {
    if (!tipEl) return;
    const T = hit ? hitTemp(hit) : (p.temp ? p.temp() : null);
    tipEl.innerHTML = `<strong>${p.name}</strong><span>${p.role}</span>` + (T !== null ? `<em>${fmtT(T)} · ${bandText(T)}</em>` : `<em>not a surface the 1D model solves</em>`);
    tipEl.hidden = false;
  }
  function setHover(p, hit, ev) {
    if (hovered && hovered !== p) hovered.outlines.forEach((o) => { o.visible = false; });
    hovered = p; lastTipHit = hit;
    tags.forEach((t) => t.el.classList.toggle("is-hot", t.p === p));
    if (!p) { if (tipEl) tipEl.hidden = true; host.style.cursor = "grab"; needsRender = true; return; }
    p.outlines.forEach((o) => { o.visible = true; });
    host.style.cursor = "pointer";
    showTip(p, hit);
    if (ev && tipEl) {
      const r = host.getBoundingClientRect();
      const x = ev.clientX - r.left, y = ev.clientY - r.top;
      tipEl.style.left = `${Math.min(x + 16, r.width - tipEl.offsetWidth - 8)}px`;
      tipEl.style.top = `${Math.min(Math.max(8, y - tipEl.offsetHeight - 14), r.height - tipEl.offsetHeight - 8)}px`;
    }
    needsRender = true;
  }
  host.addEventListener("pointermove", (ev) => {
    if (ev.pointerType === "touch" || dragging || pinned) return;
    const hit = pick(ev);
    setHover(hit ? hit.object.userData.part : null, hit, ev);
    schedule();
  });
  host.addEventListener("pointerdown", (ev) => { pointerDown = { x: ev.clientX, y: ev.clientY }; });
  host.addEventListener("pointerup", (ev) => {
    if (!pointerDown) return;
    const moved = Math.hypot(ev.clientX - pointerDown.x, ev.clientY - pointerDown.y);
    pointerDown = null;
    if (moved > 6) return;
    const hit = pick(ev);
    pinned = !!hit;
    setHover(hit ? hit.object.userData.part : null, hit, ev);
    schedule();
  });
  host.addEventListener("pointerleave", () => { if (!pinned) setHover(null); schedule(); });
  controls.addEventListener("start", () => { dragging = true; });
  controls.addEventListener("end", () => { dragging = false; });

  // ---- exploded view ----
  let explodeTarget = 0, explodeT = 0;
  const explodeBtn = $("toggle-explode");
  function applyExplode(e) {
    const k = e * e * (3 - 2 * e);
    parts.forEach((p) => p.group.position.copy(p.explode).multiplyScalar(k));
    if (!userMoved && flyT >= 1) { controls.target.copy(TARGET).add(new THREE.Vector3(0, 40 * k, 60 * k)); camera.position.copy(controls.target).addScaledVector(VIEW_DIR, viewDist * (1 + 0.5 * k)); }
    oil.group.visible = k < 0.98;
    oilMat.opacity = 0.9 * (1 - k);
    drops.forEach((d) => { d.s.material.opacity = 0.9 * (1 - k); });
    needsRender = true;
  }
  if (explodeBtn) explodeBtn.addEventListener("click", () => {
    explodeTarget = explodeTarget ? 0 : 1;
    explodeBtn.setAttribute("aria-pressed", String(!!explodeTarget));
    explodeBtn.textContent = explodeTarget ? "Assemble" : "Exploded view";
    if (reduceMotion.matches) { explodeT = explodeTarget; applyExplode(explodeT); }
    schedule();
  });

  // ---- bare / TBC case ----
  host.closest(".viewer-card")?.querySelectorAll("[data-case]").forEach((btn) => btn.addEventListener("click", () => {
    state.caseName = btn.dataset.case;
    host.closest(".viewer-card").querySelectorAll("[data-case]").forEach((b) => { b.classList.toggle("is-on", b === btn); b.setAttribute("aria-pressed", String(b === btn)); });
    applyTemps();
  }));

  // ---- model glue: the TBC Ts arrives from app.js; the bare case is the same solver, same sliders ----
  function readInputs() {
    const v = (id) => +$(id).value;
    return { Tgas: v("Tgas"), h1: v("h1"), L_TBC: v("Ltbc") * 1e-6, k_TBC: v("ktbc"), Tamb: v("Tamb"), hOut: v("h2"), eps: v("eps"), L_metal: v("Lmetal") * 1e-3 };
  }
  function applyTemps() {
    uTs.value = activeTs();
    uSpread.value = spread();
    portGlow.intensity = 2.2 * THREE.MathUtils.clamp((tempAt(1) - 300) / 400, 0, 1);
    buildCutaway(state.Lm, state.Lt / 1000, state.caseName === "tbc");
    updateLabels();
    needsRender = true;
    schedule();
  }
  function setTemps({ Tgas, Ts, eps }) {
    state.Tgas = Tgas;
    if (typeof eps === "number") state.eps = eps;
    if (state.running && window.HEFP && $("Tgas")) {
      const inp = readInputs();
      state.Tamb = inp.Tamb; state.hOut = inp.hOut; state.h1 = inp.h1; state.Lm = inp.L_metal * 1e3; state.Lt = inp.L_TBC * 1e6;
      state.TsTbc = Ts;
      try { state.TsBare = window.HEFP.solveSteadyState({ ...inp, withTBC: false }).Ts; } catch { state.TsBare = Ts; }
    } else { state.TsTbc = state.TsBare = Ts; }
    applyTemps();
  }
  function setEngineRunning(v) { state.running = v; needsRender = true; schedule(); }

  // ---- sizing ----
  let visible = true, hidden = document.hidden, running = false, needsRender = true;
  function resize() {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    camera.aspect = w / h;
    const portrait = camera.aspect < 0.9;
    camera.fov = portrait ? 50 : camera.aspect < 1.4 ? 36 : 30;
    viewDist = portrait ? 1250 : camera.aspect < 1.4 ? 1350 : 1250;
    TARGET.set(portrait ? -20 : 10, portrait ? 155 : 120, portrait ? 175 : 130); // phones: model sits up-left, clear of the legend
    controls.target.copy(TARGET);
    if (!userMoved) placeCamera();
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
    needsRender = true;
    schedule();
  }
  new ResizeObserver(resize).observe(host);
  resize();

  // ---- loop ----
  let lastT = performance.now(), firingTimer = 0, firingIdx = 0;
  const t0 = performance.now();
  function frame(now) {
    running = false;
    if (!visible || hidden) return;
    // rAF timestamps can trail a performance.now() taken in an observer callback, so never let dt go negative
    const dtRaw = Math.max(0, (now - lastT) / 1000), dt = Math.min(0.05, dtRaw);
    lastT = now;
    glide = 1 - Math.exp(-Math.min(1, dtRaw) * 12);
    const animate = !reduceMotion.matches;
    let busy = false;

    const dtA = Math.min(0.25, dtRaw); // UI motion runs on wall-clock time, not frame count
    if (flyT < 1) {
      flyT = Math.min(1, flyT + dtA / 1.9);
      const k = 1 - Math.pow(1 - flyT, 3);
      camera.position.lerpVectors(flyFrom, flyTo, k);
      busy = true;
    }
    if (explodeT !== explodeTarget) {
      explodeT = animate ? (explodeTarget ? Math.min(1, explodeT + dtA / 1.1) : Math.max(0, explodeT - dtA / 1.1)) : explodeTarget;
      applyExplode(explodeT);
      busy = true;
    }

    if (animate) {
      const gasFrac = THREE.MathUtils.clamp((state.Tgas - 400) / 500, 0, 1);
      if (state.running) {
        firingTimer += dt;
        if (firingTimer >= FIRING_INTERVAL) {
          firingTimer = 0;
          const cyl = FIRING_ORDER[firingIdx++ % 4];
          flashes[cyl].life = 1;
          spawnPulse(cyl);
        }
      }
      pulseColor.copy(tempToColor(state.Tgas));
      flashes.forEach((f) => {
        if (f.life <= 0) return;
        f.life = Math.max(0, f.life - dt * 5);
        f.s.material.opacity = f.life * 0.8;
        f.s.material.color.copy(pulseColor).lerp(new THREE.Color(1, 1, 1), f.life * 0.5);
      });
      pulses.forEach((p) => {
        if (!p.active) return;
        p.t += dt * (0.9 + gasFrac * 0.9);
        if (p.t >= 2) { p.active = false; p.s.visible = false; return; }
        p.s.position.copy(pulsePos(p, p.t)).add(p.t < 1 ? manifold.group.position : downpipe.group.position);
        const fade = p.t < 1 ? 1 : 1 - (p.t - 1) * 0.85;
        p.s.material.opacity = 0.75 * fade;
        p.s.material.color.copy(pulseColor);
        const sc = 44 * (0.8 + 0.4 * fade);
        p.s.scale.set(sc, sc, 1);
      });
      // air streaks: speed follows the outer convection coefficient, idle breeze once parked
      const air = (state.running ? 120 + state.hOut * 7 : 90) / 1100;
      streaks.forEach((s) => {
        s.t = (s.t + dt * air) % 1;
        const a = s.curve.getPoint(s.t), b = s.curve.getPoint(Math.min(1, s.t + 0.07));
        const pos = s.geo.attributes.position;
        pos.setXYZ(0, a.x, a.y, a.z); pos.setXYZ(1, b.x, b.y, b.z); pos.needsUpdate = true;
        s.line.material.opacity = 0.6 * Math.sin(s.t * Math.PI);
      });
      // radiation: spawn rate from how hot and how emissive the wall is
      const heatFrac = THREE.MathUtils.clamp((activeTs() - 80) / 500, 0, 1);
      if (Math.random() < heatFrac * state.eps * dt * 26) spawnRay();
      const rayColor = tempToColor(activeTs());
      rays.forEach((r) => {
        if (!r.active) return;
        r.life += dt;
        const dur = 0.55;
        if (r.life >= dur) { r.active = false; r.mat.opacity = 0; return; }
        const grow = r.life / dur;
        const pos = r.geo.attributes.position;
        pos.setXYZ(0, r.origin.x, r.origin.y, r.origin.z);
        pos.setXYZ(1, r.origin.x + r.dir.x * (12 + grow * 44), r.origin.y + r.dir.y * (12 + grow * 44), r.origin.z + r.dir.z * (12 + grow * 44));
        pos.needsUpdate = true;
        r.mat.opacity = (1 - grow) * 0.7;
        r.mat.color.copy(rayColor);
      });
      // oil drips: run the path, land, sizzle
      drops.forEach((d) => {
        const prev = d.t;
        d.t = (d.t + dt * 0.16) % 1;
        if (d.t < prev) sizzleLife = 1;
        d.s.position.copy(oilCurve.getPoint(d.t));
        d.s.material.opacity = (1 - explodeT) * 0.9 * Math.min(1, (1 - d.t) * 6);
      });
      if (sizzleLife > 0) { sizzleLife = Math.max(0, sizzleLife - dt * 2.2); sizzle.material.opacity = sizzleLife * 0.8 * (1 - explodeT) * THREE.MathUtils.clamp((tempAt(0.95) - 200) / 250, 0, 1); }
      uGlow.value = 1.0 + 0.08 * Math.sin((now - t0) / 1000 * 2.2); // faint heat shimmer
      busy = true;
    }

    controls.update();
    updateOverlay();
    if (needsRender || busy) renderer.render(scene, camera);
    needsRender = false;
    if (busy || controls.enableDamping) schedule();
  }
  function schedule() {
    if (running || !visible || hidden) return;
    running = true;
    requestAnimationFrame(frame);
  }
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; lastT = performance.now(); schedule(); }, { threshold: 0.02 }).observe(host);
  document.addEventListener("visibilitychange", () => { hidden = document.hidden; lastT = performance.now(); schedule(); });
  controls.addEventListener("change", () => { needsRender = true; schedule(); });
  reduceMotion.addEventListener("change", () => {
    controls.enableDamping = !reduceMotion.matches;
    if (reduceMotion.matches) {
      flyT = 1; if (!userMoved) camera.position.copy(flyTo);
      pulses.forEach((p) => { p.active = false; p.s.visible = false; });
      rays.forEach((r) => { r.active = false; r.mat.opacity = 0; });
      flashes.forEach((f) => { f.life = 0; f.s.material.opacity = 0; });
      streaks.forEach((s) => { s.line.material.opacity = 0; });
      uGlow.value = 1;
    }
    needsRender = true; schedule();
  });

  // first frame synchronously so the canvas is never blank once it exists
  applyExplode(0);
  applyTemps();
  if (reduceMotion.matches) { streaks.forEach((s) => { s.line.material.opacity = 0; }); drops.forEach((d) => d.s.position.copy(oilCurve.getPoint(d.t))); }
  renderer.render(scene, camera);
  host.dataset.scene = "ready";
  schedule();
  // reflections are the single most expensive setup step, so they land in an idle task after the first frame
  const addEnv = () => {
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(renderer), 0.04).texture;
    pmrem.dispose();
    needsRender = true; schedule();
  };
  if ("requestIdleCallback" in window) requestIdleCallback(addEnv, { timeout: 2000 }); else setTimeout(addEnv, 250);

  return { setTemps, setEngineRunning, tempToColor, parts, scene, camera, renderer };
}
