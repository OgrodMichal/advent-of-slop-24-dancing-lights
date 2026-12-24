import './style.css';
import { Ears } from './audio';
import { Renderer, type Meteor } from './render';
import { METEORS } from './shaders/scene';

const app = document.querySelector<HTMLElement>('#app');
if (app === null) throw new Error('Missing #app in index.html');
app.innerHTML = `
  <canvas tabindex="0" aria-label="Northern lights over a snowy fishing village by a fjord at night"></canvas>
  <div class="panel">
    <p role="status"></p>
    <div class="buttons">
      <button type="button" data-do="mic">Use my microphone</button>
      <button type="button" data-do="carol">Play Silent Night</button>
    </div>
  </div>`;
const canvas = app.querySelector('canvas')!;
const panel = app.querySelector<HTMLElement>('.panel')!;
const status = app.querySelector<HTMLElement>('[role=status]')!;
const micButton = app.querySelector<HTMLButtonElement>('[data-do=mic]')!;
const carolButton = app.querySelector<HTMLButtonElement>('[data-do=carol]')!;

const IDLE = 'Hum to bend the lights. Clap for a shooting star.';
const ears = new Ears();
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

const carolPlaying = () => ears.source === 'carol';

function say(text: string): void {
  if (status.textContent !== text) status.textContent = text;
}
function showState(): void {
  micButton.textContent = ears.source === 'mic' ? 'Stop listening' : 'Use my microphone';
  carolButton.textContent = ears.source === 'carol' ? 'Stop the carol' : 'Play Silent Night';
}

let lastMove = performance.now();
const wake = () => {
  lastMove = performance.now();
  panel.classList.remove('away');
};
addEventListener('pointermove', wake);
addEventListener('pointerdown', wake);
addEventListener('keydown', wake);

micButton.addEventListener('click', async () => {
  if (ears.source === 'mic') {
    ears.silence();
    say(IDLE);
    return showState();
  }
  if (!navigator.mediaDevices?.getUserMedia) return say('This browser gives pages no microphone. Tap the sky or play the carol instead.');
  say('Waiting for the microphone.');
  try {
    await ears.listen();
    say('Listening. Hum a long note, or clap.');
  } catch (e) {
    const name = e instanceof DOMException ? e.name : '';
    say(
      name === 'NotAllowedError' ? 'The microphone is blocked for this page. Allow it in the address bar, or tap the sky instead.'
      : name === 'NotFoundError' ? 'No microphone found. Tap the sky or play the carol instead.'
      : 'The microphone did not start. Try again, or tap the sky instead.',
    );
  }
  showState();
});
carolButton.addEventListener('click', async () => {
  if (ears.source === 'carol') {
    ears.silence();
    say(IDLE);
  } else {
    await ears.playCarol();
    if (carolPlaying()) say('Silent Night, hummed. The sky is listening.');
  }
  showState();
});
ears.onEnd = () => {
  say(IDLE);
  showState();
  wake();
};

const meteors: Meteor[] = [];
let surge = 0;

/** Meteors of one shower seem to come from one point; tonight's Ursids come from high above, a little to the right. */
function shoot(power: number, at?: { x: number; y: number }): void {
  const { view } = renderer;
  const top = view.bottom + view.height;
  const x = at?.x ?? view.x + (Math.random() * 1.3 - 0.75) * view.half;
  const y = at?.y ?? 0.33 + Math.random() * Math.max(0.05, top - 0.55);
  let dx = x - 0.22;
  let dy = y - (top + 0.55);
  const n = Math.hypot(dx, dy);
  const turn = (Math.random() - 0.5) * 0.35;
  [dx, dy] = [(dx * Math.cos(turn) - dy * Math.sin(turn)) / n, (dx * Math.sin(turn) + dy * Math.cos(turn)) / n];
  const length = (0.2 + 0.32 * power) * (0.8 + Math.random() * 0.5) * Math.min(1, view.height * 0.95);
  meteors.push({
    x0: x - dx * length * 0.55, y0: y - dy * length * 0.55, x1: x + dx * length * 0.45, y1: y + dy * length * 0.45,
    power, age: 0, life: 0.42 + 0.4 * power + Math.random() * 0.12,
  });
  if (meteors.length > METEORS) meteors.shift();
  if (!calm) surge = Math.min(1, surge + 0.22 + 0.5 * power);
}

// Without a microphone: tap for a clap, press and drag for a hum (higher up is a higher note).
let finger: { id: number; since: number; y: number; x: number; moved: boolean } | null = null;
const plane = (e: PointerEvent) => {
  const r = canvas.getBoundingClientRect();
  const { view } = renderer;
  return {
    x: view.x + (((e.clientX - r.left) / r.width) * 2 - 1) * view.half,
    y: view.bottom + (1 - (e.clientY - r.top) / r.height) * view.height,
  };
};
canvas.addEventListener('pointerdown', (e) => {
  if (!e.isPrimary) return;
  canvas.setPointerCapture(e.pointerId);
  finger = { id: e.pointerId, since: performance.now(), x: e.clientX, y: e.clientY, moved: false };
});
canvas.addEventListener('pointermove', (e) => {
  if (finger?.id !== e.pointerId) return;
  if (Math.hypot(e.clientX - finger.x, e.clientY - finger.y) > 10) finger.moved = true;
  finger.y = finger.moved ? e.clientY : finger.y;
});
canvas.addEventListener('pointerup', (e) => {
  if (finger?.id === e.pointerId && !finger.moved && performance.now() - finger.since < 350) {
    const p = plane(e);
    shoot(0.35 + Math.random() * 0.5, p.y > 0.2 ? p : undefined);
  }
  finger = null;
});
canvas.addEventListener('pointercancel', () => (finger = null));
addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || e.repeat || (e.target instanceof Element && e.target.closest('button, a, advent-badge'))) return;
  e.preventDefault();
  shoot(0.35 + Math.random() * 0.5);
});

let renderer: Renderer;
let time = Number(new URLSearchParams(location.search).get('t')) || 40 + Math.random() * 400;
let last = 0;
let phase = 0;
let activity = 0.3;
let touchHum = 0;
let nextStray = 9;

function tick(now: number): void {
  requestAnimationFrame(tick);
  const ms = last ? now - last : 16;
  const dt = Math.min(0.1, ms / 1000);
  last = now;
  renderer.pace(ms);

  const heard = ears.hear(dt);
  const pressing = finger !== null && (finger.moved || now - finger.since > 350);
  touchHum += ((pressing ? 0.8 : 0) - touchHum) * Math.min(1, dt * 4);
  let { hum, pitch } = heard;
  if (touchHum > hum) {
    hum = touchHum;
    if (finger) pitch = 110 * 2 ** (2.4 * (1 - finger.y / innerHeight));
  }
  // A higher note makes faster, tighter folds.
  const octave = Math.log2(Math.min(900, Math.max(70, pitch)) / 110);
  phase = (phase + dt * Math.PI * 2 * 0.36 * 1.75 ** octave) % (Math.PI * 2);
  const push = Math.sin(phase) * hum * 1.5 * 0.74 ** Math.max(0, octave);

  if (heard.clap) shoot(heard.clap);
  nextStray -= dt;
  if (nextStray < 0) {
    if (ears.source === 'off' && !calm) shoot(0.12 + Math.random() * 0.2);
    nextStray = 14 + Math.random() * 22;
  }
  for (const m of meteors) m.age += dt;
  while (meteors[0] && meteors[0].age > meteors[0].life + 5) meteors.shift();
  surge *= Math.exp(-dt / 1.5);
  const want = Math.min(1, 0.3 + 0.55 * hum + 0.4 * heard.level);
  activity += (want - activity) * Math.min(1, dt * (want > activity ? 1.6 : 0.5));
  time += dt * (calm ? 0.35 : 1) * (0.8 + 0.7 * activity);

  renderer.draw({ time, dt, push, activity, surge, meteors });
  if (ears.source !== 'off' && now - lastMove > 6000 && !panel.contains(document.activeElement?.matches(':focus-visible') ? document.activeElement : null)) {
    panel.classList.add('away');
  }
}

try {
  renderer = new Renderer(canvas);
  say(IDLE);
  renderer.load().catch(() => say('The village did not load. Check the connection and reload the page.'));
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    say('The graphics card stopped drawing. Reload the page to continue.');
    wake();
  });
  requestAnimationFrame(tick);
} catch (e) {
  console.error(e);
  panel.querySelector('.buttons')?.remove();
  say('This page needs WebGL 2 with floating-point rendering, which this browser or device does not offer.');
}
