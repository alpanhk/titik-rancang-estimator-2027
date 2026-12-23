import type { Project } from "@/domain/types";
export const bidAnalysisReady = (p: Project) => p.analysis?.bids?.filter((b) => Object.keys(b.prices).length > 300).length ?? 0;
