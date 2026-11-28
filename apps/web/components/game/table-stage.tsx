"use client";

import dynamic from "next/dynamic";
import { Component, useEffect, useMemo, useState, type ReactNode } from "react";
import { resolveRenderProfile, type RenderProfile } from "@/lib/quality";
import { useMounted } from "@/lib/use-mounted";
import { useSettings } from "@/lib/stores/settings";
import { StageLoading } from "@/components/loading-screen";
import { Table2D } from "./table-2d";
import type { StageProps } from "./stage-types";

const DeskScene = dynamic(() => import("@/components/three/desk-scene"), {
  ssr: false,
  loading: () => <StageLoading />,
});

class StageBoundary extends Component<
  { fallback: ReactNode; onError: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** Chooses the 3D desk or the 2D table; any WebGL failure drops to 2D without losing the game. */
export function TableStage(
  props: Omit<StageProps, "profile" | "onFallback"> & { onModeChange?: (m: "3d" | "2d") => void },
) {
  const graphics = useSettings((s) => s.graphics);
  const mounted = useMounted();
  const profile = useMemo(
    () => (mounted ? resolveRenderProfile(graphics) : null),
    [mounted, graphics],
  );
  const [failed, setFailed] = useState(false);
  const { onModeChange, ...stage } = props;

  const mode = !profile || failed ? "2d" : profile.mode;
  useEffect(() => {
    if (profile) onModeChange?.(mode);
  }, [mode, profile, onModeChange]);

  const fallbackProfile: RenderProfile = {
    mode: "2d",
    tier: "low",
    dpr: [1, 1],
    shadows: false,
    antialias: false,
    textureSize: 256,
  };
  const two = <Table2D {...stage} profile={fallbackProfile} onFallback={() => {}} />;
  if (!profile) return null;
  if (mode === "2d") return two;
  return (
    <StageBoundary fallback={two} onError={() => setFailed(true)}>
      <DeskScene {...stage} profile={profile} onFallback={() => setFailed(true)} />
    </StageBoundary>
  );
}
