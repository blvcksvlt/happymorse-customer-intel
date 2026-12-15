// The screens of the landing page's product tour, each served at /landing-demo/<screen>.
export const demoScreens = ["home", "feedback", "problems", "inbox", "document", "backlog"] as const;
export type DemoScreen = (typeof demoScreens)[number];
