import * as THREE from "three";
import type { Timing } from "../../lib/timing";
import type { BedroomState } from "../someone-at-the-door/Apartment";
import { BEDROOM, DOOR } from "../someone-at-the-door/Apartment";
import { mixPose, type HandPose } from "../someone-at-the-door/Hands";
import type { StrangerAct } from "../someone-at-the-door/Hallway";
import { P_ASIDE, P_CALL, P_SIDE, handOnDoor, handOver, handRecoil, pmix, type PhonePose } from "../someone-at-the-door/rig";

/**
 * Part 2, as pure functions of the frame number. It opens where Part 1 ends: close on the front
 * door handle, phone in the left hand, right hand pulled back.
 *
 * Unlike Part 1 the viewer turns right round, so the gaze is a yaw and a pitch, and everything
 * attached to the body (shoulders, the phone, a hand at rest) turns with it.
 */

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const q = (x: number, y: number, z: number) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, "YXZ"));
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (x: number) => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

type Span = { s: number; e: number };
export type Marks = {
  line: Record<string, Span>;
  handleStops: number;
  startle: number; // the echo registers: the hand snaps back
  buzz: number;
  toPeephole: number;
  peepIn: number;
  peepOut: number;
  lightsDrop: number;
  turn: number; // the head comes round toward the bedroom
  grip: number; // the hand starts to come round the bedroom door
  rattle: number; // the front door handle, behind you
  glance: number; // whip back to the front door...
  glanceBack: number; // ...and round to the bedroom again
  choiceAt: number;
  black: number;
  end: number;
  strangerSteps: number[]; // his footfalls, heard through the door
};

export const marksFrom = (timing: Timing, fps: number, durationInFrames: number): Marks => {
  const line: Record<string, Span> = {};
  for (const l of timing.lines) line[l.id] = { s: Math.round(l.start * fps), e: Math.round((l.start + l.duration) * fps) };
  const glance = line.moves.e + 6;
  return {
    line,
    handleStops: line.ask.e + 6,
    startle: line.echo.s + 16,
    buzz: line.echo.e + 40,
    toPeephole: line.once.e + 4,
    peepIn: line.once.e + 42,
    peepOut: line.watch.e + 66,
    lightsDrop: line.inside.s + 4,
    turn: line.inside.e + 8,
    grip: line.downstairs.e - 16,
    rattle: line.downstairs.e + 14,
    glance,
    glanceBack: glance + 34,
    choiceAt: glance + 44,
    black: durationInFrames - 5,
    end: durationInFrames,
    strangerSteps: [4, 34, 47, 60, 73, 88, 103].map((d) => line.once.e + 42 + d),
  };
};

type Key<T> = { f: number; v: T; cut?: boolean };
const track = <T>(keys: Key<T>[], f: number, blend: (a: T, b: T, t: number) => T): T => {
  if (f <= keys[0].f) return keys[0].v;
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i];
    const b = keys[i + 1];
    if (f < b.f) return b.cut ? a.v : blend(a.v, b.v, smooth((f - a.f) / Math.max(1, b.f - a.f)));
  }
  return keys[keys.length - 1].v;
};
const vmix = (a: THREE.Vector3, b: THREE.Vector3, t: number) => a.clone().lerp(b, t);

type Gaze = { yaw: number; pitch: number; fov: number };
const gmix = (a: Gaze, b: Gaze, t: number): Gaze => ({ yaw: mix(a.yaw, b.yaw, t), pitch: mix(a.pitch, b.pitch, t), fov: mix(a.fov, b.fov, t) });
/** Yaw 0 faces the front door (-z); positive yaw turns left, past the window, toward the bedroom. */
const gazeAt = (eye: THREE.Vector3, target: THREE.Vector3, fov: number): Gaze => {
  const d = target.clone().sub(eye);
  return { yaw: Math.atan2(-d.x, -d.z), pitch: Math.atan2(d.y, Math.hypot(d.x, d.z)), fov };
};

// where you stand
const PART1_END = v(0.18, 1.45, 0.44); // Part 1's last camera position
const AT_DOOR = v(0.12, 1.6, 0.56);
const AT_PEEPHOLE = v(0.0, 1.535, 0.27);
const IN_ROOM = v(-0.05, 1.58, 1.75);

const HANDLE = v(0.24, 1.17, 0); // Part 1's last look target
const BEDROOM_DOOR = v(BEDROOM.hinge - BEDROOM.width + 0.2, 1.26, BEDROOM.z); // the opening edge

export const stateAt = (f: number, m: Marks) => {
  const L = m.line;
  const inPeephole = f >= m.peepIn && f < m.peepOut;

  // --- position
  const eyeKeys: Key<THREE.Vector3>[] = [
    { f: m.startle, v: PART1_END },
    { f: m.startle + 6, v: v(0.17, 1.5, 0.53) }, // jerk back from the door
    { f: m.buzz, v: v(0.15, 1.55, 0.54) },
    { f: m.toPeephole, v: AT_DOOR },
    { f: m.peepIn - 2, v: AT_PEEPHOLE },
    { f: m.peepOut - 1, v: AT_PEEPHOLE },
    { f: m.peepOut, v: AT_DOOR, cut: true },
    { f: m.turn, v: AT_DOOR },
    { f: m.turn + 46, v: IN_ROOM }, // two slow steps into the room
    { f: m.end, v: v(-0.07, 1.58, 1.82) },
  ];
  const eye = track(eyeKeys, f, vmix);
  eye.y += Math.sin(f / 19) * 0.003;
  const jolt = (at: number, size: number) => (f >= at ? Math.exp(-(f - at) / 6) * (1 - Math.exp(-(f - at) / 1.5)) * size : 0);
  eye.y += jolt(L.inside.s + 8, 0.02) + jolt(m.rattle, 0.012);
  const stepping = clamp01((f - m.turn - 6) / 8) * (1 - smooth((f - (m.turn + 40)) / 8));
  eye.y += Math.abs(Math.sin(((f - m.turn) / 15) * Math.PI)) * 0.02 * stepping;

  // --- gaze
  const handleGaze = gazeAt(PART1_END, HANDLE, 76);
  const doorGaze = gazeAt(AT_DOOR, v(0.1, 1.38, 0), 76);
  const phoneGaze = gazeAt(AT_DOOR, v(0.08, 1.2, 0.2), 76);
  const peepGaze = gazeAt(AT_PEEPHOLE, DOOR.peephole, 76);
  const bedGaze = gazeAt(IN_ROOM, BEDROOM_DOOR, 44);
  const handGaze = gazeAt(IN_ROOM, v(BEDROOM.hinge - BEDROOM.width + 0.02, 1.34, BEDROOM.z), 30); // the hand sits just below centre
  const backGaze = gazeAt(IN_ROOM, v(0.3, 1.02, 0), 30); // the front door handle, back over the shoulder
  const gazeKeys: Key<Gaze>[] = [
    { f: m.startle, v: handleGaze },
    { f: m.startle + 8, v: { ...handleGaze, pitch: handleGaze.pitch + 0.1 } },
    { f: m.buzz + 1, v: { ...handleGaze, pitch: handleGaze.pitch + 0.1 } },
    { f: m.buzz + 8, v: phoneGaze }, // snap down to the phone
    { f: L.once.e + 2, v: phoneGaze },
    { f: m.toPeephole + 16, v: doorGaze },
    { f: m.peepIn - 2, v: peepGaze },
    { f: m.peepOut - 1, v: peepGaze },
    { f: m.peepOut, v: doorGaze, cut: true },
    { f: m.turn, v: doorGaze },
    { f: m.turn + 13, v: { yaw: bedGaze.yaw + 0.16, pitch: -0.2, fov: 70 } }, // fast turn, a little too far...
    { f: m.turn + 24, v: { yaw: bedGaze.yaw - 0.03, pitch: bedGaze.pitch - 0.02, fov: 62 } }, // ...and settle
    { f: m.turn + 56, v: bedGaze }, // the eyes fix on the bedroom door
    { f: m.grip + 4, v: bedGaze },
    { f: m.grip + 30, v: handGaze }, // ...and close in on the hand at its edge
    { f: m.glance, v: handGaze },
    { f: m.glance + 9, v: backGaze }, // one quick look over the shoulder
    { f: m.glanceBack - 9, v: backGaze },
    { f: m.glanceBack, v: handGaze },
    { f: m.end, v: { ...handGaze, fov: 27 } },
  ];
  const gaze = track(gazeKeys, f, gmix);
  if (f >= m.rattle && f < m.glance) gaze.yaw += Math.exp(-(f - m.rattle) / 5) * Math.sin((f - m.rattle) * 1.1) * 0.02; // a flinch at the sound behind
  const body = new THREE.Quaternion().setFromAxisAngle(v(0, 1, 0), gaze.yaw);
  const forward = v(0, Math.sin(gaze.pitch), -Math.cos(gaze.pitch)).applyQuaternion(body);
  const look = eye.clone().add(forward);
  const attach = (offset: THREE.Vector3) => eye.clone().add(offset.clone().applyQuaternion(body)); // body space -> world

  // --- the phone, in the left hand
  const P_DIP: PhonePose = { offset: v(-0.17, -0.5, -0.14), rot: q(-1.05, 0.45, 0.3) };
  const phoneKeys: Key<PhonePose>[] = [
    { f: m.buzz, v: P_ASIDE },
    { f: m.buzz + 12, v: P_CALL },
    { f: L.once.e + 2, v: P_CALL },
    { f: m.toPeephole + 18, v: P_SIDE },
    { f: m.peepOut - 1, v: P_SIDE },
    { f: m.peepOut, v: P_ASIDE, cut: true },
    { f: L.inside.s + 10, v: P_ASIDE },
    { f: L.inside.s + 34, v: P_DIP }, // the phone dips
    { f: m.end, v: P_DIP },
  ];
  const pp = track(phoneKeys, f, pmix);
  const buzzing = (f >= m.buzz && f < m.buzz + 16) || (f >= L.downstairs.s - 14 && f < L.downstairs.s - 2);
  const shake = buzzing ? Math.sin(f * 2.6) * 0.004 : 0;
  const phonePos = attach(pp.offset.clone().add(v(shake, 0, 0)));
  const phoneRot = body.clone().multiply(pp.rot).multiply(q(0, 0, shake * 5));

  // --- the right hand
  const guard = (): HandPose => ({
    wrist: attach(v(0.25, -0.56, -0.14)),
    rotation: body.clone().multiply(q(-0.7, 0.2, -0.95)),
    fingers: [1.15, 1.05, 0.65],
    thumb: [0.75, 0.5],
  });
  const raised = (): HandPose => ({
    // a wary, half-open hand held up in front of the chest
    wrist: attach(v(0.2, -0.36, -0.3)),
    rotation: body.clone().multiply(q(-0.2, 0.3, -0.5)),
    fingers: [0.5, 0.45, 0.3],
    thumb: [0.3, 0.3],
    spread: 0.1,
  });
  const nearHandle: HandPose = { ...handOver, wrist: handOver.wrist.clone().add(v(0.05, 0.02, 0.065)) }; // stops short, the lever still in view
  const handKeys: Key<HandPose>[] = [
    { f: 4, v: guard() },
    { f: L.ask.s + 22, v: nearHandle }, // reaching for the handle while you speak...
    { f: m.startle, v: nearHandle }, // ...and held there, not touching
    { f: m.startle + 5, v: handRecoil }, // the echo: snatch it back
    { f: m.startle + 22, v: raised() },
    { f: m.toPeephole + 4, v: raised() },
    { f: m.peepIn - 6, v: handOnDoor },
    { f: m.peepOut - 1, v: handOnDoor },
    { f: m.peepOut, v: raised(), cut: true },
    { f: m.turn + 30, v: raised() },
    { f: m.turn + 50, v: guard() },
    { f: m.end, v: guard() },
  ];
  const right = track(handKeys, f, mixPose);
  const tremble = f >= m.startle + 5 && f < m.startle + 26 ? Math.sin(f * 2.8) * 0.003 * (1 - (f - m.startle - 5) / 21) : 0;
  right.wrist.add(v(tremble, 0, 0));

  // --- the front door handle: turning as Part 1 left it, stopping at the sound of your voice
  const release = 0.62 - 0.24 * smooth((f - 2) / (m.handleStops - 2)); // easing back up...
  const wobble = f < m.handleStops ? Math.sin(f * 0.9) * 0.025 * (1 - f / m.handleStops) : 0;
  const stopped = 0.38; // ...and stopped mid-turn
  const rattleNow = (at: number, len: number) => (f >= at && f < at + len ? Math.sin((f - at) * 2.4) * 0.16 * (1 - (f - at) / len) + 0.1 : 0);
  const handleTurn = f < m.handleStops ? release + wobble : stopped + rattleNow(m.rattle, 22) + rattleNow(m.glance + 6, 26);

  // --- the bedroom door
  const narrowing = smooth((f - (m.turn + 40)) / 95);
  const lastInch = smooth((f - m.glanceBack) / 26);
  const bedroom: BedroomState = {
    open: 0.62 - 0.2 * narrowing + 0.13 * lastInch,
    grip: smooth((f - m.grip) / 34),
  };

  // --- the stranger, seen through the peephole: a step back, a turn, and away to the stairs
  const t = f - m.peepIn;
  const back = smooth((t + 6) / 20);
  const turn = smooth((t - 12) / 20);
  const away = clamp01((t - 28) / 58);
  const gone = away >= 1;
  const stride = t < 14 ? Math.sin(((t + 6) / 20) * Math.PI) * 0.7 : away > 0 ? Math.sin(away * 2.2 * Math.PI * 2) : 0;
  const stranger: StrangerAct | null = gone
    ? null
    : {
        blink: 0,
        tilt: -0.23 * (1 - turn),
        reach: 0,
        breathe: Math.sin(f / 14),
        walk: { x: -1.75 * away, z: -0.28 * back - 0.06 * away, yaw: (-Math.PI / 2) * turn, stride },
      };

  return {
    inPeephole,
    eye,
    look,
    fov: gaze.fov,
    right,
    phonePos,
    phoneRot,
    callLive: f >= m.buzz + 4,
    shoulderR: attach(v(0.2, -0.2, 0.04)),
    shoulderL: attach(v(-0.2, -0.2, 0.04)),
    handleTurn,
    voiceAtDoor: f >= L.echo.s && f < L.echo.e ? 0.32 + 0.2 * Math.sin(f * 1.3) : 0,
    dim: smooth((f - m.lightsDrop) / 22),
    lampFlicker: f >= m.lightsDrop && f < m.lightsDrop + 30 ? 1 : 0,
    bedroom,
    stranger,
    choice: clamp01((f - m.choiceAt) / 8),
    black: f >= m.black,
  };
};
