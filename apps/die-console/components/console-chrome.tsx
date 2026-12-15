import { type ReactNode } from "react";
import { ConsoleSidebar } from "./console-sidebar";

export function ConsoleChrome({ children }: { children: ReactNode }) {
  return <div className="die-console-shell" data-color-theme="carbon-blueprint">
    <a className="hm-skip-link" href="#die-main-content">Skip to content</a>
    <ConsoleSidebar />
    <main id="die-main-content" tabIndex={-1} className="die-main">{children}</main>
  </div>;
}
