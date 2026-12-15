"use client";

import Link from "next/link";
import { motion, useReducedMotion, useScroll, useTransform } from "motion/react";
import { useEffect } from "react";
import { InviteForm } from "./invite-form";
import { ContainerScroll, Reveal, Spotlight, WordReveal } from "./motion";
import { ProductScreen } from "./product-screen";
import { AuthPrimaryAction, Closing, Feature, PublicSiteFrame } from "./public-site";
import s from "./home.module.css";

/* The copy on this page is the earlier landing page's, word for word. */

/* ---------------- Hero ---------------- */

function Hero() {
  const reduced = useReducedMotion();
  const { scrollY } = useScroll();
  const fade = useTransform(scrollY, [0, 400], [1, reduced ? 1 : 0.35]);
  const rise = (delay: number, y = 12) => ({ initial: reduced ? false : { opacity: 0, y }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.7, delay } });
  return <section className={s.hero} aria-labelledby="hero-title">
    <div aria-hidden="true" className={s.heroBackdrop}><Spotlight /><div className={s.heroGrid} /></div>
    <motion.div style={{ opacity: fade }} className={s.heroCopy}>
      <motion.p className={s.heroWordmark} aria-hidden="true" initial={reduced ? false : { opacity: 0, y: 24, filter: "blur(8px)" }} animate={{ opacity: 1, y: 0, filter: "blur(0px)" }} transition={{ duration: 0.8, ease: [0.2, 0, 0, 1] }}>Happy Morse</motion.p>
      <motion.h1 id="hero-title" className={s.heroTagline} {...rise(0.25, 16)}>Turn customer signals into features they love.</motion.h1>
      <motion.p className={s.heroDescription} {...rise(0.4)}>Happy Morse brings customer feedback and product work into one place. See what customers need, decide what to build next, and give your team a clear plan to make it happen.</motion.p>
      <motion.div className={s.heroForm} {...rise(0.55)}><InviteForm /></motion.div>
      <motion.div className={s.heroActions} {...rise(0.65, 8)}><AuthPrimaryAction className={s.heroLink} arrow signedInOnly /></motion.div>
    </motion.div>
    <ContainerScroll className={s.heroScreen}>
      <ProductScreen screen="home" label="The Happy Morse home screen for a product team: 3 questions need a decision, 12 customer reports from 7 companies, 4 customer problems, and a chart of the companies reporting each problem over time." />
    </ContainerScroll>
  </section>;
}

/* ---------------- How it works ---------------- */

function HowItWorks() {
  return <div id="how-it-works" className={s.product}>
    <Reveal className={s.productIntro}>
      <WordReveal id="how-title" text="Feedback in. A clear plan out." />
      <p>Follow a customer problem from the first piece of feedback to a plan your team can build from.</p>
    </Reveal>
    <Feature n={1} eyebrow="Feedback" title="Bring feedback in" body="CSV · conversations · Intercom · Slack · Notion">
      <ProductScreen screen="feedback" label="Customer Feedback: a new report arrives at the top of the list, Happy Morse reads it and files it under its customer problem and the linked Linear issue." />
    </Feature>
    <Feature n={2} eyebrow="Problem" title="Group the same issue" body="Original messages stay attached">
      <ProductScreen screen="problems" label="Customer Problems: the new report raises the impact of “CSV imports do not finish” from 70 to 74, then the problem opens to show why it matters now and what customers said." />
    </Feature>
    <Feature n={3} eyebrow="Decision" title="Choose what happens" body="Commit · not now · decline">
      <ProductScreen screen="inbox" label="The Decision Inbox: the question about CSV imports opens with the evidence and a customer quote, and is committed." />
    </Feature>
    <Feature n={4} eyebrow="Documents" title="Create product artifacts" body="PRD · stories · criteria · briefs · bug reports">
      <ProductScreen screen="document" label="A PRD for “CSV imports do not finish” is revised with AI to add success metrics, approved, and offered to send to Linear or Jira." />
    </Feature>
    <Feature n={5} eyebrow="Delivery" title="Send approved work" body="Linear · Jira · Notion">
      <ProductScreen screen="backlog" label="The Product Backlog: the Linear issue NW-142 opens and its customer evidence is shared to Linear." />
    </Feature>
  </div>;
}

/* ---------------- Questions ---------------- */

function Questions() {
  return <section id="faq" className={s.faq} aria-labelledby="faq-title">
    <Reveal><WordReveal id="faq-title" text="Before you get started" /></Reveal>
    <Reveal delay={0.1} className={s.faqList}>
      <details><summary>What is Happy Morse?</summary><p>Happy Morse brings customer feedback and product work into one place. It groups feedback about the same problem and helps your team decide what to build next.</p></details>
      <details><summary>How does it fit into our current process?</summary><p>Review customer feedback alongside the work your team is already doing. Once you decide what to tackle, Happy Morse helps turn that decision into a clear plan.</p></details>
      <details><summary>Can we read the original feedback?</summary><p>Yes. You can read the original messages alongside each issue or request, so you can see what customers said and understand the context.</p></details>
      <details><summary>How do we get started?</summary><p>The <Link href="/documentation">user guide</Link> shows you how to bring in feedback, review it, and plan your next steps.</p></details>
    </Reveal>
  </section>;
}

/** The public landing page. */
export function LandingPage() {
  // Invite links from DIE Console land here as /#invite-code=HM-XXXXXX. The code is kept for the
  // invite screen shown after sign-up, and removed from the address bar.
  useEffect(() => {
    const match = window.location.hash.match(/^#invite-code=(HM-?[A-Z0-9]{6})$/i);
    if (!match) return;
    const entered = decodeURIComponent(match[1]!).toUpperCase();
    const code = /^HM[A-Z0-9]{6}$/.test(entered) ? `HM-${entered.slice(2)}` : entered;
    window.sessionStorage.setItem("hm_invite_code", code);
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
  }, []);
  // Section links from other pages (/#how-it-works, /#faq) scroll to their section, then the hash is
  // dropped so reopening the page starts at the hero.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id !== "how-it-works" && id !== "faq") return;
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    document.getElementById(id)?.scrollIntoView({ block: "start" });
  }, []);

  return <PublicSiteFrame>
    <div className={s.home}>
      <Hero />
      <HowItWorks />
      <Questions />
      <Closing />
    </div>
  </PublicSiteFrame>;
}
