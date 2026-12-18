import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Eye,
  GitBranch,
  Grid,
  Layers,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import {
  createMultiPlyYarnBumpTexture,
  createRealisticCrochetStitchGeometry,
} from '../core/yarnGeometry';
import type {
  CrochetPatternResult,
  FollowAlongViewportFocus,
  PBDSimulationResult,
  StitchNode,
} from '../core/types';

export type ViewportRenderMode = 'yarn' | 'topology3d';

interface CrochetViewport3DProps {
  pattern: CrochetPatternResult;
  pbdSimulation: PBDSimulationResult | null;
  physicsRelaxed: boolean;
  onTogglePhysicsRelaxed: () => void;
  activeRound: number; // 1-based inclusive visible rounds
  onActiveRoundChange: (round: number) => void;
  highlightStitchTypes: boolean;
  onToggleHighlightStitchTypes: () => void;
  viewMode: ViewportRenderMode;
  onViewModeChange: (mode: ViewportRenderMode) => void;
  selectedLoopId: number | null;
  onSelectLoopId: (loopId: number) => void;
  followAlongFocus?: FollowAlongViewportFocus | null;
  compact?: boolean;
}

type CameraPreset = 'iso' | 'front' | 'top';

// Reusable scratch math objects (zero GC in render/update)
const _pos = new THREE.Vector3();
const _norm = new THREE.Vector3();
const _tan = new THREE.Vector3();
const _binorm = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _rotMat = new THREE.Matrix4();
const _scaleVec = new THREE.Vector3();
const _color = new THREE.Color();

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

/**
 * Create a soft radial contact shadow texture for grounding the amigurumi on the plinth.
 */
function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 10, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(24, 24, 27, 0.34)');
  grad.addColorStop(0.5, 'rgba(24, 24, 27, 0.14)');
  grad.addColorStop(1, 'rgba(24, 24, 27, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Build a plump branch-aware inner core mesh with per-vertex colors matched to each round's yarn color
 * (slightly darkened to simulate natural yarn crevice ambient occlusion).
 * For multi-branch geodesic Reeb meshes, only lofts between consecutive rounds of the same branchId
 * so ears, legs, and mug handles never web across empty air!
 */
function buildInnerCoreGeometry(pattern: CrochetPatternResult, visibleRounds: number): THREE.BufferGeometry | null {
  const rounds = pattern.rounds.slice(0, Math.max(1, visibleRounds));
  if (rounds.length < 2) return null;

  const segs = 28;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const tmpColor = new THREE.Color();

  // Group rounds by branchId (0 for single-branch presets)
  const branchGroups = new Map<number, typeof rounds>();
  for (const rd of rounds) {
    const bid = rd.branchId ?? 0;
    const list = branchGroups.get(bid) ?? [];
    list.push(rd);
    branchGroups.set(bid, list);
  }

  for (const [, bRounds] of branchGroups) {
    if (bRounds.length < 2) continue;
    const baseVertexOffset = positions.length / 3;

    for (let r = 0; r < bRounds.length; r++) {
      const rd = bRounds[r];
      // Compute branch round centroid for radial inset
      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (const st of rd.stitches) {
        cx += st.position[0];
        cy += st.position[1];
        cz += st.position[2];
      }
      const invN = 1 / Math.max(1, rd.stitches.length);
      cx *= invN;
      cy *= invN;
      cz *= invN;

      const inset = 0.88;
      tmpColor.set(rd.color).offsetHSL(0, 0.02, -0.1);
      for (let s = 0; s < segs; s++) {
        const u = s / segs;
        const stIdx = Math.floor(u * rd.stitches.length) % rd.stitches.length;
        const stNext = (stIdx + 1) % rd.stitches.length;
        const frac = u * rd.stitches.length - Math.floor(u * rd.stitches.length);
        const p0 = rd.stitches[stIdx].position;
        const p1 = rd.stitches[stNext].position;
        const px = p0[0] + (p1[0] - p0[0]) * frac;
        const py = p0[1] + (p1[1] - p0[1]) * frac;
        const pz = p0[2] + (p1[2] - p0[2]) * frac;
        positions.push(
          cx + (px - cx) * inset,
          cy + (py - cy) * inset,
          cz + (pz - cz) * inset,
        );
        colors.push(tmpColor.r, tmpColor.g, tmpColor.b);
      }
    }

    for (let r = 0; r < bRounds.length - 1; r++) {
      for (let s = 0; s < segs; s++) {
        const nextS = (s + 1) % segs;
        const a = baseVertexOffset + r * segs + s;
        const b = baseVertexOffset + r * segs + nextS;
        const c = baseVertexOffset + (r + 1) * segs + nextS;
        const d = baseVertexOffset + (r + 1) * segs + s;
        indices.push(a, b, c, a, c, d);
      }
    }

    // Bottom cap of branch
    const firstRd = bRounds[0];
    let fcx = 0;
    let fcy = 0;
    let fcz = 0;
    for (const st of firstRd.stitches) {
      fcx += st.position[0];
      fcy += st.position[1];
      fcz += st.position[2];
    }
    const fInv = 1 / Math.max(1, firstRd.stitches.length);
    const bottomCenterIdx = positions.length / 3;
    tmpColor.set(firstRd.color).offsetHSL(0, 0, -0.12);
    positions.push(fcx * fInv, Math.max(0.02, fcy * fInv), fcz * fInv);
    colors.push(tmpColor.r, tmpColor.g, tmpColor.b);
    for (let s = 0; s < segs; s++) {
      indices.push(bottomCenterIdx, baseVertexOffset + ((s + 1) % segs), baseVertexOffset + s);
    }

    // Top fiberfill / closing cap of branch
    const lastRd = bRounds[bRounds.length - 1];
    let lcx = 0;
    let lcy = 0;
    let lcz = 0;
    for (const st of lastRd.stitches) {
      lcx += st.position[0];
      lcy += st.position[1];
      lcz += st.position[2];
    }
    const lInv = 1 / Math.max(1, lastRd.stitches.length);
    const topCenterIdx = positions.length / 3;
    const isFinished = visibleRounds >= pattern.rounds.length;
    tmpColor.set(isFinished ? lastRd.color : '#EAE5DA').offsetHSL(0, 0, isFinished ? -0.08 : 0);
    positions.push(lcx * lInv, lcy * lInv, lcz * lInv);
    colors.push(tmpColor.r, tmpColor.g, tmpColor.b);
    const topBase = baseVertexOffset + (bRounds.length - 1) * segs;
    for (let s = 0; s < segs; s++) {
      indices.push(topCenterIdx, topBase + s, topBase + ((s + 1) % segs));
    }
  }

  if (positions.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export const CrochetViewport3D: React.FC<CrochetViewport3DProps> = ({
  pattern,
  pbdSimulation,
  physicsRelaxed,
  onTogglePhysicsRelaxed,
  activeRound,
  onActiveRoundChange,
  highlightStitchTypes,
  onToggleHighlightStitchTypes,
  viewMode,
  onViewModeChange,
  selectedLoopId,
  onSelectLoopId,
  followAlongFocus = null,
  compact = false,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showSpiralPath, setShowSpiralPath] = useState(false);
  const [showWireframe, setShowWireframe] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [webglLost, setWebglLost] = useState(false);

  const onSelectLoopIdRef = useRef(onSelectLoopId);
  onSelectLoopIdRef.current = onSelectLoopId;

  // Refs synced to imperative Three.js scene so React re-renders never tear down WebGL
  const sceneControllerRef = useRef<{
    rebuildModel: (
      pat: CrochetPatternResult,
      visRound: number,
      highlightTypes: boolean,
      showSpiral: boolean,
      showWire: boolean,
      mode: ViewportRenderMode,
      selLoopId: number | null,
      sim: PBDSimulationResult | null,
      followFocus: FollowAlongViewportFocus | null,
    ) => void;
    setCameraPreset: (preset: CameraPreset) => void;
    requestRender: () => void;
  } | null>(null);

  const propsRef = useRef({
    pattern,
    activeRound,
    highlightStitchTypes,
    showSpiralPath,
    showWireframe,
    viewMode,
    selectedLoopId,
    pbdSimulation,
    followAlongFocus,
  });
  propsRef.current = {
    pattern,
    activeRound,
    highlightStitchTypes,
    showSpiralPath,
    showWireframe,
    viewMode,
    selectedLoopId,
    pbdSimulation,
    followAlongFocus,
  };

  // Mount WebGLRenderer & studio scene once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 320);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#EFEFEB');
    scene.fog = new THREE.Fog('#EFEFEB', 7.5, 16);

    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 40);
    camera.position.set(3.35, 2.35, 4.45);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const canvasEl = renderer.domElement;
    canvasEl.style.display = 'block';
    canvasEl.style.width = '100%';
    canvasEl.style.height = '100%';
    container.appendChild(canvasEl);

    // WebGL context safety listeners
    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglLost(true);
    };
    const onContextRestored = () => {
      setWebglLost(false);
      requestRender();
    };
    canvasEl.addEventListener('webglcontextlost', onContextLost);
    canvasEl.addEventListener('webglcontextrestored', onContextRestored);

    // Mandatory studio environment map on every device
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envRT = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    pmremGenerator.dispose();

    // Warm/Cool 3-point studio lighting rig
    const hemiLight = new THREE.HemisphereLight('#DCE7F7', '#CFCBC0', 0.85);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#FFF5E8', 1.38);
    keyLight.position.set(3.4, 5.2, 3.6);
    keyLight.castShadow = !isSoftwareGl;
    if (!isSoftwareGl) {
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 0.5;
      keyLight.shadow.camera.far = 14;
      keyLight.shadow.camera.left = -2.5;
      keyLight.shadow.camera.right = 2.5;
      keyLight.shadow.camera.top = 2.8;
      keyLight.shadow.camera.bottom = -1.2;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#C8DAF2', 0.68);
    rimLight.position.set(-3.2, 2.8, -3.5);
    scene.add(rimLight);

    // Studio floor + craft plinth + radial contact shadow
    const studioGroup = new THREE.Group();
    const plinthGeo = new THREE.CylinderGeometry(1.42, 1.48, 0.14, 48);
    const plinthMat = new THREE.MeshStandardMaterial({
      color: '#E5E4DE',
      roughness: 0.72,
      metalness: 0.04,
    });
    const plinth = new THREE.Mesh(plinthGeo, plinthMat);
    plinth.position.y = -0.07;
    plinth.receiveShadow = true;
    studioGroup.add(plinth);

    const rimRingGeo = new THREE.TorusGeometry(1.42, 0.012, 8, 64);
    rimRingGeo.rotateX(Math.PI / 2);
    const rimRingMat = new THREE.MeshStandardMaterial({
      color: '#C7C6BE',
      roughness: 0.4,
      metalness: 0.25,
    });
    const rimRing = new THREE.Mesh(rimRingGeo, rimRingMat);
    rimRing.position.y = 0.002;
    studioGroup.add(rimRing);

    const shadowTex = createContactShadowTexture();
    const shadowGeo = new THREE.CircleGeometry(1.18, 40);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.82,
    });
    const shadowDisc = new THREE.Mesh(shadowGeo, shadowMat);
    shadowDisc.position.y = 0.012;
    studioGroup.add(shadowDisc);
    scene.add(studioGroup);

    // Shared TopoKnit-inspired interlocking multi-strand yarn geometry + tactile cotton physical material
    const stitchGeo = createRealisticCrochetStitchGeometry(!isSoftwareGl);
    const yarnBump = createMultiPlyYarnBumpTexture(renderer.capabilities.getMaxAnisotropy());
    const stitchMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0.0,
      sheen: 0.22,
      sheenRoughness: 0.88,
      sheenColor: new THREE.Color('#EAE4DA'),
      bumpMap: yarnBump,
      bumpScale: 0.036,
    });

    // Shared 3D topology node sphere + selection halo ring
    const topoNodeGeo = new THREE.SphereGeometry(1, isSoftwareGl ? 8 : 12, isSoftwareGl ? 6 : 10);
    const topoNodeMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.32,
      metalness: 0.08,
    });
    const haloGeo = new THREE.TorusGeometry(1, 0.2, 8, 24);
    const haloMat = new THREE.MeshBasicMaterial({
      color: '#2E4A8F',
    });
    const parentHaloMat = new THREE.MeshBasicMaterial({
      color: '#2F7A5E',
    });

    const coreMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });

    const modelGroup = new THREE.Group();
    scene.add(modelGroup);

    // Controls
    const controls = new OrbitControls(camera, canvasEl);
    controls.target.set(0, 0.96, 0);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.minDistance = 1.65;
    controls.maxDistance = 9.5;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.update();

    // 3D Raycast node picking state (works in both yarn and 3D topology modes)
    let interactiveInstMesh: THREE.InstancedMesh | null = null;
    let interactiveStitches: StitchNode[] = [];
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!interactiveInstMesh || interactiveStitches.length === 0) return;
      // Ignore orbit drags (>5px travel)
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;
      const rect = canvasEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObject(interactiveInstMesh, false);
      if (hits.length > 0 && hits[0].instanceId !== undefined) {
        const picked = interactiveStitches[hits[0].instanceId];
        if (picked) {
          onSelectLoopIdRef.current(picked.id);
        }
      }
    };

    canvasEl.addEventListener('pointerdown', onPointerDown);
    canvasEl.addEventListener('pointerup', onPointerUp);

    // Camera transition state
    let camTargetPos: THREE.Vector3 | null = null;
    let camTargetLook: THREE.Vector3 | null = null;

    // On-demand coalesced rendering with software-WebGL fence pacing
    let frameId = 0;
    let disposed = false;
    let renderBusy = false;
    let renderDirty = false;

    function afterDraw(cb: () => void) {
      // Bounded cooldown in software WebGL mode avoids SwiftShader fenceSync stalls that block subsequent repaints
      frameId = window.setTimeout(cb, 24);
    }

    function requestRender() {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;

        let keepAnimating = false;
        if (camTargetPos && camTargetLook) {
          const factor = isSoftwareGl ? 1 : 0.16;
          camera.position.lerp(camTargetPos, factor);
          controls.target.lerp(camTargetLook, factor);
          if (
            camera.position.distanceTo(camTargetPos) < 0.015 &&
            controls.target.distanceTo(camTargetLook) < 0.015
          ) {
            camera.position.copy(camTargetPos);
            controls.target.copy(camTargetLook);
            camTargetPos = null;
            camTargetLook = null;
          } else {
            keepAnimating = true;
          }
        }

        controls.update();
        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (!disposed && (renderDirty || keepAnimating)) {
            requestRender();
          }
        };

        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    controls.addEventListener('start', () => {
      camTargetPos = null;
      camTargetLook = null;
    });
    controls.addEventListener('change', requestRender);

    // Track disposable dynamic objects in modelGroup
    const dynamicDisposables: Array<{ dispose: () => void }> = [];

    function clearModelGroup() {
      interactiveInstMesh = null;
      interactiveStitches = [];
      while (modelGroup.children.length > 0) {
        modelGroup.remove(modelGroup.children[0]);
      }
      for (const d of dynamicDisposables) {
        d.dispose();
      }
      dynamicDisposables.length = 0;
    }

    function addSelectedHalo(
      st: StitchNode,
      posArr: [number, number, number],
      radius: number,
      mat: THREE.Material = haloMat,
    ) {
      const halo = new THREE.Mesh(haloGeo, mat);
      _norm.set(st.normal[0], st.normal[1], st.normal[2]).normalize();
      _tan.set(st.tangent[0], st.tangent[1], st.tangent[2]).normalize();
      _binorm.crossVectors(_norm, _tan).normalize();
      if (_binorm.lengthSq() < 0.01) _binorm.set(0, 1, 0);
      _tan.crossVectors(_binorm, _norm).normalize();
      _rotMat.makeBasis(_tan, _binorm, _norm);

      halo.position.set(
        posArr[0] + _norm.x * 0.028,
        posArr[1] + _norm.y * 0.028,
        posArr[2] + _norm.z * 0.028,
      );
      halo.quaternion.setFromRotationMatrix(_rotMat);
      halo.scale.setScalar(radius);
      modelGroup.add(halo);
    }

    let lastFramedDslPattern: CrochetPatternResult | null = null;
    let lastModelCenterY = 0.96;

    function rebuildModel(
      pat: CrochetPatternResult,
      visRound: number,
      highlightTypes: boolean,
      showSpiral: boolean,
      showWire: boolean,
      mode: ViewportRenderMode,
      selLoopId: number | null,
      sim: PBDSimulationResult | null,
      followFocus: FollowAlongViewportFocus | null,
    ) {
      clearModelGroup();

      const clampedRounds = Math.max(1, Math.min(visRound, pat.rounds.length));
      const activeRounds = pat.rounds.slice(0, clampedRounds);
      const allStitches: StitchNode[] = [];
      const visibleMap = new Map<number, StitchNode>();
      for (const rd of activeRounds) {
        for (const st of rd.stitches) {
          allStitches.push(st);
          visibleMap.set(st.id, st);
        }
      }

      const getStitchPos = (st: StitchNode): [number, number, number] =>
        sim?.relaxedPositions.get(st.id) ?? st.position;

      const isDslPattern = pat.csn.block1_metadata.constructionMode === 'dsl_pattern';
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const rd of pat.rounds) {
        for (const st of rd.stitches) {
          const p = getStitchPos(st);
          if (p[0] < minX) minX = p[0];
          if (p[0] > maxX) maxX = p[0];
          if (p[1] < minY) minY = p[1];
          if (p[1] > maxY) maxY = p[1];
          if (p[2] < minZ) minZ = p[2];
          if (p[2] > maxZ) maxZ = p[2];
        }
      }

      let sceneUnitsPerCm = 2.2 / Math.max(pat.heightCm, 1);
      if (Number.isFinite(minX)) {
        const spanX = maxX - minX;
        const spanY = maxY - minY;
        const spanZ = maxZ - minZ;
        if (isDslPattern) {
          const maxSceneSpan = Math.max(spanX, spanY, spanZ, 0.25);
          const maxPhysCm = Math.max(pat.maxWidthCm, pat.heightCm, 1);
          sceneUnitsPerCm = maxSceneSpan / maxPhysCm;
        }

        const centerY = (minY + maxY) * 0.5;
        lastModelCenterY = isDslPattern ? Math.max(0.2, centerY) : Math.max(0.75, centerY);

        if (pat !== lastFramedDslPattern) {
          lastFramedDslPattern = pat;
          const horizSpan = Math.max(spanX, spanZ, 0.5);
          const isFlatWide = isDslPattern && spanY < horizSpan * 0.58;
          const boundingRadius = Math.max(1.15, Math.hypot(horizSpan * 0.55, spanY * 0.55));
          const distScale = Math.max(1.08, boundingRadius / 1.12);
          const targetY = isFlatWide ? Math.max(0.18, centerY) : Math.max(0.45, centerY);
          camTargetPos = null;
          camTargetLook = null;
          if (isFlatWide) {
            camera.position.set(
              1.95 * distScale,
              targetY + (3.15 - targetY) * distScale,
              2.85 * distScale,
            );
            controls.target.set(0, targetY, 0);
          } else {
            camera.position.set(
              2.85 * distScale,
              targetY + Math.max(1.15, 2.25 - targetY) * distScale,
              3.75 * distScale,
            );
            controls.target.set(0, targetY, 0);
          }
          controls.update();
        }
      } else {
        lastModelCenterY = 0.96;
      }

      const baseScale =
        sceneUnitsPerCm * pat.gauge.stitchWidthCm * 0.92 * pat.gauge.yarnRadiusScale;

      const effectiveSelectedId = followFocus?.activeStitchId ?? selLoopId;
      const selectedStitch =
        effectiveSelectedId !== null ? visibleMap.get(effectiveSelectedId) ?? null : null;
      const followParentSet = new Set<number>(followFocus?.parentStitchIds ?? []);
      const neighborIds = new Set<number>();
      if (selectedStitch) {
        for (const pid of selectedStitch.parentIds) neighborIds.add(pid);
        for (const cid of selectedStitch.childIds) neighborIds.add(cid);
      }

      if (mode === 'topology3d') {
        // ============================================================
        // FULL INTERACTIVE 3D LOOP DAG + STITCH-MESH POLYGON FACE MODE
        // ============================================================

        // 1. 3D Translucent Stitch-Mesh Face Polygons (Quad / Pentagon / Triangle)
        const facePositions: number[] = [];
        const faceColors: number[] = [];
        const cQuadFace = new THREE.Color('#4C68B1');
        const cPentFace = new THREE.Color('#3E6B5C');
        const cTriFace = new THREE.Color('#C47A2C');

        for (const face of pat.csn.block2_structures.faces) {
          if (face.loopIds.length < 3) continue;
          const verts: Array<[number, number, number]> = [];
          let valid = true;
          for (const lid of face.loopIds) {
            const st = visibleMap.get(lid);
            if (!st) {
              valid = false;
              break;
            }
            verts.push(getStitchPos(st));
          }
          if (!valid) continue;

          const col =
            face.kind === 'pentagon'
              ? cPentFace
              : face.kind === 'triangle'
                ? cTriFace
                : cQuadFace;

          // Fan triangulation from verts[0]
          const v0 = verts[0];
          for (let k = 1; k < verts.length - 1; k++) {
            const v1 = verts[k];
            const v2 = verts[k + 1];
            facePositions.push(v0[0], v0[1], v0[2], v1[0], v1[1], v1[2], v2[0], v2[1], v2[2]);
            faceColors.push(col.r, col.g, col.b, col.r, col.g, col.b, col.r, col.g, col.b);
          }
        }

        if (facePositions.length > 0) {
          const faceGeo = new THREE.BufferGeometry();
          faceGeo.setAttribute('position', new THREE.Float32BufferAttribute(facePositions, 3));
          faceGeo.setAttribute('color', new THREE.Float32BufferAttribute(faceColors, 3));
          const faceMat = new THREE.MeshBasicMaterial({
            vertexColors: true,
            transparent: true,
            opacity: 0.24,
            side: THREE.DoubleSide,
            depthWrite: false,
          });
          const faceMesh = new THREE.Mesh(faceGeo, faceMat);
          modelGroup.add(faceMesh);
          dynamicDisposables.push(faceGeo, faceMat);
        }

        // 2. 3D Continuous Course Edges (horizontal yarn chain around each round)
        const coursePositions: number[] = [];
        const courseLift = 0.008;
        const maxCourseStepSq = (baseScale * 4.5) ** 2;
        for (const rd of activeRounds) {
          const n = rd.stitches.length;
          if (n < 2) continue;
          for (let i = 0; i < n; i++) {
            const a = rd.stitches[i];
            const b = rd.stitches[(i + 1) % n];
            const pa = getStitchPos(a);
            const pb = getStitchPos(b);
            const dx = pb[0] - pa[0];
            const dy = pb[1] - pa[1];
            const dz = pb[2] - pa[2];
            if (dx * dx + dy * dy + dz * dz > maxCourseStepSq) continue;
            coursePositions.push(
              pa[0] + a.normal[0] * courseLift,
              pa[1] + a.normal[1] * courseLift,
              pa[2] + a.normal[2] * courseLift,
              pb[0] + b.normal[0] * courseLift,
              pb[1] + b.normal[1] * courseLift,
              pb[2] + b.normal[2] * courseLift,
            );
          }
        }
        if (coursePositions.length > 0) {
          const courseGeo = new THREE.BufferGeometry();
          courseGeo.setAttribute('position', new THREE.Float32BufferAttribute(coursePositions, 3));
          const courseMat = new THREE.LineBasicMaterial({
            color: '#7A8699',
            transparent: true,
            opacity: 0.72,
          });
          const courseLines = new THREE.LineSegments(courseGeo, courseMat);
          modelGroup.add(courseLines);
          dynamicDisposables.push(courseGeo, courseMat);
        }

        // 3. 3D Directed Wale Parent -> Child Edges + Incident Highlight Edges
        const edgePositions: number[] = [];
        const edgeColors: number[] = [];
        const hiPositions: number[] = [];
        const cSc = new THREE.Color('#2E4A8F');
        const cInc = new THREE.Color('#2F7A5E');
        const cDec = new THREE.Color('#C46E1B');
        const cJoin = new THREE.Color('#C44B3B');
        const waleLift = 0.016;
        const hiLift = 0.03;

        for (const edge of pat.csn.block2_structures.loopEdges) {
          const p = visibleMap.get(edge.parentId);
          const c = visibleMap.get(edge.childId);
          if (!p || !c) continue;
          const pp = getStitchPos(p);
          const cp = getStitchPos(c);

          const isSelectedEdge =
            selectedStitch !== null &&
            (edge.parentId === selectedStitch.id || edge.childId === selectedStitch.id);

          if (isSelectedEdge) {
            hiPositions.push(
              pp[0] + p.normal[0] * hiLift,
              pp[1] + p.normal[1] * hiLift,
              pp[2] + p.normal[2] * hiLift,
              cp[0] + c.normal[0] * hiLift,
              cp[1] + c.normal[1] * hiLift,
              cp[2] + c.normal[2] * hiLift,
            );
          }

          edgePositions.push(
            pp[0] + p.normal[0] * waleLift,
            pp[1] + p.normal[1] * waleLift,
            pp[2] + p.normal[2] * waleLift,
            cp[0] + c.normal[0] * waleLift,
            cp[1] + c.normal[1] * waleLift,
            cp[2] + c.normal[2] * waleLift,
          );
          const col =
            edge.kind === 'join'
              ? cJoin
              : edge.kind === 'inc'
                ? cInc
                : edge.kind === 'dec'
                  ? cDec
                  : cSc;
          edgeColors.push(col.r, col.g, col.b, col.r, col.g, col.b);
        }

        if (edgePositions.length > 0) {
          const dagGeo = new THREE.BufferGeometry();
          dagGeo.setAttribute('position', new THREE.Float32BufferAttribute(edgePositions, 3));
          dagGeo.setAttribute('color', new THREE.Float32BufferAttribute(edgeColors, 3));
          const dagMat = new THREE.LineBasicMaterial({
            vertexColors: true,
            transparent: true,
            opacity: 0.9,
          });
          const dagLines = new THREE.LineSegments(dagGeo, dagMat);
          modelGroup.add(dagLines);
          dynamicDisposables.push(dagGeo, dagMat);
        }

        if (hiPositions.length > 0) {
          const hiGeo = new THREE.BufferGeometry();
          hiGeo.setAttribute('position', new THREE.Float32BufferAttribute(hiPositions, 3));
          const hiMat = new THREE.LineBasicMaterial({
            color: '#1D4ED8',
          });
          const hiLines = new THREE.LineSegments(hiGeo, hiMat);
          modelGroup.add(hiLines);
          dynamicDisposables.push(hiGeo, hiMat);
        }

        // 4. 3D Interactive Stitch Nodes (Instanced Spheres, clickable via raycaster)
        if (allStitches.length > 0) {
          const nodeInst = new THREE.InstancedMesh(topoNodeGeo, topoNodeMat, allStitches.length);
          const nodeRadius = Math.max(0.022, baseScale * 0.25);

          for (let i = 0; i < allStitches.length; i++) {
            const st = allStitches[i];
            const posArr = getStitchPos(st);
            const isSel = selectedStitch?.id === st.id;
            const isNeigh = neighborIds.has(st.id);
            const rScale = isSel ? nodeRadius * 1.85 : isNeigh ? nodeRadius * 1.38 : nodeRadius;

            _pos.set(
              posArr[0] + st.normal[0] * waleLift,
              posArr[1] + st.normal[1] * waleLift,
              posArr[2] + st.normal[2] * waleLift,
            );
            _mat.makeScale(rScale, rScale, rScale);
            _mat.setPosition(_pos);
            nodeInst.setMatrixAt(i, _mat);

            if (isSel) {
              _color.set('#1D4ED8');
            } else if (isNeigh) {
              _color.set(selectedStitch?.parentIds.includes(st.id) ? '#2E4A8F' : '#0F766E');
            } else if (sim) {
              const errMm = sim.perStitchErrorMm.get(st.id) ?? 0;
              if (errMm < 1.8) _color.set('#3E6B5C');
              else if (errMm < 4.0) _color.set('#D49A3A');
              else _color.set('#C44B3B');
            } else if (st.kind === 'inc') {
              _color.set('#3E6B5C');
            } else if (st.kind === 'dec') {
              _color.set('#C46E1B');
            } else if (st.kind === 'MR') {
              _color.set('#2E4A8F');
            } else {
              _color.set(
                st.hasColorOverride ? st.color : (st.branchDisplayColor ?? st.color),
              );
              // Keep very pale/dark yarn nodes distinguishable on light studio background
              const hsl = { h: 0, s: 0, l: 0 };
              _color.getHSL(hsl);
              if (hsl.l > 0.82) _color.setHSL(hsl.h, Math.max(hsl.s, 0.14), 0.72);
            }
            nodeInst.setColorAt(i, _color);
          }

          nodeInst.instanceMatrix.needsUpdate = true;
          if (nodeInst.instanceColor) nodeInst.instanceColor.needsUpdate = true;
          nodeInst.computeBoundingSphere();
          modelGroup.add(nodeInst);
          dynamicDisposables.push(nodeInst);
          interactiveInstMesh = nodeInst;
          interactiveStitches = allStitches;

          if (selectedStitch) {
            addSelectedHalo(selectedStitch, getStitchPos(selectedStitch), nodeRadius * 2.5);
          }
        }
      } else {
        // ============================================================
        // REALISTIC INTERLOCKING 3D YARN LOOP MODE (TopoKnit-inspired)
        // ============================================================
        if (allStitches.length > 0) {
          const instMesh = new THREE.InstancedMesh(stitchGeo, stitchMat, allStitches.length);
          instMesh.castShadow = !isSoftwareGl;
          instMesh.receiveShadow = !isSoftwareGl;

          for (let i = 0; i < allStitches.length; i++) {
            const st = allStitches[i];
            const isActiveRoundStitch = st.roundIndex === clampedRounds - 1;
            const isCurrentRound = isActiveRoundStitch && clampedRounds < pat.rounds.length;
            const isSel = selectedStitch?.id === st.id;
            const isFollowParent = followFocus !== null && followParentSet.has(st.id);
            const isFollowUpcoming =
              followFocus !== null &&
              isActiveRoundStitch &&
              st.indexInRound > followFocus.completedCountInActiveRound;
            const heightFactor =
              st.heightOp === 'slst'
                ? 0.56
                : st.heightOp === 'ch'
                  ? 0.68
                  : st.heightOp === 'tr'
                    ? 1.88
                    : st.heightOp === 'dc'
                      ? 1.52
                      : st.heightOp === 'hdc'
                        ? 1.25
                        : 1.0;

            const posArr = getStitchPos(st);
            _pos.set(posArr[0], posArr[1], posArr[2]);
            _norm.set(st.normal[0], st.normal[1], st.normal[2]).normalize();
            if (st.heightOp === 'hdc' || st.heightOp === 'dc' || st.heightOp === 'tr') {
              _pos.addScaledVector(_norm, baseScale * (heightFactor - 1.0) * 0.36);
            }
            if (st.anchor === 'FP') {
              _pos.addScaledVector(_norm, baseScale * 0.28);
            } else if (st.anchor === 'BP') {
              _pos.addScaledVector(_norm, -baseScale * 0.24);
            }
            const spikeStretch = st.spikeDepth && st.spikeDepth > 1 ? 1 + (st.spikeDepth - 1) * 0.65 : 1.0;
            _tan.set(st.tangent[0], st.tangent[1], st.tangent[2]).normalize();
            // Binormal = normal x tangent (points upward along meridian)
            _binorm.crossVectors(_norm, _tan).normalize();
            if (_binorm.lengthSq() < 0.01) {
              _binorm.set(0, 1, 0);
            }
            // Re-orthogonalize tangent
            _tan.crossVectors(_binorm, _norm).normalize();

            _rotMat.makeBasis(_tan, _binorm, _norm);

            // Deterministic subtle organic hand-knit jitter (±4.5%)
            const hash = ((st.id * 2654435761) >>> 0) / 4294967295;
            const jitter = 0.955 + hash * 0.09;
            const activeBoost = isSel
              ? 1.24
              : isFollowParent
                ? 1.14
                : isFollowUpcoming
                  ? 0.92
                  : isCurrentRound && !followFocus
                    ? 1.12
                    : 1.0;
            // Interlocking width/height calibrated so adjacent braided FLO/BLO arches meet seamlessly
            const isChain = st.heightOp === 'ch';
            _scaleVec.set(
              baseScale * (isChain ? 0.92 : 1.14) * jitter * activeBoost,
              baseScale * (isChain ? 0.62 : 1.06) * heightFactor * spikeStretch * jitter * activeBoost,
              baseScale *
                (isChain ? 0.68 : 0.96) *
                (st.heightOp === 'hdc' || st.heightOp === 'dc' || st.heightOp === 'tr' ? 1.12 : 1.0) *
                (st.anchor === 'FP' ? 1.18 : 1.0) *
                jitter *
                activeBoost,
            );

            _mat.copy(_rotMat);
            _mat.scale(_scaleVec);
            _mat.setPosition(_pos);
            instMesh.setMatrixAt(i, _mat);

            if (sim && sim.mode !== 'free') {
              // Millimeter geometric deviation heatmap (<1.8mm sage, 1.8-4mm amber, >4mm terracotta)
              const errMm = sim.perStitchErrorMm.get(st.id) ?? 0;
              if (errMm < 1.8) {
                _color.set('#3E6B5C');
              } else if (errMm < 4.0) {
                const t = (errMm - 1.8) / 2.2;
                _color.set('#3E6B5C').lerp(new THREE.Color('#D49A3A'), t);
              } else {
                const t = Math.min(1, (errMm - 4.0) / 4.0);
                _color.set('#D49A3A').lerp(new THREE.Color('#C44B3B'), t);
              }
            } else if (highlightTypes) {
              if (st.kind === 'inc') _color.set('#3E6B5C');
              else if (st.kind === 'dec') _color.set('#B86B22');
              else if (st.kind === 'MR') _color.set('#2E4A8F');
              else _color.set('#D4D1C8');
            } else {
              _color.set(st.color);
              if (followFocus) {
                if (isSel) {
                  _color.lerp(new THREE.Color('#2E4A8F'), 0.58);
                } else if (isFollowParent) {
                  _color.lerp(new THREE.Color('#2F7A5E'), 0.42);
                } else if (isFollowUpcoming) {
                  _color.lerp(new THREE.Color('#E8E7E1'), 0.68);
                } else {
                  _color.offsetHSL(0, 0, (hash - 0.5) * 0.045);
                }
              } else if (isCurrentRound) {
                _color.lerp(new THREE.Color('#2E4A8F'), 0.32);
              } else {
                // Subtle yarn ply luminance variation
                _color.offsetHSL(0, 0, (hash - 0.5) * 0.045);
              }
            }
            instMesh.setColorAt(i, _color);
          }

          instMesh.instanceMatrix.needsUpdate = true;
          if (instMesh.instanceColor) instMesh.instanceColor.needsUpdate = true;
          instMesh.computeBoundingSphere();
          modelGroup.add(instMesh);
          dynamicDisposables.push(instMesh);
          interactiveInstMesh = instMesh;
          interactiveStitches = allStitches;

          if (selectedStitch) {
            addSelectedHalo(selectedStitch, getStitchPos(selectedStitch), baseScale * 0.66, haloMat);
          }
          if (followFocus) {
            for (const pid of followFocus.parentStitchIds) {
              const pSt = visibleMap.get(pid);
              if (pSt) {
                addSelectedHalo(pSt, getStitchPos(pSt), baseScale * 0.56, parentHaloMat);
              }
            }
          }
        }

        // Inner plump fiberfill / yarn lining core (hidden during PBD relaxation or open DSL lace/hyperbolic pieces)
        const skipCoreForOpenDsl =
          pat.csn.block1_metadata.constructionMode === 'dsl_pattern' &&
          pat.csn.block1_metadata.openTop;
        if (!sim && !skipCoreForOpenDsl) {
          const coreGeo = buildInnerCoreGeometry(pat, clampedRounds);
          if (coreGeo) {
            const coreMesh = new THREE.Mesh(coreGeo, coreMat);
            coreMesh.receiveShadow = !isSoftwareGl;
            modelGroup.add(coreMesh);
            dynamicDisposables.push(coreGeo);
          }
        }

        // Sculpted composite accent details (ears, spots, eyes, stems, leaves) revealed as rounds reach their height
        const maxVisibleY = activeRounds[activeRounds.length - 1]?.yScene ?? 0;
        const heightScene = 2.2;
        for (const acc of pat.accents) {
          const accY = acc.position[1] * heightScene;
          if (accY > maxVisibleY + 0.14 && clampedRounds < pat.rounds.length) continue;

          let geo: THREE.BufferGeometry;
          if (acc.kind === 'ear') {
            geo = new THREE.ConeGeometry(1, 1.8, 12);
          } else if (acc.kind === 'stem') {
            geo = new THREE.CylinderGeometry(0.65, 1, 1.6, 10);
          } else if (acc.kind === 'leaf') {
            geo = new THREE.SphereGeometry(1, 12, 8);
          } else {
            geo = new THREE.SphereGeometry(1, 14, 12);
          }

          const mat = new THREE.MeshStandardMaterial({
            color: acc.color,
            roughness: acc.roughness ?? 0.85,
            metalness: acc.kind === 'eye' ? 0.15 : 0.02,
          });
          const mesh = new THREE.Mesh(geo, mat);
          mesh.position.set(acc.position[0] * heightScene, accY, acc.position[2] * heightScene);
          if (acc.kind === 'spot') {
            // Align flat crocheted spot flush against the curved dome surface
            mesh.lookAt(
              acc.position[0] * heightScene * 2.2,
              accY + 0.55,
              acc.position[2] * heightScene * 2.2,
            );
            mesh.scale.set(
              acc.scale[0] * heightScene * 0.85,
              acc.scale[1] * heightScene * 0.85,
              acc.scale[2] * heightScene * 0.65,
            );
          } else {
            if (acc.rotation) {
              mesh.rotation.set(acc.rotation[0], acc.rotation[1], acc.rotation[2]);
            }
            mesh.scale.set(
              acc.scale[0] * heightScene,
              acc.scale[1] * heightScene,
              acc.scale[2] * heightScene,
            );
          }
          mesh.castShadow = !isSoftwareGl;
          modelGroup.add(mesh);
          dynamicDisposables.push(geo, mat);
        }
      }

      // Optional continuous spiral yarn path visualization (works in both modes)
      if (showSpiral && allStitches.length > 2) {
        const linePts = allStitches.map((st) => {
          const p = getStitchPos(st);
          return new THREE.Vector3(
            p[0] + st.normal[0] * 0.055,
            p[1] + st.normal[1] * 0.055,
            p[2] + st.normal[2] * 0.055,
          );
        });
        const lineGeo = new THREE.BufferGeometry().setFromPoints(linePts);
        const lineMat = new THREE.LineBasicMaterial({ color: '#2E4A8F' });
        const spiralLine = new THREE.Line(lineGeo, lineMat);
        modelGroup.add(spiralLine);
        dynamicDisposables.push(lineGeo, lineMat);
      }

      // Optional reference mesh wireframe (either imported OBJ/STL or target silhouette cage)
      if (showWire) {
        if (pat.referenceMeshPositions && pat.referenceMeshPositions.length >= 9) {
          const refGeo = new THREE.BufferGeometry();
          const scaled = new Float32Array(pat.referenceMeshPositions.length);
          const s = 2.2;
          for (let i = 0; i < pat.referenceMeshPositions.length; i++) {
            scaled[i] = pat.referenceMeshPositions[i] * s;
          }
          refGeo.setAttribute('position', new THREE.BufferAttribute(scaled, 3));
          const wireGeo = new THREE.WireframeGeometry(refGeo);
          const wireMat = new THREE.LineBasicMaterial({
            color: '#2E4A8F',
            transparent: true,
            opacity: 0.28,
          });
          const wireLines = new THREE.LineSegments(wireGeo, wireMat);
          modelGroup.add(wireLines);
          dynamicDisposables.push(refGeo, wireGeo, wireMat);
        } else {
          // Draw round level-set contour rings (AmiGo / AutoKnit isoline view)
          const ringMat = new THREE.LineBasicMaterial({
            color: '#2E4A8F',
            transparent: true,
            opacity: 0.45,
          });
          dynamicDisposables.push(ringMat);
          for (const rd of pat.rounds) {
            const pts = rd.stitches.map(
              (st) => new THREE.Vector3(st.position[0] * 1.04, st.position[1], st.position[2] * 1.04),
            );
            if (pts.length > 2) pts.push(pts[0].clone());
            const g = new THREE.BufferGeometry().setFromPoints(pts);
            const loop = new THREE.Line(g, ringMat);
            modelGroup.add(loop);
            dynamicDisposables.push(g);
          }
        }
      }

      // Subtle ghost contour of upcoming unworked rounds during Follow-Along mode for spatial context
      if (followFocus && !showWire && clampedRounds < pat.rounds.length) {
        const ghostMat = new THREE.LineBasicMaterial({
          color: '#8D98AB',
          transparent: true,
          opacity: 0.28,
        });
        dynamicDisposables.push(ghostMat);
        for (let rIdx = clampedRounds; rIdx < pat.rounds.length; rIdx++) {
          const rd = pat.rounds[rIdx];
          if (rd.stitches.length < 3) continue;
          const pts = rd.stitches.map(
            (st) => new THREE.Vector3(st.position[0], st.position[1], st.position[2]),
          );
          pts.push(pts[0].clone());
          const g = new THREE.BufferGeometry().setFromPoints(pts);
          const loop = new THREE.Line(g, ghostMat);
          modelGroup.add(loop);
          dynamicDisposables.push(g);
        }
      }

      requestRender();
    }

    function setCameraPreset(preset: CameraPreset) {
      const lookY = lastModelCenterY;
      if (preset === 'iso') {
        camTargetPos = new THREE.Vector3(3.15, lookY < 0.6 ? 2.95 : 2.35, 3.95);
        camTargetLook = new THREE.Vector3(0, lookY, 0);
      } else if (preset === 'front') {
        camTargetPos = new THREE.Vector3(0, Math.max(0.85, lookY + 0.2), 4.65);
        camTargetLook = new THREE.Vector3(0, lookY, 0);
      } else {
        camTargetPos = new THREE.Vector3(0, 4.95, 0.45);
        camTargetLook = new THREE.Vector3(0, Math.min(lookY, 0.85), 0);
      }
      requestRender();
    }

    sceneControllerRef.current = {
      rebuildModel,
      setCameraPreset,
      requestRender,
    };

    // Initial build
    const p = propsRef.current;
    rebuildModel(
      p.pattern,
      p.activeRound,
      p.highlightStitchTypes,
      p.showSpiralPath,
      p.showWireframe,
      p.viewMode,
      p.selectedLoopId,
      p.pbdSimulation,
      p.followAlongFocus,
    );
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // ResizeObserver so canvas adapts smoothly to layout changes
    const ro = new ResizeObserver(() => {
      if (disposed || !container) return;
      const w = Math.max(container.clientWidth, 240);
      const h = Math.max(container.clientHeight, 240);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    ro.observe(container);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      ro.disconnect();
      controls.dispose();
      canvasEl.removeEventListener('pointerdown', onPointerDown);
      canvasEl.removeEventListener('pointerup', onPointerUp);
      canvasEl.removeEventListener('webglcontextlost', onContextLost);
      canvasEl.removeEventListener('webglcontextrestored', onContextRestored);
      clearModelGroup();
      stitchGeo.dispose();
      stitchMat.dispose();
      topoNodeGeo.dispose();
      topoNodeMat.dispose();
      haloGeo.dispose();
      haloMat.dispose();
      parentHaloMat.dispose();
      yarnBump.dispose();
      coreMat.dispose();
      plinthGeo.dispose();
      plinthMat.dispose();
      rimRingGeo.dispose();
      rimRingMat.dispose();
      shadowGeo.dispose();
      shadowMat.dispose();
      shadowTex.dispose();
      envRT.dispose();
      renderer.dispose();
      if (canvasEl.parentNode === container) {
        container.removeChild(canvasEl);
      }
      sceneControllerRef.current = null;
    };
  }, []);

  // Update 3D model when pattern/round/toggles/mode/selection/PBD/followAlong change without recreating renderer
  useEffect(() => {
    sceneControllerRef.current?.rebuildModel(
      pattern,
      activeRound,
      highlightStitchTypes,
      showSpiralPath,
      showWireframe,
      viewMode,
      selectedLoopId,
      pbdSimulation,
      followAlongFocus,
    );
  }, [
    pattern,
    activeRound,
    highlightStitchTypes,
    showSpiralPath,
    showWireframe,
    viewMode,
    selectedLoopId,
    pbdSimulation,
    followAlongFocus,
  ]);

  // Step-by-step playback ("边看边钩"逐圈生长)
  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(() => {
      onActiveRoundChange(activeRound >= pattern.rounds.length ? 1 : activeRound + 1);
    }, 620);
    return () => window.clearInterval(timer);
  }, [isPlaying, activeRound, pattern.rounds.length, onActiveRoundChange]);

  const currentRoundObj = pattern.rounds[Math.min(activeRound - 1, pattern.rounds.length - 1)];

  return (
    <div
      className={
        compact
          ? 'relative w-full h-full min-h-[170px] bg-[#EFEFEB] overflow-hidden rounded-xl border border-[#E2E2DC]'
          : 'relative w-full h-[500px] lg:h-[calc(100vh-148px)] lg:min-h-[560px] lg:max-h-[720px] bg-[#EFEFEB] overflow-hidden rounded-xl border border-[#E2E2DC]'
      }
      data-testid="crochet-3d-viewport"
      data-view-mode={viewMode}
      data-active-round={activeRound}
      data-total-rounds={pattern.rounds.length}
      data-follow-stitch={followAlongFocus?.activeStitchId ?? ''}
    >
      {/* Dedicated isolated WebGL mount node */}
      <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />

      {webglLost && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#EFEFEB] text-[#18181B] p-6 text-center">
          <p className="text-sm font-medium">WebGL 渲染上下文已暂停</p>
          <p className="text-xs text-[#646460] mt-1">可切换到右侧符号图或文字图解继续查看。</p>
        </div>
      )}

      {/* Minimal top-left active round, 3D topology legend & PBD readout (no backdrop-filter over WebGL) */}
      {compact ? (
        <div className="pointer-events-none absolute top-2.5 left-2.5 z-10 flex items-center gap-2 bg-[#FFFFFF]/95 border border-[#E2E2DC] rounded-lg px-2.5 py-1.5 shadow-xs text-[11px] text-[#3F3F46] max-w-[82%]">
          <span className="font-mono font-semibold text-[#18181B] tabular-nums whitespace-nowrap">
            R{activeRound}/{pattern.rounds.length}
          </span>
          <span aria-hidden="true" className="text-[#C8C8C0]">·</span>
          <span className="text-[#2E4A8F] whitespace-nowrap">蓝环当前针</span>
          {followAlongFocus && followAlongFocus.parentStitchIds.length > 0 && (
            <span className="text-[#2F7A5E] whitespace-nowrap">绿环父针位</span>
          )}
        </div>
      ) : (
        <div className="pointer-events-none absolute top-4 left-4 z-10 flex flex-col gap-0.5 bg-[#FFFFFF]/95 border border-[#E2E2DC] rounded-lg px-3.5 py-2.5 shadow-xs max-w-[90%]">
          <div className="flex items-center gap-2 text-xs text-[#646460]">
            <span className="font-medium text-[#18181B]">{pattern.title}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              R{activeRound} / {pattern.rounds.length}
            </span>
          </div>
          {currentRoundObj && (
            <div className="text-xs font-mono text-[#2E4A8F] font-medium tabular-nums truncate">
              {currentRoundObj.cnText}
            </div>
          )}
          {followAlongFocus && currentRoundObj && (
            <div
              className="mt-1 pt-1 border-t border-[#ECECE6] flex flex-wrap items-center gap-x-2 text-[11px] text-[#3F3F46]"
              data-testid="viewport-follow-hud"
            >
              <span className="font-semibold text-[#2E4A8F]">跟钩定位</span>
              <span className="font-mono tabular-nums">
                已完成 {followAlongFocus.completedCountInActiveRound}/{currentRoundObj.stitchCount} 针
              </span>
              <span aria-hidden="true" className="text-[#C8C8C0]">·</span>
              <span className="text-[#2E4A8F]">蓝环当前针</span>
              {followAlongFocus.parentStitchIds.length > 0 && (
                <span className="text-[#2F7A5E]">绿环父针位</span>
              )}
            </div>
          )}
          {viewMode === 'topology3d' && (
            <div
              className="mt-1 pt-1 border-t border-[#ECECE6] flex flex-wrap items-center gap-x-2 text-[11px] text-[#3F3F46]"
              data-testid="topology-3d-legend"
            >
              <span className="font-semibold text-[#2E4A8F]">3D 立体拓扑</span>
              <span>点击节点定位</span>
              <span aria-hidden="true" className="text-[#C8C8C0]">·</span>
              <span className="text-[#2E4A8F]">四边 Quad</span>
              <span className="text-[#3E6B5C]">五边加针</span>
              <span className="text-[#B86B22]">三角减针</span>
            </div>
          )}
          {physicsRelaxed && pbdSimulation && (
            <div
              className="mt-1 pt-1 border-t border-[#ECECE6] flex flex-wrap items-center gap-x-2 text-[11px] font-mono tabular-nums text-[#3F3F46]"
              data-testid="pbd-error-readout"
            >
              <span className="font-semibold text-[#3E6B5C]">
                {pbdSimulation.mode === 'free' ? 'XPBD 自由物理成型' : 'XPBD 形态松弛'}
              </span>
              {pbdSimulation.mode === 'free' ? (
                <>
                  <span>应变 {pbdSimulation.meanStrainPct ?? 0}%</span>
                  <span aria-hidden="true" className="text-[#C8C8C0]">·</span>
                  <span>起伏 {pbdSimulation.outOfPlaneAmplitudeMm ?? 0}mm</span>
                  <span aria-hidden="true" className="text-[#C8C8C0]">·</span>
                  <span>防穿模 {pbdSimulation.collisionResolvedCount ?? 0}次</span>
                </>
              ) : (
                <>
                  <span>位移 {pbdSimulation.meanErrorMm}mm</span>
                  <span aria-hidden="true" className="text-[#C8C8C0]">·</span>
                  <span>应变 {pbdSimulation.meanStrainPct ?? 0}%</span>
                  <span aria-hidden="true" className="text-[#C8C8C0]">·</span>
                  <span>防穿模 {pbdSimulation.collisionResolvedCount ?? 0}次</span>
                </>
              )}
              <span aria-hidden="true" className="text-[#C8C8C0]">·</span>
              <span>{pbdSimulation.solveTimeMs}ms</span>
            </div>
          )}
        </div>
      )}

      {compact ? (
        <button
          type="button"
          onClick={() => sceneControllerRef.current?.setCameraPreset('iso')}
          title="重置视角"
          aria-label="重置视角"
          className="absolute top-2.5 right-2.5 z-10 p-1.5 rounded-lg bg-[#FFFFFF]/95 border border-[#E2E2DC] text-[#52525B] hover:text-[#18181B] shadow-xs transition-colors"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
      ) : (
      /* Sleek 1-Row Default Bottom Control Dock + Collapsible Display Settings Tray */
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 w-[min(96%,760px)] flex flex-col items-center gap-1.5">
        {settingsOpen && (
          <div
            data-testid="viewport-display-settings"
            className="w-full bg-[#FFFFFF]/96 border border-[#E2E2DC] rounded-xl px-3.5 py-2.5 shadow-sm flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={onToggleHighlightStitchTypes}
                aria-pressed={highlightStitchTypes}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  highlightStitchTypes
                    ? 'bg-[#2E4A8F] text-white'
                    : 'bg-[#F3F3EE] text-[#3F3F46] hover:bg-[#E8E8E1]'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>针法高亮</span>
              </button>

              <button
                type="button"
                onClick={onTogglePhysicsRelaxed}
                aria-pressed={physicsRelaxed}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  physicsRelaxed
                    ? 'bg-[#3E6B5C] text-white'
                    : 'bg-[#F3F3EE] text-[#3F3F46] hover:bg-[#E8E8E1]'
                }`}
              >
                <Activity className="w-3.5 h-3.5" />
                <span>形态松弛预览</span>
              </button>

              <button
                type="button"
                onClick={() => setShowSpiralPath((v) => !v)}
                aria-pressed={showSpiralPath}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  showSpiralPath
                    ? 'bg-[#2E4A8F] text-white'
                    : 'bg-[#F3F3EE] text-[#3F3F46] hover:bg-[#E8E8E1]'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                <span>螺旋线</span>
              </button>

              <button
                type="button"
                onClick={() => setShowWireframe((v) => !v)}
                aria-pressed={showWireframe}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  showWireframe
                    ? 'bg-[#2E4A8F] text-white'
                    : 'bg-[#F3F3EE] text-[#3F3F46] hover:bg-[#E8E8E1]'
                }`}
              >
                <Grid className="w-3.5 h-3.5" />
                <span>等值线</span>
              </button>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => sceneControllerRef.current?.setCameraPreset('iso')}
                className="px-2 py-1 text-xs text-[#52525B] hover:text-[#18181B] hover:bg-[#F3F3EE] rounded-md transition-colors whitespace-nowrap"
              >
                透视
              </button>
              <button
                type="button"
                onClick={() => sceneControllerRef.current?.setCameraPreset('front')}
                className="px-2 py-1 text-xs text-[#52525B] hover:text-[#18181B] hover:bg-[#F3F3EE] rounded-md transition-colors whitespace-nowrap"
              >
                正视
              </button>
              <button
                type="button"
                onClick={() => sceneControllerRef.current?.setCameraPreset('top')}
                className="px-2 py-1 text-xs text-[#52525B] hover:text-[#18181B] hover:bg-[#F3F3EE] rounded-md transition-colors whitespace-nowrap"
              >
                俯视
              </button>
            </div>
          </div>
        )}

        <div className="w-full bg-[#FFFFFF]/96 border border-[#E2E2DC] rounded-xl px-3 py-2 shadow-sm flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              if (!isPlaying && activeRound >= pattern.rounds.length) {
                onActiveRoundChange(1);
              }
              setIsPlaying((p) => !p);
            }}
            aria-label={isPlaying ? '暂停逐圈生长动画' : '播放逐圈生长动画'}
            className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-[#2E4A8F] text-white hover:bg-[#243B73] transition-colors shrink-0"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
          </button>

          <input
            id="round-scrubber"
            aria-label="逐圈进度"
            type="range"
            min={1}
            max={pattern.rounds.length}
            value={activeRound}
            onChange={(e) => {
              setIsPlaying(false);
              onActiveRoundChange(Number(e.target.value));
            }}
            className="flex-1 min-w-[68px] accent-[#2E4A8F] cursor-pointer"
          />

          <span className="text-xs font-mono tabular-nums text-[#18181B] shrink-0">
            R{activeRound}/{pattern.rounds.length}
          </span>

          <div className="inline-flex items-center p-0.5 bg-[#EFEFEA] rounded-md shrink-0">
            <button
              type="button"
              data-testid="viewport-mode-yarn"
              onClick={() => onViewModeChange('yarn')}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                viewMode === 'yarn'
                  ? 'bg-white text-[#18181B] shadow-2xs'
                  : 'text-[#52525B] hover:text-[#18181B]'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>实体毛线</span>
            </button>
            <button
              type="button"
              data-testid="viewport-mode-topology3d"
              onClick={() => onViewModeChange('topology3d')}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                viewMode === 'topology3d'
                  ? 'bg-[#2E4A8F] text-white shadow-2xs'
                  : 'text-[#52525B] hover:text-[#18181B]'
              }`}
            >
              <GitBranch className="w-3.5 h-3.5" />
              <span>3D 拓扑图</span>
            </button>
          </div>

          <button
            type="button"
            data-testid="viewport-settings-toggle"
            onClick={() => setSettingsOpen((v) => !v)}
            aria-expanded={settingsOpen}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              settingsOpen || highlightStitchTypes || physicsRelaxed || showSpiralPath || showWireframe
                ? 'bg-[#2E4A8F]/10 text-[#2E4A8F]'
                : 'bg-[#F3F3EE] text-[#3F3F46] hover:bg-[#E8E8E1]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">显示设置</span>
            {settingsOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
          </button>

          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              onActiveRoundChange(pattern.rounds.length);
              sceneControllerRef.current?.setCameraPreset('iso');
            }}
            aria-label="重置视图"
            title="重置视图"
            className="p-1.5 text-[#52525B] hover:text-[#18181B] hover:bg-[#F3F3EE] rounded-md transition-colors shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      )}
    </div>
  );
};
