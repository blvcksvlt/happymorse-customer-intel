import React from "react";
import ForgeReconciler, { Box, xcss } from "@forge/react";
import { NavigationTarget, router } from "@forge/bridge";
import { SetupPage } from "./app/setup";
import { NoticeBar } from "./app/ui";

// Jira's Get started page for Happy Morse (Manage apps → Get started), shown right after install.
// The same setup the app shows the first time an admin opens it.

const page = xcss({ paddingBlock: "space.300", paddingInline: "space.400" });

function App() {
  return (
    <Box xcss={page}>
      <NoticeBar />
      <SetupPage onDone={() => { void router.navigate({ target: NavigationTarget.Module, moduleKey: "happymorse-app" }); }} />
    </Box>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
