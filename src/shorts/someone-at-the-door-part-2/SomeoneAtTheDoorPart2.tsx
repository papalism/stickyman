import React, { useLayoutEffect } from "react";
import { ThreeCanvas } from "@remotion/three";
import { useThree } from "@react-three/fiber";
import { AbsoluteFill, Html5Audio, Sequence, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import * as THREE from "three";
import "@fontsource/fredoka/700.css";
import { Captions } from "../../components/Captions";
import type { Caption, Timing } from "../../lib/timing";
import { Apartment } from "../someone-at-the-door/Apartment";
import { Arm } from "../someone-at-the-door/Hands";
import { Hallway, PEEPHOLE_CAMERA } from "../someone-at-the-door/Hallway";
import { Phone, phoneGrip, type PhoneScreen } from "../someone-at-the-door/Phone";
import { PeepholeMask } from "../someone-at-the-door/StrangerPreview";
import { marksFrom, stateAt, type Marks } from "./rig";

/**
 * "Someone at the Door" - Part 2. It follows SPEAK: you call through the door, the stranger answers
 * with your own words in your own voice, and then the same voice comes from inside the apartment.
 * Same apartment, rigs, phone and stranger as Part 1.
 */

const HIGHLIGHT = ["once", "away", "downstairs", "again"];
const FONT = "Fredoka, sans-serif";
const ECHO = "#9ff0df"; // captions for the voice that is not yours
const ALEX = "#ffd98a";

const Camera: React.FC<{ eye: THREE.Vector3; look: THREE.Vector3; fov: number }> = ({ eye, look, fov }) => {
  const { camera } = useThree();
  useLayoutEffect(() => {
    const cam = camera as THREE.PerspectiveCamera;
    cam.position.copy(eye);
    cam.fov = fov;
    cam.near = 0.03;
    cam.far = 30;
    cam.lookAt(look);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }, [camera, eye, look, fov]);
  return null;
};

/** Door hardware, the phone, footsteps and room tone - all well under the voices. */
const Sound: React.FC<{ m: Marks }> = ({ m }) => {
  const frame = useCurrentFrame();
  const L = m.line;
  const one = (at: number, file: string, volume: number, frames = 24) => (
    <Sequence key={`${file}${at}`} from={Math.max(0, at)} durationInFrames={frames} layout="none">
      <Html5Audio src={staticFile(`sfx/${file}.wav`)} volume={volume} />
    </Sequence>
  );
  // The low pulse under the first half stops dead when he walks out of view, and never comes back.
  const pulse = frame < m.peepIn + 78 ? 0.1 * Math.min(1, frame / 20) * Math.min(1, Math.max(0, (m.peepIn + 78 - frame) / 10)) : 0;
  return (
    <>
      <Html5Audio src={staticFile("sfx/room.wav")} loop volume={frame >= m.black ? 0 : 0.07} />
      <Html5Audio src={staticFile("sfx/heartbeat.wav")} loop volume={pulse} />
      {/* the handle easing back, then stopping with a click */}
      {one(2, "rattle", 0.12, 22)}
      {one(m.handleStops, "click", 0.22, 8)}
      {one(m.buzz, "buzz", 0.45, 14)}
      {/* his footsteps through the door, each one fainter */}
      {m.strangerSteps.map((at, i) => {
        // under the narrator they stay low; once he has finished they are the only sound, fading out
        const spoken = at >= L.watch.s - 4 && at < L.watch.e + 2;
        return one(at, "footstep_far", spoken ? 0.07 : ([0.34, 0.2, 0.18, 0.16, 0.14, 0.09, 0.05][i] ?? 0.05), 9);
      })}
      {/* inside: the bedroom door, the phone, the handle behind you */}
      {one(m.turn + 52, "creak", 0.16, 38)}
      {one(L.downstairs.s - 14, "buzz", 0.3, 12)}
      {one(m.rattle, "rattle", 0.5, 22)}
      {one(m.glance + 6, "rattle", 0.42, 22)}
      {one(m.glanceBack + 2, "creak", 0.22, 38)}
    </>
  );
};

const ChoiceCard: React.FC<{ show: number; frame: number; at: number }> = ({ show, frame, at }) => {
  if (show <= 0) return null;
  const pop = (delay: number) => {
    const t = Math.max(0, Math.min(1, (frame - at - delay) / 7));
    return 1 - Math.pow(1 - t, 3);
  };
  const button = (lines: string[], delay: number, top: number, bg: string) => (
    <div
      style={{
        position: "absolute",
        left: 70,
        right: 200,
        top,
        height: 250,
        borderRadius: 44,
        background: bg,
        border: "10px solid #16110f",
        boxShadow: "0 14px 0 #16110f",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        fontFamily: FONT,
        fontWeight: 700,
        fontSize: 82,
        lineHeight: 1.08,
        color: "#16110f",
        opacity: pop(delay),
        transform: `scale(${0.82 + 0.18 * pop(delay)})`,
      }}
    >
      {lines.map((l) => (
        <div key={l}>{l}</div>
      ))}
    </div>
  );
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ background: "linear-gradient(rgba(10,8,12,0.88) 0%, rgba(10,8,12,0.8) 38%, rgba(10,8,12,0.1) 47%, rgba(10,8,12,0) 100%)", opacity: show }} />
      {button(["CHECK THE", "BEDROOM"], 2, 230, "#ffd23f")}
      {button(["STAY BY THE", "FRONT DOOR"], 9, 520, "#f4f1ea")}
    </AbsoluteFill>
  );
};

export const SomeoneAtTheDoorPart2: React.FC<{ timing: Timing }> = ({ timing }) => {
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  if (timing.lines.length === 0) return <AbsoluteFill style={{ backgroundColor: "black" }} />;
  const m = marksFrom(timing, fps, durationInFrames);
  const s = stateAt(frame, m);
  const speakerOf = Object.fromEntries(timing.lines.map((l) => [l.id, (l as { speaker?: string }).speaker ?? "narrator"]));
  const tint = (c: Caption) => (c.line && speakerOf[c.line] === "echo" ? ECHO : c.line && speakerOf[c.line] === "alex" ? ALEX : undefined);
  const seconds = Math.max(0, Math.floor((frame - m.buzz) / fps) + 41);
  const screen: PhoneScreen = s.callLive
    ? { kind: "call", pulse: 1, connected: true, timer: `00:${String(seconds % 60).padStart(2, "0")}` }
    : { kind: "message", texts: ["I'm outside.", "Whatever you do, keep the door locked."] };
  const label = Math.min(1, frame / 6) * Math.min(1, Math.max(0, (78 - frame) / 12));

  if (s.black) return <AbsoluteFill style={{ backgroundColor: "black" }} />;
  return (
    <AbsoluteFill style={{ backgroundColor: "#07090f" }}>
      <AbsoluteFill style={{ transform: s.inPeephole ? "translateY(-110px)" : undefined }}>
        <ThreeCanvas width={width} height={height} shadows camera={{ fov: 76, position: [0, 1.6, 3] }} gl={{ antialias: true }}>
          {s.inPeephole ? (
            <>
              <Camera eye={PEEPHOLE_CAMERA.eye} look={PEEPHOLE_CAMERA.look} fov={PEEPHOLE_CAMERA.fov} />
              <Hallway frame={frame} act={s.stranger} stairwell />
            </>
          ) : (
            <>
              <Camera eye={s.eye} look={s.look} fov={s.fov} />
              <Apartment frame={frame} handleTurn={s.handleTurn} knock={s.voiceAtDoor} knockY={1.45} dim={s.dim} lampFlicker={s.lampFlicker} bedroom={s.bedroom} />
              <Arm shoulder={s.shoulderR} pose={s.right} />
              <Arm shoulder={s.shoulderL} pose={phoneGrip(s.phonePos, s.phoneRot)} left />
              <Phone position={s.phonePos} rotation={s.phoneRot} screen={screen} />
            </>
          )}
        </ThreeCanvas>
        {s.inPeephole && <PeepholeMask />}
      </AbsoluteFill>

      {/* a small label over the opening action */}
      {label > 0 && (
        <div
          style={{
            position: "absolute",
            left: 60,
            top: 190,
            padding: "10px 26px 14px",
            borderRadius: 22,
            background: "rgba(13,15,22,0.82)",
            color: "#ffd23f",
            fontFamily: FONT,
            fontWeight: 700,
            fontSize: 46,
            letterSpacing: 3,
            opacity: label,
          }}
        >
          PART 2
        </div>
      )}

      <ChoiceCard show={s.choice} frame={frame} at={m.choiceAt} />
      <Html5Audio src={staticFile(timing.audio)} volume={1} />
      <Sound m={m} />
      {s.choice <= 0 && <Captions captions={timing.captions} highlight={HIGHLIGHT} tint={tint} />}
    </AbsoluteFill>
  );
};
