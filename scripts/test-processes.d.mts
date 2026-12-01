export const LEFTOVER_AGE_SECONDS: number;
export type TestProcess = { pid: number; ageSeconds: number; dataDirectory?: string; testRun?: string };
export function leftoverTestProcesses(processes: readonly TestProcess[], options: { temporaryRoots: readonly string[]; exists(path: string): boolean; maximumAgeSeconds: number; finishedRun?: string }): number[];
export function parseProcessLine(line: string): TestProcess | undefined;
export const TEST_RUN_VARIABLE: string;
export function newTestRun(): string;
export function stopLeftoverTestProcesses(finishedRun?: string): number;
