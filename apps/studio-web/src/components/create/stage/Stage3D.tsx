'use client';

import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, type RefObject } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  cocoKeypoints,
  countCoord,
  memberColor,
  sampleAll,
  worldSkeleton,
  type PlaybackModel,
} from '@kc/gen';
import { createMannequin, type Mannequin } from './mannequin';

export type CameraPreset = 'front' | 'top' | 'free' | 'close';

export const CAMERA_PRESETS: Record<Exclude<CameraPreset, 'free'>, { position: [number, number, number]; target: [number, number, number]; fov: number }> = {
  front: { position: [0, 1.75, 5.9], target: [0, 0.98, -0.45], fov: 40 },
  top: { position: [0, 11.5, 3.6], target: [0, 0, -0.1], fov: 40 },
  close: { position: [0.2, 1.35, 5.0], target: [0.1, 1.3, 0.9], fov: 34 },
};

interface Props {
  model: PlaybackModel | null;
  timeRef: RefObject<number>;
  camera: CameraPreset;
  onCameraFree: () => void;
  skeleton: boolean;
  labels: boolean;
  selectedMember: number | null;
}

const BONES: [number, number][] = [
  [5, 6], [5, 7], [7, 9], [6, 8], [8, 10], [5, 11], [6, 12], [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [0, 1], [0, 2], [1, 3], [2, 4], [0, 5], [0, 6],
];

function stageTexture(): THREE.CanvasTexture {
  const w = 1800;
  const h = 1000;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  // plate covers x in [-4.5, 4.5], z in [-2.5, 2.5]; 200 px per metre
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#171a26');
  g.addColorStop(1, '#10121b');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(255,255,255,0.055)';
  ctx.lineWidth = 2;
  for (let x = 0; x <= 9; x++) {
    ctx.beginPath();
    ctx.moveTo(x * 200, 0);
    ctx.lineTo(x * 200, h);
    ctx.stroke();
  }
  for (let z = 0; z <= 5; z++) {
    ctx.beginPath();
    ctx.moveTo(0, z * 200);
    ctx.lineTo(w, z * 200);
    ctx.stroke();
  }
  // performance area (8 x 4 m)
  ctx.strokeStyle = 'rgba(124,131,255,0.5)';
  ctx.lineWidth = 4;
  ctx.strokeRect(100, 100, 1600, 800);
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.setLineDash([14, 14]);
  ctx.beginPath();
  ctx.moveTo(900, 100);
  ctx.lineTo(900, 900);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  ctx.font = '600 30px Pretendard Variable, Pretendard, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('관객석', 900, 970);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function StageSet() {
  const texture = useMemo(() => stageTexture(), []);
  useEffect(() => () => texture.dispose(), [texture]);
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.002, 0]} receiveShadow>
        <planeGeometry args={[60, 60]} />
        <meshStandardMaterial color="#07080c" roughness={0.95} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]}>
        <planeGeometry args={[9, 5]} />
        <meshStandardMaterial map={texture} roughness={0.38} metalness={0.25} />
      </mesh>
      <mesh position={[0, -0.03, 0]}>
        <boxGeometry args={[9.1, 0.06, 5.1]} />
        <meshStandardMaterial color="#0b0c12" roughness={0.6} />
      </mesh>
      <mesh position={[0, 0.0, -2.62]}>
        <planeGeometry args={[30, 0.001]} />
        <meshBasicMaterial visible={false} />
      </mesh>
    </group>
  );
}

function backdropTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0, '#05060a');
  g.addColorStop(0.55, '#0d1022');
  g.addColorStop(1, '#1a1c3d');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 1024, 512);
  // soft LED columns
  for (let i = 0; i < 17; i++) {
    const x = 30 + i * 59;
    const col = ctx.createLinearGradient(0, 120, 0, 512);
    col.addColorStop(0, 'rgba(124,131,255,0)');
    col.addColorStop(1, i % 2 ? 'rgba(124,131,255,0.22)' : 'rgba(255,122,198,0.16)');
    ctx.fillStyle = col;
    ctx.fillRect(x, 120, 7, 392);
  }
  const glow = ctx.createRadialGradient(512, 470, 10, 512, 470, 420);
  glow.addColorStop(0, 'rgba(124,131,255,0.35)');
  glow.addColorStop(1, 'rgba(124,131,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 1024, 512);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function coneAlphaTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0, '#ffffff'); // cone tip (top of the texture maps to the far end)
  g.addColorStop(1, '#000000');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 4, 128);
  return new THREE.CanvasTexture(canvas);
}

function Backdrop({ cones: showCones }: { cones: boolean }) {
  const texture = useMemo(() => backdropTexture(), []);
  const alpha = useMemo(() => coneAlphaTexture(), []);
  useEffect(() => () => { texture.dispose(); alpha.dispose(); }, [texture, alpha]);
  const cones = [
    { x: -3.2, color: '#8f9bff' },
    { x: 0, color: '#fff0e0' },
    { x: 3.2, color: '#ff9bd5' },
  ];
  return (
    <group>
      <mesh position={[0, 3.2, -3.6]}>
        <planeGeometry args={[20, 8]} />
        <meshBasicMaterial map={texture} toneMapped={false} />
      </mesh>
      {showCones && cones.map((c) => (
        <mesh key={c.x} position={[c.x * 0.8, 3.9, -0.2]} rotation={[0, 0, Math.atan2(c.x * 0.2, 7) * -1]}>
          <coneGeometry args={[1.9, 7.8, 32, 1, true]} />
          <meshBasicMaterial color={c.color} transparent opacity={0.09} alphaMap={alpha} blending={THREE.AdditiveBlending} depthWrite={false} side={THREE.DoubleSide} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

function Lights() {
  const spots = useMemo(
    () => [
      { pos: [-3.2, 7.2, 1.2] as const, color: '#8f9bff', target: [-2.2, 0, 0] as const, intensity: 95 },
      { pos: [0, 7.8, 2.4] as const, color: '#fff3e6', target: [0, 0, 0.4] as const, intensity: 120 },
      { pos: [3.2, 7.2, 1.2] as const, color: '#ff9bd5', target: [2.2, 0, 0] as const, intensity: 95 },
      { pos: [0, 6.5, -4.2] as const, color: '#7fe3ff', target: [0, 0.8, -0.6] as const, intensity: 60 },
    ],
    [],
  );
  const objects = useMemo(() => spots.map(() => new THREE.Object3D()), [spots]);
  useEffect(() => {
    spots.forEach((s, i) => objects[i].position.set(s.target[0], s.target[1], s.target[2]));
  }, [spots, objects]);
  return (
    <>
      <ambientLight intensity={0.45} color="#9aa6ff" />
      <hemisphereLight args={['#aab4ff', '#1a1020', 0.55]} />
      <directionalLight position={[2, 6, 9]} intensity={1.15} color="#fff4ea" />
      {spots.map((s, i) => (
        <group key={i}>
          <primitive object={objects[i]} />
          <spotLight position={[...s.pos]} color={s.color} intensity={s.intensity} angle={0.62} penumbra={1} decay={1.6} distance={26} target={objects[i]} />
        </group>
      ))}
    </>
  );
}

function CameraRig({ preset, onFree }: { preset: CameraPreset; onFree: () => void }) {
  const { camera, gl } = useThree();
  const controls = useRef<OrbitControls | null>(null);
  const goal = useRef<{ position: THREE.Vector3; target: THREE.Vector3; fov: number } | null>(null);
  const settle = useRef(0);

  useEffect(() => {
    const c = new OrbitControls(camera, gl.domElement);
    c.enableDamping = true;
    c.dampingFactor = 0.08;
    c.maxPolarAngle = Math.PI * 0.495;
    c.minDistance = 3;
    c.maxDistance = 22;
    const start = () => {
      goal.current = null;
      onFree();
    };
    c.addEventListener('start', start);
    controls.current = c;
    return () => {
      c.removeEventListener('start', start);
      c.dispose();
    };
  }, [camera, gl, onFree]);

  useEffect(() => {
    if (preset === 'free') return;
    const p = CAMERA_PRESETS[preset];
    goal.current = { position: new THREE.Vector3(...p.position), target: new THREE.Vector3(...p.target), fov: p.fov };
    settle.current = 0;
  }, [preset]);

  useFrame((_, dt) => {
    const c = controls.current;
    const g = goal.current;
    if (c && g) {
      const k = 1 - Math.exp(-dt * 5);
      camera.position.lerp(g.position, k);
      c.target.lerp(g.target, k);
      const persp = camera as THREE.PerspectiveCamera;
      persp.fov += (g.fov - persp.fov) * k;
      persp.updateProjectionMatrix();
      settle.current += dt;
      if (settle.current > 2) goal.current = null;
    }
    c?.update();
  });
  return null;
}

const scratch = {
  matrix: new THREE.Matrix4(),
  quat: new THREE.Quaternion(),
  identity: new THREE.Quaternion(),
  up: new THREE.Vector3(0, 1, 0),
  from: new THREE.Vector3(),
  to: new THREE.Vector3(),
  dir: new THREE.Vector3(),
  mid: new THREE.Vector3(),
  unit: new THREE.Vector3(),
  scale: new THREE.Vector3(),
};

function Performers({ model, timeRef, skeleton, labels, selectedMember }: Omit<Props, 'camera' | 'onCameraFree'>) {
  const scene = useThree((s) => s.scene);
  const count = model?.routine.members.length ?? 0;
  const dancers = useMemo<Mannequin[]>(
    () => Array.from({ length: count }, (_, i) => createMannequin(memberColor(i), i, String(i + 1))),
    [count],
  );
  useEffect(() => {
    dancers.forEach((d) => scene.add(d.group));
    return () => {
      dancers.forEach((d) => {
        scene.remove(d.group);
        d.dispose();
      });
    };
  }, [dancers, scene]);

  // COCO-17 overlay: instanced thin cylinders (bones) and spheres (keypoints), drawn on top of the bodies
  const overlay = useMemo(() => {
    const bones = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(1, 1, 1, 8, 1),
      new THREE.MeshBasicMaterial({ depthTest: false, transparent: true, opacity: 0.95, toneMapped: false }),
      Math.max(1, count * BONES.length),
    );
    const joints = new THREE.InstancedMesh(
      new THREE.SphereGeometry(1, 10, 8),
      new THREE.MeshBasicMaterial({ depthTest: false, transparent: true, opacity: 0.95, toneMapped: false }),
      Math.max(1, count * 17),
    );
    for (let m = 0; m < count; m++) {
      const c = new THREE.Color(memberColor(m)).lerp(new THREE.Color('#ffffff'), 0.45);
      for (let i = 0; i < BONES.length; i++) bones.setColorAt(m * BONES.length + i, c);
      for (let i = 0; i < 17; i++) joints.setColorAt(m * 17 + i, new THREE.Color('#ffffff'));
    }
    bones.renderOrder = joints.renderOrder = 15;
    bones.frustumCulled = joints.frustumCulled = false;
    return { bones, joints };
  }, [count]);

  useEffect(() => {
    scene.add(overlay.bones, overlay.joints);
    return () => {
      scene.remove(overlay.bones, overlay.joints);
      overlay.bones.geometry.dispose();
      overlay.joints.geometry.dispose();
      (overlay.bones.material as THREE.Material).dispose();
      (overlay.joints.material as THREE.Material).dispose();
      overlay.bones.dispose();
      overlay.joints.dispose();
    };
  }, [overlay, scene]);

  useEffect(() => {
    dancers.forEach((d, i) => {
      d.setLabelVisible(labels);
      d.setHighlight(selectedMember === i);
    });
  }, [dancers, labels, selectedMember]);

  useEffect(() => {
    overlay.bones.visible = skeleton;
    overlay.joints.visible = skeleton;
  }, [overlay, skeleton]);

  useFrame(() => {
    if (!model) return;
    const t = timeRef.current ?? 0;
    const frames = sampleAll(model, t);
    const coord = countCoord(model, t);
    const sinceBeat = coord.k < 0 ? 1 : coord.frac * coord.period;
    const pulse = Math.exp(-sinceBeat * 9);
    const { matrix, quat, up, from, to, dir, mid, unit, scale, identity } = scratch;
    frames.forEach((frame, i) => {
      const sk = worldSkeleton(frame);
      dancers[i]?.update(sk, pulse, t);
      if (!skeleton) return;
      const kp = cocoKeypoints(sk);
      BONES.forEach(([a, b], bi) => {
        from.set(kp[a][0], kp[a][1], kp[a][2]);
        to.set(kp[b][0], kp[b][1], kp[b][2]);
        dir.subVectors(to, from);
        const length = Math.max(dir.length(), 1e-4);
        mid.addVectors(from, to).multiplyScalar(0.5);
        quat.setFromUnitVectors(up, unit.copy(dir).divideScalar(length));
        matrix.compose(mid, quat, scale.set(0.011, length, 0.011));
        overlay.bones.setMatrixAt(i * BONES.length + bi, matrix);
      });
      kp.forEach((p, ki) => {
        matrix.compose(mid.set(p[0], p[1], p[2]), identity, scale.set(0.024, 0.024, 0.024));
        overlay.joints.setMatrixAt(i * 17 + ki, matrix);
      });
    });
    if (skeleton) {
      overlay.bones.instanceMatrix.needsUpdate = true;
      overlay.joints.instanceMatrix.needsUpdate = true;
      if (overlay.bones.instanceColor) overlay.bones.instanceColor.needsUpdate = true;
      if (overlay.joints.instanceColor) overlay.joints.instanceColor.needsUpdate = true;
    }
  });
  return null;
}

export default function Stage3D(props: Props) {
  return (
    <Canvas
      dpr={[1, 2]}
      camera={{ position: CAMERA_PRESETS.front.position, fov: CAMERA_PRESETS.front.fov, near: 0.1, far: 80 }}
      gl={{ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true }}
      onCreated={({ scene, camera }) => {
        scene.background = new THREE.Color('#06070b');
        scene.fog = new THREE.Fog('#06070b', 22, 46);
        camera.lookAt(new THREE.Vector3(...CAMERA_PRESETS.front.target));
      }}
    >
      <Lights />
      <StageSet />
      <Backdrop cones={props.camera !== 'top'} />
      <CameraRig preset={props.camera} onFree={props.onCameraFree} />
      <Performers {...props} />
    </Canvas>
  );
}
