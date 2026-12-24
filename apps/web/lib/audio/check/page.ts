/** Runs the real player in the browser, records what it sends to the speakers, and measures the recording. */
import type { PlaybackManifest } from "../../../../../contracts/project.ts";
import { SAMPLE_RATE as S, TRACKS, type FromWorklet, type TrackName } from "../protocol.ts";
import { SongPlayer, type SongPlayerOptions } from "../song-player.ts";
import { TimeMap, wrap } from "../time-map.ts";
import { cents, clickLevel, findClicks, level, pitch } from "./measure.ts";
import { noise, SWEEP_SLOPE, SWEEP_START } from "./signals.ts";

type MapMessage = Extract<FromWorklet, { type: "map" }>;

/** What one player sent to its output. */
interface Tap {
  context: BaseAudioContext;
  maps: MapMessage[];
  pieces: { frame: number; data: Float32Array }[];
}
const taps: Tap[] = [];
/** The memory check must not count the recordings. */
const recordings = location.hash !== "#memory";

// The player connects its worklet to the speakers. This puts a recorder in between
// and turns the rest down to -80 dB, so a check makes no noise but uses a real device.
const addModule = AudioWorklet.prototype.addModule;
AudioWorklet.prototype.addModule = async function (url, options) {
  await addModule.call(this, "/apps/web/lib/audio/check/recorder.js");
  return addModule.call(this, url, options);
};
const connect = AudioNode.prototype.connect as (this: AudioNode, to: AudioNode) => AudioNode;
globalThis.AudioWorkletNode = class extends AudioWorkletNode {
  constructor(context: BaseAudioContext, name: string, options?: AudioWorkletNodeOptions) {
    super(context, name, options);
    if (name !== "fern-player") return;
    const tap: Tap = { context, maps: [], pieces: [] };
    taps.push(tap);
    this.port.addEventListener("message", ({ data }) => data.type === "map" && tap.maps.push(data));
    if (context instanceof OfflineAudioContext) return;
    const recorder = new AudioWorkletNode(context, "recorder", { outputChannelCount: [2] });
    recorder.port.onmessage = ({ data }) => recordings && tap.pieces.push(data);
    const quiet = new GainNode(context, { gain: 0.0001 });
    connect.call(this, recorder);
    connect.call(recorder, quiet);
    connect.call(quiet, context.destination);
    this.connect = ((to: AudioNode) => to) as AudioNode["connect"];
  }
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(check: () => boolean, what: string, ms = 8000) {
  const end = performance.now() + ms;
  while (!check()) {
    if (performance.now() > end) throw new Error(`Timed out: ${what}`);
    await sleep(5);
  }
}
/** Lets waiting messages in, without the 4 ms a timer costs. */
const turn = () =>
  new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => resolve(port1.close());
    port2.postMessage(0);
  });
const db = (x: number) => Math.round(x * 10) / 10;

const urlFor = (song: string) => (track: TrackName, index: number) => `/songs/${song}/${track}/${index}`;
const manifestFor = async (song: string) => (await (await fetch(`/songs/${song}/playback.json`)).json()) as PlaybackManifest;

/** A player, its recording, and a log of what it told its listeners. Open them one after another. */
async function open(song: string, options: SongPlayerOptions = {}, tracks?: TrackName[]) {
  const player = new SongPlayer(options);
  const states: string[] = [];
  player.subscribe(() => states.at(-1) !== player.state.status && states.push(player.state.status));
  const manifest = await manifestFor(song);
  const count = taps.length;
  player.load(tracks ? { ...manifest, tracks } : manifest, urlFor(song));
  await until(() => player.state.status !== "loading", `${song} loads`);
  // After a click the player prepares its output right away.
  if (navigator.userActivation.hasBeenActive) await until(() => taps.length > count, "the worklet is there");
  return { player, states, manifest, tap: taps[count]! };
}

/** Plays and waits until sound comes out. */
async function start(player: SongPlayer, tap: Tap) {
  player.play();
  await until(() => Boolean(tap.maps.at(-1)?.rate), "sound starts");
}

/** The recording as one array, from output frame `from`. */
function recording(tap: Tap): { from: number; x: Float32Array; gaps: number } {
  const from = tap.pieces[0]!.frame;
  const last = tap.pieces.at(-1)!;
  const x = new Float32Array(last.frame + last.data.length - from);
  let gaps = 0;
  let next = from;
  for (const p of tap.pieces) {
    if (p.frame !== next) gaps++;
    x.set(p.data, p.frame - from);
    next = p.frame + p.data.length;
  }
  return { from, x, gaps };
}

/** Pairs the output clock with the page clock, as the browser reports what the device plays. */
function watchClock(context: AudioContext) {
  const offsets: { at: number; ms: number }[] = [];
  let on = true;
  const tick = () => {
    const { contextTime, performanceTime } = context.getOutputTimestamp();
    if (contextTime && performanceTime) offsets.push({ at: contextTime, ms: performanceTime - contextTime * 1000 });
    if (on) requestAnimationFrame(tick);
  };
  tick();
  return {
    stop: () => (on = false),
    /** Page time in ms at which an output frame is heard. */
    heardAt(frame: number) {
      const at = frame / context.sampleRate;
      const next = offsets.findIndex((o) => o.at >= at);
      const i = next < 0 ? offsets.length : next;
      const near = offsets.slice(Math.max(0, i - 8), i + 8).map((o) => o.ms).sort((a, b) => a - b);
      return at * 1000 + near[near.length >> 1]!;
    },
    /** How much the browser's own report wanders, past the start. */
    spread() {
      const all = offsets.slice(30).map((o) => o.ms);
      return Math.max(...all) - Math.min(...all);
    },
  };
}

// --- In real time ------------------------------------------------------------

/** How long after the call a new speed or loop is heard. The sweep's pitch tells the place in the song. */
async function latency() {
  const { player, tap } = await open("sweep");
  player.seek(6);
  await start(player, tap);
  const context = tap.context as AudioContext;
  const clock = watchClock(context);
  await sleep(1000);
  const actions: { what: string; at: number; frame: number; loop: number | null }[] = [];
  const act = async (what: string, loop: number | null, run: () => void, ms = 900) => {
    actions.push({ what, at: performance.now(), frame: context.currentTime * S, loop });
    run();
    await sleep(ms);
  };
  for (const speed of [0.75, 0.5, 1.5, 1]) await act(`speed ${player.state.speed} to ${speed}`, null, () => player.setSpeed(speed));
  await act("loop at 100%", 2, () => player.setLoop({ start: 2, end: 3.5 }), 600);
  player.setLoop(null);
  player.seek(9);
  player.setSpeed(0.75);
  await sleep(700);
  await act("loop at 75%", 3, () => player.setLoop({ start: 3, end: 4.5 }), 600);
  player.setLoop(null);
  player.setSpeed(1);
  await sleep(300);
  await act("loop on audio not loaded yet", 45, () => player.setLoop({ start: 45, end: 46 }), 700);
  await sleep(200);
  clock.stop();
  const { from, x } = recording(tap);
  const map = new TimeMap();
  tap.maps.forEach((m) => map.push(m));
  const hzAt = (place: number) => SWEEP_START + SWEEP_SLOPE * place;
  const line = (points: [number, number][]) => {
    const middle = (list: number[]) => list.sort((a, b) => a - b)[list.length >> 1]!;
    const slope = middle(points.flatMap((p, i) => points.slice(i + 10).map((q) => (q[1] - p[1]) / (q[0] - p[0]))));
    return { slope, base: middle(points.map((p) => p[1] - slope * p[0])) };
  };
  return {
    outputLatencyMs: context.outputLatency * 1000,
    baseLatencyMs: context.baseLatency * 1000,
    clockSpreadMs: clock.spread(),

    changes: actions.map((a) => {
      let heard = NaN;
      if (a.loop === null) {
        // Pitch is where in the song we are. The new speed starts where the two straight lines meet.
        const points = (from0: number, to: number) => {
          const list: [number, number][] = [];
          for (let f = a.frame + from0 * S; f < a.frame + to * S; f += 441) {
            const hz = pitch(x, Math.round(f) - 1024 - from, hzAt(map.at(f)! / S), S, 2048, [64, 256]);
            list.push([(f + 128 - a.frame) / S, (hz - SWEEP_START) / SWEEP_SLOPE]);
          }
          return line(list);
        };
        const before = points(-0.5, -0.03);
        const after = points(0.25, 0.75);
        heard = a.frame + ((after.base - before.base) / (before.slope - after.slope)) * S;
      } else {
        const old = map.at(a.frame - 0.05 * S)! / S;
        for (let f = Math.round(a.frame); f < a.frame + 0.6 * S; f += 32) {
          const at = f - 128 - from;
          const was = level(x, at, 256, hzAt(old + (f - a.frame) / S));
          if (level(x, at, 256, hzAt(a.loop) + 5) > Math.max(was, 0.1)) {
            heard = f;
            break;
          }
        }
      }
      return { what: a.what, engineMs: db(((heard - a.frame) / S) * 1000), totalMs: db(clock.heardAt(heard) - a.at) };
    }),
  };
}

/** Reads `position()` in every frame, to compare it later with the clicks that were playing. */
function watchPosition(player: SongPlayer, tap: Tap) {
  const clock = watchClock(tap.context as AudioContext);
  const log: [number, number][] = [];
  let on = true;
  const read = () => {
    log.push([performance.now(), player.position()]);
    if (on) requestAnimationFrame(read);
  };
  read();
  return () => {
    on = false;
    clock.stop();
    const { from, x, gaps } = recording(tap);
    const placeAt = (ms: number) => {
      const i = log.findIndex((p) => p[0] >= ms);
      if (i < 1) return null;
      const [a, b] = [log[i - 1]!, log[i]!];
      return a[1] + ((b[1] - a[1]) * (ms - a[0])) / (b[0] - a[0]);
    };
    const map = new TimeMap();
    tap.maps.forEach((m) => map.push(m));
    const errors = findClicks(x, (f) => map.at(f + from)! / S).flatMap((c) => {
      const said = placeAt(clock.heardAt(c.frame + from));
      return said === null ? [] : [{ at: (c.frame + from) / S, ms: (said - c.song) * 1000 }];
    });
    const backwards = log.reduce((most, p, i) => (i ? Math.max(most, (log[i - 1]![1] - p[1]) * 1000) : 0), 0);
    return { errors, backwards, gaps };
  };
}
const worst = (errors: { ms: number }[]) => db(Math.max(...errors.map((e) => Math.abs(e.ms))));

async function positions() {
  const live = [];
  for (const speed of [0.5, 0.75, 1, 1.25, 1.5]) live.push({ speed, ...(await open("clicks")) });
  for (const l of live) {
    l.player.setSpeed(l.speed);
    await start(l.player, l.tap);
  }
  const ends = live.map((l) => watchPosition(l.player, l.tap));
  await sleep(5000);
  return live.map(({ player, speed }, i) => {
    const { errors, backwards } = ends[i]!();
    player.dispose();
    return { speed, clicks: errors.length, worstMs: worst(errors), meanMs: db(errors.reduce((a, e) => a + e.ms, 0) / errors.length), backwardsMs: db(backwards) };
  });
}

/**
 * What a busy computer does to sound, at normal speed and at 75%: the audio
 * thread is held up for half a second, or the player is passed over for as long
 * while the output clock runs on.
 */
async function hiccup(kind: "held up" | "passed over") {
  const { player, tap } = await open("clicks");
  await start(player, tap);
  const end = watchPosition(player, tap);
  const marks: number[] = [];
  for (const speed of [1, 0.75]) {
    player.setSpeed(speed);
    await sleep(700);
    connect.call(new AudioWorkletNode(tap.context, kind === "held up" ? "hog" : "skip"), tap.context.destination);
    await sleep(900);
    marks.push(tap.context.currentTime);
    await sleep(1200);
  }
  const { errors } = end();
  player.dispose();
  const after = errors.filter((e) => marks.some((m) => e.at > m && e.at < m + 1.1));
  return { corrections: tap.maps.length, clicks: after.length, worstMs: worst(after) };
}

/** The mix alone plays; the stems arrive; a solo asked for earlier takes over without a gap. */
async function arrival() {
  const { player, manifest, tap } = await open("band", {}, ["mix"]);
  player.setTrack("vocals", { solo: true });
  await start(player, tap);
  await sleep(900);
  const arrived = tap.context.currentTime * S;
  player.update(manifest);
  await until(() => player.stats().loading === 0, "the stems load");
  await sleep(200);
  const soloed = tap.context.currentTime * S;
  await sleep(500);
  player.setTrack("vocals", { solo: false });
  await sleep(400);
  const back = tap.context.currentTime * S;
  await sleep(300);
  const { from, x } = recording(tap);
  const loud = (frame: number, hz: number) => db(20 * Math.log10(level(x, Math.round(frame) - from, 4096, hz) + 1e-9));
  let quietest = Infinity;
  for (let f = arrived - 0.5 * S; f < back; f += 220) quietest = Math.min(quietest, Math.hypot(...x.subarray(f - from, f - from + 441)) / 21);
  const result = {
    before: { mix: loud(arrived - 0.3 * S, 300), vocals: loud(arrived - 0.3 * S, 600) },
    after: { mix: loud(soloed, 300), vocals: loud(soloed, 600) },
    again: { mix: loud(back, 300), vocals: loud(back, 600) },
    quietestDb: db(20 * Math.log10(quietest)),
    clickDb: db(clickLevel(x, Math.round(arrived - 0.5 * S - from), Math.round(back - from))),
    starts: tap.maps.length,
    stems: player.state.stems.length,
  };
  player.dispose();
  return result;
}

/** Starts at `from` seconds; the server fails the chunk after that place. */
async function failures(from: number) {
  const { player, states, tap } = await open("tones");
  player.seek(from);
  await start(player, tap);
  await until(() => player.state.status === "error" || player.position() > from + 3.5, "an error or the next chunk", 15000);
  await sleep(200);
  const stoppedAt = player.position();
  const { error, playing } = player.state;
  return { player, states: [...states], error, playing, stoppedAt, tap };
}
async function failuresThenRecovery(from: number) {
  const { player, states, tap, ...first } = await failures(from);
  await fetch("/heal");
  player.play();
  await until(() => player.position() > first.stoppedAt + 0.3, "it plays on after play()");
  const resumed = tap.maps.findLast((m) => m.rate > 0)!.u / S;
  const after = player.state.status;
  player.dispose();
  return { ...first, states, resumed, after };
}
async function songEnd() {
  const { player, states, tap } = await open("short");
  await start(player, tap);
  await until(() => player.state.status === "ended", "the end", 12000);
  const result = { states, position: player.position(), duration: player.state.duration, playing: player.state.playing };
  player.play();
  await until(() => player.position() > 0.2 && player.position() < 3, "it starts over");
  player.dispose();
  return result;
}

/** A page nobody has clicked yet: `play()` must say so, and a later click must work. */
async function beforeClick() {
  const { player, states } = await open("short");
  player.play();
  const blocked = player.state;
  let at = 0;
  document.querySelector("button")!.onclick = () => {
    at = performance.now();
    player.play();
  };
  (globalThis as any).clicked = async () => {
    await until(() => player.position() > 0, "sound after the click");
    const ms = performance.now() - at;
    player.dispose();
    return { status: blocked.status, playing: blocked.playing, states, firstSoundMs: Math.round(ms) };
  };
}

/** A device that will not run at 44.1 kHz. */
async function otherRate() {
  const Real = globalThis.AudioContext;
  globalThis.AudioContext = class extends Real {
    constructor(options?: AudioContextOptions) {
      if (options?.sampleRate === S) throw new DOMException("refused", "NotSupportedError");
      super({ ...options, sampleRate: 48000 });
    }
  };
  const { player, tap } = await open("tones");
  player.seek(1);
  await start(player, tap);
  globalThis.AudioContext = Real;
  await sleep(2600);
  player.setLoop({ start: 2.9, end: 3.3 });
  await sleep(1200);
  const { x } = recording(tap);
  const rate = tap.context.sampleRate;
  const from = Math.round(0.4 * rate);
  const result = {
    rate,
    centsOff: db(cents(pitch(x, from, 440, rate), 440)),
    level: level(x, from, 8192, 440, rate),
    clickDb: db(clickLevel(x, from, x.length)),
    position: player.position(),
  };
  player.dispose();
  return result;
}

/** Everything at once, while the first chunks are still on their way. */
async function hasty() {
  const player = new SongPlayer();
  const count = taps.length;
  player.load(await manifestFor("clicks"), urlFor("clicks"));
  player.seek(30);
  player.play();
  player.seek(12.1);
  player.setSpeed(1.25);
  player.setLoop({ start: 11.4, end: 13.2 });
  await until(() => player.position() > 12.1, "sound");
  await sleep(2500);
  const tap = taps[count]!;
  const { from, x } = recording(tap);
  const map = new TimeMap();
  tap.maps.forEach((m) => map.push(m));
  const found = findClicks(x, (f) => map.at(f + from)! / S);
  const result = { clicks: found.length, worstMs: db(Math.max(...found.map((c) => Math.abs(map.at(c.frame + from)! / S - c.song))) * 1000), first: found[0]?.song, places: found.map((c) => c.song), status: player.state.status };
  player.dispose();
  return result;
}

/** The sound moves to another device and back, and then the output breaks altogether. */
async function deviceChange() {
  const { player, tap } = await open("clicks");
  await start(player, tap);
  const context = tap.context as AudioContext & { setSinkId(id: unknown): Promise<void> };
  await sleep(600);
  await context.setSinkId({ type: "none" });
  await sleep(900);
  await context.setSinkId("");
  await sleep(1200);
  const { from, x, gaps } = recording(tap);
  const map = new TimeMap();
  tap.maps.forEach((m) => map.push(m));
  const found = findClicks(x, (f) => map.at(f + from)! / S);
  const steps = found.slice(1).map((c, i) => Math.abs(c.frame - found[i]!.frame - (c.song - found[i]!.song) * S) / S);
  const at = performance.now();
  const before = player.position();
  const count = taps.length;
  await context.close();
  await until(() => taps.length > count && Boolean(taps.at(-1)!.maps.at(-1)?.rate), "a new output");
  const resumed = taps.at(-1)!.maps.find((m) => m.rate > 0)!.u / S;
  const result = { gaps, clicks: found.length, unevenMs: db(Math.max(...steps) * 1000), before, resumed, silentMs: Math.round(performance.now() - at), playing: player.state.playing, status: player.state.status };
  player.dispose();
  return result;
}

/** For the checks that run without the test driver, in a browser that allows sound without a click. */
const ownOutput = { createContext: () => new AudioContext({ sampleRate: S }) };

/** Plays while another tab covers this one. */
async function background() {
  const { player, states } = await open("noise", ownOutput);
  player.setTrack("vocals", { muted: true });
  player.setSpeed(1.5);
  player.play();
  await until(() => player.position() > 0, "sound");
  const tap = taps.at(-1)!;
  window.open("about:blank");
  await until(() => document.hidden, "the tab is covered");
  const from = player.position();
  const at = performance.now();
  await sleep(14000);
  const seconds = (performance.now() - at) / 1000;
  const played = player.position() - from;
  const { gaps } = recording(tap);
  return { hidden: document.hidden, seconds, played, waits: tap.maps.filter((m) => m.waiting).length, states, gaps };
}

/** Walks through all 20 minutes in five-second steps with every stem loaded, then jumps all over the song. */
async function longSong() {
  const { player } = await open("long", ownOutput);
  player.setTrack("vocals", { muted: true });
  player.play();
  await until(() => player.position() > 0, "sound");
  let peak = 0;
  let steps = 0;
  const visit = async (seconds: number) => {
    player.seek(seconds);
    steps++;
    for (let i = 0; i < 40; i++) {
      await sleep(5);
      peak = Math.max(peak, player.stats().bytes);
      if (player.stats().loading === 0) break;
    }
  };
  for (let at = 0; at < 1200; at += 5) await visit(at);
  for (let i = 1; i < 30; i++) await visit((i * 211.7) % 1190);
  const result = { steps, peakMb: Math.round(peak / 1e6), wholeSongMb: Math.round((1200 * S * 2 * 4 * 7) / 1e6), status: player.state.status };
  player.dispose();
  return result;
}

// --- Faster than real time, through the same player, worklet and files --------

interface Step {
  at: number;
  run: (player: SongPlayer) => void;
}

async function render(song: string, seconds: number, steps: Step[], prepare?: (player: SongPlayer) => void, maxStems = 6) {
  const context = new OfflineAudioContext(2, Math.round(seconds * S), S);
  const { player } = await open(song, { createContext: () => context, maxStems });
  await until(() => taps.some((t) => t.context === context), "the worklet is there");
  const tap = taps.find((t) => t.context === context)!;
  prepare?.(player);
  const settle = async () => {
    for (let quiet = 0; quiet < 3; ) {
      await turn();
      quiet = player.stats().loading ? 0 : quiet + 1;
    }
  };
  const queue = [...steps].sort((a, b) => a.at - b.at);
  for (let t = 0.5; t < seconds; t += 0.5) {
    void context.suspend(t).then(async () => {
      while (queue.length && queue[0]!.at <= t) queue.shift()!.run(player);
      await settle();
      void context.resume();
    });
  }
  player.play();
  await settle();
  const audio = await context.startRendering();
  player.dispose();
  return { left: audio.getChannelData(0), right: audio.getChannelData(1), maps: tap.maps };
}

/** Every stem has its own noise, so one frame of drift in one stem would show as a large error. */
async function alignment(seconds: number) {
  const gains = { vocals: 0.5, drums: 0.9, bass: 0.7, guitar: 1.1, piano: 0.3, other: 0.8 };
  const steps: Step[] = [];
  let r = 7;
  const random = () => (r = (r * 16807) % 2147483647) / 2147483647;
  for (let t = 3; t < seconds - 2; t += 4) {
    steps.push({
      at: t,
      run: (p) => {
        const place = random() * 230;
        if (steps.length % 2 === 0 || random() < 0.5) p.seek(place);
        else p.setLoop(random() < 0.3 ? null : { start: place, end: place + 0.13 + random() * 7 });
      },
    });
  }
  const { left, right, maps } = await render("noise", seconds, steps, (p) => {
    for (const [name, gain] of Object.entries(gains)) p.setTrack(name as keyof typeof gains, { gain });
  });
  const g = TRACKS.map((t) => (t === "mix" ? 0 : gains[t]));
  let worst = 0;
  let checked = 0;
  let sides = 0;
  const sums = Array.from({ length: 7 }, () => new Float64Array(7));
  maps.forEach((m, i) => {
    if (m.rate === 0) return;
    const to = Math.min(left.length, maps[i + 1]?.frame ?? Infinity);
    for (let f = m.frame + 512; f < to; f++) {
      const s = wrap(m.u + f - m.frame, m.loop);
      if (m.loop && s >= m.loop.end - 512) continue;
      let sum = 0;
      for (let t = 1; t < 7; t++) sum += g[t]! * noise(s, t);
      worst = Math.max(worst, Math.abs(left[f]! * 32768 - sum));
      sides = Math.max(sides, Math.abs(left[f]! - right[f]!));
      checked++;
      if (checked % 16 === 0) for (let t = 1; t < 7; t++) for (let lag = -3; lag <= 3; lag++) sums[t]![lag + 3]! += left[f]! * 32768 * noise(s + lag, t);
    }
  });
  const lags = sums.slice(1).map((row) => row.indexOf(Math.max(...row)) - 3);
  return { seconds, comparedSeconds: db(checked / S), worstStep: worst, ofSteps: 31, lagPerStem: lags, sidesDiffer: sides, moves: maps.length, waits: maps.filter((m) => m.waiting).length };
}

/** With the limit for phones: mix minus two stems must be the other four, and only three tracks load. */
async function phone() {
  let most = 0;
  const { left, maps } = await render(
    "noise",
    10,
    [4, 6, 8].map((at) => ({ at, run: (p) => void (most = Math.max(most, p.stats().chunks)) })),
    (p) => {
      p.setTrack("vocals", { muted: true });
      p.setTrack("piano", { muted: true });
    },
    3,
  );
  let worst = 0;
  for (let f = maps[0]!.frame + 512; f < left.length; f++) {
    const s = f - maps[0]!.frame;
    worst = Math.max(worst, Math.abs(left[f]! * 32768 - noise(s, 2) - noise(s, 3) - noise(s, 4) - noise(s, 6)));
  }
  return { chunks: most, worstStep: worst, starts: maps.length };
}

async function tempo() {
  return Promise.all(
    [0.5, 0.75, 1.5].map(async (speed) => {
      const tones = await render("tones", 12, [], (p) => p.setSpeed(speed));
      const clicks = await render("clicks", 12, [], (p) => p.setSpeed(speed));
      const map = new TimeMap();
      clicks.maps.forEach((m) => map.push(m));
      const found = findClicks(clicks.left, (f) => map.at(f)! / S);
      const [a, b] = [found[1]!, found.at(-2)!];
      const measured = ((b.song - a.song) * S) / (b.frame - a.frame);
      // The song may start a few blocks late when renders share the audio thread. From then on nothing may interrupt it.
      const runs = [tones, clicks].map((r) => r.maps.filter((m) => m.rate > 0).length);
      const begins = tones.maps.findLast((m) => m.rate > 0)!.frame;
      const off = [110, 440, 1760].map((hz) => cents(pitch(tones.left, begins + S, hz), hz));
      return { speed, measured, runs, startsAt: begins / S, percentOff: (measured / speed - 1) * 100, centsOff: off };
    }),
  );
}

/** Pure tones have almost no energy near 20 kHz; a joint that clicks does. */
async function joints() {
  const cut = new Float32Array(20000).map((_, i) => 0.25 * [110, 440, 1760].reduce((sum, hz) => sum + Math.sin((2 * Math.PI * hz * (i < 10000 ? i : i + 157)) / S), 0));
  const hardCutDb = db(clickLevel(cut, 0, cut.length));
  const run = (speed: number) =>
    render(
      "tones",
      30,
      [
        // Chunks are 3 s long. First plain chunk edges, then a loop inside one, one over an edge, one over several.
        { at: 7, run: (p) => p.setLoop({ start: 10.013, end: 10.234 }) },
        { at: 12, run: (p) => p.setLoop({ start: 14.8017, end: 15.2031 }) },
        { at: 17, run: (p) => p.setLoop({ start: 20.5003, end: 24.1007 }) },
      ],
      (p) => p.setSpeed(speed),
    );
  const [normal, slow] = await Promise.all([run(1), run(0.75)]);
  return {
    hardCutDb,
    chunkEdgesDb: db(clickLevel(normal.left, 4410, 7 * S)),
    loopsDb: db(clickLevel(normal.left, 7 * S, normal.left.length)),
    slowChunkEdgesDb: db(clickLevel(slow.left, 4410, 7 * S)),
    slowLoopsDb: db(clickLevel(slow.left, 7 * S, slow.left.length)),
  };
}

/** The worker's own chunks: they must join up to the song, and the stems to the mix. */
async function realMusic(source: string | null) {
  const mix = await render("real", 40, []);
  const stems = await render("real", 40, [], (p) => p.setTrack("other", { gain: 0 }));
  const slow = await render("real", 40, [], (p) => p.setSpeed(0.75));
  const rms = (x: Float32Array, y?: Float32Array) => {
    let e = 0;
    for (let i = S; i < x.length; i++) e += (x[i]! - (y ? y[i]! : 0)) ** 2;
    return 10 * Math.log10(e / (x.length - S) + 1e-20);
  };
  let offBySteps: number | null = null;
  if (source) {
    const wav = new DataView(await (await fetch(source)).arrayBuffer());
    offBySteps = 0;
    for (let i = 512; i < mix.left.length; i++) offBySteps = Math.max(offBySteps, Math.abs(mix.left[i]! * 32768 - wav.getInt16(i * 4, true)));
  }
  return { mixDb: db(rms(mix.left)), offBySteps, stemsMinusMixDb: db(rms(stems.left, mix.left)), slowDb: db(rms(slow.left)), starts: [mix, stems, slow].map((r) => r.maps.length) };
}

Object.assign(globalThis, { check: { latency, positions, arrival, failuresThenRecovery, songEnd, beforeClick, otherRate, hasty, hiccup, phone, deviceChange, alignment, tempo, joints, realMusic } });
// Calls from the test driver count as a click, so this one check starts by itself.
if (location.hash === "#blocked") await beforeClick();
const report = async (name: string, result: unknown) => void (await fetch(`/report/${name}`, { method: "POST", body: JSON.stringify(result) }));
if (location.hash === "#background") await report("background", await background());
if (location.hash === "#memory") await report("memory", await longSong());
document.body.dataset.ready = "yes";
