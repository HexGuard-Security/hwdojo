import { fill } from './session.ts';

/** Standalone ideal DC simulation. The prediction and meter do not write to a lesson or checkpoint. */
function activate(meter: HTMLElement) {
  const controls = meter.querySelector<HTMLElement>('[data-meter-controls]')!;
  const reset = meter.querySelector<HTMLButtonElement>('[data-meter-reset]')!;
  const challenge = meter.querySelector<HTMLElement>('[data-meter-predict]')!;
  const feedback = challenge.querySelector<HTMLElement>('[data-meter-feedback]')!;
  const options = Array.from(challenge.querySelectorAll<HTMLButtonElement>('[data-meter-guess]'));
  const selected = (name: string) => controls.querySelector<HTMLInputElement>(`[name="meter-${name}"]:checked`)!.value;
  const positions = new Map([['IN', 57], ['OUT', 144], ['GND', 232]]);

  function update() {
    const volts = selected('supply');
    const r2 = Number(selected('r2'));
    const point = selected('probe');
    // R1 is fixed at 1 kΩ. Round only the final reading, in hundredths of a volt.
    const supply = Math.round(Number(volts) * 100);
    const divider = (r: number) => Math.round(supply * r / (1 + r));
    const format = (value: number) => (value / 100).toFixed(2) + ' V';
    const reading = format(point === 'OUT' ? divider(r2) : point === 'IN' ? supply : 0);
    const y = positions.get(point)!;
    meter.querySelector('#lesson-red')!.setAttribute('d', `M493 265C493 351 329 337 329 263V${y + 24}Q329 ${y} 308 ${y}`);
    meter.querySelector('[data-red-tip]')!.setAttribute('transform', `translate(251 ${y})`);
    meter.querySelector('[data-supply-label]')!.textContent = `${volts} V`;
    meter.querySelector('[data-r2-label]')!.textContent = `${r2} kΩ`;
    meter.querySelector('[data-r2-code]')!.textContent = `${r2}02`;
    meter.querySelector('[data-desk-meter]')!.textContent = reading;
    meter.querySelector<HTMLOutputElement>('[data-meter-reading]')!.value = reading;

    const target = r2 % options.length + 1;
    const values = { volts, ohms: String(target), total: String(target + 1) };
    challenge.querySelector('[data-meter-question]')!.textContent = fill(challenge.dataset.questionText!, values);
    feedback.textContent = '';
    delete feedback.dataset.correct;
    for (const button of options) {
      const guess = Number(button.dataset.meterGuess);
      button.textContent = format(divider(guess));
      button.onclick = () => {
        const correct = guess === target;
        feedback.dataset.correct = String(correct);
        feedback.textContent = fill(correct ? challenge.dataset.rightText! : challenge.dataset.retryText!, values);
      };
    }
  }

  controls.addEventListener('change', update);
  reset.addEventListener('click', () => {
    for (const radio of controls.querySelectorAll<HTMLInputElement>('input')) radio.checked = radio.defaultChecked;
    update();
  });
  update();
  controls.hidden = reset.hidden = challenge.hidden = false;
}

const meter = document.querySelector<HTMLElement>('[data-lesson-meter]');
if (meter) activate(meter);
