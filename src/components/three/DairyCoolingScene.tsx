import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { cn } from '../../lib/utils';

export interface DairyCoolingSceneProps {
  variant: 'hero-bg' | 'hero-stage' | 'login';
  scrollProgressRef?: React.MutableRefObject<number>;
  interactive?: boolean;
  className?: string;
}

interface ParticleSeed {
  radius: number;
  angle: number;
  height: number;
  speed: number;
  bobPhase: number;
  scale: number;
}

// Pre-allocated math helpers outside render loop (zero per-frame GC)
const _dummyObj = new THREE.Object3D();

function probeSoftwareWebGL(): { supported: boolean; isSoftwareGl: boolean } {
  if (typeof document === 'undefined') {
    return { supported: false, isSoftwareGl: true };
  }
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!gl) {
      return { supported: false, isSoftwareGl: true };
    }
    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    const param = debugInfo ? debugInfo.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpuName = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    const isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Mesa OffScreen|Basic Render/i.test(
      gpuName
    );
    return { supported: true, isSoftwareGl };
  } catch {
    return { supported: false, isSoftwareGl: true };
  }
}

function buildCoolingTankGroup(isSoftwareGl: boolean): {
  root: THREE.Group;
  agitatorHub: THREE.Group;
  tempNeedle: THREE.Mesh;
  coolBandMat: THREE.MeshStandardMaterial;
  disposables: Array<{ dispose: () => void }>;
} {
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  const root = new THREE.Group();

  // Calibrated PBR materials with >= 0.25 roughness/metalness contrast between adjacent parts
  const steelMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xe6edf4,
      metalness: 0.88,
      roughness: 0.24,
    })
  );
  const darkSteelMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.72,
      roughness: 0.52,
    })
  );
  const chromeMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      metalness: 0.96,
      roughness: 0.12,
    })
  );
  const crimsonMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xd9232e,
      metalness: 0.26,
      roughness: 0.42,
    })
  );
  const goldMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xf4b400,
      metalness: 0.78,
      roughness: 0.24,
    })
  );
  const coolBandMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.45,
      metalness: 0.45,
      roughness: 0.28,
    })
  );
  const milkMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xfffdf5,
      metalness: 0.04,
      roughness: 0.55,
    })
  );
  const glassMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: isSoftwareGl ? 0.42 : 0.52,
      depthWrite: false,
      roughness: 0.08,
      metalness: 0.05,
      ior: 1.48,
      clearcoat: 1.0,
    })
  );

  // 1. Main insulated stainless drum
  const bodyGeo = track(new THREE.CylinderGeometry(1.02, 1.02, 1.48, 48));
  const bodyMesh = new THREE.Mesh(bodyGeo, steelMat);
  bodyMesh.position.y = 0.08;
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  root.add(bodyMesh);

  // 2. Domed top and dished bottom heads
  const topDomeGeo = track(
    new THREE.SphereGeometry(1.02, 48, 24, 0, Math.PI * 2, 0, Math.PI * 0.48)
  );
  const topDome = new THREE.Mesh(topDomeGeo, steelMat);
  topDome.scale.set(1, 0.34, 1);
  topDome.position.y = 0.81;
  topDome.castShadow = true;
  root.add(topDome);

  const bottomDomeGeo = track(
    new THREE.SphereGeometry(1.02, 48, 24, 0, Math.PI * 2, Math.PI * 0.52, Math.PI * 0.48)
  );
  const bottomDome = new THREE.Mesh(bottomDomeGeo, darkSteelMat);
  bottomDome.scale.set(1, 0.28, 1);
  bottomDome.position.y = -0.65;
  root.add(bottomDome);

  // 3. Exterior cooling jacket seam bands & chilled ring
  const bandGeo = track(new THREE.TorusGeometry(1.032, 0.022, 14, 56));
  bandGeo.rotateX(Math.PI / 2);
  [-0.42, 0.06, 0.55].forEach((yPos, idx) => {
    const band = new THREE.Mesh(bandGeo, idx === 1 ? coolBandMat : chromeMat);
    band.position.y = yPos;
    root.add(band);
  });

  // 4. Top crimson sanitary rim collar
  const rimGeo = track(new THREE.TorusGeometry(1.025, 0.028, 16, 56));
  rimGeo.rotateX(Math.PI / 2);
  const rimTop = new THREE.Mesh(rimGeo, crimsonMat);
  rimTop.position.y = 0.82;
  root.add(rimTop);

  // 5. Agitator motor housing + rotating shaft indicator
  const motorBaseGeo = track(new THREE.CylinderGeometry(0.24, 0.28, 0.14, 24));
  const motorBase = new THREE.Mesh(motorBaseGeo, darkSteelMat);
  motorBase.position.y = 1.15;
  root.add(motorBase);

  const motorBodyGeo = track(new THREE.CylinderGeometry(0.18, 0.18, 0.36, 24));
  const motorBody = new THREE.Mesh(motorBodyGeo, crimsonMat);
  motorBody.position.y = 1.38;
  motorBody.castShadow = true;
  root.add(motorBody);

  const motorFinGeo = track(new THREE.TorusGeometry(0.19, 0.015, 10, 28));
  motorFinGeo.rotateX(Math.PI / 2);
  [1.28, 1.38, 1.48].forEach((yPos) => {
    const fin = new THREE.Mesh(motorFinGeo, chromeMat);
    fin.position.y = yPos;
    root.add(fin);
  });

  const agitatorHub = new THREE.Group();
  agitatorHub.position.y = 1.59;
  const hubCapGeo = track(new THREE.CylinderGeometry(0.11, 0.11, 0.05, 20));
  const hubCap = new THREE.Mesh(hubCapGeo, goldMat);
  agitatorHub.add(hubCap);

  const bladeGeo = track(new THREE.BoxGeometry(0.38, 0.022, 0.045));
  for (let i = 0; i < 3; i++) {
    const blade = new THREE.Mesh(bladeGeo, chromeMat);
    blade.rotation.y = (i * Math.PI * 2) / 3;
    agitatorHub.add(blade);
  }
  root.add(agitatorHub);

  // 6. Sanitary manhole hatch on top dome
  const hatchGroup = new THREE.Group();
  hatchGroup.position.set(-0.48, 1.03, 0.34);
  hatchGroup.rotation.z = 0.24;
  hatchGroup.rotation.x = 0.16;

  const hatchCollarGeo = track(new THREE.CylinderGeometry(0.22, 0.24, 0.12, 24));
  const hatchCollar = new THREE.Mesh(hatchCollarGeo, chromeMat);
  hatchGroup.add(hatchCollar);

  const hatchLidGeo = track(new THREE.CylinderGeometry(0.235, 0.235, 0.035, 24));
  const hatchLid = new THREE.Mesh(hatchLidGeo, goldMat);
  hatchLid.position.y = 0.07;
  hatchGroup.add(hatchLid);
  root.add(hatchGroup);

  // 7. Front Borosilicate Sight Level Tube
  const sightGroup = new THREE.Group();
  sightGroup.position.set(0.66, 0.08, 0.85);
  sightGroup.rotation.y = 0.62;

  const bracketGeo = track(new THREE.BoxGeometry(0.08, 0.04, 0.16));
  [-0.56, 0.56].forEach((yPos) => {
    const bracket = new THREE.Mesh(bracketGeo, darkSteelMat);
    bracket.position.set(0, yPos, -0.05);
    sightGroup.add(bracket);
  });

  const tubeOuterGeo = track(new THREE.CylinderGeometry(0.055, 0.055, 1.12, 20));
  const tubeOuter = new THREE.Mesh(tubeOuterGeo, glassMat);
  tubeOuter.position.z = 0.04;
  tubeOuter.renderOrder = 2;
  sightGroup.add(tubeOuter);

  const milkFillGeo = track(new THREE.CylinderGeometry(0.038, 0.038, 0.84, 16));
  const milkFill = new THREE.Mesh(milkFillGeo, milkMat);
  milkFill.position.set(0, -0.12, 0.04);
  sightGroup.add(milkFill);
  root.add(sightGroup);

  // 8. Analog Thermometer Gauge Bezel on front flank
  const gaugeGroup = new THREE.Group();
  gaugeGroup.position.set(-0.28, 0.42, 1.03);
  gaugeGroup.rotation.y = -0.26;

  const bezelGeo = track(new THREE.CylinderGeometry(0.19, 0.19, 0.07, 28));
  bezelGeo.rotateX(Math.PI / 2);
  const bezel = new THREE.Mesh(bezelGeo, chromeMat);
  gaugeGroup.add(bezel);

  const dialFaceGeo = track(new THREE.CircleGeometry(0.155, 28));
  const dialFaceMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.45,
      metalness: 0.05,
    })
  );
  const dialFace = new THREE.Mesh(dialFaceGeo, dialFaceMat);
  dialFace.position.z = 0.037;
  gaugeGroup.add(dialFace);

  const dialRimGeo = track(new THREE.TorusGeometry(0.16, 0.014, 10, 28));
  const dialRim = new THREE.Mesh(dialRimGeo, coolBandMat);
  dialRim.position.z = 0.038;
  gaugeGroup.add(dialRim);

  const needleGeo = track(new THREE.BoxGeometry(0.018, 0.1, 0.01));
  const tempNeedle = new THREE.Mesh(needleGeo, crimsonMat);
  tempNeedle.position.set(-0.02, 0.02, 0.046);
  tempNeedle.rotation.z = 0.52;
  gaugeGroup.add(tempNeedle);
  root.add(gaugeGroup);

  // 9. Sanitary Bottom Discharge Outlet Manifold & Valve
  const manifoldGroup = new THREE.Group();
  manifoldGroup.position.set(0, -0.78, 0.65);

  const pipeGeo = track(new THREE.CylinderGeometry(0.085, 0.085, 0.65, 20));
  pipeGeo.rotateX(Math.PI / 2);
  const pipe = new THREE.Mesh(pipeGeo, chromeMat);
  pipe.position.z = 0.25;
  manifoldGroup.add(pipe);

  const flangeGeo = track(new THREE.CylinderGeometry(0.14, 0.14, 0.045, 20));
  flangeGeo.rotateX(Math.PI / 2);
  const flange = new THREE.Mesh(flangeGeo, goldMat);
  flange.position.z = 0.56;
  manifoldGroup.add(flange);

  const stemGeo = track(new THREE.CylinderGeometry(0.025, 0.025, 0.18, 12));
  const stem = new THREE.Mesh(stemGeo, darkSteelMat);
  stem.position.set(0, 0.12, 0.42);
  manifoldGroup.add(stem);

  const leverGeo = track(new THREE.BoxGeometry(0.24, 0.03, 0.055));
  const lever = new THREE.Mesh(leverGeo, crimsonMat);
  lever.position.set(0.08, 0.21, 0.42);
  manifoldGroup.add(lever);
  root.add(manifoldGroup);

  // 10. Four Stainless Support Legs with Leveling Pads
  const legGeo = track(new THREE.CylinderGeometry(0.07, 0.06, 0.68, 16));
  const footGeo = track(new THREE.CylinderGeometry(0.11, 0.13, 0.05, 16));
  for (let i = 0; i < 4; i++) {
    const angle = (i * Math.PI) / 2 + Math.PI / 4;
    const lx = Math.cos(angle) * 0.78;
    const lz = Math.sin(angle) * 0.78;

    const leg = new THREE.Mesh(legGeo, darkSteelMat);
    leg.position.set(lx, -0.96, lz);
    leg.castShadow = true;
    root.add(leg);

    const foot = new THREE.Mesh(footGeo, chromeMat);
    foot.position.set(lx, -1.3, lz);
    root.add(foot);
  }

  return { root, agitatorHub, tempNeedle, coolBandMat, disposables };
}

export const DairyCoolingScene: React.FC<DairyCoolingSceneProps> = ({
  variant,
  scrollProgressRef,
  interactive = true,
  className,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const scrollProgressLatestRef = useRef(scrollProgressRef);
  scrollProgressLatestRef.current = scrollProgressRef;
  const [fallbackActive, setFallbackActive] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const probe = probeSoftwareWebGL();
    if (!probe.supported) {
      setFallbackActive(true);
      return;
    }

    const softwareGl = probe.isSoftwareGl;

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !softwareGl,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setFallbackActive(true);
      return;
    }

    const gl = renderer.getContext();
    if (!gl) {
      renderer.dispose();
      setFallbackActive(true);
      return;
    }

    const width = Math.max(container.clientWidth, 240);
    const height = Math.max(container.clientHeight, 240);

    renderer.setPixelRatio(softwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = variant === 'login' ? 1.12 : 1.06;
    renderer.shadowMap.enabled = !softwareGl && variant !== 'hero-bg';
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const canvas = renderer.domElement;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    container.innerHTML = '';
    container.appendChild(canvas);

    const scene = new THREE.Scene();

    // Procedural Studio Environment Reflection
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    pmremGenerator.compileEquirectangularShader();
    const roomEnv = new RoomEnvironment();
    const envRT = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    roomEnv.dispose();
    pmremGenerator.dispose();

    // Camera calibration
    const camera = new THREE.PerspectiveCamera(
      variant === 'hero-bg' ? 38 : 36,
      width / height,
      0.1,
      60
    );

    if (variant === 'hero-bg') {
      camera.position.set(0, 0.25, 8.8);
    } else if (variant === 'login') {
      camera.position.set(0.15, 0.52, 5.4);
    } else {
      camera.position.set(0.45, 0.42, 4.95);
    }
    camera.lookAt(0, 0.05, 0);

    // Warm/cool 3-point studio lighting
    const hemiLight = new THREE.HemisphereLight(
      variant === 'login' ? 0xe0f2fe : 0xf4faff,
      variant === 'login' ? 0x450a0a : 0xdbeafe,
      variant === 'login' ? 0.95 : 1.05
    );
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff4e6, variant === 'login' ? 2.2 : 2.0);
    keyLight.position.set(3.8, 5.2, 4.4);
    if (renderer.shadowMap.enabled) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 1;
      keyLight.shadow.camera.far = 16;
      keyLight.shadow.camera.left = -2.5;
      keyLight.shadow.camera.right = 2.5;
      keyLight.shadow.camera.top = 2.5;
      keyLight.shadow.camera.bottom = -2.5;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const coolRimLight = new THREE.PointLight(0x38bdf8, variant === 'login' ? 3.2 : 2.1, 14);
    coolRimLight.position.set(-3.2, 1.4, -2.5);
    scene.add(coolRimLight);

    const warmAccentLight = new THREE.PointLight(0xf4b400, variant === 'login' ? 2.4 : 1.4, 12);
    warmAccentLight.position.set(2.8, -0.4, 2.2);
    scene.add(warmAccentLight);

    const extraDisposables: Array<{ dispose: () => void }> = [];
    const track = <T extends { dispose: () => void }>(item: T): T => {
      extraDisposables.push(item);
      return item;
    };

    const masterGroup = new THREE.Group();
    scene.add(masterGroup);

    let tankRig: ReturnType<typeof buildCoolingTankGroup> | null = null;
    let ringOuter: THREE.Mesh | null = null;
    let ringInner: THREE.Mesh | null = null;

    if (variant !== 'hero-bg') {
      tankRig = buildCoolingTankGroup(softwareGl);
      tankRig.root.position.set(0, -0.04, 0);
      masterGroup.add(tankRig.root);

      // Contact grounding plane
      if (renderer.shadowMap.enabled) {
        const floorGeo = track(new THREE.CircleGeometry(2.6, 48));
        floorGeo.rotateX(-Math.PI / 2);
        const floorMat = track(
          new THREE.ShadowMaterial({
            opacity: variant === 'login' ? 0.28 : 0.14,
          })
        );
        const floor = new THREE.Mesh(floorGeo, floorMat);
        floor.position.y = -1.325;
        floor.receiveShadow = true;
        masterGroup.add(floor);
      }

      const outerRingGeo = track(new THREE.TorusGeometry(1.75, 0.016, 12, 72));
      const outerRingMat = track(
        new THREE.MeshStandardMaterial({
          color: 0x7dd3fc,
          emissive: 0x0284c7,
          emissiveIntensity: 0.25,
          metalness: 0.65,
          roughness: 0.25,
        })
      );
      ringOuter = new THREE.Mesh(outerRingGeo, outerRingMat);
      ringOuter.rotation.set(1.18, 0.28, 0);
      masterGroup.add(ringOuter);

      const innerRingGeo = track(new THREE.TorusGeometry(1.52, 0.012, 12, 64));
      const innerRingMat = track(
        new THREE.MeshStandardMaterial({
          color: 0xf4b400,
          metalness: 0.78,
          roughness: 0.24,
        })
      );
      ringInner = new THREE.Mesh(innerRingGeo, innerRingMat);
      ringInner.rotation.set(1.92, -0.35, 0.4);
      masterGroup.add(ringInner);
    } else {
      // Hero atmospheric 3D sculptural cold-chain orbital geometry (stays unobtrusive behind photo + text)
      const orbitalCluster = new THREE.Group();
      orbitalCluster.position.set(2.35, 0.05, -0.8);

      const heroRing1Geo = track(new THREE.TorusGeometry(2.55, 0.024, 16, 96));
      const heroRing1Mat = track(
        new THREE.MeshStandardMaterial({
          color: 0xd9232e,
          metalness: 0.55,
          roughness: 0.32,
          transparent: true,
          opacity: 0.24,
        })
      );
      ringOuter = new THREE.Mesh(heroRing1Geo, heroRing1Mat);
      ringOuter.rotation.set(1.1, 0.35, 0.15);
      orbitalCluster.add(ringOuter);

      const heroRing2Geo = track(new THREE.TorusGeometry(1.98, 0.02, 16, 80));
      const heroRing2Mat = track(
        new THREE.MeshStandardMaterial({
          color: 0xf4b400,
          metalness: 0.72,
          roughness: 0.26,
          transparent: true,
          opacity: 0.32,
        })
      );
      ringInner = new THREE.Mesh(heroRing2Geo, heroRing2Mat);
      ringInner.rotation.set(2.05, -0.45, 0.2);
      orbitalCluster.add(ringInner);

      const coreSphereGeo = track(new THREE.SphereGeometry(0.46, 32, 32));
      const coreSphereMat = track(
        new THREE.MeshPhysicalMaterial({
          color: 0xf8fafc,
          metalness: 0.12,
          roughness: 0.16,
          transmission: softwareGl ? 0 : 0.22,
          transparent: true,
          opacity: 0.5,
          depthWrite: false,
        })
      );
      const coreSphere = new THREE.Mesh(coreSphereGeo, coreSphereMat);
      orbitalCluster.add(coreSphere);

      masterGroup.add(orbitalCluster);
    }

    // Chilled dairy droplets via single InstancedMesh (identical counts across all GPUs)
    const particleCount = variant === 'hero-bg' ? 28 : 24;
    const dropGeo = track(new THREE.SphereGeometry(0.036, 12, 12));
    const dropMat = track(
      new THREE.MeshStandardMaterial({
        color: variant === 'login' ? 0xe0f2fe : 0xbae6fd,
        emissive: variant === 'login' ? 0x38bdf8 : 0x7dd3fc,
        emissiveIntensity: variant === 'login' ? 0.55 : 0.28,
        roughness: 0.18,
        metalness: 0.25,
        transparent: true,
        opacity: variant === 'hero-bg' ? 0.62 : 0.85,
      })
    );
    const particlesMesh = new THREE.InstancedMesh(dropGeo, dropMat, particleCount);
    particlesMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    particlesMesh.frustumCulled = false;
    masterGroup.add(particlesMesh);

    const seeds: ParticleSeed[] = [];
    for (let i = 0; i < particleCount; i++) {
      const spreadRadius =
        variant === 'hero-bg' ? 1.85 + (i % 7) * 0.55 : 1.48 + (i % 5) * 0.22;
      seeds.push({
        radius: spreadRadius,
        angle: (i / particleCount) * Math.PI * 2,
        height: ((i % 9) - 4) * 0.26,
        speed: (0.14 + (i % 4) * 0.05) * (i % 2 === 0 ? 1 : -0.7),
        bobPhase: i * 0.65,
        scale: 0.65 + (i % 5) * 0.22,
      });
    }

    let pointerX = 0;
    let pointerY = 0;
    let dragYaw = 0;
    let dragPitch = 0;
    let isDragging = false;
    let lastClientX = 0;
    let lastClientY = 0;

    const handlePointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        pointerX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointerY = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
      }
      if (interactive && isDragging && variant === 'hero-stage') {
        const dx = e.clientX - lastClientX;
        const dy = e.clientY - lastClientY;
        dragYaw += dx * 0.008;
        dragPitch = THREE.MathUtils.clamp(dragPitch + dy * 0.005, -0.35, 0.35);
        lastClientX = e.clientX;
        lastClientY = e.clientY;
      }
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (!interactive || variant !== 'hero-stage') return;
      isDragging = true;
      lastClientX = e.clientX;
      lastClientY = e.clientY;
    };

    const handlePointerUp = () => {
      isDragging = false;
    };

    if (interactive) {
      window.addEventListener('pointermove', handlePointerMove, { passive: true });
      canvas.addEventListener('pointerdown', handlePointerDown);
      window.addEventListener('pointerup', handlePointerUp);
    }

    let isContextLost = false;
    const handleContextLost = (e: Event) => {
      e.preventDefault();
      isContextLost = true;
    };
    const handleContextRestored = () => {
      isContextLost = false;
    };
    canvas.addEventListener('webglcontextlost', handleContextLost, false);
    canvas.addEventListener('webglcontextrestored', handleContextRestored, false);

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(entry.contentRect.width, 1);
        const h = Math.max(entry.contentRect.height, 1);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer?.setSize(w, h, false);
      }
    });
    resizeObserver.observe(container);

    let isVisible = true;
    const intersectionObserver = new IntersectionObserver(
      (entries) => {
        isVisible = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.02 }
    );
    intersectionObserver.observe(container);

    let rafId = 0;
    let timeoutId = 0;
    let disposed = false;
    let elapsed = 0;
    let lastNow = performance.now();

    const updateFrame = (dt: number) => {
      elapsed += dt;
      const scrollNorm = scrollProgressLatestRef.current?.current ?? 0;

      if (tankRig) {
        if (!prefersReducedMotion) {
          tankRig.agitatorHub.rotation.y += dt * 1.4;
          tankRig.coolBandMat.emissiveIntensity = 0.36 + Math.sin(elapsed * 2.1) * 0.14;
          tankRig.tempNeedle.rotation.z = 0.52 + Math.sin(elapsed * 1.6) * 0.03;
        }
        const targetRotY =
          (prefersReducedMotion ? 0.35 : elapsed * 0.24) +
          dragYaw +
          pointerX * 0.22 +
          scrollNorm * Math.PI * 0.75;
        const targetRotX = dragPitch + pointerY * 0.08 + scrollNorm * 0.12;
        masterGroup.rotation.y = THREE.MathUtils.damp(
          masterGroup.rotation.y,
          targetRotY,
          4.5,
          dt || 0.016
        );
        masterGroup.rotation.x = THREE.MathUtils.damp(
          masterGroup.rotation.x,
          targetRotX,
          4.5,
          dt || 0.016
        );
      } else {
        const bgYaw =
          pointerX * 0.18 +
          scrollNorm * 1.35 +
          (prefersReducedMotion ? 0 : elapsed * 0.08);
        const bgPitch = pointerY * 0.1 + scrollNorm * 0.22;
        masterGroup.rotation.y = THREE.MathUtils.damp(
          masterGroup.rotation.y,
          bgYaw,
          3.8,
          dt || 0.016
        );
        masterGroup.rotation.x = THREE.MathUtils.damp(
          masterGroup.rotation.x,
          bgPitch,
          3.8,
          dt || 0.016
        );
      }

      if (ringOuter && !prefersReducedMotion) {
        ringOuter.rotation.z += dt * 0.22;
      }
      if (ringInner && !prefersReducedMotion) {
        ringInner.rotation.z -= dt * 0.28;
      }

      const centerOffsetX = variant === 'hero-bg' ? 2.35 : 0;
      const centerOffsetZ = variant === 'hero-bg' ? -0.8 : 0;
      for (let i = 0; i < particleCount; i++) {
        const s = seeds[i];
        const curAngle = s.angle + (prefersReducedMotion ? 0 : elapsed * s.speed);
        const bob = prefersReducedMotion ? 0 : Math.sin(elapsed * 1.3 + s.bobPhase) * 0.14;

        _dummyObj.position.set(
          centerOffsetX + Math.cos(curAngle) * s.radius,
          s.height + bob,
          centerOffsetZ + Math.sin(curAngle) * s.radius
        );
        _dummyObj.scale.setScalar(s.scale);
        _dummyObj.updateMatrix();
        particlesMesh.setMatrixAt(i, _dummyObj.matrix);
      }
      particlesMesh.instanceMatrix.needsUpdate = true;
    };

    function afterDraw(cb: () => void) {
      if (disposed || !renderer) return;
      const context = renderer.getContext() as WebGL2RenderingContext;
      if (typeof context.fenceSync !== 'function') {
        timeoutId = window.setTimeout(cb, 80);
        return;
      }
      const sync = context.fenceSync(context.SYNC_GPU_COMMANDS_COMPLETE, 0);
      context.flush();
      const poll = () => {
        if (disposed) {
          if (sync) context.deleteSync(sync);
          return;
        }
        const state = sync ? context.getSyncParameter(sync, context.SYNC_STATUS) : null;
        if (state === context.UNSIGNALED) {
          timeoutId = window.setTimeout(poll, 5);
        } else {
          if (sync) context.deleteSync(sync);
          timeoutId = window.setTimeout(cb, 80);
        }
      };
      timeoutId = window.setTimeout(poll, 5);
    }

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min((now - lastNow) / 1000, 0.05);
      lastNow = now;

      if (isVisible && !isContextLost && renderer) {
        updateFrame(dt);
        renderer.render(scene, camera);
      }

      if (prefersReducedMotion && !interactive) return;

      if (softwareGl) {
        afterDraw(tick);
      } else {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    // Populate initial instance matrices & compile shaders cleanly on hardware GPUs
    updateFrame(0);
    particlesMesh.computeBoundingSphere();
    if (!softwareGl) {
      renderer.compile(scene, camera);
    }
    renderer.render(scene, camera);

    if (!prefersReducedMotion || interactive) {
      if (softwareGl) {
        afterDraw(tick);
      } else {
        rafId = window.requestAnimationFrame(tick);
      }
    }

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timeoutId);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      if (interactive) {
        window.removeEventListener('pointermove', handlePointerMove);
        canvas.removeEventListener('pointerdown', handlePointerDown);
        window.removeEventListener('pointerup', handlePointerUp);
      }
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      canvas.removeEventListener('webglcontextrestored', handleContextRestored);

      if (tankRig) {
        tankRig.disposables.forEach((d) => d.dispose());
      }
      extraDisposables.forEach((d) => d.dispose());
      envRT.dispose();
      renderer?.dispose();
    };
  }, [variant, interactive]);

  if (fallbackActive) {
    return (
      <div
        className={cn(
          'flex items-center justify-center rounded-2xl bg-gradient-to-br from-[#0f172a] via-[#1e293b] to-[#D9232E]/30 text-white/80 text-xs font-bold p-6 text-center',
          className
        )}
      >
        Cold-Chain Stainless Chilling System (4.0 °C Target)
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={cn(
        'w-full h-full select-none',
        variant === 'hero-stage' && interactive ? 'cursor-grab active:cursor-grabbing' : '',
        className
      )}
      aria-label="3D Cold-Chain Visualization"
    />
  );
};

export default DairyCoolingScene;
