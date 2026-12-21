import React, { useCallback, useEffect, useState } from "react";
import ForgeReconciler, { Box, Button, EmptyState, Inline, SectionMessage, Spinner, Stack, Text, xcss } from "@forge/react";
import { call } from "../call";
import type { WorkspaceSnapshot } from "../../shared/contracts";
import { WorkspaceContext, callMaybeJob, sections, useRoute, type ActingUser, type Request, type Workspace } from "./workspace";
import { HomePage } from "./home";
import { InboxPage } from "./inbox";
import { FeedbackPage } from "./feedback";
import { ProblemsPage } from "./problems";
import { BacklogPage } from "./backlog";
import { HistoryPage } from "./history";
import { ArtifactsPage } from "./documents";
import { SettingsPage } from "./settings";
import { SetupPage } from "./setup";
import { Btn, NoticeBar } from "./ui";

// Happy Morse in Jira: the whole product (Home, Decision Inbox, Customer Feedback, Product Backlog, Artifacts,
// Settings) as one Jira app with Jira's own sidebar, built from Atlassian components. Customer problems live
// in the Decision Inbox; the old Customer Problems and Decision History links still open. The Happy Morse
// service does the analysis; this page shows it and acts on it.

const page = xcss({ paddingBlock: "space.300", paddingInline: "space.400", maxWidth: "1280px" });
const loading = xcss({ paddingBlock: "space.1000" });

type Loaded = { snapshot: WorkspaceSnapshot; siteUrl: string; user: ActingUser; setupDone?: boolean };

function App() {
  const { route, id, navigate } = useRoute();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState("");
  const [setupClosed, setSetupClosed] = useState(false);

  const refresh = useCallback(async () => {
    const result = await call<Loaded & { error?: string }>("getWorkspace");
    if (result.error) throw new Error(result.error);
    setLoaded(result);
    setError("");
  }, []);

  useEffect(() => {
    refresh().catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Happy Morse could not load. Try again."));
  }, [refresh]);

  // While new feedback is being organized, check back every 20 seconds so the pages fill in on their own.
  useEffect(() => {
    if (!loaded?.snapshot.organizing.active) return;
    const timer = setTimeout(() => { refresh().catch(() => undefined); }, 20_000);
    return () => clearTimeout(timer);
  }, [loaded, refresh]);

  const request = useCallback<Request>(async (body, extra = {}) => callMaybeJob<Record<string, unknown>>("runAction", { body, ...extra }), []);

  if (error && !loaded) {
    return (
      <Box xcss={page}>
        <SectionMessage appearance="error" title="Happy Morse could not load">
          <Text>{error}</Text>
          <Inline><Btn onClick={() => { setError(""); refresh().catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Try again.")); }}>Try again</Btn></Inline>
        </SectionMessage>
      </Box>
    );
  }
  if (!loaded) {
    return (
      <Box xcss={page}>
        <Box xcss={loading}>
          <Stack space="space.150" alignInline="center">
            <Spinner size="large" label="Loading" />
            <Text color="color.text.subtle">{`Loading ${sections.find((section) => section.route === route)?.label ?? "Happy Morse"}…`}</Text>
          </Stack>
        </Box>
      </Box>
    );
  }

  const workspace: Workspace = { snapshot: loaded.snapshot, user: loaded.user, siteUrl: loaded.siteUrl, refresh, request, navigate };
  // A new install opens on setup instead of Home: an admin, setup not finished, and no feedback yet.
  // Sites that already have feedback (including the sample) never see it.
  const showSetup = !setupClosed && !loaded.setupDone && loaded.user.admin && loaded.snapshot.feedback.length === 0
    && !["inbox", "feedback", "problems", "backlog", "artifacts", "history", "settings"].includes(route);
  return (
    <WorkspaceContext.Provider value={workspace}>
      <Box xcss={page}>
        <NoticeBar />
        {showSetup ? <SetupPage doneLabel="Open the Decision Inbox" onDone={() => { setSetupClosed(true); navigate("inbox"); void refresh().catch(() => undefined); }} />
          : route === "inbox" ? <InboxPage selectedId={id} />
          : route === "feedback" ? <FeedbackPage selectedId={id} />
            : route === "problems" ? <ProblemsPage selectedId={id} />
              : route === "backlog" ? <BacklogPage selectedId={id} />
                : route === "artifacts" ? <ArtifactsPage selectedId={id} />
                  : route === "history" ? <HistoryPage />
                    : route === "settings" ? <SettingsPage />
                      : <HomePage />}
      </Box>
    </WorkspaceContext.Provider>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
