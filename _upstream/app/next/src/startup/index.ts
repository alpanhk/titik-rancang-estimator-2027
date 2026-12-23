// Titik masuk modul startup bersama untuk kedua entry (desktop split & browser/Next).
export { StartupGate } from "./StartupGate";
export { createStartupRunner, describeStartupError, startupPercent } from "./units";
export type { StartupSnapshot, StartupUnit } from "./units";
