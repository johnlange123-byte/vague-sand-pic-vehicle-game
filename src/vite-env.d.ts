/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_FEEDBACK_WEBHOOK_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface SandTestHook {
  getStageInfo: () => {
    lotIntroTimer: number;
    clearedPercent: number;
    roadVehicleCount: number;
    firstUnblockedBusPos: { x: number; y: number } | null;
  };
}

interface Window {
  __sandTest?: SandTestHook;
}
