import * as THREE from 'three';
import { BODY, type Skeleton, type Vec3 } from '@kc/gen';

/**
 * Imperative humanoid mannequin: tapered limb meshes between FK/IK joints, uniform (top, skirt, trim),
 * hair with a coloured ribbon, shoes and pompoms. No cartoon outlines; proportions follow `BODY`.
 */

const UP = new THREE.Vector3(0, 1, 0);
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();

const skinMat = new THREE.MeshStandardMaterial({ color: '#dcc5b4', roughness: 0.52, metalness: 0 });
const whiteMat = new THREE.MeshStandardMaterial({ color: '#f1f2f6', roughness: 0.6 });
const trimMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.5, emissive: '#2a2c36' });
const shoeMat = new THREE.MeshStandardMaterial({ color: '#f4f4f8', roughness: 0.45 });
const hairMats = ['#1b1517', '#2a1b16', '#17141c', '#3a2a22'].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.4, metalness: 0.1 }));

const cylCache = new Map<string, THREE.CylinderGeometry>();
function cyl(top: number, bottom: number, radial = 14): THREE.CylinderGeometry {
  const key = `${top}:${bottom}:${radial}`;
  let g = cylCache.get(key);
  if (!g) {
    g = new THREE.CylinderGeometry(top, bottom, 1, radial, 1, false);
    cylCache.set(key, g);
  }
  return g;
}
const sphereGeo = new THREE.SphereGeometry(1, 20, 14);
const skirtGeo = new THREE.CylinderGeometry(0.172, 0.25, 0.27, 40, 1, true);
// hourglass torso, unit height from the hip line (y = 0) to the shoulder line (y = 1)
const torsoGeo = new THREE.LatheGeometry(
  [[0, 0], [0.118, 0], [0.124, 0.08], [0.106, 0.3], [0.111, 0.5], [0.134, 0.7], [0.146, 0.86], [0.128, 0.96], [0.07, 1.005], [0, 1.01]].map(([x, y]) => new THREE.Vector2(x, y)),
  32,
);
const hemGeo = new THREE.TorusGeometry(0.255, 0.006, 8, 40);
const footGeo = new THREE.BoxGeometry(0.085, 0.055, 0.235);
const hairCapGeo = new THREE.SphereGeometry(1, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.62);
const streamerGeo = new THREE.BoxGeometry(0.012, 0.012, 0.19);

let shadowTexture: THREE.CanvasTexture | null = null;
function blobTexture(): THREE.CanvasTexture {
  if (shadowTexture) return shadowTexture;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  g.addColorStop(0, 'rgba(0,0,0,0.85)');
  g.addColorStop(0.45, 'rgba(0,0,0,0.42)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  shadowTexture = new THREE.CanvasTexture(canvas);
  return shadowTexture;
}
const blobMat = new THREE.MeshBasicMaterial({ map: null, transparent: true, depthWrite: false, opacity: 0.8 });

function labelTexture(text: string, color: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(10,11,15,0.82)';
  ctx.beginPath();
  ctx.arc(48, 48, 40, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = color;
  ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.font = '700 44px Pretendard Variable, Pretendard, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 48, 51);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

class Limb {
  readonly mesh: THREE.Mesh;
  constructor(geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D) {
    this.mesh = new THREE.Mesh(geometry, material);
    parent.add(this.mesh);
  }
  set(a: Vec3, b: Vec3) {
    tmpA.set(a[0], a[1], a[2]);
    tmpB.set(b[0], b[1], b[2]);
    const dir = tmpB.clone().sub(tmpA);
    const length = Math.max(dir.length(), 1e-4);
    this.mesh.position.copy(tmpA).addScaledVector(dir, 0.5);
    this.mesh.quaternion.copy(tmpQ.setFromUnitVectors(UP, dir.divideScalar(length)));
    this.mesh.scale.set(1, length, 1);
  }
}

class Ball {
  readonly mesh: THREE.Mesh;
  constructor(radius: number, material: THREE.Material, parent: THREE.Object3D) {
    this.mesh = new THREE.Mesh(sphereGeo, material);
    this.mesh.scale.setScalar(radius);
    parent.add(this.mesh);
  }
  set(p: Vec3) {
    this.mesh.position.set(p[0], p[1], p[2]);
  }
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

function makePompom(color: THREE.Color, parent: THREE.Object3D, seed: number) {
  const count = 90;
  const mesh = new THREE.InstancedMesh(
    streamerGeo,
    new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.7, emissive: '#303038', emissiveIntensity: 0.6 }),
    count,
  );
  const random = rng(seed);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const dir = new THREE.Vector3();
  const pos = new THREE.Vector3();
  const white = new THREE.Color('#f3f4fa');
  for (let i = 0; i < count; i++) {
    // random direction on a sphere, streamer centred half its length out
    const u = random() * 2 - 1;
    const phi = random() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    dir.set(s * Math.cos(phi), u, s * Math.sin(phi));
    q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
    const reach = 0.045 + random() * 0.04;
    pos.copy(dir).multiplyScalar(reach + 0.04);
    const scale = 0.7 + random() * 0.6;
    m.compose(pos, q, new THREE.Vector3(1, 1, scale));
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, i % 3 === 0 ? white : color);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  const group = new THREE.Group();
  group.add(mesh);
  parent.add(group);
  return group;
}

export interface Mannequin {
  group: THREE.Group;
  update(sk: Skeleton, beatPulse: number, time: number): void;
  setLabelVisible(visible: boolean): void;
  setHighlight(on: boolean): void;
  dispose(): void;
}

export function createMannequin(hex: string, index: number, label: string): Mannequin {
  const group = new THREE.Group();
  const color = new THREE.Color(hex);
  const topMat = new THREE.MeshStandardMaterial({ color: hex, roughness: 0.48, metalness: 0.05, emissive: hex, emissiveIntensity: 0.08 });
  const skirtMat = new THREE.MeshStandardMaterial({
    color: color.clone().multiplyScalar(0.62),
    roughness: 0.6,
    side: THREE.DoubleSide,
  });
  const hair = hairMats[index % hairMats.length];
  const ribbonMat = new THREE.MeshStandardMaterial({ color: hex, roughness: 0.4, emissive: hex, emissiveIntensity: 0.25 });

  blobMat.map ??= blobTexture();

  const upperArmL = new Limb(cyl(0.036, 0.047), skinMat, group);
  const foreArmL = new Limb(cyl(0.028, 0.036), skinMat, group);
  const upperArmR = new Limb(cyl(0.036, 0.047), skinMat, group);
  const foreArmR = new Limb(cyl(0.028, 0.036), skinMat, group);
  const thighL = new Limb(cyl(0.056, 0.076), skinMat, group);
  const shinL = new Limb(cyl(0.036, 0.052), skinMat, group);
  const thighR = new Limb(cyl(0.056, 0.076), skinMat, group);
  const shinR = new Limb(cyl(0.036, 0.052), skinMat, group);
  const sockL = new Limb(cyl(0.047, 0.05), whiteMat, group);
  const sockR = new Limb(cyl(0.047, 0.05), whiteMat, group);
  const neck = new Limb(cyl(0.036, 0.042), skinMat, group);

  const torso = new THREE.Mesh(torsoGeo, topMat);
  group.add(torso);
  const skirt = new THREE.Mesh(skirtGeo, skirtMat);
  const hem = new THREE.Mesh(hemGeo, trimMat);
  hem.rotation.x = Math.PI / 2;
  group.add(skirt, hem);

  const joints = {
    lShoulder: new Ball(0.052, topMat, group),
    rShoulder: new Ball(0.052, topMat, group),
    lElbow: new Ball(0.036, skinMat, group),
    rElbow: new Ball(0.036, skinMat, group),
    lWrist: new Ball(0.03, skinMat, group),
    rWrist: new Ball(0.03, skinMat, group),
    lKnee: new Ball(0.05, skinMat, group),
    rKnee: new Ball(0.05, skinMat, group),
    lHip: new Ball(0.078, skinMat, group),
    rHip: new Ball(0.078, skinMat, group),
  };
  const fistL = new Ball(0.044, skinMat, group);
  const fistR = new Ball(0.044, skinMat, group);
  const shoeL = new THREE.Mesh(footGeo, shoeMat);
  const shoeR = new THREE.Mesh(footGeo, shoeMat);
  group.add(shoeL, shoeR);

  const head = new THREE.Mesh(sphereGeo, skinMat);
  head.scale.set(BODY.headRadius * 0.88, BODY.headRadius * 1.1, BODY.headRadius * 0.98);
  const hairCap = new THREE.Mesh(hairCapGeo, hair);
  hairCap.scale.set(BODY.headRadius * 0.95, BODY.headRadius * 1.17, BODY.headRadius * 1.07);
  const pony = new THREE.Mesh(sphereGeo, hair);
  pony.scale.set(0.034, 0.09, 0.034);
  const ribbon = new THREE.Mesh(sphereGeo, ribbonMat);
  ribbon.scale.set(0.05, 0.026, 0.026);
  group.add(head, hairCap, pony, ribbon);

  const pomL = makePompom(color, group, index * 17 + 3);
  const pomR = makePompom(color, group, index * 17 + 9);

  const blob = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), blobMat);
  blob.rotation.x = -Math.PI / 2;
  const footBlobL = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), blobMat);
  const footBlobR = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), blobMat);
  footBlobL.rotation.x = footBlobR.rotation.x = -Math.PI / 2;
  group.add(blob, footBlobL, footBlobR);

  const labelMat = new THREE.SpriteMaterial({ map: labelTexture(label, hex), depthTest: false, transparent: true });
  const labelSprite = new THREE.Sprite(labelMat);
  labelSprite.scale.setScalar(0.22);
  labelSprite.renderOrder = 20;
  labelSprite.visible = false;
  group.add(labelSprite);

  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.34, 0.4, 40),
    new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity: 0.9, depthWrite: false }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.visible = false;
  group.add(ring);

  const mid = (a: Vec3, b: Vec3): Vec3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  const dirTo = (a: Vec3, b: Vec3) => tmpA.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();

  function update(sk: Skeleton, beatPulse: number, time: number) {
    upperArmL.set(sk.lShoulder, sk.lElbow);
    foreArmL.set(sk.lElbow, sk.lWrist);
    upperArmR.set(sk.rShoulder, sk.rElbow);
    foreArmR.set(sk.rElbow, sk.rWrist);
    thighL.set(sk.lHip, sk.lKnee);
    shinL.set(sk.lKnee, sk.lAnkle);
    thighR.set(sk.rHip, sk.rKnee);
    shinR.set(sk.rKnee, sk.rAnkle);
    const sockTopL: Vec3 = [sk.lAnkle[0] + (sk.lKnee[0] - sk.lAnkle[0]) * 0.26, sk.lAnkle[1] + (sk.lKnee[1] - sk.lAnkle[1]) * 0.26, sk.lAnkle[2] + (sk.lKnee[2] - sk.lAnkle[2]) * 0.26];
    const sockTopR: Vec3 = [sk.rAnkle[0] + (sk.rKnee[0] - sk.rAnkle[0]) * 0.26, sk.rAnkle[1] + (sk.rKnee[1] - sk.rAnkle[1]) * 0.26, sk.rAnkle[2] + (sk.rKnee[2] - sk.rAnkle[2]) * 0.26];
    sockL.set(sk.lAnkle, sockTopL);
    sockR.set(sk.rAnkle, sockTopR);
    const shoulderMid = mid(sk.lShoulder, sk.rShoulder);
    neck.set([shoulderMid[0], shoulderMid[1] - 0.02, shoulderMid[2]], [sk.neck[0], sk.neck[1] + 0.05, sk.neck[2]]);

    // torso: elliptical tapered cylinder from hip line to shoulder line
    const hipMid = mid(sk.lHip, sk.rHip);
    const torsoLen = shoulderMid[1] - hipMid[1] + 0.03;
    torso.position.set(hipMid[0], hipMid[1] - 0.015, hipMid[2] + 0.004);
    torso.scale.set(1.33, torsoLen, 0.74);
    skirt.position.set(hipMid[0], hipMid[1] - 0.075, hipMid[2] + 0.006);
    skirt.scale.set(1.12, 1, 0.92);
    hem.position.set(hipMid[0], hipMid[1] - 0.075 - 0.135, hipMid[2] + 0.006);
    hem.scale.set(1.12, 0.92, 1);

    joints.lShoulder.set(sk.lShoulder);
    joints.rShoulder.set(sk.rShoulder);
    joints.lElbow.set(sk.lElbow);
    joints.rElbow.set(sk.rElbow);
    joints.lWrist.set(sk.lWrist);
    joints.rWrist.set(sk.rWrist);
    joints.lKnee.set(sk.lKnee);
    joints.rKnee.set(sk.rKnee);
    joints.lHip.set(sk.lHip);
    joints.rHip.set(sk.rHip);
    fistL.set(mid(sk.lWrist, sk.lHand));
    fistR.set(mid(sk.rWrist, sk.rHand));

    for (const [shoe, ankle, knee] of [[shoeL, sk.lAnkle, sk.lKnee], [shoeR, sk.rAnkle, sk.rKnee]] as const) {
      shoe.position.set(ankle[0], ankle[1] - 0.03, ankle[2] + 0.07);
      const lean = Math.atan2(knee[2] - ankle[2], Math.max(0.1, knee[1] - ankle[1]));
      shoe.rotation.set(Math.min(0.5, Math.max(-0.2, -lean * 0.6)), 0, 0);
    }

    head.position.set(sk.head[0], sk.head[1], sk.head[2]);
    hairCap.position.set(sk.head[0], sk.head[1] + 0.012, sk.head[2] - 0.008);
    pony.position.set(sk.head[0], sk.head[1] - 0.005, sk.head[2] - 0.108);
    pony.rotation.x = 0.35 + beatPulse * 0.25;
    ribbon.position.set(sk.head[0], sk.head[1] + 0.055, sk.head[2] - 0.1);

    // pompoms: centred on the fist, shake right after the beat
    const shake = beatPulse * 0.5;
    for (const [pom, hand, wrist, side] of [[pomL, sk.lHand, sk.lWrist, 1], [pomR, sk.rHand, sk.rWrist, -1]] as const) {
      pom.position.set(hand[0], hand[1], hand[2]);
      const d = dirTo(wrist, hand);
      pom.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), d);
      pom.rotateZ(Math.sin(time * 38 + side) * 0.35 * shake);
      pom.scale.setScalar(1 + 0.16 * beatPulse);
    }

    const px = (sk.lAnkle[0] + sk.rAnkle[0]) / 2;
    const pz = (sk.lAnkle[2] + sk.rAnkle[2]) / 2;
    const air = Math.max(0, (sk.lAnkle[1] + sk.rAnkle[1]) / 2 - BODY.ankle);
    blob.position.set(px, 0.006, pz);
    blob.scale.setScalar(0.62 + air * 0.5);
    blobMat.opacity = 0.8;
    footBlobL.position.set(sk.lAnkle[0], 0.007, sk.lAnkle[2] + 0.04);
    footBlobR.position.set(sk.rAnkle[0], 0.007, sk.rAnkle[2] + 0.04);
    footBlobL.scale.setScalar(0.27);
    footBlobR.scale.setScalar(0.27);

    labelSprite.position.set(sk.head[0], sk.head[1] + 0.26, sk.head[2]);
    ring.position.set(px, 0.012, pz);
  }

  return {
    group,
    update,
    setLabelVisible: (v) => {
      labelSprite.visible = v;
    },
    setHighlight: (on) => {
      ring.visible = on;
    },
    dispose() {
      topMat.dispose();
      skirtMat.dispose();
      ribbonMat.dispose();
      labelMat.map?.dispose();
      labelMat.dispose();
      ring.geometry.dispose();
      (ring.material as THREE.Material).dispose();
      blob.geometry.dispose();
      footBlobL.geometry.dispose();
      footBlobR.geometry.dispose();
      for (const pom of [pomL, pomR]) for (const child of pom.children) (child as THREE.InstancedMesh).dispose();
    },
  };
}
