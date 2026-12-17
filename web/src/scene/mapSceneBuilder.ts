import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { DerivedNode, LoadedDataset, ResultsData, TimeseriesData } from '../data/types.ts';
import type { LayerVisibility } from '../store/useView.ts';

// Co-located tanks seated cleanly inside the treatment plant compound boundary
const PLANT_TANK_OFFSETS: Record<string, [number, number]> = {
  'T-G1': [-95, 92],
  'T-G2': [95, 92],
  'T-E1': [122, -26],
};

function tankSimKey(id: string): string {
  if (id === 'T-G1' || id === 'T-G2') return 'PLANT';
  return id;
}

export interface PickHit {
  id: string;
  kind: DerivedNode['kind'] | 'pipe';
}

export interface SceneUpdateParams {
  layers: LayerVisibility;
  focusAreaDistId: number | null;
  focusHayy: string | null;
  focusZone: number | null;
  isolateZone: boolean;
  zoneView: string;
  terrainScale: number;
  structureScale: number;
  mode: '3D' | '2D';
  isXray: boolean;
  xrayGlow: boolean;
  showRawNow: boolean;
  replayHour: number;
  monteCarlo: ResultsData['monte_carlo'];
  timeseries: TimeseriesData | null;
}

export interface DrawCallEstimate {
  beforeOptimization: number;
  afterOptimization: number;
  activeDrawCalls: number;
  instancedBatches: number;
  individualMeshes: number;
}

interface TankVisual {
  id: string;
  x: number;
  z: number;
  r: number;
  h: number;
  towerH: number;
  accentHex: string;
  baseFillFrac: number;
  deadFrac: number;
  capM3: number;
  zone: number;
  visible: boolean;
  instanceIdx: number;
  ribStart: number;
  towerLegStart: number;
  towerLegCount: number;
  towerBraceStart: number;
  towerBraceCount: number;
}

interface PumpStaticInstance {
  stationId: string;
  x: number;
  z: number;
  skidW: number;
  padIdx: number;
  plinthStart: number;
  plinthCount: number;
  cylStart: number;
  cylCount: number;
  plinthSpecs: { lx: number; ly: number; lz: number; sx: number; sy: number; sz: number }[];
  cylSpecs: {
    lx: number;
    ly: number;
    lz: number;
    sx: number;
    sy: number;
    sz: number;
    quat: THREE.Quaternion;
    colorHex: number;
  }[];
}

interface PrvInstance {
  id: string;
  x: number;
  z: number;
  idx: number;
}

interface VaultItem {
  node: DerivedNode;
  isDist: boolean;
  zone: number;
  dmaKey: string;
  trunk: string;
  baseIdx: number;
  ringIdx: number;
  baseColorHex: number;
  visible: boolean;
}

interface FlowPulse {
  idx: number;
  waypoints: [number, number][];
  segLens: number[];
  totalLen: number;
  y: number;
  t: number;
  speed: number;
  segId: string;
  kind: string;
  to: string;
  visible: boolean;
}

interface PipePiece {
  mid: [number, number];
  horizLen: number;
  quat: THREE.Quaternion;
}

interface PipeMeshItem {
  seg: LoadedDataset['derived']['segments'][number];
  pieceStart: number;
  pieces: PipePiece[];
  jointStart: number;
  jointCoords: [number, number][];
  flangeStart: number;
  flanges: { pos: [number, number]; quat: THREE.Quaternion }[];
  saddleStart: number;
  saddles: { pos: [number, number]; rotY: number }[];
  baseColor: number;
  zone: number | 'nile';
  visible: boolean;
  dimmed: boolean;
  pickHit: PickHit;
}

/**
 * Merges transformed geometries into one GPU buffer, baking uniform vertex colors when requested,
 * and disposes every intermediate source geometry so nothing leaks before tracking the output.
 */
function mergePartGeometries(
  parts: { geom: THREE.BufferGeometry; matrix?: THREE.Matrix4; colorHex?: number }[],
  withVertexColors = false,
): THREE.BufferGeometry {
  const prepared: THREE.BufferGeometry[] = [];
  const tmpCol = new THREE.Color();

  for (const part of parts) {
    const g = part.geom.index ? part.geom.toNonIndexed() : part.geom.clone();
    if (part.geom.index) part.geom.dispose();
    else part.geom.dispose();

    if (part.matrix) {
      g.applyMatrix4(part.matrix);
    }
    if (g.hasAttribute('uv')) {
      g.deleteAttribute('uv');
    }
    if (!g.hasAttribute('normal')) {
      g.computeVertexNormals();
    }
    if (withVertexColors) {
      const posAttr = g.getAttribute('position');
      const count = posAttr.count;
      const colors = new Float32Array(count * 3);
      tmpCol.setHex(part.colorHex ?? 0xffffff);
      for (let i = 0; i < count; i++) {
        colors[i * 3] = tmpCol.r;
        colors[i * 3 + 1] = tmpCol.g;
        colors[i * 3 + 2] = tmpCol.b;
      }
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    }
    prepared.push(g);
  }

  const merged = mergeGeometries(prepared, false);
  for (const pg of prepared) pg.dispose();
  if (!merged) {
    return new THREE.BufferGeometry();
  }
  merged.computeBoundingSphere();
  return merged;
}

function tagPickHit(root: THREE.Object3D, hit: PickHit): void {
  root.userData.pickHit = hit;
  root.traverse((child) => {
    child.userData.pickHit = hit;
  });
}

function resolvePickHit(obj: THREE.Object3D | null): PickHit | null {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (cur.userData?.pickHit) return cur.userData.pickHit as PickHit;
    cur = cur.parent;
  }
  return null;
}

const MAX_REPLAY_EVENTS = 24;
const MAX_REPLAY_DROPS = MAX_REPLAY_EVENTS * 16;

/**
 * Ground-locked (y = 0) Mercator-aligned Three.js scene for New Assiut Water Network.
 * Batches pipes, pulses, vaults, tanks, pump stations, PRVs, and replay markers
 * into shared InstancedMesh / merged BufferGeometry draw calls (< 35 steady draw calls).
 */
export class TwinThreeScene {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.Camera();

  private data: LoadedDataset;
  private nodeById: Map<string, DerivedNode>;
  private segById: Map<string, LoadedDataset['derived']['segments'][number]>;
  private dmaZoneMap: Map<string, number>;
  private districtZoneMap: Map<string, number>;
  private districtDmaMap: Map<string, string>;
  private districtTrunkMap: Map<string, string>;
  private dmaDistrictIdsMap: Map<string, number[]>;
  private hayyDistrictIdsMap: Map<string, Set<number>>;
  private maxShortHours = 1e-6;
  private disposables: { dispose: () => void }[] = [];

  // Plant & Intake (merged static geometry + instanced clarifier bridges)
  private plantGroup = new THREE.Group();
  private plantBridgesInst: THREE.InstancedMesh | null = null;
  private plantBridgeOrigins: [number, number, number][] = [];
  private genGroup = new THREE.Group();

  private intakeGroup = new THREE.Group();
  private intakeRipple: THREE.Mesh | null = null;

  // Tanks (instanced across all 7 reservoirs/towers)
  private tanksGroup = new THREE.Group();
  private tankVisuals: TankVisual[] = [];
  private tankPickHits: PickHit[] = [];
  private tankRibPickHits: PickHit[] = [];
  private tankTowerPickHits: PickHit[] = [];
  private tankPadInst: THREE.InstancedMesh | null = null;
  private tankRibInst: THREE.InstancedMesh | null = null;
  private tankDomeInst: THREE.InstancedMesh | null = null;
  private tankTopRingInst: THREE.InstancedMesh | null = null;
  private tankCupolaInst: THREE.InstancedMesh | null = null;
  private tankShellInst: THREE.InstancedMesh | null = null;
  private tankWaterInst: THREE.InstancedMesh | null = null;
  private tankDeadInst: THREE.InstancedMesh | null = null;
  private tankTowerLegInst: THREE.InstancedMesh | null = null;
  private tankTowerBraceInst: THREE.InstancedMesh | null = null;
  private tankFillKey = '';

  // Pump Stations (instanced across all 5 booster/high-lift stations)
  private pumpsGroup = new THREE.Group();
  private pumpStations: PumpStaticInstance[] = [];
  private pumpPadInst: THREE.InstancedMesh | null = null;
  private pumpPlinthInst: THREE.InstancedMesh | null = null;
  private pumpCylInst: THREE.InstancedMesh | null = null;
  private pumpPickHits: PickHit[] = [];
  private pumpPlinthPickHits: PickHit[] = [];
  private pumpCylPickHits: PickHit[] = [];

  // PRVs (instanced across all 5 stations)
  private prvsGroup = new THREE.Group();
  private prvItems: PrvInstance[] = [];
  private prvPadInst: THREE.InstancedMesh | null = null;
  private prvBodyInst: THREE.InstancedMesh | null = null;
  private prvWheelInst: THREE.InstancedMesh | null = null;
  private prvPickHits: PickHit[] = [];

  // Node Vaults (4 InstancedMeshes replacing 209 separate Mesh draw calls & 50 materials)
  private vaultGroup = new THREE.Group();
  private vaultItems: VaultItem[] = [];
  private vaultPickHits: PickHit[] = [];
  private vaultRingPickHits: PickHit[] = [];
  private vaultBaseInst: THREE.InstancedMesh | null = null;
  private vaultCoverInst: THREE.InstancedMesh | null = null;
  private vaultDomeInst: THREE.InstancedMesh | null = null;
  private vaultRingInst: THREE.InstancedMesh | null = null;
  private vaultVisKey = '';
  private vaultColorKey = '';

  // 3D Pipelines (6 InstancedMeshes + 1 InstancedMesh for flow pulses)
  private pipeGroup = new THREE.Group();
  private pipeMeshes: PipeMeshItem[] = [];
  private pipeCoreInst: THREE.InstancedMesh | null = null;
  private pipeCasingInst: THREE.InstancedMesh | null = null;
  private jointCoreInst: THREE.InstancedMesh | null = null;
  private jointCasingInst: THREE.InstancedMesh | null = null;
  private flangeInst: THREE.InstancedMesh | null = null;
  private saddleInst: THREE.InstancedMesh | null = null;
  private pulseInst: THREE.InstancedMesh | null = null;
  private piecePickHits: PickHit[] = [];
  private jointPickHits: PickHit[] = [];
  private flowPulses: FlowPulse[] = [];
  private pipeVisKey = '';
  private pipeCasingMat: THREE.MeshBasicMaterial | null = null;
  private tankGlassMat: THREE.MeshStandardMaterial | null = null;
  private xrayConcreteMats: { mat: THREE.MeshStandardMaterial; origColor: number }[] = [];
  private xrayWaterMats: {
    mat: THREE.MeshStandardMaterial;
    origColor: number;
    origEmissive: number;
    origEmissiveIntensity: number;
  }[] = [];
  private lastXrayCombo = -1;

  // Replay markers (4 capped InstancedMeshes instead of dynamic individual Mesh allocation)
  private replayGroup = new THREE.Group();
  private replaySphereInst: THREE.InstancedMesh | null = null;
  private replayBeamInst: THREE.InstancedMesh | null = null;
  private replayRingInst: THREE.InstancedMesh | null = null;
  private replayDropInst: THREE.InstancedMesh | null = null;
  private replayAnimAnchors: { x: number; z: number; isShort: boolean; isBreak: boolean }[] = [];
  private replayAnimDrops: { x: number; z: number; phase: number; angle: number; radius: number }[] = [];
  private lastReplayHour = -1;
  private lastTimeseriesRef: TimeseriesData | null = null;

  private lastTransformKey = '';
  private raycaster = new THREE.Raycaster();
  private scratch = {
    up: new THREE.Vector3(0, 1, 0),
    pos: new THREE.Vector3(),
    scale: new THREE.Vector3(),
    zeroScale: new THREE.Vector3(0, 0, 0),
    quat: new THREE.Quaternion(),
    idQuat: new THREE.Quaternion(),
    euler: new THREE.Euler(),
    m4: new THREE.Matrix4(),
    colA: new THREE.Color(),
    colB: new THREE.Color(),
    colC: new THREE.Color(),
    nearPt: new THREE.Vector3(),
    farPt: new THREE.Vector3(),
    invProj: new THREE.Matrix4(),
    xRotHalf: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2),
  };

  constructor(data: LoadedDataset) {
    this.data = data;
    this.nodeById = new Map(data.derived.nodes.map((n) => [n.id, n]));
    this.segById = new Map(data.derived.segments.map((s) => [s.id, s]));
    this.dmaZoneMap = new Map(data.design.dmas.map((d) => [d.id, d.zone]));
    this.districtZoneMap = new Map(data.derived.districts.map((d) => [`DIST-${d.id}`, d.zone]));
    this.districtDmaMap = new Map(data.derived.districts.map((d) => [`DIST-${d.id}`, d.dma]));
    this.districtTrunkMap = new Map(
      data.design.districts.map((d) => [`DIST-${d.id}`, d.trunk ?? 'T1']),
    );
    this.dmaDistrictIdsMap = new Map(data.design.dmas.map((d) => [d.id, d.districts]));
    this.hayyDistrictIdsMap = new Map();
    for (const a of data.areas) {
      if (a.design_district_id === null) continue;
      let s = this.hayyDistrictIdsMap.get(a.hayy);
      if (!s) {
        s = new Set<number>();
        this.hayyDistrictIdsMap.set(a.hayy, s);
      }
      s.add(a.design_district_id);
    }

    // Balanced outdoor lighting for crisp 3D depth on satellite imagery
    this.scene.add(new THREE.HemisphereLight(0xf0f7ff, 0x94a3b8, 0.72));
    const sunLight = new THREE.DirectionalLight(0xfffbeb, 1.05);
    sunLight.position.set(1600, 2600, 1400);
    this.scene.add(sunLight);
    const rimLight = new THREE.DirectionalLight(0xdbeafe, 0.35);
    rimLight.position.set(-1400, 900, -1200);
    this.scene.add(rimLight);

    this.buildPlant();
    this.buildIntake();
    this.buildTanks();
    this.buildPumpStations();
    this.buildPrvs();
    this.buildNodeVaults();
    this.buildPipelines();
    this.buildReplayPools();
  }

  private track<T extends { dispose: () => void }>(item: T): T {
    this.disposables.push(item);
    return item;
  }

  /** Reports active WebGL draw call & instancing breakdown for performance auditing. */
  getDrawCallEstimate(): DrawCallEstimate {
    let instancedBatches = 0;
    let individualMeshes = 0;
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh) {
        if (obj.visible && obj.count > 0) instancedBatches += 1;
      } else if (obj instanceof THREE.Mesh) {
        if (obj.visible) individualMeshes += 1;
      }
    });
    const activeDrawCalls = instancedBatches + individualMeshes;
    return {
      beforeOptimization: 686,
      afterOptimization: activeDrawCalls,
      activeDrawCalls,
      instancedBatches,
      individualMeshes,
    };
  }

  private buildPlant(): void {
    const plantNode = this.nodeById.get('PLANT');
    if (!plantNode) return;
    this.plantGroup.position.set(plantNode.x, 0, plantNode.z);

    const concreteParts: { geom: THREE.BufferGeometry; matrix: THREE.Matrix4; colorHex: number }[] = [];
    const waterParts: { geom: THREE.BufferGeometry; matrix: THREE.Matrix4 }[] = [];
    const staticArchParts: { geom: THREE.BufferGeometry; matrix: THREE.Matrix4; colorHex: number }[] = [];

    // Ground concrete compound apron
    concreteParts.push({
      geom: new THREE.BoxGeometry(360, 3.6, 340),
      matrix: new THREE.Matrix4().makeTranslation(0, 1.8, 0),
      colorHex: 0xe2e8f0,
    });

    // Perimeter curbs
    staticArchParts.push(
      {
        geom: new THREE.BoxGeometry(364, 5.2, 4.5),
        matrix: new THREE.Matrix4().makeTranslation(0, 2.6, -170),
        colorHex: 0x94a3b8,
      },
      {
        geom: new THREE.BoxGeometry(364, 5.2, 4.5),
        matrix: new THREE.Matrix4().makeTranslation(0, 2.6, 170),
        colorHex: 0x94a3b8,
      },
    );

    const clarifierOffsets: [number, number][] = [
      [-86, -86],
      [14, -86],
      [-86, 4],
      [14, 4],
    ];
    for (const [ox, oz] of clarifierOffsets) {
      concreteParts.push(
        {
          geom: new THREE.CylinderGeometry(40, 42, 17, 32, 1, true),
          matrix: new THREE.Matrix4().makeTranslation(ox, 11.2, oz),
          colorHex: 0xcbd5e1,
        },
        {
          geom: new THREE.CylinderGeometry(8.0, 8.0, 18.5, 16),
          matrix: new THREE.Matrix4().makeTranslation(ox, 12.6, oz),
          colorHex: 0xcbd5e1,
        },
      );
      const rimMat4 = new THREE.Matrix4()
        .makeTranslation(ox, 19.8, oz)
        .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
      staticArchParts.push({
        geom: new THREE.TorusGeometry(40, 2.6, 8, 32),
        matrix: rimMat4,
        colorHex: 0xf8fafc,
      });
      waterParts.push({
        geom: new THREE.CylinderGeometry(38.5, 38.5, 15.5, 32),
        matrix: new THREE.Matrix4().makeTranslation(ox, 10.8, oz),
      });
      this.plantBridgeOrigins.push([ox, 21.5, oz]);
    }

    // 4-Bay Rapid Sand Filter Gallery
    for (let b = 0; b < 4; b++) {
      const bx = -96 + b * 32;
      concreteParts.push({
        geom: new THREE.BoxGeometry(24, 15, 38),
        matrix: new THREE.Matrix4().makeTranslation(bx, 10.5, -142),
        colorHex: 0xcbd5e1,
      });
      waterParts.push({
        geom: new THREE.BoxGeometry(21, 13.5, 35),
        matrix: new THREE.Matrix4().makeTranslation(bx, 11.0, -142),
      });
    }

    // High-Lift Pump House + Roof merged into static architecture
    staticArchParts.push(
      {
        geom: new THREE.BoxGeometry(92, 26, 38),
        matrix: new THREE.Matrix4().makeTranslation(0, 16.0, 18),
        colorHex: 0xf8fafc,
      },
      {
        geom: new THREE.BoxGeometry(96, 4.5, 42),
        matrix: new THREE.Matrix4().makeTranslation(0, 31.0, 18),
        colorHex: 0x0f172a,
      },
    );

    const concreteGeom = this.track(mergePartGeometries(concreteParts, true));
    const concreteMat = this.track(
      new THREE.MeshStandardMaterial({ color: '#FFFFFF', vertexColors: true, roughness: 0.55 }),
    );
    this.xrayConcreteMats.push({ mat: concreteMat, origColor: 0xffffff });
    this.plantGroup.add(new THREE.Mesh(concreteGeom, concreteMat));

    const waterGeom = this.track(mergePartGeometries(waterParts, false));
    const waterMat = this.track(
      new THREE.MeshStandardMaterial({
        color: '#0EA5E9',
        emissive: '#0284C7',
        emissiveIntensity: 0.25,
        roughness: 0.18,
      }),
    );
    this.xrayWaterMats.push({
      mat: waterMat,
      origColor: 0x0ea5e9,
      origEmissive: 0x0284c7,
      origEmissiveIntensity: 0.25,
    });
    this.plantGroup.add(new THREE.Mesh(waterGeom, waterMat));

    const staticArchGeom = this.track(mergePartGeometries(staticArchParts, true));
    const staticArchMat = this.track(
      new THREE.MeshStandardMaterial({ color: '#FFFFFF', vertexColors: true, roughness: 0.42 }),
    );
    this.plantGroup.add(new THREE.Mesh(staticArchGeom, staticArchMat));

    // 4 Rotating Skimmer Bridges batched into 1 InstancedMesh
    const bridgeUnitGeom = this.track(
      mergePartGeometries([
        { geom: new THREE.BoxGeometry(78, 3.2, 5.2) },
        { geom: new THREE.BoxGeometry(78, 2.1, 0.8), matrix: new THREE.Matrix4().makeTranslation(0, 2.0, -2.2) },
        { geom: new THREE.BoxGeometry(78, 2.1, 0.8), matrix: new THREE.Matrix4().makeTranslation(0, 2.0, 2.2) },
      ]),
    );
    const bridgeMat = this.track(
      new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.35, metalness: 0.4 }),
    );
    this.plantBridgesInst = this.track(
      new THREE.InstancedMesh(bridgeUnitGeom, bridgeMat, this.plantBridgeOrigins.length),
    );
    this.plantBridgesInst.frustumCulled = false;
    for (let i = 0; i < this.plantBridgeOrigins.length; i++) {
      const [bx, by, bz] = this.plantBridgeOrigins[i];
      this.scratch.m4.makeTranslation(bx, by, bz);
      this.plantBridgesInst.setMatrixAt(i, this.scratch.m4);
    }
    this.plantBridgesInst.instanceMatrix.needsUpdate = true;
    this.plantGroup.add(this.plantBridgesInst);

    // Acoustic Standby Diesel Generator Enclosures + Stacks (1 merged mesh in genGroup)
    const genMergedGeom = this.track(
      mergePartGeometries(
        [
          {
            geom: new THREE.BoxGeometry(40, 17, 20),
            matrix: new THREE.Matrix4().makeTranslation(116, 11.5, -128),
            colorHex: 0xf59e0b,
          },
          {
            geom: new THREE.CylinderGeometry(1.8, 2.2, 14, 10),
            matrix: new THREE.Matrix4().makeTranslation(104, 24.5, -128),
            colorHex: 0x334155,
          },
          {
            geom: new THREE.CylinderGeometry(1.8, 2.2, 14, 10),
            matrix: new THREE.Matrix4().makeTranslation(128, 24.5, -128),
            colorHex: 0x334155,
          },
        ],
        true,
      ),
    );
    const genMat = this.track(
      new THREE.MeshStandardMaterial({
        color: '#FFFFFF',
        vertexColors: true,
        emissive: '#D97706',
        emissiveIntensity: 0.16,
        roughness: 0.38,
      }),
    );
    this.genGroup.add(new THREE.Mesh(genMergedGeom, genMat));
    this.plantGroup.add(this.genGroup);

    tagPickHit(this.plantGroup, { id: 'PLANT', kind: 'plant' });
    this.scene.add(this.plantGroup);
  }

  private buildIntake(): void {
    const intakeNode = this.nodeById.get('INTAKE');
    if (!intakeNode) return;
    this.intakeGroup.position.set(intakeNode.x, 0, intakeNode.z);

    // Merge apron, caisson, deck, cabin, roof into 1 static vertex-colored mesh
    const intakeGeom = this.track(
      mergePartGeometries(
        [
          {
            geom: new THREE.BoxGeometry(190, 5, 160),
            matrix: new THREE.Matrix4().makeTranslation(0, 2.5, 0),
            colorHex: 0xcbd5e1,
          },
          {
            geom: new THREE.CylinderGeometry(72, 82, 42, 32),
            matrix: new THREE.Matrix4().makeTranslation(0, 23, 0),
            colorHex: 0x0284c7,
          },
          {
            geom: new THREE.CylinderGeometry(86, 86, 8, 32),
            matrix: new THREE.Matrix4().makeTranslation(0, 48, 0),
            colorHex: 0xf1f5f9,
          },
          {
            geom: new THREE.BoxGeometry(84, 34, 58),
            matrix: new THREE.Matrix4().makeTranslation(0, 69, 0),
            colorHex: 0xf1f5f9,
          },
          {
            geom: new THREE.BoxGeometry(92, 6, 64),
            matrix: new THREE.Matrix4().makeTranslation(0, 89, 0),
            colorHex: 0x0f172a,
          },
        ],
        true,
      ),
    );
    const intakeMat = this.track(
      new THREE.MeshStandardMaterial({
        color: '#FFFFFF',
        vertexColors: true,
        roughness: 0.45,
      }),
    );
    this.intakeGroup.add(new THREE.Mesh(intakeGeom, intakeMat));

    // Animated water surface ripple ring
    const rippleGeom = this.track(new THREE.RingGeometry(102, 130, 36));
    const rippleMat = this.track(
      new THREE.MeshBasicMaterial({
        color: '#38BDF8',
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.72,
      }),
    );
    this.intakeRipple = new THREE.Mesh(rippleGeom, rippleMat);
    this.intakeRipple.rotation.x = -Math.PI / 2;
    this.intakeRipple.position.y = 0.8;
    this.intakeGroup.add(this.intakeRipple);

    tagPickHit(this.intakeGroup, { id: 'INTAKE', kind: 'intake' });
    this.scene.add(this.intakeGroup);
  }

  private buildTanks(): void {
    const padMat = this.track(new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.6 }));
    const concreteMat = this.track(new THREE.MeshStandardMaterial({ color: '#CBD5E1', roughness: 0.55 }));
    this.xrayConcreteMats.push({ mat: padMat, origColor: 0xe2e8f0 }, { mat: concreteMat, origColor: 0xcbd5e1 });
    const legMat = this.track(new THREE.MeshStandardMaterial({ color: '#64748B', roughness: 0.65 }));
    const glassMat = this.track(
      new THREE.MeshStandardMaterial({
        color: '#FFFFFF',
        transparent: true,
        opacity: 0.34,
        roughness: 0.15,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.tankGlassMat = glassMat;
    const deadMat = this.track(new THREE.MeshBasicMaterial({ color: '#D97706', side: THREE.DoubleSide }));
    const topRingMat = this.track(new THREE.MeshBasicMaterial({ color: '#FFFFFF' }));
    const tankWaterMat = this.track(
      new THREE.MeshStandardMaterial({
        color: '#FFFFFF',
        emissive: '#0284C7',
        emissiveIntensity: 0.25,
        transparent: true,
        opacity: 0.92,
        roughness: 0.2,
      }),
    );
    this.xrayWaterMats.push({
      mat: tankWaterMat,
      origColor: 0xffffff,
      origEmissive: 0x0284c7,
      origEmissiveIntensity: 0.25,
    });

    let ribCount = 0;
    let towerLegCount = 0;
    let towerBraceCount = 0;

    for (const t of this.data.design.tanks) {
      const node = this.nodeById.get(t.id);
      if (!node) continue;
      const [ox, oz] = PLANT_TANK_OFFSETS[t.id] ?? [0, 0];
      const depthM = t.id === 'T-RE' ? 3 : 4;
      const trueRadius = Math.sqrt(t.m3 / (Math.PI * depthM));
      const r = Math.max(58, trueRadius * 4.8);
      const h = depthM * 15.0;
      const towerH = (t.tower_h ?? 0) * 3.2;

      const simBlock = this.data.results.monte_carlo.tanks[tankSimKey(t.id)];
      const fillFrac = simBlock && simBlock.cap > 0 ? simBlock.min_mean / simBlock.cap : 0.65;
      const deadFrac = simBlock && simBlock.cap > 0 ? simBlock.dead / simBlock.cap : 0.05;
      const excluded = t.id === 'T-E1' || t.id === 'T-RE';
      const accentHex = excluded ? '#94A3B8' : t.id === 'T-RH' ? '#10E88A' : t.id === 'T-Z1' ? '#22D3EE' : '#38BDF8';

      const instanceIdx = this.tankVisuals.length;
      const hit: PickHit = { id: t.id, kind: 'tank' };
      this.tankPickHits.push(hit);

      const ribStart = ribCount;
      ribCount += 8;
      for (let i = 0; i < 8; i++) this.tankRibPickHits.push(hit);

      const tLegStart = towerLegCount;
      const tBraceStart = towerBraceCount;
      let tLegs = 0;
      let tBraces = 0;
      if (towerH > 0) {
        tLegs = 7; // 1 center shaft + 6 columns
        tBraces = 3; // 2 ring braces + 1 flare
        towerLegCount += tLegs;
        towerBraceCount += tBraces;
        for (let i = 0; i < tLegs; i++) this.tankTowerPickHits.push(hit);
      }

      this.tankVisuals.push({
        id: t.id,
        x: node.x + ox,
        z: node.z + oz,
        r,
        h,
        towerH,
        accentHex,
        baseFillFrac: Math.max(0.05, Math.min(1, fillFrac)),
        deadFrac: Math.max(0.02, Math.min(0.4, deadFrac)),
        capM3: t.m3,
        zone: this.tankZone(t.id),
        visible: true,
        instanceIdx,
        ribStart,
        towerLegStart: tLegStart,
        towerLegCount: tLegs,
        towerBraceStart: tBraceStart,
        towerBraceCount: tBraces,
      });
    }

    const n = this.tankVisuals.length;
    if (n === 0) return;

    const unitPadGeom = this.track(new THREE.CylinderGeometry(1.15, 1.24, 2.2, 32));
    const unitRibGeom = this.track(new THREE.BoxGeometry(2.6, 1, 2.8));
    const unitDomeGeom = this.track(new THREE.CylinderGeometry(0.25, 0.98, 6.5, 24));
    const unitTopRingGeom = this.track(new THREE.TorusGeometry(1, 0.045, 8, 32));
    const unitCupolaGeom = this.track(new THREE.CylinderGeometry(5.5, 5.5, 4.5, 12));
    const unitShellGeom = this.track(new THREE.CylinderGeometry(1, 1, 1, 32, 1, true));
    const unitWaterGeom = this.track(new THREE.CylinderGeometry(0.88, 0.88, 1, 28));
    unitWaterGeom.translate(0, 0.5, 0);
    const unitDeadGeom = this.track(new THREE.CylinderGeometry(1.03, 1.03, 1.2, 28, 1, true));

    this.tankPadInst = this.track(new THREE.InstancedMesh(unitPadGeom, padMat, n));
    this.tankRibInst = this.track(new THREE.InstancedMesh(unitRibGeom, concreteMat, ribCount));
    this.tankDomeInst = this.track(new THREE.InstancedMesh(unitDomeGeom, concreteMat, n));
    this.tankTopRingInst = this.track(new THREE.InstancedMesh(unitTopRingGeom, topRingMat, n));
    this.tankCupolaInst = this.track(new THREE.InstancedMesh(unitCupolaGeom, topRingMat, n));
    this.tankShellInst = this.track(new THREE.InstancedMesh(unitShellGeom, glassMat, n));
    this.tankWaterInst = this.track(new THREE.InstancedMesh(unitWaterGeom, tankWaterMat, n));
    this.tankDeadInst = this.track(new THREE.InstancedMesh(unitDeadGeom, deadMat, n));

    for (const inst of [
      this.tankPadInst,
      this.tankRibInst,
      this.tankDomeInst,
      this.tankTopRingInst,
      this.tankCupolaInst,
      this.tankShellInst,
      this.tankWaterInst,
      this.tankDeadInst,
    ]) {
      inst.frustumCulled = false;
      this.tanksGroup.add(inst);
    }

    if (towerLegCount > 0) {
      const unitLegGeom = this.track(new THREE.CylinderGeometry(0.82, 1.0, 1, 12));
      const unitBraceGeom = this.track(new THREE.TorusGeometry(0.72, 0.024, 6, 18));
      this.tankTowerLegInst = this.track(new THREE.InstancedMesh(unitLegGeom, legMat, towerLegCount));
      this.tankTowerBraceInst = this.track(new THREE.InstancedMesh(unitBraceGeom, concreteMat, towerBraceCount));
      this.tankTowerLegInst.frustumCulled = false;
      this.tankTowerBraceInst.frustumCulled = false;
      this.tanksGroup.add(this.tankTowerLegInst, this.tankTowerBraceInst);
    }

    const col = this.scratch.colA;
    for (const tv of this.tankVisuals) {
      col.set(tv.accentHex);
      this.tankTopRingInst.setColorAt(tv.instanceIdx, col);
      this.tankCupolaInst.setColorAt(tv.instanceIdx, col);
      this.tankWaterInst.setColorAt(tv.instanceIdx, col);
    }
    if (this.tankTopRingInst.instanceColor) this.tankTopRingInst.instanceColor.needsUpdate = true;
    if (this.tankCupolaInst.instanceColor) this.tankCupolaInst.instanceColor.needsUpdate = true;
    if (this.tankWaterInst.instanceColor) this.tankWaterInst.instanceColor.needsUpdate = true;

    this.scene.add(this.tanksGroup);
  }

  private buildPumpStations(): void {
    const padMat = this.track(new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.7 }));
    const plinthMat = this.track(new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.55 }));
    const cylMat = this.track(
      new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.3, metalness: 0.3 }),
    );

    const rotZHalf = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
    const rotXHalf = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
    const idQuat = new THREE.Quaternion();

    let totalPads = 0;
    let totalPlinths = 0;
    let totalCyls = 0;

    for (const p of this.data.design.pumps) {
      const node = this.nodeById.get(p.id);
      if (!node) continue;

      const [ox, oz] =
        p.id === 'P-01'
          ? [108, 18]
          : p.id === 'P-02'
            ? [-118, 22]
            : p.id === 'P-03'
              ? [-128, -42]
              : p.id === 'P-05'
                ? [-105, -60]
                : [46, 0];

      const width = p.units * 32 + 18;
      const plinthSpecs: PumpStaticInstance['plinthSpecs'] = [];
      const cylSpecs: PumpStaticInstance['cylSpecs'] = [];
      const hit: PickHit = { id: p.id, kind: 'pump' };

      // Header manifold + tie pipe
      cylSpecs.push({
        lx: 12,
        ly: 24.5,
        lz: 0,
        sx: 4.8,
        sy: width - 6,
        sz: 4.8,
        quat: rotXHalf,
        colorHex: 0x0f172a,
      });
      const tieLen = Math.max(24, Math.hypot(ox, oz) * 0.55);
      const tieDir = ox < 0 ? 1 : -1;
      cylSpecs.push({
        lx: tieDir * (20 + tieLen * 0.5),
        ly: 11.5,
        lz: 0,
        sx: 4.2,
        sy: tieLen,
        sz: 4.2,
        quat: rotZHalf,
        colorHex: 0x0f172a,
      });

      const dutyCount = Math.max(1, p.units - 1);
      for (let u = 0; u < p.units; u++) {
        const uz = (u - (p.units - 1) * 0.5) * 32;
        const isDuty = u < dutyCount;

        plinthSpecs.push(
          { lx: -8.5, ly: 7.2, lz: uz, sx: 20, sy: 9.5, sz: 12 },
          { lx: 10.5, ly: 7.2, lz: uz, sx: 12, sy: 9.5, sz: 12 },
        );

        cylSpecs.push(
          {
            lx: -8.5,
            ly: 13.8,
            lz: uz,
            sx: 8.2,
            sy: 23,
            sz: 8.2,
            quat: rotZHalf,
            colorHex: isDuty ? 0x0369a1 : 0x64748b,
          },
          {
            lx: 10.5,
            ly: 13.8,
            lz: uz,
            sx: 10.0,
            sy: 9.5,
            sz: 10.0,
            quat: rotXHalf,
            colorHex: isDuty ? 0x0ea5e9 : 0x64748b,
          },
          {
            lx: 12,
            ly: 19.5,
            lz: uz,
            sx: 3.8,
            sy: 17,
            sz: 3.8,
            quat: idQuat,
            colorHex: isDuty ? 0x0f172a : 0x64748b,
          },
          {
            lx: 12,
            ly: 20.8,
            lz: uz,
            sx: 6.0,
            sy: 3.0,
            sz: 6.0,
            quat: idQuat,
            colorHex: isDuty ? 0xe11d48 : 0x64748b,
          },
        );
      }

      const padIdx = totalPads++;
      const plinthStart = totalPlinths;
      totalPlinths += plinthSpecs.length;
      const cylStart = totalCyls;
      totalCyls += cylSpecs.length;

      this.pumpPickHits.push(hit);
      for (let i = 0; i < plinthSpecs.length; i++) this.pumpPlinthPickHits.push(hit);
      for (let i = 0; i < cylSpecs.length; i++) this.pumpCylPickHits.push(hit);

      this.pumpStations.push({
        stationId: p.id,
        x: node.x + ox,
        z: node.z + oz,
        skidW: width,
        padIdx,
        plinthStart,
        plinthCount: plinthSpecs.length,
        cylStart,
        cylCount: cylSpecs.length,
        plinthSpecs,
        cylSpecs,
      });
    }

    if (totalPads === 0) return;

    const unitBox = this.track(new THREE.BoxGeometry(1, 1, 1));
    const unitCyl = this.track(new THREE.CylinderGeometry(1, 1, 1, 14));

    this.pumpPadInst = this.track(new THREE.InstancedMesh(unitBox, padMat, totalPads));
    this.pumpPlinthInst = this.track(new THREE.InstancedMesh(unitBox, plinthMat, totalPlinths));
    this.pumpCylInst = this.track(new THREE.InstancedMesh(unitCyl, cylMat, totalCyls));
    for (const inst of [this.pumpPadInst, this.pumpPlinthInst, this.pumpCylInst]) {
      inst.frustumCulled = false;
      this.pumpsGroup.add(inst);
    }

    const col = this.scratch.colA;
    for (const st of this.pumpStations) {
      for (let i = 0; i < st.cylSpecs.length; i++) {
        col.setHex(st.cylSpecs[i].colorHex);
        this.pumpCylInst.setColorAt(st.cylStart + i, col);
      }
    }
    if (this.pumpCylInst.instanceColor) this.pumpCylInst.instanceColor.needsUpdate = true;

    this.scene.add(this.pumpsGroup);
  }

  private buildPrvs(): void {
    const padGeom = this.track(new THREE.BoxGeometry(42, 4.5, 42));
    padGeom.translate(0, 2.25, 0);
    const padMat = this.track(new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.7 }));

    const rotZHalf = new THREE.Matrix4().makeRotationZ(Math.PI / 2);
    const prvBodyGeom = this.track(
      mergePartGeometries([
        {
          geom: new THREE.CylinderGeometry(9.5, 9.5, 36, 16),
          matrix: new THREE.Matrix4().makeTranslation(0, 14.5, 0).multiply(rotZHalf),
        },
        {
          geom: new THREE.CylinderGeometry(14, 14, 4.2, 16),
          matrix: new THREE.Matrix4().makeTranslation(-15, 14.5, 0).multiply(rotZHalf),
        },
        {
          geom: new THREE.CylinderGeometry(14, 14, 4.2, 16),
          matrix: new THREE.Matrix4().makeTranslation(15, 14.5, 0).multiply(rotZHalf),
        },
        {
          geom: new THREE.CylinderGeometry(5.2, 7.2, 20, 12),
          matrix: new THREE.Matrix4().makeTranslation(0, 26.5, 0),
        },
      ]),
    );
    const bodyMat = this.track(
      new THREE.MeshStandardMaterial({ color: '#FFFFFF', metalness: 0.35, roughness: 0.35 }),
    );
    const wheelGeom = this.track(new THREE.TorusGeometry(12.2, 2.5, 8, 20));
    wheelGeom.rotateX(Math.PI / 2);
    wheelGeom.translate(0, 37.5, 0);
    const wheelMat = this.track(
      new THREE.MeshStandardMaterial({
        color: '#EF4444',
        emissive: '#DC2626',
        emissiveIntensity: 0.35,
        roughness: 0.35,
      }),
    );

    const lowCol = new THREE.Color('#38BDF8');
    const highCol = new THREE.Color('#6C3CE9');
    const prvColors: THREE.Color[] = [];

    for (const prv of this.data.design.prvs) {
      const node = this.nodeById.get(prv.id);
      if (!node) continue;

      const [px, pz] =
        prv.id === 'PRV-03'
          ? [-128, 52]
          : prv.id === 'PRV-06'
            ? [0, -105]
            : [-42, 34];

      this.prvPickHits.push({ id: prv.id, kind: 'prv' });
      const t = Math.max(0, Math.min(1, (prv.set_bar - 1.5) / 4.5));
      prvColors.push(lowCol.clone().lerp(highCol, t));
      this.prvItems.push({
        id: prv.id,
        x: node.x + px,
        z: node.z + pz,
        idx: this.prvItems.length,
      });
    }

    const n = this.prvItems.length;
    if (n === 0) return;

    this.prvPadInst = this.track(new THREE.InstancedMesh(padGeom, padMat, n));
    this.prvBodyInst = this.track(new THREE.InstancedMesh(prvBodyGeom, bodyMat, n));
    this.prvWheelInst = this.track(new THREE.InstancedMesh(wheelGeom, wheelMat, n));
    for (const inst of [this.prvPadInst, this.prvBodyInst, this.prvWheelInst]) {
      inst.frustumCulled = false;
      this.prvsGroup.add(inst);
    }
    for (let i = 0; i < n; i++) {
      this.prvBodyInst.setColorAt(i, prvColors[i]);
    }
    if (this.prvBodyInst.instanceColor) this.prvBodyInst.instanceColor.needsUpdate = true;

    this.scene.add(this.prvsGroup);
  }

  private buildNodeVaults(): void {
    // 4 InstancedMeshes across all 53 vaults (50 districts + 3 junctions), down from 209 Meshes
    const distPadGeom = this.track(new THREE.CylinderGeometry(16, 18, 5.2, 8));
    distPadGeom.translate(0, 2.6, 0);
    const collarGeom = this.track(new THREE.CylinderGeometry(10, 10, 3.0, 16));
    collarGeom.translate(0, 5.8, 0);
    const domeGeom = this.track(new THREE.SphereGeometry(5.6, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.5));
    domeGeom.translate(0, 7.2, 0);
    const ringGeom = this.track(new THREE.RingGeometry(21, 27, 24));
    ringGeom.rotateX(-Math.PI / 2);
    ringGeom.translate(0, 1.0, 0);

    const baseMat = this.track(new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.4 }));
    const coverMat = this.track(new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.45 }));
    const ringMat = this.track(
      new THREE.MeshBasicMaterial({ color: '#FFFFFF', side: THREE.DoubleSide, transparent: true, opacity: 0.85 }),
    );

    const nodes = this.data.derived.nodes.filter((n) => n.kind === 'junction' || n.kind === 'district');
    let distCount = 0;
    for (const n of nodes) {
      const isDist = n.kind === 'district';
      const isBreakNode = n.id === 'BREAK-13DEC';
      const zone = isDist ? (this.districtZoneMap.get(n.id) ?? 1) : 1;
      const dmaKey = isDist ? (this.districtDmaMap.get(n.id) ?? '') : n.id;
      const trunk = isDist ? (this.districtTrunkMap.get(n.id) ?? 'T1') : 'T1';
      const baseColorHex = isDist
        ? trunk === 'M500'
          ? 0xea580c
          : trunk === 'H900'
            ? 0x059669
            : 0x0284c7
        : isBreakNode
          ? 0xea580c
          : 0x334155;

      const hit: PickHit = { id: n.id, kind: n.kind };
      const baseIdx = this.vaultItems.length;
      this.vaultPickHits.push(hit);

      let ringIdx = -1;
      if (isDist) {
        ringIdx = distCount++;
        this.vaultRingPickHits.push(hit);
      }

      this.vaultItems.push({
        node: n,
        isDist,
        zone,
        dmaKey,
        trunk,
        baseIdx,
        ringIdx,
        baseColorHex,
        visible: true,
      });
    }

    const totalBase = this.vaultItems.length;
    if (totalBase === 0) return;

    this.vaultBaseInst = this.track(new THREE.InstancedMesh(distPadGeom, baseMat, totalBase));
    this.vaultCoverInst = this.track(new THREE.InstancedMesh(collarGeom, coverMat, totalBase));
    this.vaultDomeInst = this.track(new THREE.InstancedMesh(domeGeom, baseMat, totalBase));
    for (const inst of [this.vaultBaseInst, this.vaultCoverInst, this.vaultDomeInst]) {
      inst.frustumCulled = false;
      this.vaultGroup.add(inst);
    }

    if (distCount > 0) {
      this.vaultRingInst = this.track(new THREE.InstancedMesh(ringGeom, ringMat, distCount));
      this.vaultRingInst.frustumCulled = false;
      this.vaultGroup.add(this.vaultRingInst);
    }

    const col = this.scratch.colA;
    for (const v of this.vaultItems) {
      col.setHex(v.baseColorHex);
      this.vaultBaseInst.setColorAt(v.baseIdx, col);
      this.vaultDomeInst.setColorAt(v.baseIdx, col);
      if (v.ringIdx >= 0 && this.vaultRingInst) {
        const ringHex = v.trunk === 'M500' ? 0xff4500 : v.trunk === 'H900' ? 0xffe600 : 0x0095ff;
        col.setHex(ringHex);
        this.vaultRingInst.setColorAt(v.ringIdx, col);
      }
    }
    if (this.vaultBaseInst.instanceColor) this.vaultBaseInst.instanceColor.needsUpdate = true;
    if (this.vaultDomeInst.instanceColor) this.vaultDomeInst.instanceColor.needsUpdate = true;
    if (this.vaultRingInst?.instanceColor) this.vaultRingInst.instanceColor.needsUpdate = true;

    this.scene.add(this.vaultGroup);
  }

  private pipeColorForSegment(seg: LoadedDataset['derived']['segments'][number]): number {
    if (seg.kind === 'raw') return 0x00f5ff;
    if (seg.id === 'MAN-01') return 0x3b82f6;
    if (seg.id.startsWith('T1')) return 0x0095ff;
    if (seg.id.startsWith('M5')) return 0xff4500;
    if (seg.id.startsWith('H9')) return 0xffe600;
    if (seg.id === 'TE-01') return 0xf048ff;
    if (seg.from === 'M500') return 0xff9900;
    if (seg.from === 'H900') return 0xd9ff00;
    return 0x66ccff;
  }

  private zoneVisible(zone: number | 'nile', p: SceneUpdateParams): boolean {
    if (!p.isolateZone || p.zoneView === 'full') return true;
    if (p.zoneView === 'zone1') return zone === 1;
    if (p.zoneView === 'zone2') return zone === 2;
    if (p.zoneView === 'zone3') return zone === 3;
    if (p.zoneView === 'nile_sector') return zone === 'nile';
    return true;
  }

  private tankZone(tankId: string): number {
    if (tankId === 'T-RN' || tankId === 'T-RE') return 2;
    if (tankId === 'T-RH') return 3;
    return 1;
  }

  private buildPipelines(): void {
    // 6 pipeline InstancedMeshes + 1 InstancedMesh for all flow pulse beads (7 draw calls total)
    const cylGeom = this.track(new THREE.CylinderGeometry(1, 1, 1, 14));
    const elbowGeom = this.track(new THREE.SphereGeometry(1, 10, 8));
    const flangeGeom = this.track(new THREE.CylinderGeometry(1.32, 1.32, 1.6, 12));
    const saddleGeom = this.track(new THREE.BoxGeometry(2.2, 1.0, 1.8));
    const coreMat = this.track(new THREE.MeshBasicMaterial({ color: '#FFFFFF', toneMapped: false }));
    const casingMat = this.track(
      new THREE.MeshBasicMaterial({ color: '#04060A', side: THREE.BackSide }),
    );
    this.pipeCasingMat = casingMat;
    const flangeMat = this.track(new THREE.MeshBasicMaterial({ color: '#1E293B' }));
    const saddleMat = this.track(new THREE.MeshBasicMaterial({ color: '#CBD5E1' }));
    const pulseGeom = this.track(new THREE.SphereGeometry(6.2, 8, 8));
    const pulseMat = this.track(new THREE.MeshBasicMaterial({ color: '#FFFFFF' }));
    const upVec = new THREE.Vector3(0, 1, 0);

    let totalPieces = 0;
    let totalJoints = 0;
    let totalFlanges = 0;
    let totalSaddles = 0;

    const pushSegment = (
      seg: LoadedDataset['derived']['segments'][number],
      pts: [number, number][],
      zone: number | 'nile',
      baseColor: number,
      pickHit: PickHit,
      withDetails: boolean,
    ) => {
      const pieces: PipePiece[] = [];
      const jointCoords: [number, number][] = [];
      const flanges: { pos: [number, number]; quat: THREE.Quaternion }[] = [];
      const saddles: { pos: [number, number]; rotY: number }[] = [];
      const segLens: number[] = [];
      let totalLen = 0;

      for (let i = 0; i < pts.length; i++) {
        jointCoords.push(pts[i]);
        if (i < pts.length - 1) {
          const p1 = pts[i];
          const p2 = pts[i + 1];
          const dx = p2[0] - p1[0];
          const dz = p2[1] - p1[1];
          const horizLen = Math.hypot(dx, dz);
          if (horizLen < 0.5) continue;

          const dir = new THREE.Vector3(dx, 0, dz).normalize();
          const quat = new THREE.Quaternion().setFromUnitVectors(upVec, dir);
          segLens.push(horizLen);
          totalLen += horizLen;

          const mid: [number, number] = [(p1[0] + p2[0]) * 0.5, (p1[1] + p2[1]) * 0.5];
          pieces.push({ mid, horizLen, quat });

          if (withDetails && horizLen > 120) {
            flanges.push({ pos: mid, quat });
            saddles.push({ pos: mid, rotY: Math.atan2(dx, dz) });
          }
        }
      }

      const pieceStart = totalPieces;
      totalPieces += pieces.length;
      const jointStart = totalJoints;
      totalJoints += jointCoords.length;
      const flangeStart = totalFlanges;
      totalFlanges += flanges.length;
      const saddleStart = totalSaddles;
      totalSaddles += saddles.length;

      for (let i = 0; i < pieces.length; i++) this.piecePickHits.push(pickHit);
      for (let i = 0; i < jointCoords.length; i++) this.jointPickHits.push(pickHit);

      this.pipeMeshes.push({
        seg,
        pieceStart,
        pieces,
        jointStart,
        jointCoords,
        flangeStart,
        flanges,
        saddleStart,
        saddles,
        baseColor,
        zone,
        visible: true,
        dimmed: false,
        pickHit,
      });

      if (withDetails && totalLen > 1) {
        const dotCount = seg.kind === 'trunk' || seg.kind === 'raw' ? 5 : 2;
        for (let i = 0; i < dotCount; i++) {
          this.flowPulses.push({
            idx: this.flowPulses.length,
            waypoints: pts,
            segLens,
            totalLen,
            y: 2.2,
            t: i / dotCount,
            speed: seg.kind === 'feeder' ? 0.14 : 0.1,
            segId: seg.id,
            kind: seg.kind,
            to: seg.to,
            visible: true,
          });
        }
      }
    };

    for (const seg of this.data.derived.segments) {
      if (seg.polyline.length < 2) continue;
      const offset =
        seg.id === 'T1-01' ? -5.5 : seg.id === 'T1-02' ? 5.5 : seg.id === 'R-01' ? -7.5 : seg.id === 'R-02' ? 7.5 : 0;

      const pts: [number, number][] = seg.polyline.map((pt, idx) => {
        if (offset === 0) return [pt[0], pt[1]];
        const prev = seg.polyline[Math.max(0, idx - 1)];
        const next = seg.polyline[Math.min(seg.polyline.length - 1, idx + 1)];
        const dx = next[0] - prev[0];
        const dz = next[1] - prev[1];
        const len = Math.max(1e-3, Math.hypot(dx, dz));
        return [pt[0] + (-dz / len) * offset, pt[1] + (dx / len) * offset];
      });

      const baseColor = this.pipeColorForSegment(seg);
      const zone: number | 'nile' =
        seg.kind === 'raw'
          ? 'nile'
          : this.districtZoneMap.get(seg.to) ??
            this.dmaZoneMap.get(seg.to) ??
            (seg.id.startsWith('M5') || seg.id === 'TE-01' ? 2 : seg.id.startsWith('H9') ? 3 : 1);

      pushSegment(seg, pts, zone, baseColor, { id: seg.id, kind: 'pipe' }, true);
    }

    const tz1 = this.nodeById.get('T-Z1');
    const trh = this.nodeById.get('T-RH');
    if (tz1 && trh) {
      const tiePts: [number, number][] = [
        [tz1.x - 105, tz1.z - 60],
        [tz1.x, tz1.z],
        [tz1.x, tz1.z - 105],
        [trh.x, trh.z],
      ];
      pushSegment(
        {
          id: 'TZ1-TIE',
          from: 'T-RH',
          to: 'T-Z1',
          dn_mm: 300,
          length_m: 120,
          kind: 'trunk',
          status: 'A',
          derived_geometry: true,
          polyline: tiePts,
        },
        [tiePts[0], tiePts[1], tiePts[2], tiePts[3]],
        1,
        0x0095ff,
        { id: 'T-Z1', kind: 'tank' },
        false,
      );
    }

    const tmpCol = this.scratch.colA;
    if (totalPieces > 0) {
      this.pipeCoreInst = this.track(new THREE.InstancedMesh(cylGeom, coreMat, totalPieces));
      this.pipeCasingInst = this.track(new THREE.InstancedMesh(cylGeom, casingMat, totalPieces));
      this.pipeCoreInst.frustumCulled = false;
      this.pipeCasingInst.frustumCulled = false;
      this.pipeGroup.add(this.pipeCasingInst, this.pipeCoreInst);
    }
    if (totalJoints > 0) {
      this.jointCoreInst = this.track(new THREE.InstancedMesh(elbowGeom, coreMat, totalJoints));
      this.jointCasingInst = this.track(new THREE.InstancedMesh(elbowGeom, casingMat, totalJoints));
      this.jointCoreInst.frustumCulled = false;
      this.jointCasingInst.frustumCulled = false;
      this.pipeGroup.add(this.jointCasingInst, this.jointCoreInst);
    }
    if (totalFlanges > 0) {
      this.flangeInst = this.track(new THREE.InstancedMesh(flangeGeom, flangeMat, totalFlanges));
      this.flangeInst.frustumCulled = false;
      this.pipeGroup.add(this.flangeInst);
    }
    if (totalSaddles > 0) {
      this.saddleInst = this.track(new THREE.InstancedMesh(saddleGeom, saddleMat, totalSaddles));
      this.saddleInst.frustumCulled = false;
      this.pipeGroup.add(this.saddleInst);
    }
    if (this.flowPulses.length > 0) {
      this.pulseInst = this.track(new THREE.InstancedMesh(pulseGeom, pulseMat, this.flowPulses.length));
      this.pulseInst.frustumCulled = false;
      this.pipeGroup.add(this.pulseInst);
    }

    for (const item of this.pipeMeshes) {
      tmpCol.setHex(item.baseColor);
      if (this.pipeCoreInst) {
        for (let i = 0; i < item.pieces.length; i++) {
          this.pipeCoreInst.setColorAt(item.pieceStart + i, tmpCol);
        }
      }
      if (this.jointCoreInst) {
        for (let i = 0; i < item.jointCoords.length; i++) {
          this.jointCoreInst.setColorAt(item.jointStart + i, tmpCol);
        }
      }
    }
    if (this.pipeCoreInst?.instanceColor) this.pipeCoreInst.instanceColor.needsUpdate = true;
    if (this.jointCoreInst?.instanceColor) this.jointCoreInst.instanceColor.needsUpdate = true;

    this.scene.add(this.pipeGroup);
  }

  private buildReplayPools(): void {
    const sphereGeom = this.track(new THREE.SphereGeometry(24, 16, 16));
    const beamGeom = this.track(new THREE.CylinderGeometry(4.5, 4.5, 95, 10));
    const ringGeom = this.track(new THREE.RingGeometry(26, 52, 32));
    const dropGeom = this.track(new THREE.SphereGeometry(5.5, 6, 6));

    const markerMat = this.track(new THREE.MeshBasicMaterial({ color: '#FFFFFF', side: THREE.DoubleSide }));
    const beamMat = this.track(
      new THREE.MeshBasicMaterial({
        color: '#FFFFFF',
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      }),
    );
    const dropMat = this.track(new THREE.MeshBasicMaterial({ color: '#38BDF8' }));

    this.replaySphereInst = this.track(new THREE.InstancedMesh(sphereGeom, markerMat, MAX_REPLAY_EVENTS));
    this.replayBeamInst = this.track(new THREE.InstancedMesh(beamGeom, beamMat, MAX_REPLAY_EVENTS));
    this.replayRingInst = this.track(new THREE.InstancedMesh(ringGeom, markerMat, MAX_REPLAY_EVENTS));
    this.replayDropInst = this.track(new THREE.InstancedMesh(dropGeom, dropMat, MAX_REPLAY_DROPS));

    for (const inst of [
      this.replaySphereInst,
      this.replayBeamInst,
      this.replayRingInst,
      this.replayDropInst,
    ]) {
      inst.count = 0;
      inst.frustumCulled = false;
      this.replayGroup.add(inst);
    }
    this.replayGroup.visible = false;
    this.scene.add(this.replayGroup);
  }

  private resolveSimSegId(asset: string): string {
    if (asset === 'T1-A') return 'T1-01';
    if (asset === 'T1-B') return 'T1-02';
    if (asset === 'M500') return 'M5-01';
    if (asset === 'H900') return 'H9-01';
    if (asset === 'RAW') return 'R-01';
    if (asset.startsWith('F-DMA-')) return asset.slice(2);
    return asset;
  }

  private getBrokenSegIds(p: SceneUpdateParams): Set<string> {
    const out = new Set<string>();
    const ts = p.timeseries;
    if (!ts) return out;
    const h = Math.round(p.replayHour);
    for (const ev of ts.events) {
      if (ev.kind === 'break') {
        const startH = Math.floor(ev.t);
        const endH = Math.ceil(ev.t + Math.max(1, ev.duration_h));
        if (h >= startH && h <= endH) {
          const sid = this.resolveSimSegId(ev.asset);
          out.add(sid);
          if (ev.asset === 'M500') out.add('M5-02');
          if (ev.asset === 'RAW') out.add('R-02');
          if (ev.asset.startsWith('F-DMA-')) {
            const dmaId = ev.asset.slice(2);
            for (const did of this.dmaDistrictIdsMap.get(dmaId) ?? []) {
              out.add(`BR-${did}`);
            }
          }
        }
      }
    }
    return out;
  }

  private syncPipeColorsAndVisibility(p: SceneUpdateParams): boolean {
    const brokenSegs = this.getBrokenSegIds(p);
    const brokenKey = brokenSegs.size > 0 ? Array.from(brokenSegs).sort().join(',') : '';
    const key = `${p.layers.trunks}|${p.layers.feeders}|${p.showRawNow}|${p.focusAreaDistId ?? ''}|${p.focusHayy ?? ''}|${p.focusZone ?? ''}|${p.isolateZone}|${p.zoneView}|${brokenKey}`;
    if (key === this.pipeVisKey) return false;
    this.pipeVisKey = key;

    const hayyDistSet = p.focusHayy ? this.hayyDistrictIdsMap.get(p.focusHayy) ?? null : null;
    const visibleSegs = new Set<string>();
    const tmpCol = this.scratch.colA;
    for (const item of this.pipeMeshes) {
      const seg = item.seg;
      const visible =
        seg.kind === 'raw'
          ? p.showRawNow && this.zoneVisible('nile', p)
          : (seg.kind === 'feeder' ? p.layers.feeders : p.layers.trunks) &&
            this.zoneVisible(item.zone, p);

      const targetDistNum = seg.to.startsWith('DIST-') ? Number(seg.to.slice(5)) : null;
      const dimmed =
        (p.focusAreaDistId !== null && seg.kind === 'feeder' && targetDistNum !== p.focusAreaDistId) ||
        (hayyDistSet !== null && seg.kind === 'feeder' && (targetDistNum === null || !hayyDistSet.has(targetDistNum))) ||
        (p.focusZone !== null && typeof item.zone === 'number' && item.zone !== p.focusZone);

      item.visible = visible;
      item.dimmed = dimmed;
      if (!visible) continue;

      visibleSegs.add(seg.id);
      const isBroken = brokenSegs.has(seg.id);
      const hex = isBroken ? 0xef4444 : dimmed ? 0x475569 : item.baseColor;
      tmpCol.setHex(hex);
      if (this.pipeCoreInst) {
        for (let i = 0; i < item.pieces.length; i++) {
          this.pipeCoreInst.setColorAt(item.pieceStart + i, tmpCol);
        }
      }
      if (this.jointCoreInst) {
        for (let i = 0; i < item.jointCoords.length; i++) {
          this.jointCoreInst.setColorAt(item.jointStart + i, tmpCol);
        }
      }
    }
    if (this.pipeCoreInst?.instanceColor) this.pipeCoreInst.instanceColor.needsUpdate = true;
    if (this.jointCoreInst?.instanceColor) this.jointCoreInst.instanceColor.needsUpdate = true;

    for (const pulse of this.flowPulses) {
      const segZone: number | 'nile' =
        pulse.kind === 'raw'
          ? 'nile'
          : (this.districtZoneMap.get(pulse.to) ??
            this.dmaZoneMap.get(pulse.to) ??
            (pulse.segId.startsWith('M5') || pulse.segId === 'TE-01'
              ? 2
              : pulse.segId.startsWith('H9')
                ? 3
                : 1));
      const pulseDistNum = pulse.to.startsWith('DIST-') ? Number(pulse.to.slice(5)) : null;
      const dimmed =
        (p.focusAreaDistId !== null && pulse.kind === 'feeder' && pulseDistNum !== p.focusAreaDistId) ||
        (hayyDistSet !== null && pulse.kind === 'feeder' && (pulseDistNum === null || !hayyDistSet.has(pulseDistNum))) ||
        (p.focusZone !== null && segZone !== p.focusZone);
      pulse.visible = visibleSegs.has(pulse.segId) && !dimmed;
    }
    return true;
  }

  private syncReplayMarkers(p: SceneUpdateParams): void {
    const ts = p.timeseries;
    if (!ts) {
      this.replayGroup.visible = false;
      return;
    }
    this.replayGroup.visible = true;

    if (p.replayHour !== this.lastReplayHour || ts !== this.lastTimeseriesRef) {
      this.lastReplayHour = p.replayHour;
      this.lastTimeseriesRef = ts;
      this.replayAnimAnchors = [];
      this.replayAnimDrops = [];

      const h = Math.round(p.replayHour);
      const col = this.scratch.colA;
      const beamCol = this.scratch.colB;

      for (const ev of ts.events) {
        if (this.replayAnimAnchors.length >= MAX_REPLAY_EVENTS) break;
        if (ev.kind !== 'break' && ev.kind !== 'plant_out' && ev.kind !== 'pump_fail') continue;
        const startH = Math.floor(ev.t);
        const endH = Math.ceil(ev.t + Math.max(1, ev.duration_h));
        if (h < startH || h > endH) continue;

        const mappedSegId = this.resolveSimSegId(ev.asset);
        const seg = this.segById.get(mappedSegId);
        const node =
          ev.kind === 'plant_out'
            ? this.nodeById.get('PLANT')
            : (this.nodeById.get(ev.asset) ?? (ev.dma ? this.nodeById.get(ev.dma) : undefined));
        let x = 0;
        let z = 0;
        if (seg && seg.polyline.length >= 2) {
          const midPt = seg.polyline[Math.floor(seg.polyline.length * 0.5)];
          x = midPt[0];
          z = midPt[1];
        } else if (node) {
          x = node.x;
          z = node.z;
        } else {
          continue;
        }

        const isShort = ev.kind === 'break' || ev.kind === 'plant_out';
        const isBreak = ev.kind === 'break';
        const idx = this.replayAnimAnchors.length;
        this.replayAnimAnchors.push({ x, z, isShort, isBreak });

        col.setHex(isShort ? 0xef4444 : 0xf59e0b);
        beamCol.setHex(isShort ? 0xf43f5e : 0xf59e0b);
        this.replaySphereInst?.setColorAt(idx, col);
        this.replayRingInst?.setColorAt(idx, col);
        this.replayBeamInst?.setColorAt(idx, beamCol);

        if (isBreak && this.replayAnimDrops.length + 16 <= MAX_REPLAY_DROPS) {
          for (let i = 0; i < 16; i++) {
            this.replayAnimDrops.push({
              x,
              z,
              phase: (i / 16) * Math.PI * 2,
              angle: (i / 16) * Math.PI * 2,
              radius: 22 + (i % 4) * 12,
            });
          }
        }
      }

      if (this.replaySphereInst) {
        this.replaySphereInst.count = this.replayAnimAnchors.length;
        if (this.replaySphereInst.instanceColor) this.replaySphereInst.instanceColor.needsUpdate = true;
      }
      if (this.replayBeamInst) {
        this.replayBeamInst.count = this.replayAnimAnchors.length;
        if (this.replayBeamInst.instanceColor) this.replayBeamInst.instanceColor.needsUpdate = true;
      }
      if (this.replayRingInst) {
        this.replayRingInst.count = this.replayAnimAnchors.length;
        if (this.replayRingInst.instanceColor) this.replayRingInst.instanceColor.needsUpdate = true;
      }
      if (this.replayDropInst) {
        this.replayDropInst.count = this.replayAnimDrops.length;
      }
    }

    const sy = Math.max(0.05, p.structureScale);
    const s = this.scratch;
    for (let i = 0; i < this.replayAnimAnchors.length; i++) {
      const a = this.replayAnimAnchors[i];
      s.m4.compose(s.pos.set(a.x, 18 * sy, a.z), s.idQuat, s.scale.set(1, sy, 1));
      this.replaySphereInst?.setMatrixAt(i, s.m4);
      s.m4.compose(s.pos.set(a.x, 52 * sy, a.z), s.idQuat, s.scale.set(1, sy, 1));
      this.replayBeamInst?.setMatrixAt(i, s.m4);
    }
    if (this.replaySphereInst) this.replaySphereInst.instanceMatrix.needsUpdate = true;
    if (this.replayBeamInst) this.replayBeamInst.instanceMatrix.needsUpdate = true;
  }

  private pulseScaleScalar = 1.0;

  /** Advance continuous animations (clarifier bridges, intake ripple, batched pipe pulses, break spray). */
  animate(dt: number, elapsed: number): void {
    const s = this.scratch;

    if (this.plantBridgesInst) {
      for (let i = 0; i < this.plantBridgeOrigins.length; i++) {
        const [bx, by, bz] = this.plantBridgeOrigins[i];
        const ang = elapsed * (i % 2 === 0 ? 0.55 : -0.55);
        s.quat.setFromAxisAngle(s.up, ang);
        s.m4.compose(s.pos.set(bx, by, bz), s.quat, s.scale.set(1, 1, 1));
        this.plantBridgesInst.setMatrixAt(i, s.m4);
      }
      this.plantBridgesInst.instanceMatrix.needsUpdate = true;
    }

    if (this.intakeRipple) {
      const ir = 1 + ((elapsed * 0.85) % 1.35);
      this.intakeRipple.scale.set(ir, ir, 1);
      (this.intakeRipple.material as THREE.MeshBasicMaterial).opacity = Math.max(
        0,
        0.78 - ((elapsed * 0.85) % 1.35) * 0.55,
      );
    }

    if (this.pulseInst && this.flowPulses.length > 0) {
      for (const fp of this.flowPulses) {
        if (!fp.visible) {
          s.m4.compose(s.pos.set(0, 0, 0), s.idQuat, s.zeroScale);
          this.pulseInst.setMatrixAt(fp.idx, s.m4);
          continue;
        }
        fp.t = (fp.t + dt * fp.speed) % 1.0;
        let targetDist = fp.t * fp.totalLen;
        for (let i = 0; i < fp.segLens.length; i++) {
          const sLen = fp.segLens[i];
          if (targetDist <= sLen || i === fp.segLens.length - 1) {
            const f = sLen > 1e-6 ? targetDist / sLen : 0;
            const a = fp.waypoints[i];
            const b = fp.waypoints[i + 1] ?? a;
            s.pos.set(a[0] + (b[0] - a[0]) * f, fp.y, a[1] + (b[1] - a[1]) * f);
            s.scale.setScalar(this.pulseScaleScalar);
            s.m4.compose(s.pos, s.idQuat, s.scale);
            this.pulseInst.setMatrixAt(fp.idx, s.m4);
            break;
          }
          targetDist -= sLen;
        }
      }
      this.pulseInst.instanceMatrix.needsUpdate = true;
    }

    if (this.replayGroup.visible && this.replayRingInst && this.replayAnimAnchors.length > 0) {
      const pulseRingScale = 1 + ((elapsed * 1.5) % 2.1);
      s.scale.set(pulseRingScale, pulseRingScale, 1);
      for (let i = 0; i < this.replayAnimAnchors.length; i++) {
        const a = this.replayAnimAnchors[i];
        s.m4.compose(s.pos.set(a.x, 2.0, a.z), s.xRotHalf, s.scale);
        this.replayRingInst.setMatrixAt(i, s.m4);
      }
      this.replayRingInst.instanceMatrix.needsUpdate = true;
    }

    if (this.replayGroup.visible && this.replayDropInst && this.replayAnimDrops.length > 0) {
      s.scale.set(1, 1, 1);
      for (let i = 0; i < this.replayAnimDrops.length; i++) {
        const d = this.replayAnimDrops[i];
        const cycle = (elapsed * 1.7 + d.phase) % 1.0;
        s.pos.set(
          d.x + Math.cos(d.angle) * d.radius * cycle,
          4 + Math.sin(cycle * Math.PI) * 38,
          d.z + Math.sin(d.angle) * d.radius * cycle,
        );
        s.m4.compose(s.pos, s.idQuat, s.scale);
        this.replayDropInst.setMatrixAt(i, s.m4);
      }
      this.replayDropInst.instanceMatrix.needsUpdate = true;
    }
  }

  private syncXrayMaterials(isXray: boolean, xrayGlow: boolean): void {
    const combo = (isXray ? 2 : 0) + (xrayGlow ? 1 : 0);
    if (this.lastXrayCombo === combo) return;
    this.lastXrayCombo = combo;

    for (const item of this.xrayConcreteMats) {
      if (isXray) {
        item.mat.color.set('#082F49');
        item.mat.emissive.set('#0EA5E9');
        item.mat.emissiveIntensity = 0.45;
        item.mat.transparent = true;
        item.mat.opacity = 0.22;
        item.mat.depthWrite = false;
      } else {
        item.mat.color.setHex(item.origColor);
        item.mat.emissive.set('#000000');
        item.mat.emissiveIntensity = 0;
        item.mat.transparent = false;
        item.mat.opacity = 1.0;
        item.mat.depthWrite = true;
      }
      item.mat.needsUpdate = true;
    }

    if (this.tankGlassMat) {
      if (isXray) {
        this.tankGlassMat.color.set('#38BDF8');
        this.tankGlassMat.emissive.set('#0EA5E9');
        this.tankGlassMat.emissiveIntensity = 0.72;
        this.tankGlassMat.opacity = 0.32;
      } else {
        this.tankGlassMat.color.set('#FFFFFF');
        this.tankGlassMat.emissive.set('#000000');
        this.tankGlassMat.emissiveIntensity = 0;
        this.tankGlassMat.opacity = 0.34;
      }
      this.tankGlassMat.needsUpdate = true;
    }

    for (const wm of this.xrayWaterMats) {
      if (isXray) {
        wm.mat.color.set('#22D3EE');
        wm.mat.emissive.set('#00F5FF');
        wm.mat.emissiveIntensity = 0.75;
      } else {
        wm.mat.color.setHex(wm.origColor);
        wm.mat.emissive.setHex(wm.origEmissive);
        wm.mat.emissiveIntensity = wm.origEmissiveIntensity;
      }
    }

    if (this.pipeCasingMat) {
      if (isXray && xrayGlow) {
        this.pipeCasingMat.color.set('#0EA5E9');
        this.pipeCasingMat.transparent = true;
        this.pipeCasingMat.opacity = 0.42;
      } else {
        this.pipeCasingMat.color.set('#04060A');
        this.pipeCasingMat.transparent = false;
        this.pipeCasingMat.opacity = 1.0;
      }
      this.pipeCasingMat.needsUpdate = true;
    }

    this.pulseScaleScalar = isXray && xrayGlow ? 1.65 : 1.0;
  }

  /** Synchronize layer visibility, live timeseries tank fill, and ground-locked 3D/2D scale. */
  update(p: SceneUpdateParams): void {
    this.syncXrayMaterials(p.isXray, p.xrayGlow);
    const pipeVisChanged = this.syncPipeColorsAndVisibility(p);
    this.syncReplayMarkers(p);

    this.tanksGroup.visible = p.layers.tanks;
    this.pumpsGroup.visible = p.layers.pumps;
    this.prvsGroup.visible = p.layers.prvs;
    this.genGroup.visible = p.layers.generation;
    this.intakeGroup.visible = this.zoneVisible('nile', p);
    this.plantGroup.visible = this.zoneVisible(1, p) || this.zoneVisible('nile', p);

    const ts = p.timeseries;
    const hIdx =
      ts && ts.hourly.t.length > 0
        ? Math.max(0, Math.min(ts.hourly.t.length - 1, Math.round(p.replayHour)))
        : -1;
    const sScale = Math.max(0.03, p.structureScale);

    // Dirty-checked vault visibility & shortage ring colors (avoids per-frame Set/Color allocation)
    const vaultVisKey = `${p.layers.districts}|${p.isolateZone}|${p.zoneView}`;
    const vaultVisDirty = vaultVisKey !== this.vaultVisKey;
    if (vaultVisDirty) {
      this.vaultVisKey = vaultVisKey;
      const s = this.scratch;
      for (const v of this.vaultItems) {
        const vis = v.isDist ? p.layers.districts && this.zoneVisible(v.zone, p) : this.zoneVisible(v.zone, p);
        v.visible = vis;
        if (vis) {
          s.m4.makeTranslation(v.node.x, 0, v.node.z);
        } else {
          s.m4.compose(s.pos.set(0, 0, 0), s.idQuat, s.zeroScale);
        }
        this.vaultBaseInst?.setMatrixAt(v.baseIdx, s.m4);
        this.vaultCoverInst?.setMatrixAt(v.baseIdx, s.m4);
        this.vaultDomeInst?.setMatrixAt(v.baseIdx, s.m4);
        if (v.ringIdx >= 0 && this.vaultRingInst) {
          this.vaultRingInst.setMatrixAt(v.ringIdx, s.m4);
        }
      }
      if (this.vaultBaseInst) this.vaultBaseInst.instanceMatrix.needsUpdate = true;
      if (this.vaultCoverInst) this.vaultCoverInst.instanceMatrix.needsUpdate = true;
      if (this.vaultDomeInst) this.vaultDomeInst.instanceMatrix.needsUpdate = true;
      if (this.vaultRingInst) this.vaultRingInst.instanceMatrix.needsUpdate = true;
    }

    const vaultColorKey = `${p.layers.shortageOverlay}|${hIdx}|${p.monteCarlo === this.data.results.monte_carlo ? 'base' : 'custom'}|${ts ? 'ts' : 'none'}`;
    if (vaultColorKey !== this.vaultColorKey && this.vaultRingInst) {
      this.vaultColorKey = vaultColorKey;
      let maxShort = 1e-6;
      for (const key in p.monteCarlo.dma) {
        const v = p.monteCarlo.dma[key].short_hours_mean;
        if (v > maxShort) maxShort = v;
      }
      this.maxShortHours = maxShort;
      const shortArr = hIdx >= 0 ? (ts?.hourly.short_dmas[hIdx] ?? []) : [];
      const s = this.scratch;
      s.colA.setHex(0x0e9bb5);
      s.colB.setHex(0xef4444);

      for (const v of this.vaultItems) {
        if (v.ringIdx < 0) continue;
        if (shortArr.length > 0 && shortArr.includes(v.dmaKey)) {
          s.colC.copy(s.colB);
        } else if (p.layers.shortageOverlay && v.dmaKey) {
          const sh = p.monteCarlo.dma[v.dmaKey]?.short_hours_mean ?? 0;
          s.colC.copy(s.colA).lerp(s.colB, Math.max(0, Math.min(1, sh / this.maxShortHours)));
        } else {
          s.colC.setHex(v.trunk === 'M500' ? 0xff4500 : v.trunk === 'H900' ? 0xffe600 : 0x0095ff);
        }
        this.vaultRingInst.setColorAt(v.ringIdx, s.colC);
      }
      if (this.vaultRingInst.instanceColor) this.vaultRingInst.instanceColor.needsUpdate = true;
    }

    // Dirty-checked live tank water level update
    const tankFillKey = `${sScale.toFixed(4)}|${hIdx}|${p.isolateZone}|${p.zoneView}|${p.monteCarlo === this.data.results.monte_carlo ? 'base' : 'custom'}|${ts ? 'ts' : 'none'}`;
    if (tankFillKey !== this.tankFillKey && this.tankWaterInst) {
      this.tankFillKey = tankFillKey;
      const s = this.scratch;
      for (const tv of this.tankVisuals) {
        const vis = this.zoneVisible(tv.zone, p);
        tv.visible = vis;
        if (!vis) {
          s.m4.compose(s.pos.set(0, 0, 0), s.idQuat, s.zeroScale);
          this.tankWaterInst.setMatrixAt(tv.instanceIdx, s.m4);
          continue;
        }
        const mcTank = p.monteCarlo.tanks[tankSimKey(tv.id)];
        let frac =
          mcTank && mcTank.cap > 0 ? Math.max(0.05, Math.min(1, mcTank.min_mean / mcTank.cap)) : tv.baseFillFrac;
        if (hIdx >= 0 && ts) {
          const key = tankSimKey(tv.id) as keyof typeof ts.hourly.tanks;
          const lvl = ts.hourly.tanks[key]?.[hIdx];
          if (typeof lvl === 'number' && tv.capM3 > 0) {
            frac = Math.max(0.05, Math.min(1, lvl / tv.capM3));
          }
        }
        const towerActualH = tv.towerH * sScale;
        const bowlBaseY = 2.2 * sScale + towerActualH;
        s.m4.compose(
          s.pos.set(tv.x, bowlBaseY, tv.z),
          s.idQuat,
          s.scale.set(tv.r, tv.h * sScale * frac, tv.r),
        );
        this.tankWaterInst.setMatrixAt(tv.instanceIdx, s.m4);
      }
      this.tankWaterInst.instanceMatrix.needsUpdate = true;
    }

    const transformKey = `${sScale.toFixed(4)}|${p.mode}|${pipeVisChanged}|${p.isolateZone}|${p.zoneView}`;
    if (transformKey === this.lastTransformKey && !pipeVisChanged) return;
    this.lastTransformKey = transformKey;

    this.plantGroup.scale.y = sScale;
    this.intakeGroup.scale.y = sScale;
    this.vaultGroup.scale.y = sScale;

    const s = this.scratch;

    // Update all static tank structure instanced matrices for sScale & visibility
    if (this.tankPadInst && this.tankShellInst && this.tankDomeInst && this.tankTopRingInst && this.tankCupolaInst && this.tankDeadInst && this.tankRibInst) {
      for (const tv of this.tankVisuals) {
        if (!tv.visible) {
          s.m4.compose(s.pos.set(0, 0, 0), s.idQuat, s.zeroScale);
          this.tankPadInst.setMatrixAt(tv.instanceIdx, s.m4);
          this.tankShellInst.setMatrixAt(tv.instanceIdx, s.m4);
          this.tankDomeInst.setMatrixAt(tv.instanceIdx, s.m4);
          this.tankTopRingInst.setMatrixAt(tv.instanceIdx, s.m4);
          this.tankCupolaInst.setMatrixAt(tv.instanceIdx, s.m4);
          this.tankDeadInst.setMatrixAt(tv.instanceIdx, s.m4);
          for (let i = 0; i < 8; i++) this.tankRibInst.setMatrixAt(tv.ribStart + i, s.m4);
          for (let i = 0; i < tv.towerLegCount; i++) this.tankTowerLegInst?.setMatrixAt(tv.towerLegStart + i, s.m4);
          for (let i = 0; i < tv.towerBraceCount; i++) this.tankTowerBraceInst?.setMatrixAt(tv.towerBraceStart + i, s.m4);
          continue;
        }

        const towerActualH = tv.towerH * sScale;
        const bowlBaseY = 2.2 * sScale + towerActualH;
        const bowlH = tv.h * sScale;

        s.m4.compose(s.pos.set(tv.x, 1.1 * sScale, tv.z), s.idQuat, s.scale.set(tv.r, sScale, tv.r));
        this.tankPadInst.setMatrixAt(tv.instanceIdx, s.m4);

        s.m4.compose(s.pos.set(tv.x, bowlBaseY + bowlH * 0.5, tv.z), s.idQuat, s.scale.set(tv.r, bowlH, tv.r));
        this.tankShellInst.setMatrixAt(tv.instanceIdx, s.m4);

        s.m4.compose(s.pos.set(tv.x, bowlBaseY + (tv.h + 3.2) * sScale, tv.z), s.idQuat, s.scale.set(tv.r, sScale, tv.r));
        this.tankDomeInst.setMatrixAt(tv.instanceIdx, s.m4);

        s.m4.compose(s.pos.set(tv.x, bowlBaseY + bowlH, tv.z), s.xRotHalf, s.scale.set(tv.r, tv.r, tv.r * sScale));
        this.tankTopRingInst.setMatrixAt(tv.instanceIdx, s.m4);

        s.m4.compose(s.pos.set(tv.x, bowlBaseY + (tv.h + 7.5) * sScale, tv.z), s.idQuat, s.scale.set(1, sScale, 1));
        this.tankCupolaInst.setMatrixAt(tv.instanceIdx, s.m4);

        s.m4.compose(s.pos.set(tv.x, bowlBaseY + bowlH * tv.deadFrac, tv.z), s.idQuat, s.scale.set(tv.r, sScale, tv.r));
        this.tankDeadInst.setMatrixAt(tv.instanceIdx, s.m4);

        for (let i = 0; i < 8; i++) {
          const ang = (i / 8) * Math.PI * 2;
          s.quat.setFromAxisAngle(s.up, -ang);
          s.m4.compose(
            s.pos.set(tv.x + Math.cos(ang) * tv.r, bowlBaseY + bowlH * 0.5, tv.z + Math.sin(ang) * tv.r),
            s.quat,
            s.scale.set(1, bowlH, 1),
          );
          this.tankRibInst.setMatrixAt(tv.ribStart + i, s.m4);
        }

        if (tv.towerH > 0 && this.tankTowerLegInst && this.tankTowerBraceInst) {
          const colH = Math.max(0.02, towerActualH);
          const legCenterY = 2.2 * sScale + colH * 0.5;
          // Center shaft
          s.m4.compose(
            s.pos.set(tv.x, legCenterY, tv.z),
            s.idQuat,
            s.scale.set(tv.r * 0.34, colH, tv.r * 0.34),
          );
          this.tankTowerLegInst.setMatrixAt(tv.towerLegStart, s.m4);
          // 6 outer columns
          for (let c = 0; c < 6; c++) {
            const ang = (c / 6) * Math.PI * 2;
            s.m4.compose(
              s.pos.set(tv.x + Math.cos(ang) * tv.r * 0.72, legCenterY, tv.z + Math.sin(ang) * tv.r * 0.72),
              s.idQuat,
              s.scale.set(3.2, colH, 3.2),
            );
            this.tankTowerLegInst.setMatrixAt(tv.towerLegStart + 1 + c, s.m4);
          }
          // 2 bracing ring beams + flare
          s.m4.compose(s.pos.set(tv.x, 2.2 * sScale + colH * 0.45, tv.z), s.xRotHalf, s.scale.set(tv.r, tv.r, colH));
          this.tankTowerBraceInst.setMatrixAt(tv.towerBraceStart, s.m4);
          s.m4.compose(s.pos.set(tv.x, 2.2 * sScale + colH * 0.92, tv.z), s.xRotHalf, s.scale.set(tv.r, tv.r, colH));
          this.tankTowerBraceInst.setMatrixAt(tv.towerBraceStart + 1, s.m4);
          s.m4.compose(s.pos.set(tv.x, 2.2 * sScale + colH * 0.95, tv.z), s.xRotHalf, s.scale.set(tv.r * 1.18, tv.r * 1.18, colH));
          this.tankTowerBraceInst.setMatrixAt(tv.towerBraceStart + 2, s.m4);
        }
      }

      for (const inst of [
        this.tankPadInst,
        this.tankRibInst,
        this.tankDomeInst,
        this.tankTopRingInst,
        this.tankCupolaInst,
        this.tankShellInst,
        this.tankDeadInst,
        this.tankTowerLegInst,
        this.tankTowerBraceInst,
      ]) {
        if (inst) inst.instanceMatrix.needsUpdate = true;
      }
    }

    // Update batched pump stations
    if (this.pumpPadInst && this.pumpPlinthInst && this.pumpCylInst) {
      for (const st of this.pumpStations) {
        s.m4.compose(
          s.pos.set(st.x, 2.75 * sScale, st.z),
          s.idQuat,
          s.scale.set(50, 5.5 * sScale, st.skidW),
        );
        this.pumpPadInst.setMatrixAt(st.padIdx, s.m4);

        for (let i = 0; i < st.plinthSpecs.length; i++) {
          const ps = st.plinthSpecs[i];
          s.m4.compose(
            s.pos.set(st.x + ps.lx, ps.ly * sScale, st.z + ps.lz),
            s.idQuat,
            s.scale.set(ps.sx, ps.sy * sScale, ps.sz),
          );
          this.pumpPlinthInst.setMatrixAt(st.plinthStart + i, s.m4);
        }

        for (let i = 0; i < st.cylSpecs.length; i++) {
          const cs = st.cylSpecs[i];
          // Preserve Y compression in world Y smoothly
          s.m4.compose(
            s.pos.set(st.x + cs.lx, cs.ly * sScale, st.z + cs.lz),
            cs.quat,
            s.scale.set(cs.sx, cs.sy, cs.sz),
          );
          if (sScale < 0.999) {
            s.m4.elements[1] *= sScale;
            s.m4.elements[5] *= sScale;
            s.m4.elements[9] *= sScale;
          }
          this.pumpCylInst.setMatrixAt(st.cylStart + i, s.m4);
        }
      }
      this.pumpPadInst.instanceMatrix.needsUpdate = true;
      this.pumpPlinthInst.instanceMatrix.needsUpdate = true;
      this.pumpCylInst.instanceMatrix.needsUpdate = true;
    }

    // Update batched PRVs
    if (this.prvPadInst && this.prvBodyInst && this.prvWheelInst) {
      s.scale.set(1, sScale, 1);
      for (const prv of this.prvItems) {
        s.m4.compose(s.pos.set(prv.x, 0, prv.z), s.idQuat, s.scale);
        this.prvPadInst.setMatrixAt(prv.idx, s.m4);
        this.prvBodyInst.setMatrixAt(prv.idx, s.m4);
        this.prvWheelInst.setMatrixAt(prv.idx, s.m4);
      }
      this.prvPadInst.instanceMatrix.needsUpdate = true;
      this.prvBodyInst.instanceMatrix.needsUpdate = true;
      this.prvWheelInst.instanceMatrix.needsUpdate = true;
    }

    // Update batched pipeline InstancedMeshes
    const pulseYBySeg = new Map<string, number>();
    for (const item of this.pipeMeshes) {
      const { seg, pieceStart, pieces, jointStart, jointCoords, flangeStart, flanges, saddleStart, saddles, visible, dimmed } =
        item;

      if (!visible || pieces.length === 0) {
        s.m4.compose(s.pos.set(0, 0, 0), s.idQuat, s.zeroScale);
        for (let i = 0; i < pieces.length; i++) {
          this.pipeCoreInst?.setMatrixAt(pieceStart + i, s.m4);
          this.pipeCasingInst?.setMatrixAt(pieceStart + i, s.m4);
        }
        for (let i = 0; i < jointCoords.length; i++) {
          this.jointCoreInst?.setMatrixAt(jointStart + i, s.m4);
          this.jointCasingInst?.setMatrixAt(jointStart + i, s.m4);
        }
        for (let i = 0; i < flanges.length; i++) {
          this.flangeInst?.setMatrixAt(flangeStart + i, s.m4);
        }
        for (let i = 0; i < saddles.length; i++) {
          this.saddleInst?.setMatrixAt(saddleStart + i, s.m4);
        }
        continue;
      }

      const baseRadius = Math.max(seg.dn_mm / 1000, 0.18);
      const isBranch = seg.id.startsWith('BR-');
      const fullRadius = isBranch
        ? p.mode === '2D'
          ? Math.max(baseRadius * 11.5, 4.8)
          : Math.max(baseRadius * 9.5, 4.0)
        : p.mode === '2D'
          ? Math.max(baseRadius * 13.5, 9.0)
          : Math.max(baseRadius * 11.0, 7.2);
      const visualRadius = dimmed ? fullRadius * 0.55 : fullRadius;
      const casingRadius = dimmed ? 0 : visualRadius * 1.38;
      const pipeCenterY = isBranch ? Math.max(4.0, fullRadius * 1.05) : Math.max(6.0, fullRadius * 1.15);
      pulseYBySeg.set(seg.id, pipeCenterY);

      for (let i = 0; i < pieces.length; i++) {
        const pc = pieces[i];
        s.pos.set(pc.mid[0], pipeCenterY, pc.mid[1]);
        s.m4.compose(s.pos, pc.quat, s.scale.set(visualRadius, pc.horizLen, visualRadius));
        this.pipeCoreInst?.setMatrixAt(pieceStart + i, s.m4);
        if (casingRadius > 0) {
          s.m4.compose(s.pos, pc.quat, s.scale.set(casingRadius, pc.horizLen, casingRadius));
        } else {
          s.m4.compose(s.pos, pc.quat, s.zeroScale);
        }
        this.pipeCasingInst?.setMatrixAt(pieceStart + i, s.m4);
      }

      for (let i = 0; i < jointCoords.length; i++) {
        const xy = jointCoords[i];
        s.pos.set(xy[0], pipeCenterY, xy[1]);
        s.m4.compose(s.pos, s.idQuat, s.scale.setScalar(visualRadius * 1.08));
        this.jointCoreInst?.setMatrixAt(jointStart + i, s.m4);
        if (casingRadius > 0) {
          s.m4.compose(s.pos, s.idQuat, s.scale.setScalar(casingRadius * 1.12));
        } else {
          s.m4.compose(s.pos, s.idQuat, s.zeroScale);
        }
        this.jointCasingInst?.setMatrixAt(jointStart + i, s.m4);
      }

      for (let i = 0; i < flanges.length; i++) {
        const fl = flanges[i];
        s.pos.set(fl.pos[0], pipeCenterY, fl.pos[1]);
        s.m4.compose(s.pos, fl.quat, s.scale.set(visualRadius, 1, visualRadius));
        this.flangeInst?.setMatrixAt(flangeStart + i, s.m4);
      }

      for (let i = 0; i < saddles.length; i++) {
        const sd = saddles[i];
        s.pos.set(sd.pos[0], Math.max(0.5, pipeCenterY * 0.45), sd.pos[1]);
        s.quat.setFromAxisAngle(s.up, sd.rotY);
        s.m4.compose(s.pos, s.quat, s.scale.set(visualRadius, Math.max(0.5, pipeCenterY * 0.8), visualRadius * 0.75));
        this.saddleInst?.setMatrixAt(saddleStart + i, s.m4);
      }
    }

    if (this.pipeCoreInst) {
      this.pipeCoreInst.instanceMatrix.needsUpdate = true;
      this.pipeCoreInst.computeBoundingSphere();
    }
    if (this.pipeCasingInst) this.pipeCasingInst.instanceMatrix.needsUpdate = true;
    if (this.jointCoreInst) {
      this.jointCoreInst.instanceMatrix.needsUpdate = true;
      this.jointCoreInst.computeBoundingSphere();
    }
    if (this.jointCasingInst) this.jointCasingInst.instanceMatrix.needsUpdate = true;
    if (this.flangeInst) this.flangeInst.instanceMatrix.needsUpdate = true;
    if (this.saddleInst) this.saddleInst.instanceMatrix.needsUpdate = true;

    for (const fp of this.flowPulses) {
      const py = pulseYBySeg.get(fp.segId);
      if (py !== undefined) fp.y = py;
    }
  }

  /** Raycast screen NDC (-1..1) against ground-locked 3D water infrastructure. */
  pick(ndcX: number, ndcY: number): PickHit | null {
    const s = this.scratch;
    s.invProj.copy(this.camera.projectionMatrix).invert();
    s.nearPt.set(ndcX, ndcY, -1).applyMatrix4(s.invProj);
    s.farPt.set(ndcX, ndcY, 1).applyMatrix4(s.invProj);
    this.raycaster.ray.origin.copy(s.nearPt);
    this.raycaster.ray.direction.copy(s.farPt).sub(s.nearPt).normalize();

    const targets: THREE.Object3D[] = [this.plantGroup, this.intakeGroup, this.vaultGroup];
    if (this.tanksGroup.visible) targets.push(this.tanksGroup);
    if (this.pumpsGroup.visible) targets.push(this.pumpsGroup);
    if (this.prvsGroup.visible) targets.push(this.prvsGroup);
    targets.push(this.pipeGroup);

    const hits = this.raycaster.intersectObjects(targets, true);
    for (const hit of hits) {
      if (hit.instanceId !== undefined) {
        if (hit.object === this.pipeCoreInst) return this.piecePickHits[hit.instanceId] ?? null;
        if (hit.object === this.jointCoreInst) return this.jointPickHits[hit.instanceId] ?? null;
        if (
          hit.object === this.vaultBaseInst ||
          hit.object === this.vaultCoverInst ||
          hit.object === this.vaultDomeInst
        ) {
          return this.vaultPickHits[hit.instanceId] ?? null;
        }
        if (hit.object === this.vaultRingInst) return this.vaultRingPickHits[hit.instanceId] ?? null;
        if (
          hit.object === this.tankPadInst ||
          hit.object === this.tankShellInst ||
          hit.object === this.tankDomeInst ||
          hit.object === this.tankTopRingInst ||
          hit.object === this.tankCupolaInst ||
          hit.object === this.tankWaterInst
        ) {
          return this.tankPickHits[hit.instanceId] ?? null;
        }
        if (hit.object === this.tankRibInst) return this.tankRibPickHits[hit.instanceId] ?? null;
        if (hit.object === this.tankTowerLegInst) return this.tankTowerPickHits[hit.instanceId] ?? null;
        if (hit.object === this.pumpPadInst) return this.pumpPickHits[hit.instanceId] ?? null;
        if (hit.object === this.pumpPlinthInst) return this.pumpPlinthPickHits[hit.instanceId] ?? null;
        if (hit.object === this.pumpCylInst) return this.pumpCylPickHits[hit.instanceId] ?? null;
        if (
          hit.object === this.prvPadInst ||
          hit.object === this.prvBodyInst ||
          hit.object === this.prvWheelInst
        ) {
          return this.prvPickHits[hit.instanceId] ?? null;
        }
      }
      const tagged = resolvePickHit(hit.object);
      if (tagged) return tagged;
    }
    return null;
  }

  dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables = [];
    this.scene.clear();
  }
}
