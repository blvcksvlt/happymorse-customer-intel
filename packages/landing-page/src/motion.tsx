"use client";

import { motion, useReducedMotion, useScroll, useTransform } from "motion/react";
import { useRef, type ReactNode } from "react";
import s from "./motion.module.css";

const settle = [0.2, 0, 0, 1] as const;

/** Fades and lifts its content into place the first time it scrolls into view. */
export function Reveal({ children, className, delay = 0, y = 24 }: { children: ReactNode; className?: string; delay?: number; y?: number }) {
  const reduced = useReducedMotion();
  return <motion.div
    className={className}
    initial={reduced ? false : { opacity: 0, y }}
    whileInView={{ opacity: 1, y: 0 }}
    viewport={{ once: true, margin: "-80px" }}
    transition={{ duration: 0.6, delay, ease: settle }}
  >{children}</motion.div>;
}

/** The product screen starts tilted back and slightly smaller, and settles flat as the page scrolls. */
export function ContainerScroll({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start end", "end start"] });
  const rotateX = useTransform(scrollYProgress, [0, 0.45], [reduced ? 0 : 18, 0]);
  const scale = useTransform(scrollYProgress, [0, 0.45], [reduced ? 1 : 0.94, 1]);
  const y = useTransform(scrollYProgress, [0, 0.45], [reduced ? 0 : 40, 0]);
  return <div ref={ref} className={`${s.perspective} ${className ?? ""}`}>
    <motion.div style={{ rotateX, scale, y }} className={s.tilt}>{children}</motion.div>
  </div>;
}

/** A heading whose words fade in one after another the first time it's seen. Screen readers get the whole sentence. */
export function WordReveal({ text, className, as = "h2", id }: { text: string; className?: string; as?: "h1" | "h2" | "p"; id?: string }) {
  const reduced = useReducedMotion();
  const words = text.split(" ");
  const Tag = as === "h1" ? motion.h1 : as === "p" ? motion.p : motion.h2;
  return <Tag
    id={id}
    className={className}
    aria-label={text}
    initial={reduced ? false : "hidden"}
    whileInView="shown"
    viewport={{ once: true, margin: "-40px" }}
    transition={{ staggerChildren: 0.06 }}
  >
    {words.map((word, index) => <motion.span
      key={index}
      aria-hidden="true"
      className={s.word}
      variants={{ hidden: { opacity: 0, y: 10, filter: "blur(6px)" }, shown: { opacity: 1, y: 0, filter: "blur(0px)" } }}
      transition={{ duration: 0.5, ease: settle }}
    >{word}{index < words.length - 1 ? " " : ""}</motion.span>)}
  </Tag>;
}

/** Slow drifting light behind a coloured band. */
export function Aurora() {
  const reduced = useReducedMotion();
  return <div aria-hidden="true" className={s.aurora}>
    <motion.div className={s.auroraLight} animate={reduced ? undefined : { x: [0, 120, 0], y: [0, 40, 0] }} transition={{ duration: 18, repeat: Infinity, ease: "easeInOut" }} />
    <motion.div className={s.auroraDark} animate={reduced ? undefined : { x: [0, -140, 0], y: [0, -30, 0] }} transition={{ duration: 22, repeat: Infinity, ease: "easeInOut" }} />
  </div>;
}

/** Two pairs of soft beams that sway from the top corners, behind the hero. */
export function Spotlight() {
  const reduced = useReducedMotion();
  const sway = (x: number) => reduced ? undefined : { x: [0, x, 0] };
  const loop = { duration: 7, repeat: Infinity, repeatType: "reverse" as const, ease: "easeInOut" as const };
  return <motion.div aria-hidden="true" className={s.spotlight} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 1.5 }}>
    <motion.div className={s.beamsLeft} animate={sway(100)} transition={loop}><i /><i /><i /></motion.div>
    <motion.div className={s.beamsRight} animate={sway(-100)} transition={loop}><i /><i /><i /></motion.div>
  </motion.div>;
}
