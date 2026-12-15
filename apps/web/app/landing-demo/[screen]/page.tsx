import type { Metadata } from "next";
import { notFound } from "next/navigation";
import DemoApp from "@/components/landing-demo/demo-app";
import { demoScreens, type DemoScreen } from "@/components/landing-demo/screens";

// The landing page's product tour: real workspace screens running on a made-up workspace.
export const metadata: Metadata = { title: "Product tour", robots: { index: false, follow: false } };

// The frame shows a fixed 1440×900 window: no scrollbars anywhere, each new screen fades in, and the
// screen works on its own. In the open document, the revise and send controls sit above the text so
// they are in view.
const demoStyles = `
html, body { overflow: hidden !important; }
* { scrollbar-width: none !important; }
*::-webkit-scrollbar { display: none !important; }
[data-demo-screen] { animation: hm-demo-in .45s ease both; }
@keyframes hm-demo-in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
.hm-document-modal .artifact-workspace { display: flex; flex-direction: column; }
.hm-document-modal .artifact-edit-actions, .hm-document-modal .hm-send { order: -1; width: min(820px, 100%); margin: 0 auto 16px; }
@media (prefers-reduced-motion: reduce) { [data-demo-screen] { animation: none; } .hm-document-modal .artifact-workspace { display: flex; flex-direction: column; }
.hm-document-modal .artifact-edit-actions, .hm-document-modal .hm-send { order: -1; width: min(820px, 100%); margin: 0 auto 16px; }
`;

export function generateStaticParams() {
  return demoScreens.map((screen) => ({ screen }));
}

export default async function LandingDemoPage({ params }: { params: Promise<{ screen: string }> }) {
  const { screen } = await params;
  if (!(demoScreens as readonly string[]).includes(screen)) notFound();
  return <>
    <style>{demoStyles}</style>
    <DemoApp screen={screen as DemoScreen} />
  </>;
}
