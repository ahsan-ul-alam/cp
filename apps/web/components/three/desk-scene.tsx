"use client";

import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { PerformanceMonitor, useCursor } from "@react-three/drei";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { MatchPhase, RoleId, ScoringRules } from "@chor-police/game-engine";
import { roleName } from "@chor-police/game-engine";
import { roleStyle } from "@/components/common";
import type { StageProps, StageSlip } from "@/components/game/stage-types";
import {
  blankPaperTexture,
  coverTexture,
  notebookTexture,
  slipTexture,
  woodTexture,
} from "./textures";

const SLIP_W = 0.95;
const HALF_D = 0.34;
const DESK_Y = 0;
const { damp } = THREE.MathUtils;

/**
 * "Lite" rendering for low-end phones: Lambert (per-vertex-cheap, no PBR) materials, no idle
 * animation loops and one light fewer. Constant for the scene's lifetime (no shader recompiles).
 */
const LiteContext = createContext(false);

function Mat({
  map,
  color,
  emissive,
  roughness = 0.9,
  metalness = 0,
  side,
}: {
  map?: THREE.Texture;
  color?: string;
  emissive?: string;
  roughness?: number;
  metalness?: number;
  side?: THREE.Side;
}) {
  const lite = useContext(LiteContext);
  return lite ? (
    <meshLambertMaterial map={map} color={color} emissive={emissive} side={side} />
  ) : (
    <meshStandardMaterial
      map={map}
      color={color}
      emissive={emissive}
      roughness={roughness}
      metalness={metalness}
      side={side}
    />
  );
}

interface Layout {
  seats: THREE.Vector3[];
  notebook: THREE.Vector3;
  slipScale: number;
  portrait: boolean;
}

function computeLayout(aspect: number): Layout {
  const portrait = aspect < 0.85;
  const sx = portrait ? 1.25 : 2.55;
  return {
    portrait,
    slipScale: portrait ? 1.15 : 1,
    seats: [
      new THREE.Vector3(0, 0, portrait ? 2.05 : 1.75),
      new THREE.Vector3(-sx, 0, 0.15),
      new THREE.Vector3(0, 0, portrait ? -1.75 : -1.45),
      new THREE.Vector3(sx, 0, 0.15),
    ],
    notebook: new THREE.Vector3(portrait ? -0.1 : -2.15, 0, portrait ? -0.25 : -1.2),
  };
}

function useHandFonts(): { bn: string; en: string } | null {
  const [fonts, setFonts] = useState<{ bn: string; en: string } | null>(null);
  useEffect(() => {
    const cs = getComputedStyle(document.documentElement);
    const bn = cs.getPropertyValue("--font-hand-bn").trim() || "cursive";
    const en = cs.getPropertyValue("--font-hand-en").trim() || "cursive";
    let alive = true;
    Promise.allSettled([
      document.fonts.load(`48px ${bn}`, "চোর"),
      document.fonts.load(`48px ${en}`, "Chor"),
    ]).then(() => {
      if (alive) setFonts({ bn, en });
    });
    return () => {
      alive = false;
    };
  }, []);
  return fonts;
}

// ---------------------------------------------------------------------------------------------

function CameraRig({ layout }: { layout: Layout }) {
  const { camera, invalidate } = useThree();
  useEffect(() => {
    const cam = camera as THREE.PerspectiveCamera;
    if (layout.portrait) {
      cam.position.set(0, 9.6, 3.6);
      cam.fov = 48;
    } else {
      cam.position.set(0, 6.6, 5.0);
      cam.fov = 40;
    }
    cam.lookAt(0, 0, 0.2);
    cam.updateProjectionMatrix();
    invalidate();
  }, [camera, layout.portrait, invalidate]);
  return null;
}

function Lights({
  suspense,
  spotTarget,
  shadows,
  shadowSize,
}: {
  suspense: boolean;
  spotTarget: THREE.Vector3 | null;
  shadows: boolean;
  shadowSize: number;
}) {
  const ambient = useRef<THREE.AmbientLight>(null);
  const sun = useRef<THREE.DirectionalLight>(null);
  const spot = useRef<THREE.SpotLight>(null);
  const target = useMemo(() => new THREE.Object3D(), []);
  const { invalidate } = useThree();
  const lite = useContext(LiteContext);

  useFrame((_, rawDelta) => {
    const d = Math.min(rawDelta, 1 / 30);
    let moving = false;
    const set = (cur: number, to: number, l = 4) => {
      const v = damp(cur, to, l, d);
      if (Math.abs(v - to) > 0.002) moving = true;
      return v;
    };
    if (ambient.current)
      ambient.current.intensity = set(
        ambient.current.intensity,
        suspense ? 0.18 : lite ? 1.1 : 0.75,
      );
    if (sun.current) sun.current.intensity = set(sun.current.intensity, suspense ? 0.35 : 1.9);
    if (spot.current) {
      spot.current.intensity = set(spot.current.intensity, suspense ? (spotTarget ? 70 : 28) : 0);
      const tx = spotTarget?.x ?? 0;
      const tz = spotTarget?.z ?? 0.2;
      target.position.x = set(target.position.x, tx, 6);
      target.position.z = set(target.position.z, tz, 6);
      spot.current.target = target;
    }
    if (moving) invalidate();
  });

  return (
    <>
      <ambientLight ref={ambient} intensity={lite ? 1.1 : 0.75} color="#ffe6c4" />
      {!lite && <hemisphereLight args={["#fff1d6", "#3a2414", 0.45]} />}
      <directionalLight
        ref={sun}
        position={[-4, 7, 3]}
        intensity={1.9}
        color="#ffdcae"
        castShadow={shadows}
        shadow-mapSize-width={shadowSize}
        shadow-mapSize-height={shadowSize}
        shadow-camera-left={-5}
        shadow-camera-right={5}
        shadow-camera-top={4}
        shadow-camera-bottom={-4}
        shadow-bias={-0.0004}
      />
      <spotLight
        ref={spot}
        position={[0, 6, 1.5]}
        angle={0.32}
        penumbra={0.6}
        intensity={0}
        color="#fff3c8"
        decay={1.4}
        distance={14}
      />
      <primitive object={target} />
    </>
  );
}

function Desk({ size, shadows }: { size: number; shadows: boolean }) {
  const tex = useMemo(() => woodTexture(size), [size]);
  useEffect(() => () => tex.dispose(), [tex]);
  return (
    <group>
      <mesh position={[0, DESK_Y - 0.15, 0.2]} receiveShadow={shadows}>
        <boxGeometry args={[7.4, 0.3, 5.4]} />
        <Mat map={tex} roughness={0.75} metalness={0.02} />
      </mesh>
      {/* pencil groove along the back edge */}
      <mesh position={[0, DESK_Y + 0.001, -2.3]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[6.6, 0.16]} />
        <Mat color="#3c2412" roughness={0.9} />
      </mesh>
    </group>
  );
}

function Notebook({
  position,
  size,
  fontHand,
  shadows,
}: {
  position: THREE.Vector3;
  size: number;
  fontHand: string;
  shadows: boolean;
}) {
  const page = useMemo(() => notebookTexture(size, fontHand), [size, fontHand]);
  const cover = useMemo(() => coverTexture(size), [size]);
  useEffect(
    () => () => {
      page.dispose();
      cover.dispose();
    },
    [page, cover],
  );
  return (
    <group position={[position.x, DESK_Y, position.z]} rotation={[0, 0.14, 0]}>
      <mesh position={[0, 0.03, 0]} castShadow={shadows} receiveShadow={shadows}>
        <boxGeometry args={[2.3, 0.06, 1.6]} />
        <Mat map={cover} roughness={0.8} />
      </mesh>
      <mesh position={[0, 0.0625, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow={shadows}>
        <planeGeometry args={[2.2, 1.52]} />
        <Mat map={page} roughness={0.95} />
      </mesh>
    </group>
  );
}

function Pencil({ shadows, portrait }: { shadows: boolean; portrait: boolean }) {
  return (
    <group
      position={portrait ? [1.1, 0.06, -2.1] : [2.15, 0.06, -1.45]}
      rotation={[0, -0.5, Math.PI / 2]}
    >
      <mesh castShadow={shadows}>
        <cylinderGeometry args={[0.06, 0.06, 1.5, 6]} />
        <Mat color="#f0bd2c" roughness={0.6} />
      </mesh>
      <mesh position={[0, 0.84, 0]} castShadow={shadows}>
        <coneGeometry args={[0.06, 0.18, 6]} />
        <Mat color="#e3c49a" roughness={0.8} />
      </mesh>
      <mesh position={[0, 0.95, 0]}>
        <coneGeometry args={[0.02, 0.05, 6]} />
        <Mat color="#2b2b2b" />
      </mesh>
      <mesh position={[0, -0.8, 0]}>
        <cylinderGeometry args={[0.062, 0.062, 0.1, 12]} />
        <Mat color="#b9b9b9" metalness={0.7} roughness={0.3} />
      </mesh>
      <mesh position={[0, -0.9, 0]} castShadow={shadows}>
        <cylinderGeometry args={[0.058, 0.058, 0.12, 12]} />
        <Mat color="#e98f9a" roughness={0.9} />
      </mesh>
    </group>
  );
}

function Eraser({ shadows, portrait }: { shadows: boolean; portrait: boolean }) {
  return (
    <group position={portrait ? [-1.2, 0.07, 2.6] : [2.6, 0.07, 1.6]} rotation={[0, 0.5, 0]}>
      <mesh castShadow={shadows}>
        <boxGeometry args={[0.42, 0.14, 0.24]} />
        <Mat color="#f4eee6" roughness={0.95} />
      </mesh>
      <mesh position={[0.11, 0.001, 0]}>
        <boxGeometry args={[0.2, 0.142, 0.242]} />
        <Mat color="#4f88c6" roughness={0.9} />
      </mesh>
    </group>
  );
}

// ---------------------------------------------------------------------------------------------

interface SlipTextures {
  outer: THREE.Texture;
  inner: THREE.Texture;
  blank: THREE.Texture;
  forRole: (role: RoleId) => THREE.Texture;
}

function useSlipTextures(
  size: number,
  fonts: { bn: string; en: string },
  rules: ScoringRules,
  mode: "bn" | "en" | "both",
  uiLang: "bn" | "en",
): SlipTextures {
  const textures = useMemo(() => {
    const cache = new Map<RoleId, THREE.Texture>();
    const outer = blankPaperTexture(size, false);
    const inner = blankPaperTexture(size, true);
    const blank = blankPaperTexture(size, true);
    const forRole = (role: RoleId) => {
      let t = cache.get(role);
      if (!t) {
        const color = roleStyle(role).color;
        const bn = { text: roleName(rules, role, "bn"), font: fonts.bn, color };
        const en = { text: roleName(rules, role, "en"), font: fonts.en, color };
        const lines =
          mode === "bn" ? [bn] : mode === "en" ? [en] : uiLang === "bn" ? [bn, en] : [en, bn];
        t = slipTexture(size, lines);
        cache.set(role, t);
      }
      return t;
    };
    return { outer, inner, blank, forRole, cache };
  }, [size, fonts, rules, mode, uiLang]);
  useEffect(
    () => () => {
      textures.outer.dispose();
      textures.inner.dispose();
      textures.blank.dispose();
      for (const t of textures.cache.values()) t.dispose();
    },
    [textures],
  );
  return textures;
}

const GATHER_PHASES: readonly MatchPhase[] = ["SHUFFLING", "NEXT_ROUND"];

function Slip({
  index,
  slip,
  phase,
  phaseStart,
  layout,
  textures,
  clickable,
  lit,
  onTap,
  calm,
  timeScale,
  shadows,
}: {
  index: number;
  slip: StageSlip;
  phase: MatchPhase;
  phaseStart: React.RefObject<number>;
  layout: Layout;
  textures: SlipTextures;
  clickable: boolean;
  lit: boolean;
  onTap: () => void;
  calm: boolean;
  timeScale: number;
  shadows: boolean;
}) {
  const group = useRef<THREE.Group>(null);
  const flap = useRef<THREE.Group>(null);
  const [hovered, setHovered] = useState(false);
  useCursor(hovered && clickable);
  const { invalidate } = useThree();
  const lite = useContext(LiteContext);
  const seat = layout.seats[index]!;
  const jitter = useMemo(
    () => [((index * 0.37) % 0.2) - 0.1, ((index * 0.53) % 0.24) - 0.12],
    [index],
  );

  useFrame((state, rawDelta) => {
    const g = group.current;
    const f = flap.current;
    if (!g || !f) return;
    const d = Math.min(rawDelta, 1 / 30);
    const t = state.clock.elapsedTime - phaseStart.current;
    const speed = 7 / timeScale;
    let x = seat.x + jitter[0]!;
    let z = seat.z + jitter[1]!;
    let y = 0.012 + index * 0.002;
    let rotY = jitter[0]! * 1.5;
    let tiltX = 0;
    let fold = slip.open ? 0 : 1;
    let keepAnimating = false;

    if (phase === "STARTING") {
      // Torn from the notebook page, one after another.
      const nb = layout.notebook;
      const lifted = t > index * 0.18 * timeScale;
      x = nb.x + 0.4 + (index % 2) * 0.12;
      z = nb.z - 0.1 + index * 0.07;
      y = 0.08 + index * 0.004 + (lifted ? 0.25 : 0);
      rotY = 0.14 + index * 0.05;
      fold = lifted ? Math.min(1, (t - index * 0.18 * timeScale) / (0.5 * timeScale)) : 0;
      keepAnimating = t < 2.5 * timeScale;
    } else if (GATHER_PHASES.includes(phase)) {
      fold = 1;
      if (phase === "SHUFFLING" && !calm) {
        const w = 3.4 / timeScale;
        const a = t * w + (index * Math.PI) / 2;
        const r = 0.55 + 0.28 * Math.sin(t * 2.6 + index * 1.7);
        x = Math.cos(a) * r * (layout.portrait ? 0.8 : 1.15);
        z = 0.15 + Math.sin(a) * r * 0.75;
        y = 0.05 + 0.22 * Math.abs(Math.sin(t * 4.2 + index));
        rotY = a * 1.3;
        keepAnimating = true;
      } else {
        x = (index - 1.5) * 0.06;
        z = 0.15 + (index - 1.5) * 0.03;
        y = 0.02 + index * 0.012;
        rotY = (index - 1.5) * 0.25;
      }
    } else {
      // Dealt to the seat.
      if (slip.isOwn && clickable && !slip.open) {
        if (lite) {
          // Static "lifted" pose instead of an endless bob: the GPU can idle.
          y = 0.12 + (hovered ? 0.08 : 0);
        } else {
          y = 0.08 + Math.sin(state.clock.elapsedTime * 3) * 0.04 + (hovered ? 0.08 : 0);
          keepAnimating = true;
        }
      }
      if (slip.open) {
        rotY = 0;
        if (slip.isOwn && phase === "SECRET_ROLE_REVEAL") {
          // Pick it up and peek, tilted toward your face.
          y = 0.9;
          z = seat.z - 0.35;
          tiltX = 0.75;
        } else {
          y = 0.03;
        }
      } else if (slip.peeked && phase === "SECRET_ROLE_REVEAL" && !lite) {
        rotY += Math.sin(state.clock.elapsedTime * 2 + index) * 0.05;
        keepAnimating = true;
      }
      if (lit) y += 0.15;
    }

    let moving = keepAnimating;
    const s = (cur: number, to: number, l = speed) => {
      const v = damp(cur, to, l, d);
      if (Math.abs(v - to) > 0.0015) moving = true;
      return v;
    };
    g.position.x = s(g.position.x, x);
    g.position.y = s(g.position.y, y);
    g.position.z = s(g.position.z, z);
    g.rotation.y = s(g.rotation.y, rotY);
    g.rotation.x = s(g.rotation.x, -tiltX);
    // Folding/unfolding: the flap swings ~180° about the hinge.
    f.rotation.x = s(f.rotation.x, fold * (Math.PI - 0.05), speed * 0.9);
    f.position.y = 0.004 * fold;
    if (moving) invalidate();
  });

  const roleTex = slip.role ? textures.forRole(slip.role) : textures.blank;
  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (!clickable) return;
    e.stopPropagation();
    onTap();
  };

  return (
    <group
      ref={group}
      scale={layout.slipScale}
      position={[layout.notebook.x, 0.1, layout.notebook.z]}
      onClick={onClick}
      onPointerOver={() => setHovered(true)}
      onPointerOut={() => setHovered(false)}
    >
      {/* lower half — the role is written here */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0, HALF_D / 2]}
        castShadow={shadows}
        receiveShadow={shadows}
      >
        <planeGeometry args={[SLIP_W, HALF_D]} />
        <Mat
          map={roleTex}
          roughness={0.92}
          side={THREE.DoubleSide}
          emissive={lit ? "#5a4000" : "#000000"}
        />
      </mesh>
      {/* upper half — hinged flap */}
      <group ref={flap}>
        <mesh
          rotation={[-Math.PI / 2, 0, 0]}
          position={[0, 0.0005, -HALF_D / 2]}
          castShadow={shadows}
        >
          <planeGeometry args={[SLIP_W, HALF_D]} />
          <Mat map={textures.inner} roughness={0.92} />
        </mesh>
        <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, -0.0005, -HALF_D / 2]}>
          <planeGeometry args={[SLIP_W, HALF_D]} />
          <Mat map={textures.outer} roughness={0.92} emissive={lit ? "#5a4000" : "#000000"} />
        </mesh>
      </group>
      {/* generous invisible hit area for fingers */}
      {clickable && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]} visible={false}>
          <planeGeometry args={[SLIP_W * 1.6, HALF_D * 3]} />
          <meshBasicMaterial />
        </mesh>
      )}
    </group>
  );
}

function SceneContent(props: StageProps & { fonts: { bn: string; en: string } }) {
  const { size, clock, invalidate } = useThree();
  const layout = useMemo(
    () => computeLayout(size.width / Math.max(1, size.height)),
    [size.width, size.height],
  );
  const texSize = props.profile.textureSize;
  const textures = useSlipTextures(
    texSize,
    props.fonts,
    props.rules,
    props.roleLanguage,
    props.uiLang,
  );
  const phaseStart = useRef(0);

  useEffect(() => {
    phaseStart.current = clock.elapsedTime;
    invalidate();
  }, [props.phaseSeq, props.phase, clock, invalidate]);

  // Pause rendering work entirely while the tab is hidden.
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "visible") invalidate();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [invalidate]);

  useEffect(() => {
    invalidate();
  }, [props.slips, props.suspense, props.spotlightIndex, invalidate]);

  const spotTarget =
    props.spotlightIndex !== null ? (layout.seats[props.spotlightIndex] ?? null) : null;
  const calm = props.reducedMotion || props.skipCinematics;

  return (
    <>
      <color attach="background" args={["#24160c"]} />
      <fog attach="fog" args={["#24160c", 9, 18]} />
      <CameraRig layout={layout} />
      <Lights
        suspense={props.suspense}
        spotTarget={spotTarget}
        shadows={props.profile.shadows}
        shadowSize={props.profile.tier === "high" ? 1024 : 512}
      />
      <Desk size={texSize} shadows={props.profile.shadows} />
      <Notebook
        position={layout.notebook}
        size={texSize}
        fontHand={props.fonts.bn}
        shadows={props.profile.shadows}
      />
      <Pencil shadows={props.profile.shadows} portrait={layout.portrait} />
      <Eraser shadows={props.profile.shadows} portrait={layout.portrait} />
      {props.slips.map((slip, i) => (
        <Slip
          key={slip.seatId}
          index={i}
          slip={slip}
          phase={props.phase}
          phaseStart={phaseStart}
          layout={layout}
          textures={textures}
          clickable={slip.isOwn && props.canTapOwn}
          lit={props.spotlightIndex === i}
          onTap={props.onTapOwn}
          calm={calm}
          timeScale={props.timeScale}
          shadows={props.profile.shadows}
        />
      ))}
    </>
  );
}

export default function DeskScene(props: StageProps) {
  const fonts = useHandFonts();
  const { profile, onFallback } = props;
  // Adaptive quality: on a falling frame rate first render at the tier's minimum DPR; if the
  // device keeps struggling, switch to the lite (low-tier) materials and idle behaviour.
  const [dpr, setDpr] = useState<number | [number, number]>(profile.dpr);
  const [degraded, setDegraded] = useState(false);
  const lite = profile.tier === "low" || degraded;
  return (
    <div
      className="absolute inset-0"
      data-testid="table-3d"
      data-tier={profile.tier}
      data-lite={lite ? "true" : "false"}
    >
      <Canvas
        frameloop="demand"
        dpr={dpr}
        // PCSS ("soft") shadows are costly: only on the high tier.
        shadows={profile.shadows ? (profile.tier === "high" ? "soft" : true) : false}
        gl={{
          antialias: profile.antialias,
          powerPreference: profile.tier === "high" ? "high-performance" : "low-power",
          alpha: false,
        }}
        camera={{ fov: 40, position: [0, 6.6, 5], near: 0.1, far: 40 }}
        onCreated={({ gl }) => {
          gl.domElement.addEventListener("webglcontextlost", (e) => {
            e.preventDefault();
            onFallback();
          });
        }}
        aria-label="desk"
      >
        <PerformanceMonitor
          onDecline={() => setDpr(profile.dpr[0])}
          flipflops={3}
          onFallback={() => setDegraded(true)}
        />
        <LiteContext.Provider value={lite}>
          {fonts && <SceneContent {...props} fonts={fonts} />}
        </LiteContext.Provider>
      </Canvas>
    </div>
  );
}
