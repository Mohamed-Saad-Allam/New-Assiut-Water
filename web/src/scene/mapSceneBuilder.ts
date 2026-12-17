import * as THREE from 'three';
import type { DerivedNode, LoadedDataset, ResultsData, TimeseriesData } from '../data/types';
import type { LayerVisibility } from '../store/useView';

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

interface TankVisual {
  id: string;
  group: THREE.Group;
  waterMesh: THREE.Mesh;
  deadMesh: THREE.Mesh;
  towerGroup: THREE.Group | null;
  tankBowlGroup: THREE.Group;
  towerH: number;
  baseFillFrac: number;
  capM3: number;
}

interface FlowPulse {
  mesh: THREE.Mesh;
  waypoints: [number, number][];
  segLens: number[];
  totalLen: number;
  y: number;
  t: number;
  speed: number;
  segId: string;
  kind: string;
  to: string;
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

/**
 * Ground-locked (y = 0) Mercator-aligned Three.js scene for New Assiut Water Network.
 * Every structure, foundation pad, tank, pump skid, PRV vault, and pipeline sits
 * flush on the satellite map ground (y = 0) at its true GPS coordinates.
 */
export class TwinThreeScene {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.Camera();

  private data: LoadedDataset;
  private nodeById: Map<string, DerivedNode>;
  private dmaZoneMap: Map<string, number>;
  private districtZoneMap: Map<string, number>;
  private districtDmaMap: Map<string, string>;
  private districtTrunkMap: Map<string, string>;
  private dmaDistrictIdsMap: Map<string, number[]>;
  private hayyDistrictIdsMap: Map<string, Set<number>>;
  private disposables: { dispose: () => void }[] = [];

  // Plant & Intake
  private plantGroup = new THREE.Group();
  private skimmerBridges: THREE.Object3D[] = [];
  private genGroup = new THREE.Group();

  private intakeGroup = new THREE.Group();
  private intakeRipple: THREE.Mesh | null = null;

  // Infrastructure groups
  private tanksGroup = new THREE.Group();
  private tankVisuals: TankVisual[] = [];

  private pumpsGroup = new THREE.Group();
  private pumpAssemblies: THREE.Group[] = [];

  private prvsGroup = new THREE.Group();
  private prvAssemblies: THREE.Group[] = [];

  private vaultGroup = new THREE.Group();
  private vaultItems: {
    node: DerivedNode;
    pad: THREE.Group;
    ringMat?: THREE.MeshBasicMaterial;
  }[] = [];

  // 3D Pipelines (GPU-instanced core, black casing, elbows, flanges, saddles) + flow beads
  private pipeGroup = new THREE.Group();
  private pipeMeshes: PipeMeshItem[] = [];
  private pipeCoreInst: THREE.InstancedMesh | null = null;
  private pipeCasingInst: THREE.InstancedMesh | null = null;
  private jointCoreInst: THREE.InstancedMesh | null = null;
  private jointCasingInst: THREE.InstancedMesh | null = null;
  private flangeInst: THREE.InstancedMesh | null = null;
  private saddleInst: THREE.InstancedMesh | null = null;
  private piecePickHits: PickHit[] = [];
  private jointPickHits: PickHit[] = [];
  private flowPulses: FlowPulse[] = [];
  private pipeVisKey = '';
  private pipeCasingMat: THREE.MeshBasicMaterial | null = null;
  private tankGlassMat: THREE.MeshStandardMaterial | null = null;
  private xrayConcreteMats: { mat: THREE.MeshStandardMaterial; origColor: number }[] = [];
  private xrayWaterMats: { mat: THREE.MeshStandardMaterial; origColor: number; origEmissive: number; origEmissiveIntensity: number }[] = [];
  private lastXrayActive: boolean | null = null;

  // Replay markers
  private replayGroup = new THREE.Group();
  private replaySphereGeom = new THREE.SphereGeometry(24, 16, 16);
  private replayBeamGeom = new THREE.CylinderGeometry(4.5, 4.5, 95, 10);
  private replayRingGeom = new THREE.RingGeometry(26, 52, 32);
  private replayDropGeom = new THREE.SphereGeometry(5.5, 6, 6);
  private replayShortMat = new THREE.MeshBasicMaterial({ color: '#EF4444' });
  private replayBeamMat = new THREE.MeshBasicMaterial({
    color: '#F43F5E',
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  private replayWarnMat = new THREE.MeshBasicMaterial({ color: '#F59E0B' });
  private replayDropMat = new THREE.MeshBasicMaterial({ color: '#38BDF8' });
  private replayAnimItems: {
    ring: THREE.Mesh;
    drops: { mesh: THREE.Mesh; phase: number; angle: number; radius: number }[];
  }[] = [];
  private lastReplayHour = -1;
  private lastTimeseriesRef: TimeseriesData | null = null;

  private lastTransformKey = '';
  private raycaster = new THREE.Raycaster();
  private scratch = {
    up: new THREE.Vector3(0, 1, 0),
    p1: new THREE.Vector3(),
    p2: new THREE.Vector3(),
    mid: new THREE.Vector3(),
    dir: new THREE.Vector3(),
    quat: new THREE.Quaternion(),
    nearPt: new THREE.Vector3(),
    farPt: new THREE.Vector3(),
    invProj: new THREE.Matrix4(),
  };

  constructor(data: LoadedDataset) {
    this.data = data;
    this.nodeById = new Map(data.derived.nodes.map((n) => [n.id, n]));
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

    // Replay layer
    this.scene.add(this.replayGroup);
    this.disposables.push(
      this.replaySphereGeom,
      this.replayRingGeom,
      this.replayDropGeom,
      this.replayShortMat,
      this.replayWarnMat,
      this.replayDropMat,
    );
  }

  private track<T extends { dispose: () => void }>(item: T): T {
    this.disposables.push(item);
    return item;
  }

  private buildPlant(): void {
    const plantNode = this.nodeById.get('PLANT');
    if (!plantNode) return;
    this.plantGroup.position.set(plantNode.x, 0, plantNode.z);

    // Ground concrete compound apron resting flush on y = 0 (enclosing plant + T-G1/G2/E1)
    const padGeom = this.track(new THREE.BoxGeometry(360, 3.6, 340));
    const padMat = this.track(new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.7 }));
    this.xrayConcreteMats.push({ mat: padMat, origColor: 0xe2e8f0 });
    const pad = new THREE.Mesh(padGeom, padMat);
    pad.position.y = 1.8;
    this.plantGroup.add(pad);

    // Perimeter low curb
    const curbMat = this.track(new THREE.MeshStandardMaterial({ color: '#94A3B8', roughness: 0.6 }));
    const curbN = new THREE.Mesh(this.track(new THREE.BoxGeometry(364, 5.2, 4.5)), curbMat);
    curbN.position.set(0, 2.6, -170);
    const curbS = new THREE.Mesh(this.track(new THREE.BoxGeometry(364, 5.2, 4.5)), curbMat);
    curbS.position.set(0, 2.6, 170);
    this.plantGroup.add(curbN, curbS);

    // 4 Circular Clarifier Basins
    const wallGeom = this.track(new THREE.CylinderGeometry(40, 42, 17, 32, 1, true));
    const wallMat = this.track(
      new THREE.MeshStandardMaterial({ color: '#CBD5E1', roughness: 0.45, side: THREE.DoubleSide }),
    );
    this.xrayConcreteMats.push({ mat: wallMat, origColor: 0xcbd5e1 });
    const rimGeom = this.track(new THREE.TorusGeometry(40, 2.6, 8, 32));
    const rimMat = this.track(new THREE.MeshStandardMaterial({ color: '#F8FAFC', roughness: 0.35 }));
    const waterGeom = this.track(new THREE.CylinderGeometry(38.5, 38.5, 15.5, 32));
    const waterMat = this.track(
      new THREE.MeshStandardMaterial({ color: '#0EA5E9', emissive: '#0284C7', emissiveIntensity: 0.25, roughness: 0.18 }),
    );
    this.xrayWaterMats.push({
      mat: waterMat,
      origColor: 0x0ea5e9,
      origEmissive: 0x0284c7,
      origEmissiveIntensity: 0.25,
    });
    const feedwellGeom = this.track(new THREE.CylinderGeometry(8.0, 8.0, 18.5, 16));
    const bridgeGeom = this.track(new THREE.BoxGeometry(78, 3.2, 5.2));
    const trussRailGeom = this.track(new THREE.BoxGeometry(78, 2.1, 0.8));
    const bridgeMat = this.track(new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.35, metalness: 0.4 }));

    const clarifierOffsets: [number, number][] = [
      [-86, -86],
      [14, -86],
      [-86, 4],
      [14, 4],
    ];
    for (const [ox, oz] of clarifierOffsets) {
      const wall = new THREE.Mesh(wallGeom, wallMat);
      wall.position.set(ox, 11.2, oz);
      this.plantGroup.add(wall);

      const rim = new THREE.Mesh(rimGeom, rimMat);
      rim.rotation.x = Math.PI / 2;
      rim.position.set(ox, 19.8, oz);
      this.plantGroup.add(rim);

      const water = new THREE.Mesh(waterGeom, waterMat);
      water.position.set(ox, 10.8, oz);
      this.plantGroup.add(water);

      const hub = new THREE.Mesh(feedwellGeom, wallMat);
      hub.position.set(ox, 12.6, oz);
      this.plantGroup.add(hub);

      const bridgePivot = new THREE.Group();
      bridgePivot.position.set(ox, 21.5, oz);
      const deck = new THREE.Mesh(bridgeGeom, bridgeMat);
      const railA = new THREE.Mesh(trussRailGeom, bridgeMat);
      railA.position.set(0, 2.0, -2.2);
      const railB = new THREE.Mesh(trussRailGeom, bridgeMat);
      railB.position.set(0, 2.0, 2.2);
      bridgePivot.add(deck, railA, railB);
      this.plantGroup.add(bridgePivot);
      this.skimmerBridges.push(bridgePivot);
    }

    // 4-Bay Rapid Sand Filter Gallery + High-Lift Pump House
    const filterBayGeom = this.track(new THREE.BoxGeometry(24, 15, 38));
    const filterWaterGeom = this.track(new THREE.BoxGeometry(21, 13.5, 35));
    for (let b = 0; b < 4; b++) {
      const bx = -96 + b * 32;
      const bay = new THREE.Mesh(filterBayGeom, wallMat);
      bay.position.set(bx, 10.5, -142);
      const fWater = new THREE.Mesh(filterWaterGeom, waterMat);
      fWater.position.set(bx, 11.0, -142);
      this.plantGroup.add(bay, fWater);
    }

    const houseGeom = this.track(new THREE.BoxGeometry(92, 26, 38));
    const houseMat = this.track(new THREE.MeshStandardMaterial({ color: '#F8FAFC', roughness: 0.42 }));
    const house = new THREE.Mesh(houseGeom, houseMat);
    house.position.set(0, 16.0, 18);
    this.plantGroup.add(house);

    const roofGeom = this.track(new THREE.BoxGeometry(96, 4.5, 42));
    const roofMat = this.track(new THREE.MeshStandardMaterial({ color: '#0F172A', roughness: 0.5 }));
    const roof = new THREE.Mesh(roofGeom, roofMat);
    roof.position.set(0, 31.0, 18);
    this.plantGroup.add(roof);

    // Acoustic Standby Diesel Generator Enclosures + Exhaust Stacks
    const genCanopyGeom = this.track(new THREE.BoxGeometry(40, 17, 20));
    const genMat = this.track(new THREE.MeshStandardMaterial({ color: '#F59E0B', emissive: '#D97706', emissiveIntensity: 0.25, roughness: 0.35 }));
    const stackGeom = this.track(new THREE.CylinderGeometry(1.8, 2.2, 14, 10));
    const stackMat = this.track(new THREE.MeshStandardMaterial({ color: '#334155', metalness: 0.5 }));

    const genBox = new THREE.Mesh(genCanopyGeom, genMat);
    genBox.position.set(116, 11.5, -128);
    const stackA = new THREE.Mesh(stackGeom, stackMat);
    stackA.position.set(104, 24.5, -128);
    const stackB = new THREE.Mesh(stackGeom, stackMat);
    stackB.position.set(128, 24.5, -128);
    this.genGroup.add(genBox, stackA, stackB);
    this.plantGroup.add(this.genGroup);

    tagPickHit(this.plantGroup, { id: 'PLANT', kind: 'plant' });
    this.scene.add(this.plantGroup);
  }

  private buildIntake(): void {
    const intakeNode = this.nodeById.get('INTAKE');
    if (!intakeNode) return;
    this.intakeGroup.position.set(intakeNode.x, 0, intakeNode.z);

    // Enlarged shoreline intake & raw-water pumping station compound grounded at y = 0
    const apronGeom = this.track(new THREE.BoxGeometry(190, 5, 160));
    const apronMat = this.track(new THREE.MeshStandardMaterial({ color: '#CBD5E1', roughness: 0.72 }));
    const apron = new THREE.Mesh(apronGeom, apronMat);
    apron.position.y = 2.5;
    this.intakeGroup.add(apron);

    const caissonGeom = this.track(new THREE.CylinderGeometry(72, 82, 42, 32));
    const caissonMat = this.track(new THREE.MeshStandardMaterial({ color: '#0284C7', emissive: '#0369A1', emissiveIntensity: 0.28, roughness: 0.32 }));
    const caisson = new THREE.Mesh(caissonGeom, caissonMat);
    caisson.position.y = 23;
    this.intakeGroup.add(caisson);

    const deckGeom = this.track(new THREE.CylinderGeometry(86, 86, 8, 32));
    const deckMat = this.track(new THREE.MeshStandardMaterial({ color: '#F1F5F9', roughness: 0.45 }));
    const deck = new THREE.Mesh(deckGeom, deckMat);
    deck.position.y = 48;
    this.intakeGroup.add(deck);

    // Raw-water pump hall & screen gantry
    const cabinGeom = this.track(new THREE.BoxGeometry(84, 34, 58));
    const cabin = new THREE.Mesh(cabinGeom, deckMat);
    cabin.position.y = 69;
    this.intakeGroup.add(cabin);

    const roofGeom = this.track(new THREE.BoxGeometry(92, 6, 64));
    const roofMat = this.track(new THREE.MeshStandardMaterial({ color: '#0F172A', roughness: 0.5 }));
    const roof = new THREE.Mesh(roofGeom, roofMat);
    roof.position.y = 89;
    this.intakeGroup.add(roof);

    // Animated water surface ripple ring
    const rippleGeom = this.track(new THREE.RingGeometry(102, 130, 36));
    const rippleMat = this.track(
      new THREE.MeshBasicMaterial({ color: '#38BDF8', side: THREE.DoubleSide, transparent: true, opacity: 0.72 }),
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

      const grp = new THREE.Group();
      // Ground-locked strictly at y = 0 on exact node position!
      grp.position.set(node.x + ox, 0, node.z + oz);

      // Ring concrete foundation pad flush on y = 0
      const padGeom = this.track(new THREE.CylinderGeometry(r * 1.15, r * 1.24, 2.2, 32));
      const pad = new THREE.Mesh(padGeom, padMat);
      pad.position.y = 1.1;
      grp.add(pad);

      // Elevated tower structure (6 concrete columns, ring tie-beams, central riser shaft)
      let towerGroup: THREE.Group | null = null;
      if (towerH > 0) {
        towerGroup = new THREE.Group();
        const shaftGeom = this.track(new THREE.CylinderGeometry(r * 0.24, r * 0.34, 1, 16));
        const shaft = new THREE.Mesh(shaftGeom, legMat);
        shaft.position.y = 0.5;
        towerGroup.add(shaft);

        const colGeom = this.track(new THREE.CylinderGeometry(2.4, 3.2, 1, 10));
        for (let c = 0; c < 6; c++) {
          const ang = (c / 6) * Math.PI * 2;
          const leg = new THREE.Mesh(colGeom, legMat);
          leg.position.set(Math.cos(ang) * r * 0.72, 0.5, Math.sin(ang) * r * 0.72);
          towerGroup.add(leg);
        }
        // Horizontal bracing ring beams at 45% and 92% tower height
        for (const fracY of [0.45, 0.92]) {
          const braceGeom = this.track(new THREE.TorusGeometry(r * 0.72, 1.4, 6, 18));
          const brace = new THREE.Mesh(braceGeom, concreteMat);
          brace.rotation.x = Math.PI / 2;
          brace.position.y = fracY;
          towerGroup.add(brace);
        }
        // Conical Intze bowl flare under tank drum
        const flareGeom = this.track(new THREE.CylinderGeometry(r, r * 0.76, 0.14, 28));
        const flare = new THREE.Mesh(flareGeom, concreteMat);
        flare.position.y = 0.95;
        towerGroup.add(flare);
        grp.add(towerGroup);
      }

      // Tank Cylindrical Drum + Vertical Structural Pilasters + Roof Dome + Live Water Column
      const tankBowlGroup = new THREE.Group();

      const shellGeom = this.track(new THREE.CylinderGeometry(r, r, h, 32, 1, true));
      const shell = new THREE.Mesh(shellGeom, glassMat);
      shell.position.y = h * 0.5;
      tankBowlGroup.add(shell);

      // Vertical reinforced concrete ribs around drum
      const ribGeom = this.track(new THREE.BoxGeometry(2.6, h, 2.8));
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2;
        const rib = new THREE.Mesh(ribGeom, concreteMat);
        rib.position.set(Math.cos(ang) * r, h * 0.5, Math.sin(ang) * r);
        rib.rotation.y = -ang;
        tankBowlGroup.add(rib);
      }

      // Roof ring parapet + conical roof dome + cupola vent
      const topRingGeom = this.track(new THREE.TorusGeometry(r, 2.8, 8, 32));
      const topRingMat = this.track(new THREE.MeshBasicMaterial({ color: accentHex }));
      const topRing = new THREE.Mesh(topRingGeom, topRingMat);
      topRing.rotation.x = Math.PI / 2;
      topRing.position.y = h;
      tankBowlGroup.add(topRing);

      const roofDomeGeom = this.track(new THREE.CylinderGeometry(r * 0.25, r * 0.98, 6.5, 24));
      const roofDome = new THREE.Mesh(roofDomeGeom, concreteMat);
      roofDome.position.y = h + 3.2;
      tankBowlGroup.add(roofDome);

      const cupolaGeom = this.track(new THREE.CylinderGeometry(5.5, 5.5, 4.5, 12));
      const cupola = new THREE.Mesh(cupolaGeom, topRingMat);
      cupola.position.y = h + 7.5;
      tankBowlGroup.add(cupola);

      // Live internal water column (pivot at bottom)
      const waterGeom = this.track(new THREE.CylinderGeometry(r * 0.88, r * 0.88, h, 28));
      waterGeom.translate(0, h * 0.5, 0);
      const waterMat = this.track(
        new THREE.MeshStandardMaterial({
          color: accentHex,
          emissive: accentHex,
          emissiveIntensity: 0.22,
          transparent: true,
          opacity: 0.92,
          roughness: 0.2,
        }),
      );
      const accentInt = new THREE.Color(accentHex).getHex();
      this.xrayWaterMats.push({
        mat: waterMat,
        origColor: accentInt,
        origEmissive: accentInt,
        origEmissiveIntensity: 0.22,
      });
      const waterMesh = new THREE.Mesh(waterGeom, waterMat);
      waterMesh.scale.y = Math.max(0.05, Math.min(1, fillFrac));
      tankBowlGroup.add(waterMesh);

      // Dead-storage indicator band
      const deadGeom = this.track(new THREE.CylinderGeometry(r * 1.03, r * 1.03, 1.2, 28, 1, true));
      const deadMesh = new THREE.Mesh(deadGeom, deadMat);
      deadMesh.position.y = h * Math.max(0.02, Math.min(0.4, deadFrac));
      tankBowlGroup.add(deadMesh);

      grp.add(tankBowlGroup);
      tagPickHit(grp, { id: t.id, kind: 'tank' });
      this.tanksGroup.add(grp);

      this.tankVisuals.push({
        id: t.id,
        group: grp,
        waterMesh,
        deadMesh,
        towerGroup,
        tankBowlGroup,
        towerH,
        baseFillFrac: Math.max(0.05, Math.min(1, fillFrac)),
        capM3: t.m3,
      });
    }
    this.scene.add(this.tanksGroup);
  }

  private buildPumpStations(): void {
    const padMat = this.track(new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.7 }));
    const plinthMat = this.track(new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.55 }));
    const manifoldMat = this.track(new THREE.MeshStandardMaterial({ color: '#0F172A', metalness: 0.45, roughness: 0.35 }));
    const dutyMotorMat = this.track(new THREE.MeshStandardMaterial({ color: '#0369A1', roughness: 0.3, metalness: 0.25 }));
    const dutyVoluteMat = this.track(new THREE.MeshStandardMaterial({ color: '#0EA5E9', roughness: 0.25, metalness: 0.35 }));
    const standbyMat = this.track(new THREE.MeshStandardMaterial({ color: '#64748B', roughness: 0.45 }));
    const valveWheelMat = this.track(new THREE.MeshStandardMaterial({ color: '#E11D48', roughness: 0.35 }));

    const motorGeom = this.track(new THREE.CylinderGeometry(8.2, 8.2, 23, 14));
    motorGeom.rotateZ(Math.PI / 2);
    const voluteGeom = this.track(new THREE.CylinderGeometry(10.0, 10.0, 9.5, 16));
    voluteGeom.rotateX(Math.PI / 2);
    const motorPlinthGeom = this.track(new THREE.BoxGeometry(20, 9.5, 12));
    const volutePlinthGeom = this.track(new THREE.BoxGeometry(12, 9.5, 12));
    const riserGeom = this.track(new THREE.CylinderGeometry(3.8, 3.8, 17, 10));
    const flangeGeom = this.track(new THREE.CylinderGeometry(6.0, 6.0, 3.0, 12));

    for (const p of this.data.design.pumps) {
      const node = this.nodeById.get(p.id);
      if (!node) continue;

      const station = new THREE.Group();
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
      station.position.set(node.x + ox, 0, node.z + oz);

      const width = p.units * 32 + 18;
      const skidGeom = this.track(new THREE.BoxGeometry(50, 5.5, width));
      const skid = new THREE.Mesh(skidGeom, padMat);
      skid.position.y = 2.75;
      station.add(skid);

      // Common discharge manifold header
      const headerGeom = this.track(new THREE.CylinderGeometry(4.8, 4.8, width - 6, 14));
      headerGeom.rotateX(Math.PI / 2);
      const header = new THREE.Mesh(headerGeom, manifoldMat);
      header.position.set(12, 24.5, 0);
      station.add(header);

      // Visible suction/discharge tie pipe linking the pump skid directly into its host tank/station
      const tieLen = Math.max(24, Math.hypot(ox, oz) * 0.55);
      const tieGeom = this.track(new THREE.CylinderGeometry(4.2, 4.2, tieLen, 12));
      tieGeom.rotateZ(Math.PI / 2);
      const tiePipe = new THREE.Mesh(tieGeom, manifoldMat);
      const tieDir = ox < 0 ? 1 : -1;
      tiePipe.position.set(tieDir * (20 + tieLen * 0.5), 11.5, 0);
      station.add(tiePipe);

      const dutyCount = Math.max(1, p.units - 1);
      for (let u = 0; u < p.units; u++) {
        const uz = (u - (p.units - 1) * 0.5) * 32;
        const isDuty = u < dutyCount;

        const mPlinth = new THREE.Mesh(motorPlinthGeom, plinthMat);
        mPlinth.position.set(-8.5, 7.2, uz);
        station.add(mPlinth);

        const vPlinth = new THREE.Mesh(volutePlinthGeom, plinthMat);
        vPlinth.position.set(10.5, 7.2, uz);
        station.add(vPlinth);

        const motor = new THREE.Mesh(motorGeom, isDuty ? dutyMotorMat : standbyMat);
        motor.position.set(-8.5, 13.8, uz);
        station.add(motor);

        const volute = new THREE.Mesh(voluteGeom, isDuty ? dutyVoluteMat : standbyMat);
        volute.position.set(10.5, 13.8, uz);
        station.add(volute);

        const riser = new THREE.Mesh(riserGeom, isDuty ? manifoldMat : standbyMat);
        riser.position.set(12, 19.5, uz);
        station.add(riser);

        const fl = new THREE.Mesh(flangeGeom, isDuty ? valveWheelMat : standbyMat);
        fl.position.set(12, 20.8, uz);
        station.add(fl);
      }

      tagPickHit(station, { id: p.id, kind: 'pump' });
      this.pumpsGroup.add(station);
      this.pumpAssemblies.push(station);
    }
    this.scene.add(this.pumpsGroup);
  }

  private buildPrvs(): void {
    const padGeom = this.track(new THREE.BoxGeometry(42, 4.5, 42));
    const padMat = this.track(new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.7 }));
    const bodyGeom = this.track(new THREE.CylinderGeometry(9.5, 9.5, 36, 16));
    bodyGeom.rotateZ(Math.PI / 2);
    const flangeGeom = this.track(new THREE.CylinderGeometry(14, 14, 4.2, 16));
    flangeGeom.rotateZ(Math.PI / 2);
    const bonnetGeom = this.track(new THREE.CylinderGeometry(5.2, 7.2, 20, 12));
    const wheelGeom = this.track(new THREE.TorusGeometry(12.2, 2.5, 8, 20));
    wheelGeom.rotateX(Math.PI / 2);

    const lowCol = new THREE.Color('#38BDF8');
    const highCol = new THREE.Color('#6C3CE9');
    const wheelMat = this.track(new THREE.MeshStandardMaterial({ color: '#EF4444', emissive: '#DC2626', emissiveIntensity: 0.35, roughness: 0.35 }));

    for (const prv of this.data.design.prvs) {
      const node = this.nodeById.get(prv.id);
      if (!node) continue;

      const grp = new THREE.Group();
      const [px, pz] =
        prv.id === 'PRV-03'
          ? [-128, 52]
          : prv.id === 'PRV-06'
            ? [0, -105]
            : [-42, 34];
      grp.position.set(node.x + px, 0, node.z + pz);

      const pad = new THREE.Mesh(padGeom, padMat);
      pad.position.y = 2.25;
      grp.add(pad);

      const t = Math.max(0, Math.min(1, (prv.set_bar - 1.5) / 4.5));
      const bodyMat = this.track(
        new THREE.MeshStandardMaterial({
          color: lowCol.clone().lerp(highCol, t),
          metalness: 0.35,
          roughness: 0.35,
        }),
      );

      const body = new THREE.Mesh(bodyGeom, bodyMat);
      body.position.y = 14.5;
      grp.add(body);

      for (const fx of [-15, 15]) {
        const fl = new THREE.Mesh(flangeGeom, bodyMat);
        fl.position.set(fx, 14.5, 0);
        grp.add(fl);
      }

      const bonnet = new THREE.Mesh(bonnetGeom, bodyMat);
      bonnet.position.y = 26.5;
      grp.add(bonnet);

      const wheel = new THREE.Mesh(wheelGeom, wheelMat);
      wheel.position.y = 37.5;
      grp.add(wheel);

      tagPickHit(grp, { id: prv.id, kind: 'prv' });
      this.prvsGroup.add(grp);
      this.prvAssemblies.push(grp);
    }
    this.scene.add(this.prvsGroup);
  }

  private buildNodeVaults(): void {
    // Ground-locked District intake chambers (all 50 zones) + highway valve/junction chambers on y = 0
    const distPadGeom = this.track(new THREE.CylinderGeometry(16, 18, 5.2, 8));
    const juncPadGeom = this.track(new THREE.CylinderGeometry(16, 18, 5.0, 8));
    const juncMat = this.track(new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.45 }));
    const breakMat = this.track(new THREE.MeshStandardMaterial({ color: '#EA580C', emissive: '#DC2626', emissiveIntensity: 0.35, roughness: 0.35 }));
    const distT1Mat = this.track(new THREE.MeshStandardMaterial({ color: '#0284C7', emissive: '#0369A1', emissiveIntensity: 0.32, roughness: 0.38 }));
    const distM5Mat = this.track(new THREE.MeshStandardMaterial({ color: '#EA580C', emissive: '#C2410C', emissiveIntensity: 0.32, roughness: 0.38 }));
    const distH9Mat = this.track(new THREE.MeshStandardMaterial({ color: '#059669', emissive: '#047857', emissiveIntensity: 0.32, roughness: 0.38 }));
    const collarGeom = this.track(new THREE.CylinderGeometry(10, 10, 3.0, 16));
    const domeGeom = this.track(new THREE.SphereGeometry(5.6, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.5));
    const ringGeom = this.track(new THREE.RingGeometry(21, 27, 24));

    const nodes = this.data.derived.nodes.filter((n) => n.kind === 'junction' || n.kind === 'district');
    for (const n of nodes) {
      const grp = new THREE.Group();
      grp.position.set(n.x, 0, n.z);

      const isDist = n.kind === 'district';
      const isBreakNode = n.id === 'BREAK-13DEC';
      const trunk = isDist ? (this.districtTrunkMap.get(n.id) ?? 'T1') : 'T1';
      const trunkColor = trunk === 'M500' ? '#FF7A00' : trunk === 'H900' ? '#10E88A' : '#38BDF8';
      const vaultMat = isDist
        ? trunk === 'M500'
          ? distM5Mat
          : trunk === 'H900'
            ? distH9Mat
            : distT1Mat
        : isBreakNode
          ? breakMat
          : juncMat;

      const base = new THREE.Mesh(isDist ? distPadGeom : juncPadGeom, vaultMat);
      base.position.y = 2.6;
      grp.add(base);

      const cover = new THREE.Mesh(collarGeom, juncMat);
      cover.position.y = 5.8;
      grp.add(cover);

      const dome = new THREE.Mesh(domeGeom, vaultMat);
      dome.position.y = 7.2;
      grp.add(dome);

      let ringMat: THREE.MeshBasicMaterial | undefined;
      if (isDist) {
        ringMat = this.track(
          new THREE.MeshBasicMaterial({ color: trunkColor, side: THREE.DoubleSide, transparent: true, opacity: 0.85 }),
        );
        const ring = new THREE.Mesh(ringGeom, ringMat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 1.0;
        grp.add(ring);
      }

      tagPickHit(grp, { id: n.id, kind: n.kind });
      this.vaultGroup.add(grp);
      this.vaultItems.push({ node: n, pad: grp, ringMat });
    }
    this.scene.add(this.vaultGroup);
  }

  private pipeColorForSegment(seg: LoadedDataset['derived']['segments'][number]): number {
    // High-contrast, clash-free luminous engineering palette with black casing outline
    if (seg.kind === 'raw') return 0x00f5ff; // Raw Nile mains (electric cyan)
    if (seg.id === 'MAN-01') return 0x3b82f6; // Plant manifold (vivid royal blue)
    if (seg.id.startsWith('T1')) return 0x0095ff; // T1 2x600 twin trunk (vivid sapphire azure)
    if (seg.id.startsWith('M5')) return 0xff4500; // M500 Ring main (vivid safety red-orange)
    if (seg.id.startsWith('H9')) return 0xffe600; // H900 Al-Rehab main (safety yellow — clear of terrain/polygons)
    if (seg.id === 'TE-01') return 0xf048ff; // East Rotary link (electric magenta)
    // 50 District-by-District feeders matching trunk family cleanly
    if (seg.from === 'M500') return 0xff9900; // Bright amber-orange branch from M500
    if (seg.from === 'H900') return 0xd9ff00; // High-contrast lime-yellow branch from H900
    return 0x66ccff; // Crisp light cyan-blue branch from T1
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
    // Street-routed 3D cylindrical pipelines batched into 6 GPU InstancedMeshes (~6 draw calls vs ~2,900)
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
          const dot = new THREE.Mesh(pulseGeom, pulseMat);
          this.pipeGroup.add(dot);
          this.flowPulses.push({
            mesh: dot,
            waypoints: pts,
            segLens,
            totalLen,
            y: 2.2,
            t: i / dotCount,
            speed: seg.kind === 'feeder' ? 0.14 : 0.1,
            segId: seg.id,
            kind: seg.kind,
            to: seg.to,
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

    // Visual manifold tie-in connecting P-05 -> T-Z1 -> PRV-06 -> T-RH on the Al-Rehab plateau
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

    const tmpCol = new THREE.Color();
    if (totalPieces > 0) {
      this.pipeCoreInst = new THREE.InstancedMesh(cylGeom, coreMat, totalPieces);
      this.pipeCasingInst = new THREE.InstancedMesh(cylGeom, casingMat, totalPieces);
      this.pipeCoreInst.frustumCulled = false;
      this.pipeCasingInst.frustumCulled = false;
      this.pipeGroup.add(this.pipeCasingInst, this.pipeCoreInst);
    }
    if (totalJoints > 0) {
      this.jointCoreInst = new THREE.InstancedMesh(elbowGeom, coreMat, totalJoints);
      this.jointCasingInst = new THREE.InstancedMesh(elbowGeom, casingMat, totalJoints);
      this.jointCoreInst.frustumCulled = false;
      this.jointCasingInst.frustumCulled = false;
      this.pipeGroup.add(this.jointCasingInst, this.jointCoreInst);
    }
    if (totalFlanges > 0) {
      this.flangeInst = new THREE.InstancedMesh(flangeGeom, flangeMat, totalFlanges);
      this.flangeInst.frustumCulled = false;
      this.pipeGroup.add(this.flangeInst);
    }
    if (totalSaddles > 0) {
      this.saddleInst = new THREE.InstancedMesh(saddleGeom, saddleMat, totalSaddles);
      this.saddleInst.frustumCulled = false;
      this.pipeGroup.add(this.saddleInst);
    }

    // Seed initial per-instance colors so Three.js binds USE_INSTANCING_COLOR from frame 0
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
    const brokenKey = Array.from(brokenSegs).sort().join(',');
    const key = `${p.layers.trunks}|${p.layers.feeders}|${p.showRawNow}|${p.focusAreaDistId ?? ''}|${p.focusHayy ?? ''}|${p.focusZone ?? ''}|${p.isolateZone}|${p.zoneView}|${brokenKey}`;
    if (key === this.pipeVisKey) return false;
    this.pipeVisKey = key;

    const hayyDistSet = p.focusHayy ? this.hayyDistrictIdsMap.get(p.focusHayy) ?? null : null;
    const visibleSegs = new Set<string>();
    const tmpCol = new THREE.Color();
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
      pulse.mesh.visible = visibleSegs.has(pulse.segId) && !dimmed;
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
      this.replayAnimItems = [];
      for (const child of [...this.replayGroup.children]) {
        this.replayGroup.remove(child);
      }

      const segById = new Map(this.data.derived.segments.map((s) => [s.id, s]));
      const h = Math.round(p.replayHour);
      const active = ts.events.filter((ev) => {
        if (ev.kind !== 'break' && ev.kind !== 'plant_out' && ev.kind !== 'pump_fail') return false;
        const startH = Math.floor(ev.t);
        const endH = Math.ceil(ev.t + Math.max(1, ev.duration_h));
        return h >= startH && h <= endH;
      });
      for (const ev of active) {
        const mappedSegId = this.resolveSimSegId(ev.asset);
        const seg = segById.get(mappedSegId);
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
        const grp = new THREE.Group();
        grp.position.set(x, 0, z);

        const beacon = new THREE.Mesh(
          this.replaySphereGeom,
          isShort ? this.replayShortMat : this.replayWarnMat,
        );
        beacon.position.y = 18;
        grp.add(beacon);

        const beam = new THREE.Mesh(
          this.replayBeamGeom,
          isShort ? this.replayBeamMat : this.replayWarnMat,
        );
        beam.position.y = 52;
        grp.add(beam);

        const ring = new THREE.Mesh(this.replayRingGeom, isShort ? this.replayShortMat : this.replayWarnMat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 2.0;
        grp.add(ring);

        const drops: { mesh: THREE.Mesh; phase: number; angle: number; radius: number }[] = [];
        if (ev.kind === 'break') {
          for (let i = 0; i < 16; i++) {
            const drop = new THREE.Mesh(this.replayDropGeom, this.replayDropMat);
            grp.add(drop);
            drops.push({
              mesh: drop,
              phase: (i / 16) * Math.PI * 2,
              angle: (i / 16) * Math.PI * 2,
              radius: 22 + (i % 4) * 12,
            });
          }
        }
        this.replayGroup.add(grp);
        this.replayAnimItems.push({ ring, drops });
      }
    }

    for (const child of this.replayGroup.children) {
      child.scale.y = Math.max(0.05, p.structureScale);
    }
  }

  /** Advance continuous animations (clarifier bridges, intake ripple, pipe pulses, break spray). */
  animate(dt: number, elapsed: number): void {
    for (let i = 0; i < this.skimmerBridges.length; i++) {
      this.skimmerBridges[i].rotation.y += dt * (i % 2 === 0 ? 0.55 : -0.55);
    }
    if (this.intakeRipple) {
      const ir = 1 + ((elapsed * 0.85) % 1.35);
      this.intakeRipple.scale.set(ir, ir, 1);
      (this.intakeRipple.material as THREE.MeshBasicMaterial).opacity = Math.max(
        0,
        0.78 - ((elapsed * 0.85) % 1.35) * 0.55,
      );
    }
    for (const fp of this.flowPulses) {
      if (!fp.mesh.visible) continue;
      fp.t = (fp.t + dt * fp.speed) % 1.0;
      let targetDist = fp.t * fp.totalLen;
      for (let i = 0; i < fp.segLens.length; i++) {
        const sLen = fp.segLens[i];
        if (targetDist <= sLen || i === fp.segLens.length - 1) {
          const f = sLen > 1e-6 ? targetDist / sLen : 0;
          const a = fp.waypoints[i];
          const b = fp.waypoints[i + 1] ?? a;
          fp.mesh.position.set(a[0] + (b[0] - a[0]) * f, fp.y, a[1] + (b[1] - a[1]) * f);
          break;
        }
        targetDist -= sLen;
      }
    }
    for (const anim of this.replayAnimItems) {
      const s = 1 + ((elapsed * 1.5) % 2.1);
      anim.ring.scale.set(s, s, 1);
      for (const d of anim.drops) {
        const cycle = (elapsed * 1.7 + d.phase) % 1.0;
        d.mesh.position.set(
          Math.cos(d.angle) * d.radius * cycle,
          4 + Math.sin(cycle * Math.PI) * 38,
          Math.sin(d.angle) * d.radius * cycle,
        );
      }
    }
  }

  private syncXrayMaterials(isXray: boolean, xrayGlow: boolean): void {
    const stateKey = isXray && xrayGlow;
    if (this.lastXrayActive === stateKey && isXray === (this.lastXrayActive !== null ? this.lastXrayActive : false)) {
      // Check both mode and glow cleanly
    }
    const combo = (isXray ? 2 : 0) + (xrayGlow ? 1 : 0);
    if (this.lastXrayActive === Boolean(combo === 3 || combo === 2) && this.lastXrayCombo === combo) return;
    this.lastXrayActive = isXray;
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

    const pulseScale = isXray && xrayGlow ? 1.65 : 1.0;
    for (const fp of this.flowPulses) {
      fp.mesh.scale.setScalar(pulseScale);
    }
  }

  private lastXrayCombo = -1;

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

    // Update live tank fill height from timeseries (or min_mean from Monte Carlo)
    const ts = p.timeseries;
    for (const tv of this.tankVisuals) {
      tv.group.visible = this.zoneVisible(this.tankZone(tv.id), p);
      const mcTank = p.monteCarlo.tanks[tankSimKey(tv.id)];
      let frac =
        mcTank && mcTank.cap > 0 ? Math.max(0.05, Math.min(1, mcTank.min_mean / mcTank.cap)) : tv.baseFillFrac;
      if (ts && ts.hourly.t.length > 0) {
        const hIdx = Math.max(0, Math.min(ts.hourly.t.length - 1, Math.round(p.replayHour)));
        const key = tankSimKey(tv.id) as keyof typeof ts.hourly.tanks;
        const lvl = ts.hourly.tanks[key]?.[hIdx];
        if (typeof lvl === 'number' && tv.capM3 > 0) {
          frac = Math.max(0.05, Math.min(1, lvl / tv.capM3));
        }
      }
      tv.waterMesh.scale.y = frac;
    }

    // Update DMA vault telemetry rings when Shortage Heat is toggled
    const maxShort = Math.max(
      1e-6,
      ...Object.values(p.monteCarlo.dma).map((d) => d.short_hours_mean),
    );
    const hIdx = ts && ts.hourly.t.length > 0 ? Math.max(0, Math.min(ts.hourly.t.length - 1, Math.round(p.replayHour))) : -1;
    const liveShortSet = new Set(hIdx >= 0 ? (ts?.hourly.short_dmas[hIdx] ?? []) : []);
    const lowCol = new THREE.Color('#0E9BB5');
    const redCol = new THREE.Color('#EF4444');
    for (const v of this.vaultItems) {
      const nZone =
        v.node.kind === 'district'
          ? this.districtZoneMap.get(v.node.id) ?? 1
          : v.node.kind === 'dma'
            ? this.dmaZoneMap.get(v.node.id) ?? 1
            : 1;
      v.pad.visible =
        v.node.kind === 'district'
          ? p.layers.districts && this.zoneVisible(nZone, p)
          : this.zoneVisible(nZone, p);
      if (v.ringMat) {
        const dmaKey =
          v.node.kind === 'district' ? (this.districtDmaMap.get(v.node.id) ?? '') : v.node.id;
        const trunk =
          v.node.kind === 'district' ? (this.districtTrunkMap.get(v.node.id) ?? 'T1') : 'T1';
        const trunkBaseHex =
          trunk === 'M500' ? '#FF4500' : trunk === 'H900' ? '#FFE600' : '#0095FF';
        if (liveShortSet.has(dmaKey)) {
          v.ringMat.color.copy(redCol);
        } else if (p.layers.shortageOverlay && dmaKey) {
          const sh = p.monteCarlo.dma[dmaKey]?.short_hours_mean ?? 0;
          v.ringMat.color.copy(lowCol).lerp(redCol, Math.max(0, Math.min(1, sh / maxShort)));
        } else {
          v.ringMat.color.set(trunkBaseHex);
        }
      }
    }

    const transformKey = `${p.structureScale.toFixed(4)}|${p.mode}|${pipeVisChanged}`;
    if (transformKey === this.lastTransformKey && !pipeVisChanged) return;
    this.lastTransformKey = transformKey;

    const sScale = Math.max(0.03, p.structureScale);
    this.plantGroup.scale.y = sScale;
    this.intakeGroup.scale.y = sScale;
    this.vaultGroup.scale.y = sScale;

    for (const tv of this.tankVisuals) {
      if (tv.towerGroup) {
        const towerActualH = tv.towerH * sScale;
        tv.towerGroup.position.y = 2.2 * sScale;
        tv.towerGroup.scale.y = Math.max(0.02, towerActualH);
        tv.tankBowlGroup.position.y = 2.2 * sScale + towerActualH;
      } else {
        tv.tankBowlGroup.position.y = 2.2 * sScale;
      }
      tv.tankBowlGroup.scale.y = sScale;
    }

    for (const pa of this.pumpAssemblies) pa.scale.y = sScale;
    for (const prv of this.prvAssemblies) prv.scale.y = sScale;

    // Ground-locked street-routed 3D cylindrical pipelines batched into GPU InstancedMeshes
    const pulseYBySeg = new Map<string, number>();
    const m4 = new THREE.Matrix4();
    const zeroScale = new THREE.Vector3(0, 0, 0);
    const idQuat = new THREE.Quaternion();
    const tmpPos = new THREE.Vector3();
    const tmpScale = new THREE.Vector3();
    const tmpQuat = new THREE.Quaternion();

    for (const item of this.pipeMeshes) {
      const { seg, pieceStart, pieces, jointStart, jointCoords, flangeStart, flanges, saddleStart, saddles, visible, dimmed } =
        item;

      if (!visible || pieces.length === 0) {
        for (let i = 0; i < pieces.length; i++) {
          m4.compose(tmpPos.set(0, 0, 0), idQuat, zeroScale);
          this.pipeCoreInst?.setMatrixAt(pieceStart + i, m4);
          this.pipeCasingInst?.setMatrixAt(pieceStart + i, m4);
        }
        for (let i = 0; i < jointCoords.length; i++) {
          m4.compose(tmpPos.set(0, 0, 0), idQuat, zeroScale);
          this.jointCoreInst?.setMatrixAt(jointStart + i, m4);
          this.jointCasingInst?.setMatrixAt(jointStart + i, m4);
        }
        for (let i = 0; i < flanges.length; i++) {
          m4.compose(tmpPos.set(0, 0, 0), idQuat, zeroScale);
          this.flangeInst?.setMatrixAt(flangeStart + i, m4);
        }
        for (let i = 0; i < saddles.length; i++) {
          m4.compose(tmpPos.set(0, 0, 0), idQuat, zeroScale);
          this.saddleInst?.setMatrixAt(saddleStart + i, m4);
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
        tmpPos.set(pc.mid[0], pipeCenterY, pc.mid[1]);
        m4.compose(tmpPos, pc.quat, tmpScale.set(visualRadius, pc.horizLen, visualRadius));
        this.pipeCoreInst?.setMatrixAt(pieceStart + i, m4);
        if (casingRadius > 0) {
          m4.compose(tmpPos, pc.quat, tmpScale.set(casingRadius, pc.horizLen, casingRadius));
        } else {
          m4.compose(tmpPos, pc.quat, zeroScale);
        }
        this.pipeCasingInst?.setMatrixAt(pieceStart + i, m4);
      }

      for (let i = 0; i < jointCoords.length; i++) {
        const xy = jointCoords[i];
        tmpPos.set(xy[0], pipeCenterY, xy[1]);
        m4.compose(tmpPos, idQuat, tmpScale.setScalar(visualRadius * 1.08));
        this.jointCoreInst?.setMatrixAt(jointStart + i, m4);
        if (casingRadius > 0) {
          m4.compose(tmpPos, idQuat, tmpScale.setScalar(casingRadius * 1.12));
        } else {
          m4.compose(tmpPos, idQuat, zeroScale);
        }
        this.jointCasingInst?.setMatrixAt(jointStart + i, m4);
      }

      for (let i = 0; i < flanges.length; i++) {
        const fl = flanges[i];
        tmpPos.set(fl.pos[0], pipeCenterY, fl.pos[1]);
        m4.compose(tmpPos, fl.quat, tmpScale.set(visualRadius, 1, visualRadius));
        this.flangeInst?.setMatrixAt(flangeStart + i, m4);
      }

      for (let i = 0; i < saddles.length; i++) {
        const sd = saddles[i];
        tmpPos.set(sd.pos[0], Math.max(0.5, pipeCenterY * 0.45), sd.pos[1]);
        tmpQuat.setFromAxisAngle(this.scratch.up, sd.rotY);
        m4.compose(tmpPos, tmpQuat, tmpScale.set(visualRadius, Math.max(0.5, pipeCenterY * 0.8), visualRadius * 0.75));
        this.saddleInst?.setMatrixAt(saddleStart + i, m4);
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
      if (hit.object === this.pipeCoreInst && hit.instanceId !== undefined) {
        return this.piecePickHits[hit.instanceId] ?? null;
      }
      if (hit.object === this.jointCoreInst && hit.instanceId !== undefined) {
        return this.jointPickHits[hit.instanceId] ?? null;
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
  }
}
