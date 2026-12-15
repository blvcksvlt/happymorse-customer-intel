"use client";

import { useEffect, useRef } from "react";

const focusable = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

// Dialogs can stack (a send dialog over a document); only the topmost one handles keys.
const openDialogs: symbol[] = [];

// Modal behaviour every dialog needs: focus moves into the dialog, Tab stays inside it, Escape closes it
// (unless work is in progress), and focus returns to whatever opened it.
export function useDialog<T extends HTMLElement>(onClose: () => void, options: { busy?: boolean } = {}) {
  const ref = useRef<T>(null);
  const close = useRef(onClose);
  const busy = useRef(options.busy);
  close.current = onClose;
  busy.current = options.busy;

  useEffect(() => {
    const id = Symbol("dialog");
    openDialogs.push(id);
    document.body.classList.add("hm-modal-open");
    const opener = document.activeElement as HTMLElement | null;
    const dialog = ref.current;
    // Start on the first field when there is one; otherwise on the dialog itself so its title is announced.
    const first = dialog?.querySelector<HTMLElement>("[data-autofocus]") ?? dialog?.querySelector<HTMLElement>("input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled])");
    (first ?? dialog)?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (!ref.current || openDialogs[openDialogs.length - 1] !== id) return;
      if (event.key === "Escape" && !busy.current) {
        event.stopPropagation();
        close.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = [...ref.current.querySelectorAll<HTMLElement>(focusable)].filter((item) => item.offsetParent !== null);
      if (items.length === 0) return;
      const [head, tail] = [items[0]!, items[items.length - 1]!];
      if (event.shiftKey && document.activeElement === head) { event.preventDefault(); tail.focus(); }
      else if (!event.shiftKey && document.activeElement === tail) { event.preventDefault(); head.focus(); }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      const index = openDialogs.indexOf(id);
      if (index >= 0) openDialogs.splice(index, 1);
      if (openDialogs.length === 0) document.body.classList.remove("hm-modal-open");
      if (opener && document.contains(opener)) opener.focus();
    };
  }, []);

  return ref;
}
