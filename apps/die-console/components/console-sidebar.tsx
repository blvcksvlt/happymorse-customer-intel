"use client";

import { ConsoleIcon, ProductBrandMark, type ConsoleIconName } from "@happymorse/design-system";
import Link from "next/link";
import { usePathname } from "next/navigation";

const navigation: Array<{ label: string; href: string; icon: ConsoleIconName }> = [
  { label: "Overview", href: "/", icon: "overview" },
  { label: "Users", href: "/users", icon: "users" },
  { label: "Invite codes", href: "/invite-codes", icon: "invites" },
  { label: "Prompts", href: "/prompts", icon: "prompts" },
  { label: "Models", href: "/models", icon: "models" },
  { label: "Playground", href: "/playground", icon: "playground" },
  { label: "Runs", href: "/runs", icon: "runs" },
  { label: "Policies", href: "/policies", icon: "policies" },
];

export function ConsoleSidebar() {
  const pathname = usePathname();
  return (
    <aside className="die-sidebar">
      <div className="die-brand">
        <div className="die-brand-logo"><span className="die-brand-mark"><ProductBrandMark /></span><span>Happy Morse</span></div>
        <div className="die-brand-copy"><b>DIE</b><small>(Decision Intelligence Engine)</small></div>
      </div>
      <p className="die-nav-label">Control plane</p>
      <nav aria-label="DIE Console">
        {navigation.map(({ label, href, icon }) => {
          const active = href === "/" ? pathname === href : pathname.startsWith(href);
          return <Link key={href} href={href} className={active ? "active" : undefined} aria-current={active ? "page" : undefined}><ConsoleIcon name={icon} /><span>{label}</span></Link>;
        })}
      </nav>
      <div className="die-sidebar-context"><b>System operational</b><p>Changes here affect intelligence behavior across Happy Morse.</p></div>
      <div className="die-owner">
        <span className="die-owner-avatar">O</span>
        <div className="die-owner-copy"><span>Owner</span><small>Private console</small></div>
        <form action="/api/auth/logout" method="post"><button type="submit" title="Log out" aria-label="Log out"><ConsoleIcon name="logout" /></button></form>
      </div>
    </aside>
  );
}
