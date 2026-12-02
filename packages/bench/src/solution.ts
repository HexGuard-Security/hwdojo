import type { BenchCore } from './core.ts';
import type { BenchCommand } from './protocol.ts';
import { BenchState, type Checks, newlyMet } from './view.ts';

/** What a Lab's scripted solution can do: the same commands a Learner's panels send, and what they would see. */
export interface SolutionDriver {
  /** Let the Board run for `ms` of emulated time. */
  run(ms: number): void;
  /** Everything a serial port has printed so far. */
  serial(port: string): string;
  command(command: BenchCommand): void;
  /** The bytes of a file a Tool produced (a memory dump), as the Learner could download it. */
  artifact(name: string): Uint8Array | null;
}

/** A Lab's solution.ts default export: drives the Bench and returns the Flag it recovered. */
export type Solution = (bench: SolutionDriver) => Promise<string> | string;

/**
 * Runs a solution headless against a booted BenchCore, evaluating the Lab's
 * Checks after every step of emulated time, and reports the Steps in the order
 * they were met plus the Flag the solution recovered.
 */
export async function runSolution(core: BenchCore, checks: Checks, solution: Solution) {
  const state = new BenchState();
  const met: string[] = [];
  const evaluate = () => {
    state.apply(core.drain());
    met.push(...newlyMet(checks, state.view(), new Set(met)));
  };
  const driver: SolutionDriver = {
    run(ms) {
      for (let t = 0; t < ms; t += 16) {
        core.advance(16);
        evaluate();
      }
    },
    serial: (port) => state.view().serial(port).text,
    command(command) {
      core.handle(command);
      evaluate();
    },
    artifact: (name) => state.artifactData(name),
  };
  evaluate();
  const flag = await solution(driver);
  return {
    flag,
    met,
    /** After the server accepts the Flag: the Steps that need it. */
    acceptFlag() {
      state.flagWasAccepted();
      met.push(...newlyMet(checks, state.view(), new Set(met)));
      return met;
    },
  };
}
