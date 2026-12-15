"use client";

import { useAuth } from "@clerk/nextjs";
import { ProductBrandMark } from "@happymorse/design-system";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { MotionConfig } from "motion/react";
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { InviteForm } from "./invite-form";
import { Aurora, Reveal, WordReveal } from "./motion";
import styles from "./landing-page.module.css";

/*
 * The public site's frame: top bar, numbered feature sections, the closing call to action and the
 * footer. Laid out like the paypertool site, in Happy Morse's colours and type.
 */

const SUPPORT = "radio@happymorse.com";

function Brand({ className }: { className?: string }) {
  return <Link href="/" className={`${styles.brand} ${className ?? ""}`} aria-label="Happy Morse home">
    <ProductBrandMark className={styles.brandMark} />
    <span>Happy Morse</span>
  </Link>;
}

/** Signed in? Until Clerk has checked, visitors see the signed-out actions, so the buttons are always there. */
function useSignedIn() {
  const { isLoaded, isSignedIn } = useAuth();
  return isLoaded && Boolean(isSignedIn);
}

/**
 * The main call to action: Start free for visitors, Open workspace for people already signed in.
 * `signedInOnly` shows nothing to visitors (under the hero's invite form, where the form is their way in).
 */
export function AuthPrimaryAction({ className, arrow = false, signedInOnly = false }: { className?: string; arrow?: boolean; signedInOnly?: boolean }) {
  const signedIn = useSignedIn();
  const tail = arrow ? <span aria-hidden="true">→</span> : null;
  if (signedIn) return <a className={className ?? styles.button} href="/home">Open workspace {tail}</a>;
  return signedInOnly ? null : <Link className={className ?? styles.button} href="/sign-up">Start free {tail}</Link>;
}

// Shows "Try the demo" when the shared demo workspace is configured (see apps/web/app/demo/route.ts).
const demoEnabled = process.env.NEXT_PUBLIC_DEMO_ENABLED === "true";

function HeaderActions() {
  const signedIn = useSignedIn();
  return signedIn
    ? <a className={styles.button} href="/home">Open workspace</a>
    : <>
      <Link className={`${styles.button} ${styles.ghost} ${styles.login}`} href="/sign-in">Login</Link>
      {demoEnabled && <a className={`${styles.button} ${styles.ghost}`} href="/demo">Try the demo</a>}
      <Link className={styles.button} href="/sign-up">Start free</Link>
    </>;
}

/** While the menu is open: Escape closes it and returns focus to its button, and so does a press anywhere else. */
function useDismiss(open: boolean, root: React.RefObject<HTMLElement | null>, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      close();
      root.current?.querySelector<HTMLButtonElement>("button")?.focus();
    };
    const onPointer = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) close(); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointer);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("pointerdown", onPointer); };
  }, [open, root, close]);
}

function MobileAccount({ onChoose }: { onChoose: () => void }) {
  const signedIn = useSignedIn();
  return signedIn
    ? <a href="/home" onClick={onChoose}>Open workspace</a>
    : <><Link href="/sign-in" onClick={onChoose}>Login</Link>{demoEnabled && <a href="/demo" onClick={onChoose}>Try the demo</a>}<Link href="/sign-up" onClick={onChoose}>Start free</Link></>;
}

/** Phones have no room for the links in the bar: a menu button opens them underneath it. */
function MobileMenu() {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const id = useId();
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, root, close);
  return <div ref={root} className={styles.mobileMenu}>
    <button type="button" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} aria-controls={id} onClick={() => setOpen((current) => !current)}>
      <svg viewBox="0 0 20 20" aria-hidden="true">{open ? <path d="M5 5l10 10M15 5L5 15" /> : <path d="M3 6h14M3 10h14M3 14h14" />}</svg>
    </button>
    <div id={id} className={styles.mobilePanel} data-open={open ? "true" : "false"}>
      <Link href="/documentation" onClick={close}>User guide</Link>
      <MobileAccount onChoose={close} />
    </div>
  </div>;
}

function Nav() {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return <header className={styles.siteHeader} data-scrolled={scrolled ? "true" : "false"}>
    <nav aria-label="Main" className={styles.headerInner}>
      <Brand className={styles.headerBrand} />
      <div className={styles.primaryNav}>
        <Link href="/documentation" className={styles.navLink}>User guide</Link>
      </div>
      <div className={styles.headerActions}>
        <HeaderActions />
        <MobileMenu />
      </div>
    </nav>
  </header>;
}

/** Numbered, then the headline and its one line, then the screen at full width. */
export function Feature({ n, eyebrow, title, body, children }: { n: number; eyebrow: string; title: string; body: ReactNode; children: ReactNode }) {
  return <section className={styles.feature}>
    <Reveal className={styles.featureIntro}>
      <p className={styles.featureEyebrow}><span>{n}</span>{eyebrow}</p>
      <h3>{title}</h3>
      <p className={styles.featureBody}>{body}</p>
    </Reveal>
    <Reveal delay={0.1} className={styles.featureScreen}>{children}</Reveal>
  </section>;
}

export function Closing() {
  return <section className={styles.closing} aria-labelledby="closing-title">
    <Aurora />
    <div aria-hidden="true" className={styles.closingGrid} />
    <Reveal className={styles.closingInner}>
      <WordReveal id="closing-title" text="Know what to build next." />
      <p>Bring customer feedback together and turn it into a clear plan for your team.</p>
      <div className={styles.closingForm}><InviteForm tone="brand" /></div>
      <div className={styles.closingActions}>
        <AuthPrimaryAction className={styles.closingPrimary} arrow />
        <Link className={styles.closingGuide} href="/documentation">Read the user guide</Link>
      </div>
    </Reveal>
  </section>;
}

function Footer() {
  return <footer className={styles.siteFooter}>
    <div className={styles.footerInner}>
      <div className={styles.footerBrand}>
        <Brand />
        <p>Turn customer signals into features they love.</p>
      </div>
      <div className={styles.footerGroup}>
        <p>Product</p>
        <ul><li><Link href="/documentation">User guide</Link></li></ul>
      </div>
      <div className={styles.footerGroup}>
        <p>Get in touch</p>
        <ul><li><a href={`mailto:${SUPPORT}`}>{SUPPORT}</a></li></ul>
      </div>
    </div>
    {/* The wordmark as a sign-off, on the same squared grid as the hero. */}
    <div className={styles.footerWordmark} aria-hidden="true"><span>Happy Morse</span></div>
    <div className={styles.footerBottom}><span>© 2026 Happy Morse</span></div>
  </footer>;
}

export function PublicSiteFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return <MotionConfig reducedMotion="user">
    <div className={styles.site} data-path={pathname}>
      <a className={styles.skipLink} href="#public-content">Skip to content</a>
      <Nav />
      <main id="public-content">{children}</main>
      <Footer />
    </div>
  </MotionConfig>;
}
