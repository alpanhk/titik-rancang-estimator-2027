import { DOK_A } from "./dokA";
import { DOK_B } from "./dokB";
import type { DokDef } from "./dokInti";
export const DOKUMEN: readonly DokDef[] = [...DOK_A, ...DOK_B];
export const DOK = new Map(DOKUMEN.map((d) => [d.id, d]));
