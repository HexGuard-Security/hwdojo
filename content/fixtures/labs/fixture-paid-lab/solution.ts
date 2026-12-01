import type { Solution } from '@hwdojo/bench/solution';

/** Fixture walkthrough: the uart-console route, straight to the console. */
const solve: Solution = (bench) => {
  for (const [lead, pad] of [['GND', 'P3'], ['RX', 'P2'], ['TX', 'P1']] as const) {
    bench.command({ type: 'attach', tool: 'uart-adapter', lead, pad });
  }
  bench.command({ type: 'set', tool: 'uart-adapter', key: 'baud', value: 115_200 });
  bench.run(300);
  for (const line of ['root\r', 'root\r', 'sys_unlock\r']) {
    bench.command({ type: 'tool-input', tool: 'uart-adapter', text: line });
    bench.run(100);
  }
  const flag = /maintenance unlock: (hwdojo\{[a-z0-9]+_[0-9a-f]{16}\})/.exec(bench.serial('uart-adapter'))?.[1];
  if (!flag) throw new Error('no Flag');
  return flag;
};

export default solve;
