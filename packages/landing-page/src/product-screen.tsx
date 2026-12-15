"use client";

import { useEffect, useRef, useState } from "react";
import s from "./product-screen.module.css";

/** The real workspace runs at this size inside the frame; the frame scales it to fit. */
const WIDTH = 1440;
const HEIGHT = 900;

export type ProductScreenName = "home" | "feedback" | "problems" | "inbox" | "document" | "backlog";

/**
 * One screen of the product tour: the actual Happy Morse workspace (served at /landing-demo/<screen>
 * with a made-up workspace), shown in a frame and scaled down, so phones see the desktop screen in
 * miniature. It plays its short interaction while it is on screen (real work happening in it). Visitors can't click into it;
 * screen readers get a summary instead.
 */
export function ProductScreen({ screen, label }: { screen: ProductScreenName; label: string }) {
  const outer = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const visible = useRef(false);
  const [scale, setScale] = useState(0);

  useEffect(() => {
    const element = outer.current;
    if (!element) return;
    const update = () => setScale(element.clientWidth / WIDTH);
    const resize = new ResizeObserver(update);
    resize.observe(element);
    update();
    const post = (message: string) => frame.current?.contentWindow?.postMessage(message, window.location.origin);
    const seen = new IntersectionObserver(([entry]) => {
      visible.current = Boolean(entry?.isIntersecting);
      post(visible.current ? "hm-demo:play" : "hm-demo:pause");
    }, { threshold: 0.35 });
    seen.observe(element);

    return () => { resize.disconnect(); seen.disconnect(); };
  }, []);

  function onLoad() {
    if (visible.current) frame.current?.contentWindow?.postMessage("hm-demo:play", window.location.origin);
  }

  return <figure className={s.frame} role="img" aria-label={label}>
    <div ref={outer} className={s.viewport}>
      <iframe
        ref={frame}
        src={`/landing-demo/${screen}`}
        title={label}
        aria-hidden="true"
        tabIndex={-1}
        scrolling="no"
        inert
        onLoad={onLoad}
        style={{ width: WIDTH, height: HEIGHT, transform: `scale(${scale})` }}
      />
    </div>
  </figure>;
}
