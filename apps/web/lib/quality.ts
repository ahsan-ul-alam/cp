"use client";

import type { GraphicsSetting } from "./stores/settings";

export type QualityTier = "high" | "medium" | "low";

export interface RenderProfile {
  mode: "3d" | "2d";
  tier: QualityTier;
  dpr: [number, number];
  shadows: boolean;
  antialias: boolean;
  textureSize: number;
}

let webglCache: boolean | null = null;

export function hasWebGL(): boolean {
  if (webglCache !== null) return webglCache;
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    webglCache = !!gl;
    (gl as WebGLRenderingContext | null)?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    webglCache = false;
  }
  return webglCache;
}

/** Heuristic tier for affordable Android phones vs desktops. */
export function detectTier(): QualityTier {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = nav.hardwareConcurrency ?? 4;
  const mem = nav.deviceMemory ?? 4;
  const mobile = /Android|iPhone|iPad|Mobile/i.test(nav.userAgent);
  if (cores <= 4 || mem <= 2) return "low";
  if (mobile || mem <= 4) return "medium";
  return "high";
}

export function resolveRenderProfile(setting: GraphicsSetting): RenderProfile {
  if (setting === "2d" || !hasWebGL()) {
    return {
      mode: "2d",
      tier: "low",
      dpr: [1, 1],
      shadows: false,
      antialias: false,
      textureSize: 256,
    };
  }
  const tier: QualityTier = setting === "auto" ? detectTier() : setting;
  switch (tier) {
    case "high":
      return { mode: "3d", tier, dpr: [1, 2], shadows: true, antialias: true, textureSize: 1024 };
    case "medium":
      return { mode: "3d", tier, dpr: [1, 1.5], shadows: true, antialias: true, textureSize: 512 };
    case "low":
      return {
        mode: "3d",
        tier,
        dpr: [0.75, 1],
        shadows: false,
        antialias: false,
        textureSize: 256,
      };
  }
}
