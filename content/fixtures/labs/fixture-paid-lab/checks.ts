import type { Checks } from '@hwdojo/bench/view';

const checks: Checks = {
  unlock: (bench) => bench.flagAccepted,
};

export default checks;
