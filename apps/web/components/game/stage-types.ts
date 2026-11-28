import type { MatchPhase, RoleId, ScoringRules } from "@chor-police/game-engine";
import type { RenderProfile } from "@/lib/quality";

export interface StageSlip {
  seatId: string;
  /** Text visible when the slip is open (null = unknown to this viewer). */
  role: RoleId | null;
  open: boolean;
  /** Owner has peeked this round. */
  peeked: boolean;
  isOwn: boolean;
}

/** Shared contract of the 3D desk scene and the 2D CSS table. */
export interface StageProps {
  phase: MatchPhase;
  phaseSeq: number;
  /** Ordered [bottom (viewer), left, top, right]. */
  slips: StageSlip[];
  canTapOwn: boolean;
  onTapOwn: () => void;
  spotlightIndex: number | null;
  suspense: boolean;
  rules: ScoringRules;
  roleLanguage: "bn" | "en" | "both";
  uiLang: "bn" | "en";
  reducedMotion: boolean;
  /** Visual pacing multiplier (slow 1.4 … fast 0.6). */
  timeScale: number;
  skipCinematics: boolean;
  profile: RenderProfile;
  onFallback: () => void;
}
