import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Show } from "@clerk/nextjs";
import Link from "next/link";
import { ProductBrandMark } from "@happymorse/design-system";
import DocumentationSearch from "./documentation-search";
import "@happymorse/design-system/documentation.css";

export const metadata: Metadata = {
  title: "User Guide",
  description: "A plain-language guide to setting up Happy Morse, importing feedback, making product decisions, creating documents, and connecting your tools.",
};

const sectionGroups = [
  { label: "Start here", items: [
    { id: "overview", label: "What Happy Morse does" },
    { id: "access", label: "Sign up and invite access" },
    { id: "getting-started", label: "Getting started" },
    { id: "home", label: "Home and analytics" },
    { id: "navigation", label: "Finding your way around" },
  ] },
  { label: "Core workflow", items: [
    { id: "decision-inbox", label: "Decision Inbox" },
    { id: "customer-feedback", label: "Customer Feedback" },
    { id: "customer-problems", label: "Customer Problems" },
    { id: "impact", label: "Impact score and trend" },
    { id: "product-backlog", label: "Product Backlog" },
  ] },
  { label: "Deliver and learn", items: [
    { id: "documents", label: "Documents" },
    { id: "sending-work", label: "Sending work to your tools" },
    { id: "decision-history", label: "Decision History" },
    { id: "integrations", label: "Integrations" },
    { id: "walkthroughs", label: "Guided walkthroughs" },
  ] },
  { label: "Help", items: [
    { id: "routines", label: "Everyday routines" },
    { id: "glossary", label: "What the labels mean" },
    { id: "troubleshooting", label: "FAQs and troubleshooting" },
  ] },
] as const;

function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="doc-table-wrap">
      <table className="doc-table">
        <thead><tr>{head.map((cell) => <th key={cell} scope="col">{cell}</th>)}</tr></thead>
        <tbody>{rows.map((row, index) => <tr key={index}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

function Faq({ items }: { items: Array<{ question: string; answer: ReactNode }> }) {
  return (
    <div className="doc-faq">
      {items.map((item) => (
        <details key={item.question}>
          <summary>{item.question}</summary>
          <div>{item.answer}</div>
        </details>
      ))}
    </div>
  );
}

export default function DocumentationPage() {
  return (
    <div id="documentation-root" className="doc-page" data-color-theme="studio-green">
      <header className="doc-top">
        <div className="doc-top-inner">
          <Link href="/" className="brand doc-brand" aria-label="Happy Morse home"><ProductBrandMark /><span>Happy Morse</span><small>User guide</small></Link>
          <DocumentationSearch />
          <div className="doc-top-actions">
            <Show when="signed-out">
              <Link className="text-link" href="/sign-in">Log in</Link>
              <Link className="button button-small" href="/sign-up">Start free</Link>
            </Show>
            <Show when="signed-in">
              <a className="button button-small" href="/home">Open workspace</a>
            </Show>
          </div>
        </div>
      </header>

      <div className="doc-hero">
        <p className="doc-eyebrow">Happy Morse user guide</p>
        <h1>Everything you need to use Happy Morse</h1>
        <p>
          Start here if you are new, or jump straight to the task you want to complete. This guide uses the
          same words as the product and explains what every section does, what its main controls change, and
          what happens next.
        </p>
        <nav className="doc-quick-start" aria-label="Popular help topics">
          <a href="#access"><b>Join Happy Morse</b><span>Invite codes and sign-up</span></a>
          <a href="#getting-started"><b>Set up a workspace</b><span>Your first useful result</span></a>
          <a href="#customer-feedback"><b>Add feedback</b><span>Manual, CSV, calls, or tools</span></a>
          <a href="#decision-inbox"><b>Make a decision</b><span>Review evidence safely</span></a>
          <a href="#integrations"><b>Connect a tool</b><span>Linear, Jira, Slack, and more</span></a>
          <a href="#troubleshooting"><b>Fix a problem</b><span>Answers to common questions</span></a>
        </nav>
      </div>

      <div className="doc-layout">
        <aside className="doc-toc" aria-label="On this page">
          <nav>{sectionGroups.map((group) => <div className="doc-toc-group" key={group.label}><h2>{group.label}</h2>{group.items.map((section) => <a key={section.id} href={`#${section.id}`}>{section.label}</a>)}</div>)}</nav>
        </aside>

        <main className="doc-content">
          <section id="overview">
            <h2>What Happy Morse does</h2>
            <p className="doc-lede">
              Most product teams lose customer feedback in spreadsheets, support inboxes, and call notes.
              Happy Morse keeps every report, works out which reports describe the same problem, ranks those
              problems by how much business they affect, and brings you a short list of decisions instead of
              a long list of tickets.
            </p>
            <ol className="doc-flow">
              <li><span>Step 1</span><b>Feedback arrives</b><small>Typed in, imported from a CSV, pasted as a call transcript, or pulled from Intercom, Slack, and Notion.</small></li>
              <li><span>Step 2</span><b>Each report is read</b><small>Happy Morse works out the underlying problem, what the customer wants, how severe it is, and which product area it touches.</small></li>
              <li><span>Step 3</span><b>Reports are grouped</b><small>Similar reports become one customer problem. Reports about work your team already tracks are filed against that work instead.</small></li>
              <li><span>Step 4</span><b>You decide</b><small>The Decision Inbox shows what needs you, ranked by impact. You commit, choose Not now, or decline.</small></li>
              <li><span>Step 5</span><b>Work goes out</b><small>Committed problems become briefs and PRDs, then tickets in Linear or Jira, or pages in Notion.</small></li>
              <li><span>Step 6</span><b>The loop closes</b><small>Ticket status comes back into Happy Morse, and new reports after shipping bring the problem back to you.</small></li>
            </ol>
            <div className="doc-note">
              <p><b>The one idea to hold on to:</b> you never have to sort, tag, or link anything by hand. Happy Morse does the filing and only asks you when it isn’t sure, or when something needs a human judgement call.</p>
            </div>
          </section>

          <section id="access">
            <h2>Sign up and invite access</h2>
            <p className="doc-lede">
              Happy Morse is invite only. You can create an account first, but you need a valid invite code before
              you can create or open a workspace.
            </p>
            <h3>If you have an invite code</h3>
            <ol className="doc-steps">
              <li><b>Open the invitation link or sign up</b>An invitation link remembers the code for you. If you sign up normally, Happy Morse asks for the code after you verify your email.</li>
              <li><b>Check the code</b>Codes begin with <code>HM-</code>. The code may already be filled in when you arrive from an invitation link.</li>
              <li><b>Select Continue</b>A valid code unlocks onboarding. If a code has reached its usage limit, ask the person who invited you for a new one.</li>
              <li><b>Complete onboarding</b>New users are never sent straight into the workspace. Happy Morse first asks for the context it needs to make useful recommendations.</li>
            </ol>
            <h3>If you need an invite</h3>
            <p>
              Select <strong>Request an invite</strong>. Confirm the email address where you want to receive it, then
              add your name, company name, company website, and team size. Every request is reviewed by a person.
              Happy Morse aims to reply within 24 hours.
            </p>
            <div className="doc-note">
              <p><b>Already used Happy Morse?</b> Choose <strong>Log in</strong> on the home page. While your session is active, the public-site button changes to <strong>Open workspace</strong>.</p>
            </div>
            <h3>The four onboarding steps</h3>
            <Table
              head={["Step", "What you provide", "Why it is asked"]}
              rows={[
                [<><b>Workspace</b></>, "Workspace name, with optional company website, company size, and product type.", "Creates the shared place that holds your team’s feedback, product work, and decisions."],
                [<><b>Goals</b></>, "Your role and at least one outcome you want from Happy Morse.", "Keeps the product focused on the workflows that matter to you."],
                [<><b>Feedback</b></>, "Where feedback lives today, plus an optional first product area.", "Helps you choose the right imports and integrations later."],
                [<><b>First steps</b></>, "Connect an integration now, or explore the workspace first.", "Takes you to the most useful next action without locking you into it."],
              ]}
            />
            <p>
              Fields marked <strong>Required</strong> must be completed. If you choose <strong>Other</strong> or
              <strong> Something else</strong>, an extra field appears so you can describe it in your own words.
              Use <strong>Back</strong> to change an earlier answer before finishing setup.
            </p>
          </section>

          <section id="getting-started">
            <h2>Getting started</h2>
            <ol className="doc-steps">
              <li><b>Create your workspace</b>Sign up, then name your workspace on the welcome screen. A workspace holds your feedback, problems, decisions, and connected tools. Everyone you invite shares it.</li>
              <li><b>Bring in what your team already tracks</b>Go to <strong>Product Backlog</strong> and add your features, known bugs, backlog and roadmap items — by hand, from a CSV, or by connecting Linear or Jira. This stops Happy Morse from raising problems you are already working on.</li>
              <li><b>Add customer feedback</b>Go to <strong>Customer Feedback → Add feedback</strong>. Import a CSV of past feedback to get an immediate picture, or start with one report.</li>
              <li><b>Wait a moment</b>Each report is analysed as it arrives, and grouping runs shortly after. The status line at the top of a screen reads <em>Organizing new feedback…</em> while this is happening and <em>Up to date</em> when it is finished.</li>
              <li><b>Open Home</b>Check workspace setup, customer-demand trends, product coverage, and decision health. Home explains what data is still needed when an analytic is not ready yet.</li>
              <li><b>Review the Decision Inbox</b>Work through the questions top to bottom; the most important is first. When it is empty, nothing needs your judgement.</li>
              <li><b>Connect your tools</b>In <strong>Integrations</strong>, connect Slack, Intercom, or Notion so feedback flows in without anyone copying and pasting, and connect Linear or Jira so approved work can leave Happy Morse as tickets.</li>
            </ol>
            <div className="doc-note">
              <p><b>How much feedback do you need?</b> A problem reaches your Decision Inbox once its impact score clears about 30 out of 100, or it is growing, or a customer reported something critical. In practice that usually means two or more companies, or one large account with a severe problem. Fifteen to twenty reports is enough to see the grouping work properly.</p>
            </div>
          </section>

          <section id="home">
            <h2>Home and analytics</h2>
            <p className="doc-lede">
              Home is the first place to look when you open a workspace. It shows what needs attention now and turns
              your customer evidence into a small set of readable product signals.
            </p>
            <h3>Finish the setup checklist first</h3>
            <ol className="doc-steps">
              <li><b>Add your product context — required</b>Connect Linear or Jira, or add features, bugs, backlog items, and roadmap work manually or from a CSV. Happy Morse needs this before it can tell new demand from work you already know about.</li>
              <li><b>Connect feedback sources — optional</b>Connect Intercom, Slack, or Notion if you want new customer evidence to arrive automatically.</li>
              <li><b>Import your first feedback — required</b>Add one report, paste a conversation, upload a CSV, or import from a connected source.</li>
            </ol>
            <p>
              The checklist disappears automatically after product context and customer feedback both exist. It does
              not leave behind a “setup complete” card.
            </p>

            <h3>The four summary numbers</h3>
            <Table
              head={["Number", "What it means", "What happens when you select it"]}
              rows={[
                [<><b>Needs your decision</b></>, "Questions currently waiting for human judgement.", "Opens Decision Inbox."],
                [<><b>Customer feedback</b></>, "Reports in the workspace and the companies they came from.", "Opens Customer Feedback."],
                [<><b>Customer problems</b></>, "Groups of reports describing the same underlying problem.", "Opens Customer Problems."],
                [<><b>Product work</b></>, "Features, bugs, backlog, roadmap, and delivery work Happy Morse knows about.", "Opens Product Backlog."],
              ]}
            />

            <h3>What each chart answers</h3>
            <Table
              head={["Chart", "The question it answers", "How to use it"]}
              rows={[
                [<><b>Customer-problem trends</b></>, "Which leading problems are being reported by more or fewer companies over time?", "Each point counts distinct companies in that interval. Select a problem in the legend to open it."],
                [<><b>Problem-impact ranking</b></>, "Which problems affect the most business?", "Compare the impact bars, then select a problem to inspect its evidence and score."],
                [<><b>Demand-to-plan coverage</b></>, "Does customer demand have no linked work, sit in the backlog, have a plan, move in progress, or already show as shipped?", "Select a segment to open the related problems or product work."],
                [<><b>Decision flow and ageing</b></>, "What did we commit to, postpone, or decline, and how long are decisions taking?", "Use the counts with median time to decision, oldest undecided problem, and decisions needing review."],
                [<><b>Post-ship demand</b></>, "Are customers still reporting a problem after the related work was marked shipped?", "Select an item to review the new reports and decide whether the work needs attention."],
              ]}
            />
            <h3>Changing the date range</h3>
            <p>
              Open <strong>Date range</strong> above the charts and choose Today, Yesterday, Last 7 days, Last 28 days,
              Last 90 days, This year, All time, or a custom start and end date. The charts use evidence and decisions
              from that period. Product-work stages show their current state, so you can read historical demand against
              today’s plan. Empty charts explain which data is missing and link to the place where you can add it.
            </p>
          </section>

          <section id="navigation">
            <h2>Finding your way around</h2>
            <p>The sidebar on the left has eight sections. Hovering over any of them shows a one-line reminder of what it holds.</p>
            <Table
              head={["Section", "What it holds", "When you use it"]}
              rows={[
                [<><b>Home</b></>, "Workspace setup plus customer-demand, planning, decision, and processing analytics.", "To understand what needs attention and whether your evidence is complete."],
                [<><b>Decision Inbox</b></>, "Everything that needs a decision from you, most important first.", "When Happy Morse has a ranked question that needs human judgement."],
                [<><b>Customer Problems</b></>, "Every customer problem, grouped and ranked by impact, open and decided.", "When you want the full picture, or to look up one problem."],
                [<><b>Customer Feedback</b></>, "Every individual report in the customer’s own words, with Happy Morse’s reading of it.", "When you want the raw evidence, or to add or correct a report."],
                [<><b>Product Backlog</b></>, "Features, bugs, backlog items, roadmap items and delivery work your team already tracks.", "When you want to see how much customer demand sits behind planned work."],
                [<><b>Decision History</b></>, "Every decision you have made, with the reason and the evidence at the time.", "When someone asks “why didn’t we build this?”"],
                [<><b>Integrations</b></>, "Slack, Intercom, Notion, Linear and Jira connections.", "During setup, and whenever a connection needs attention."],
                [<><b>Walkthrough</b></>, "Replayable guided tours inside each real workspace section.", "Whenever you want to learn or revisit how a section works."],
              ]}
            />
            <h3>Things that work everywhere</h3>
            <ul>
              <li><strong>Browser Back and Forward</strong> move between sections and records, and any screen can be copied out of the address bar and shared with a colleague.</li>
              <li><strong>Search and filters</strong> sit at the top of every list. The count on the right (for example <em>8 of 24</em>) tells you how much the filters are hiding. <strong>Clear filters</strong> resets them.</li>
              <li><strong>The status line</strong> near the page title shows a dot and either <em>Organizing new feedback…</em> or <em>Up to date</em>. If something could not be processed, a short message appears there with a <strong>Retry now</strong> button.</li>
              <li><strong>Workspace theme</strong> at the bottom of the product sidebar switches between Carbon Blueprint, Studio Green, and Minimal Hardware. It changes only the signed-in workspace and your choice is remembered on that computer. The public website and this guide always use Studio Green.</li>
              <li><strong>Keyboard and screen readers:</strong> a <em>Skip to content</em> link appears when you press Tab, dialogs keep focus inside them, <kbd>Esc</kbd> closes a dialog or menu, and focus returns to the button you opened it from.</li>
            </ul>
          </section>

          <section id="decision-inbox">
            <h2>Decision Inbox</h2>
            <p className="doc-lede">
              The Decision Inbox is a list of decisions, not a list of tasks. Each card describes one thing
              that needs a judgement, explains why it is being raised, shows the customer evidence behind it,
              and offers the action Happy Morse recommends.
            </p>
            <p>
              The heading tells you how many decisions are waiting. When there is nothing left, you see
              <em> You’re done for now</em> — that is the expected state most days, and it means nothing is
              being hidden from you.
            </p>

            <h3>How review works</h3>
            <p>Every card starts with only the question, a short factual summary, and <strong>Review</strong>. Opening it reveals:</p>
            <ul>
              <li><strong>Happy Morse’s view</strong>: what it makes of those facts. Where it made a judgement call, a note says whether it is <em>Confident</em>, <em>Not certain</em>, or <em>Unsure</em>. Cards built from plain facts — a growing problem, a cancelled ticket — carry no note, because there is nothing to be unsure about.</li>
              <li><strong>Key evidence</strong>: companies, ARR, report counts, dates, and the state of any related work.</li>
              <li><strong>A customer quote</strong> — the strongest one, chosen by account size, severity, and recency.</li>
              <li><strong>An expandable explanation</strong> (for example <em>Why Happy Morse matched these</em>), with <em>More detail</em> inside it when there is more to read.</li>
              <li><strong>A visual source → action → destination flow</strong> shows the exact data change without making you parse a paragraph.</li>
              <li><strong>One contextual action</strong> whose label names the result, such as <em>Create problem</em>, <em>Add to “Export scheduling”</em>, or <em>Review Linear update</em>. There is no generic Approve button.</li>
            </ul>
            <div className="doc-note">
              <p><b>Nothing changes when you click Review.</b> It only opens the evidence and consequence. A separate, explicitly named button performs the action.</p>
            </div>

            <h3>The three kinds of question</h3>
            <p>Whatever the badge says, every card is one of three things — and you can filter by them:</p>
            <Table
              head={["Kind of question", "It asks", "Examples"]}
              rows={[
                [<><b>Product decisions</b></>, "What should we do about this problem?", "New problem, growing problem, a Not now decision coming back, work the team cancelled, an urgent report"],
                [<><b>Where evidence belongs</b></>, "Where does this customer report belong?", "Possible match, possible duplicate, a report that may not fit, reports that couldn’t be placed"],
                [<><b>Work needing attention</b></>, "Does work we already track need attention?", "Customer demand on backlog work, demand out of step with the plan, problems still reported after shipping"],
              ]}
            />

            <h3>The outcome shown after Review</h3>
            <Table
              head={["Situation", "Contextual action", "Result"]}
              rows={[
                [<><b>New or growing problem</b></>, <><strong>Review problem</strong></>, "Opens the problem workspace, where you can Commit, Not now, or Decline."],
                [<><b>Urgent report</b></>, <><strong>Create problem</strong></>, "Creates a problem with the report as its first evidence."],
                [<><b>Possible match</b></>, <><strong>Add to “problem”</strong> or <strong>Add demand to ticket ID</strong></>, "Files the report in the named destination."],
                [<><b>Possible duplicate</b></>, <><strong>Merge into “problem”</strong></>, "Moves the evidence into the named problem after confirmation."],
                [<><b>Report may not fit</b></>, <><strong>Remove from “problem”</strong></>, "Removes the report from the named problem so it can be re-filed."],
                [<><b>Customer demand</b></>, <><strong>Review Linear update</strong> or <strong>Review work item</strong></>, "Shows the exact external comment before confirmation, or opens the internal work item."],
                [<><b>Decision needs review</b></>, <><strong>Review decision</strong></>, "Opens the existing problem and its recorded decision."],
              ]}
            />

            <h3>The other controls</h3>
            <ul>
              <li><strong>Keep separate</strong>, <strong>Not now</strong>, <strong>Leave ungrouped</strong>, or <strong>Keep current decision</strong> names the relevant alternative without applying the proposed change.</li>
              <li><strong>Supporting information</strong> opens the evidence, source ticket, or related work. These controls never make the decision.</li>
              <li>Reversible filing changes offer <strong>Undo</strong> immediately. Merges and writes to an external tool ask for confirmation first.</li>
            </ul>
            <div className="doc-note">
              <p><b>Nothing leaves Happy Morse without your say-so.</b> External posts and irreversible combinations show a second confirmation after you choose the contextual action.</p>
            </div>

            <h3>Search and filter</h3>
            <p>
              Search the inbox by problem, customer, or work item. <strong>Kind of question</strong> narrows it to
              product decisions, evidence questions, or work needing attention. The counter on the right shows how
              many of the total are visible.
            </p>
          </section>

          <section id="customer-problems">
            <h2>Customer Problems</h2>
            <p className="doc-lede">
              A customer problem is a group of reports that describe the same underlying thing. This section holds
              all of them — including the smaller ones that never reach the Decision Inbox.
            </p>

            <h3>The list</h3>
            <p>Two tabs: <strong>Open</strong> (no decision yet) and <strong>Decided</strong>. Each row shows:</p>
            <ul>
              <li><strong>Problem</strong> — the title and a one-line headline, plus a chip such as <em>Linear: In progress</em> once work exists.</li>
              <li><strong>Impact</strong> — the score from 0 to 100, with an arrow if the problem is growing.</li>
              <li><strong>Customers</strong> — how many companies reported it, and their combined ARR.</li>
              <li><strong>Status</strong> — Watching, Needs a decision, Committed, Not now, Declined, or Decision revisit.</li>
            </ul>
            <p>Search by problem, customer, or requested outcome, and filter by trend (New, Growing, Steady, Cooling).</p>

            <h3>The problem page</h3>
            <p>Opening a problem gives you a one-page brief. From the top:</p>
            <Table
              head={["Part of the page", "What it tells you"]}
              rows={[
                [<><b>Commit · Not now · Decline</b></>, "The decision bar. Always visible at the top, because deciding is the point of the page. After you decide, it becomes Change decision."],
                [<><b>Headline and problem statement</b></>, "What customers are struggling with, in one or two sentences."],
                [<><b>Delivery</b></>, "Where the work stands in Linear or Jira: Not started, In progress, Done, or Cancelled, with a link to the ticket and how many child tickets are finished."],
                [<><b>Why now</b></>, "The reasons this deserves attention today — growing, new, quiet, a critical report, a gap between customer demand and the team’s plan, or a revisit condition you set. “Why is this ranked here?” opens the impact breakdown."],
                [<><b>What customers said</b></>, "One quote per company, strongest first: biggest ARR, then most severe, then most recent. “See all N reports” shows every one."],
                [<><b>Linked Product Backlog items</b></>, "Work your team already tracks that these customers are asking about, with the option to share the evidence to Linear."],
                [<><b>Decision</b></>, "Once decided: what you chose, who decided, when, why, and any revisit condition."],
                [<><b>Documents</b></>, "Briefs, PRDs and other documents written for this problem."],
                [<><b>Send to your team’s tools</b></>, "Appears after you commit. Creates tickets in Linear or Jira, or a page in Notion."],
              ]}
            />

            <h3>Making a decision</h3>
            <Table
              head={["Choice", "What happens"]}
              rows={[
                [<><b>Commit</b></>, <>The decision is recorded with today’s evidence and a <strong>problem brief is drafted for you</strong>. A note for the team is optional. You can then send the work to Linear, Jira, or Notion.</>],
                [<><b>Not now</b></>, <>A reason is required, and Happy Morse suggests a condition for bringing it back — for example <em>when 5 companies have reported it</em>. Leave the checkbox ticked and the problem returns to your Decision Inbox by itself when that happens.</>],
                [<><b>Decline</b></>, <>A reason is required. It is saved to Decision History so the same idea does not quietly come back without new evidence.</>],
              ]}
            />
            <p>
              For <em>Not now</em> and <em>Decline</em> there are one-click reasons (“Not a priority this quarter”,
              “Not our product direction”, and so on) you can use as-is or edit. Every decision can be changed later
              with <strong>Change decision</strong>; the earlier decision stays in Decision History.
            </p>

            <h3>Fixing a problem that isn’t quite right</h3>
            <ul>
              <li><strong>Manage report</strong> (next to a quote) moves that single report to another problem, marks it as a separate problem, or takes it out of this one.</li>
              <li><strong>Merge with another problem</strong> (top right) combines this problem into another. Reports, linked work, and documents move across; past decisions stay in Decision History. It asks once, because it cannot be undone in a single step.</li>
            </ul>
            <div className="doc-note">
              <p>You rarely need either. Happy Morse raises duplicates and misplaced reports in the Decision Inbox on its own — these menus are there for the cases it misses.</p>
            </div>
          </section>

          <section id="impact">
            <h2>Impact score and trend</h2>
            <p>
              The impact score is a single number from 0 to 100 that answers “how much business does this problem
              affect?”, so problems can be compared with each other. It is built from four things:
            </p>
            <Table
              head={["Ingredient", "Weight", "What it measures"]}
              rows={[
                ["Reach", "35%", "How many different companies reported it. Two companies count for much more than two reports from one company."],
                ["Revenue", "30%", "The combined ARR of those companies, where you have provided ARR."],
                ["Severity", "20%", "The most severe or most urgent report in the group."],
                ["Recency", "15%", "How recently it was last reported. Old, quiet problems fade rather than disappear."],
              ]}
            />
            <p>
              The result is then adjusted for the trend: growing problems are lifted, new ones slightly lifted, quiet
              ones reduced. <strong>Why is this ranked here?</strong> on the problem page spells out the exact numbers
              used, including the split across customer segments.
            </p>
            <Table
              head={["Trend", "Meaning"]}
              rows={[
                [<><b>New</b></>, "First reported in the last 14 days."],
                [<><b>Growing</b></>, "Clearly more reports in the last 14 days than in the 14 days before."],
                [<><b>Steady</b></>, "Coming in at a similar rate."],
                [<><b>Quiet</b></>, "No new report for more than 45 days."],
              ]}
            />
            <div className="doc-note">
              <p><b>ARR makes a real difference.</b> Include an ARR column when you import feedback, or connect a tool that carries it. Without it, the revenue part of the score is zero for those companies and large accounts look the same as small ones.</p>
            </div>
          </section>

          <section id="customer-feedback">
            <h2>Customer Feedback</h2>
            <p className="doc-lede">
              Every report ever added, exactly as the customer said it, with Happy Morse’s reading beside it.
              Nothing here is ever rewritten or summarised away.
            </p>

            <h3>Adding feedback</h3>
            <p><strong>＋ Add feedback</strong> opens a dialog with three tabs.</p>
            <div className="doc-cards">
              <div className="doc-card"><h4>Manual entry</h4><p>One report. Customer, company, source, and date are required; ARR, segment, plan, and internal notes are optional but make the ranking sharper.</p></div>
              <div className="doc-card"><h4>CSV upload</h4><p>A file of past feedback. You map your columns to Happy Morse’s fields before anything is imported.</p></div>
              <div className="doc-card"><h4>Conversation or call</h4><p>Paste a transcript or meeting notes. It is split into one report per problem the customer raised, each linked back to the conversation.</p></div>
            </div>

            <h4>CSV columns</h4>
            <p>
              The first row must contain column names. Happy Morse guesses the mapping from your headers; you can
              change any of them, and <em>Do not import</em> ignores a column.
            </p>
            <Table
              head={["Field", "Required", "Notes"]}
              rows={[
                ["Feedback text", "Yes", "The customer’s own words."],
                ["Customer name", "Yes", "The person who said it."],
                ["Company/account", "Yes", "Used to count how many companies are affected — the biggest part of the impact score."],
                ["Source", "Yes", "Call, email, survey, support ticket… anything you like. It becomes a filter."],
                ["Date", "Yes", "When the customer said it. Drives recency and trend."],
                ["ARR (number)", "No", "Accepts 120000, $120k, or 1.2M."],
                ["Segment", "No", "Enterprise, Mid-market, SMB… used in the impact breakdown and in revisit conditions."],
                ["Plan", "No", "Their pricing plan."],
                ["ARR/customer value", "No", "Free text, for when you have a description rather than a number."],
                ["Notes", "No", "Internal context. Kept separate from the customer’s words."],
                ["External source ID", "No", "The ID in the system this came from, so re-importing updates instead of duplicating. Every row must have a different value, or the import is refused."],
              ]}
            />
            <p>
              After importing, the dialog tells you how many rows were accepted and shows the row numbers of any that
              were rejected, so you can fix those rows and import them again.
            </p>

            <h3>The list</h3>
            <p>
              Each row shows the customer, company, date, the report itself, the source, and either the product area
              Happy Morse assigned or the processing status. A <em>↗</em> tag shows the problem or work item the
              report was filed against.
            </p>
            <ul>
              <li><strong>Filters:</strong> search, status (Processed, Processing, Needs attention, Stopped), and source.</li>
              <li><strong>Select all / Select</strong> checkboxes allow bulk actions on the reports currently visible.</li>
              <li><strong>Delete selected</strong> removes reports from active evidence. Past decisions and saved documents keep what they recorded, and an <strong>Undo</strong> link appears for a few seconds.</li>
              <li><strong>Stop processing</strong> stops analysis for items still being worked on. You can restart it later from the report.</li>
            </ul>

            <h3>A single report</h3>
            <Table
              head={["Block", "What it shows"]}
              rows={[
                ["Customer context", "Company, ARR, segment, and source."],
                ["Customer report", "The full text, any internal note, the source, the date, and how it was added."],
                [<>Happy Morse analysis</>, "Whether it is product relevant, the type of feedback, sentiment, severity, urgency, product area, the underlying problem, and the outcome the customer wants."],
                ["Where this report lives", "The problem or backlog item it was filed under, any earlier decision that applies to it, and a menu to change the filing."],
              ]}
            />
            <p>
              Reports that are not product relevant (a scheduling message, a thank-you note) are kept but never
              grouped or counted. If analysis fails or is stopped, the page says so and offers
              <strong> Retry analysis</strong> or <strong>Restart analysis</strong>.
            </p>
          </section>

          <section id="product-backlog">
            <h2>Product Backlog</h2>
            <p className="doc-lede">
              Everything your team already knows about: features you ship, bugs you know about, backlog and roadmap
              items, and work in flight. Its job is to stop Happy Morse from presenting you with problems you are
              already solving — a report that matches known work is filed against that work instead of becoming a
              new problem.
            </p>
            <Table
              head={["Type", "Use it for"]}
              rows={[
                [<><b>Product Area</b></>, "A part of your product (Billing, Reporting). Other items can sit under one."],
                [<><b>Feature</b></>, "Something that already exists."],
                [<><b>Known Bug</b></>, "A defect your team has already recorded."],
                [<><b>Backlog Item</b></>, "Something agreed but not scheduled."],
                [<><b>Roadmap Item</b></>, "Something planned for a period ahead."],
                [<><b>Existing Work</b></>, "Work currently under way."],
                [<><b>Product Strategy</b></>, "Direction and principles, used as background when documents are written."],
              ]}
            />

            <h3>Adding work</h3>
            <p>
              <strong>＋ Add work</strong> offers manual entry or CSV import (Type, Title and Description are required;
              status, product area, source, external ID, URL and dates are optional). Connecting <strong>Linear</strong>
              or <strong>Jira</strong> fills this section automatically and keeps statuses current, which is the
              easier route if you use either.
            </p>

            <h3>The list and a work item</h3>
            <p>
              Work customers are actually asking about is sorted to the top. Each row shows its type, status, how many
              customer reports and companies are behind it, the combined ARR, and when it was last mentioned. The
              summary above the list counts your work items, how many have customer demand, and how many reports have
              been filed against them.
            </p>
            <p>Opening an item shows the customer demand behind it, the planning information from Linear or Jira (priority, cycle or sprint, estimate), and a link to the original ticket. From here you can:</p>
            <ul>
              <li><strong>Share evidence to Linear</strong> — posts a summary of the customer reports as a comment on the issue, after you confirm. If evidence has changed since last time, the button becomes <strong>Update evidence in Linear</strong>.</li>
              <li>See a warning when reports arrived <strong>after</strong> the work was marked done — a possible regression, or a fix that did not cover what customers needed.</li>
            </ul>
            <div className="doc-note">
              <p><b>“Searchable”</b> on a work item means Happy Morse has finished indexing it and can match new customer reports against it. Until then it shows as <em>Pending indexing</em> — it usually takes seconds.</p>
            </div>
          </section>

          <section id="documents">
            <h2>Documents</h2>
            <p>
              Committing to a problem drafts a <strong>problem brief</strong> automatically. From the Documents block on
              the problem page you can draft more: a <strong>PRD</strong>, <strong>User Stories</strong>,
              <strong> Acceptance Criteria</strong>, or a <strong>Bug Report</strong>. They are written from the actual
              customer evidence and your product backlog, not from a blank page.
            </p>
            <Table
              head={["Control", "What it does"]}
              rows={[
                [<><b>Edit</b> / <b>Save revision</b></>, "Edit the text yourself. Each save becomes a new version."],
                [<><b>Revise with AI</b></>, "Describe the change you want (“add a rollout plan”, “make the scope smaller”) and the document is rewritten as a new version."],
                [<><b>Approve</b></>, "Marks the document as final. Only approved documents can be sent to Linear, Jira, or Notion."],
                [<><b>Version history</b></>, "Every version, who made it, when, and whether it was AI-generated, an AI revision, or your own edit."],
                [<><b>Export PDF / Markdown / DOCX</b></>, "Downloads the document with its evidence list for sharing outside Happy Morse."],
              ]}
            />
            <h3>Citations</h3>
            <p>
              Small numbered chips in the text are citations. Click one to see the exact report, work item, or decision
              it came from, and <strong>Open in Customer Feedback</strong> to read the whole report. The evidence list at
              the foot of the document names every source used, so anyone reading the brief can check the claims.
            </p>
          </section>

          <section id="sending-work">
            <h2>Sending work to your tools</h2>
            <p className="doc-lede">
              Once a problem is committed (or a document approved), <strong>Send to your team’s tools</strong> appears.
              You always see exactly what will be created before anything leaves Happy Morse.
            </p>
            <ol className="doc-steps">
              <li><b>Choose a tool</b>Only connected tools are offered. Linear and Jira create tickets; Notion publishes a page.</li>
              <li><b>Review the plan</b>Happy Morse proposes a parent ticket (an epic in Jira) and child tickets, with a suggested priority and the reason for it. Edit any title, and untick any child ticket you do not want.</li>
              <li><b>Pick the destination</b>A Linear team and optional project, a Jira project, or the Notion page to publish under.</li>
              <li><b>Create</b>The button names exactly what will happen, for example <em>Create 4 tickets in Linear</em>. The count changes as you tick and untick tickets, and it ignores anything already created.</li>
              <li><b>Check the result</b>You get a link to each ticket. Anything that failed can be retried by sending again — existing tickets are never duplicated.</li>
            </ol>
            <p>
              Every ticket carries the customer evidence and a link back to the problem in Happy Morse, so whoever
              picks up the work can see who asked for it and why. Open questions from the document are added to the
              parent ticket.
            </p>

            <h3>Status comes back</h3>
            <p>
              Once work exists, the problem page shows a <strong>Delivery</strong> block and the problem list shows a
              chip:
            </p>
            <Table
              head={["State", "Meaning"]}
              rows={[
                [<><b>Not started</b></>, "The tickets exist but nobody has picked them up."],
                [<><b>In progress</b></>, "At least one ticket is being worked on."],
                [<><b>Done</b></>, "The work shipped. New reports about it will come back to you as “Still reported after shipping”."],
                [<><b>Cancelled</b></>, "The team stopped the work. Customers who reported the problem are still waiting, so this also appears in your Decision Inbox as a card."],
              ]}
            />
            <p>Linear sends changes to Happy Morse as they happen. Jira does the same when its card says <em>Live updates on</em>, and otherwise syncs every hour. <strong>Sync now</strong> on the integration card fetches the latest at any time.</p>
          </section>

          <section id="decision-history">
            <h2>Decision History</h2>
            <p>
              Every decision, with the problem, what you chose, the date, who decided, the reason, and a snapshot of
              the evidence at the time — how many reports and how many companies. This is the answer to “why didn’t we
              build that?” six months later.
            </p>
            <ul>
              <li><strong>Reconsider if…</strong> shows the condition you set when you chose Not now.</li>
              <li><strong>Needs another look</strong> marks decisions whose condition has now been met. The banner at the top links straight to your Decision Inbox, where the revisit card is waiting.</li>
              <li>If a problem was later combined into another, the row says which one, and the link takes you there.</li>
              <li>Filter by decision and by review state, or search the problem, reason, or decision maker.</li>
            </ul>
          </section>

          <section id="integrations">
            <h2>Integrations</h2>
            <p>
              <strong>Integrations</strong> lists every tool. Choose one to see its status, its settings, and the
              actions available. Connecting goes through the tool’s own permission screen — Happy Morse never asks you
              for a password.
            </p>
            <Table
              head={["Tool", "What it brings in", "What it sends out"]}
              rows={[
                [<><b>Intercom</b></>, "Closed conversations, split into one report per problem the customer raised.", "—"],
                [<><b>Slack</b></>, "Messages from the channels you choose become customer feedback.", "A weekly digest of decisions, posted Monday morning to a channel you pick."],
                [<><b>Notion</b></>, "Interview notes from a page you choose, imported as feedback.", "Approved briefs and PRDs, published as pages."],
                [<><b>Linear</b></>, "Issues, their status and planning data, into Product Backlog.", "Tickets from approved work, and customer evidence as comments."],
                [<><b>Jira</b></>, "Issues from the projects you choose, into Product Backlog.", "An epic with child tickets from approved work."],
              ]}
            />
            <p>Zendesk, Gong, and GitHub are shown as <em>Coming later</em> and cannot be connected yet.</p>

            <h3>What each card shows</h3>
            <ul>
              <li><strong>Connected / Not connected / Reconnect required</strong> — the connection state. <em>Reconnect required</em> means the tool withdrew permission; click Connect again.</li>
              <li><strong>Workspace and last sync</strong> — which account is linked and when data last came in.</li>
              <li><strong>Sync now</strong> — pulls immediately instead of waiting for the hourly run.</li>
              <li><strong>Disconnect</strong> — stops future syncing and sending. It asks first and tells you exactly what stops. Data already imported stays.</li>
            </ul>
            <div className="doc-note">
              <p><b>Only a workspace admin can connect or disconnect tools.</b> Everyone else sees the status and can trigger a sync, with a note asking an admin to make the connection.</p>
            </div>

            <h3>Per-tool settings</h3>
            <h4>Slack</h4>
            <p>
              Tick the <strong>feedback channels</strong> Happy Morse should read (for example #customer-feedback), and
              choose a channel for the <strong>weekly digest</strong> or turn it off. Save, then invite Happy Morse to
              any channel it is not yet a member of by typing <code>/invite @Happy Morse</code> there — the card tells
              you which channels need it. <strong>Send digest now</strong> posts a digest immediately, which is handy
              for checking the setup. Messages that are not about your product are ignored.
            </p>
            <h4>Notion</h4>
            <p>
              Happy Morse only sees pages you share with it: in Notion, open a page → ••• → <strong>Connections</strong>
              → add Happy Morse. Then choose which page documents are published under (or <em>Ask each time</em>), and use
              <strong> Import interview notes</strong> to bring a notes page in as feedback, naming who was interviewed
              and their company.
            </p>
            <h4>Jira</h4>
            <p>
              Tick the <strong>projects to sync</strong> (leave all unticked to sync everything) and save. The card says
              <em> Live updates on</em> when changes in Jira reach Happy Morse within about a minute; otherwise it syncs
              hourly.
            </p>
            <h4>Linear</h4>
            <p>
              After connecting, use <strong>Sync now</strong> for the first import. The card reports how many issues were
              found, created, updated, and made searchable. If the import fails, the connection itself is unaffected —
              try Sync now again.
            </p>
            <h4>Intercom</h4>
            <p>Closed conversations import continuously; the card shows how many conversations and feedback items have come in.</p>

            <h3>If a connection fails</h3>
            <Table
              head={["Message", "What to do"]}
              rows={[
                ["Connection cancelled. Nothing changed.", "You (or someone) pressed cancel on the tool’s permission screen. Click Connect again."],
                ["You weren’t signed in when … sent you back.", "Open Happy Morse at the same web address your admin configured, sign in there, and connect again."],
                ["That connection link expired or was already used.", "Connection links are single-use and short-lived. Click Connect again."],
                ["Only a workspace admin can connect …", "Ask an admin to make the connection."],
                ["… couldn’t be connected. Check the settings.", "The tool’s credentials on the server need attention — ask your admin."],
              ]}
            />
          </section>

          <section id="walkthroughs">
            <h2>Guided walkthroughs</h2>
            <p className="doc-lede">
              Walkthroughs teach you inside your real workspace. They open the section you selected, highlight the
              actual controls on screen, and explain what each control does without changing your data.
            </p>
            <ol className="doc-steps">
              <li><b>Open Walkthrough</b>Choose <strong>Walkthrough</strong> in the workspace sidebar.</li>
              <li><b>Choose a section</b>Home, Decision Inbox, Customer Feedback, Customer Problems, Product Backlog, Decision History, and Integrations each have their own tour.</li>
              <li><b>Follow the spotlight</b>The selected section opens and the current area is highlighted. Use <strong>Next</strong> and <strong>Back</strong> to move through the controls.</li>
              <li><b>Finish or leave</b>Select <strong>Finish</strong> at the last step, or use × at any time. The tour does not mark itself permanently complete.</li>
            </ol>
            <div className="doc-note">
              <p><b>You can replay every walkthrough.</b> They work for new and existing users and can be started as many times as you need. A walkthrough only explains the screen; it never creates, edits, sends, or deletes anything.</p>
            </div>
          </section>

          <section id="routines">
            <h2>Everyday routines</h2>
            <h3>Monday morning (10 minutes)</h3>
            <ol>
              <li>Open the <strong>Decision Inbox</strong> and work top to bottom.</li>
              <li>Commit, choose Not now, or decline the problems; merge or keep separate the duplicates and misplaced reports.</li>
              <li>For committed problems, review the drafted brief and send the tickets to Linear or Jira.</li>
              <li>Stop when you reach <em>You’re done for now</em>.</li>
            </ol>
            <h3>After a customer call</h3>
            <p>
              <strong>Customer Feedback → Add feedback → Conversation or call</strong>, paste the transcript, and add the
              customer and company. It is split into separate reports and joins the right problems by itself. If it is
              urgent, it will appear in your Decision Inbox as a critical report.
            </p>
            <h3>Planning a cycle</h3>
            <p>
              Open <strong>Product Backlog</strong>, sorted so work with customer demand sits at the top, and look for
              cards badged <em>Customers rank this higher than the team</em> in your inbox. Use <strong>Review Linear
              update</strong> to preview the exact evidence comment before putting it in front of the team.
            </p>
            <h3>Answering “why didn’t we build this?”</h3>
            <p>
              Search <strong>Decision History</strong> for the problem. You get the decision, the reason, who made it, and
              the evidence available at the time.
            </p>
          </section>

          <section id="glossary">
            <h2>What the labels mean</h2>
            <Table
              head={["Label", "Meaning"]}
              rows={[
                [<><b>Watching</b></>, "A problem Happy Morse is tracking that has not yet earned a decision — usually one company, or low impact."],
                [<><b>Needs a decision</b></>, "It has crossed the threshold and is in your Decision Inbox."],
                [<><b>Decision revisit</b></>, "A Not now problem whose revisit condition has been met."],
                [<><b>Committed / Not now / Declined</b></>, "Your recorded product decision."],
                [<><b>Merged</b></>, "Combined into another problem."],
                [<><b>Product relevant</b></>, "The report says something about your product. Reports that are not are kept but never counted."],
                [<><b>Severity / Urgency</b></>, "How bad it is for the customer, and how soon they need it. Both come from the report itself."],
                [<><b>Processed / Processing / Needs attention / Stopped</b></>, "Where a report is in analysis. “Needs attention” retries by itself; “Stopped” is a report you paused."],
                [<><b>Searchable</b></>, "Indexed, so new reports can be matched against it."],
                [<><b>Draft / Approved</b></>, "A document’s state. Only approved documents can be sent to your tools."],
                [<><b>Up to date / Organizing new feedback…</b></>, "Whether grouping has caught up with everything you have added."],
              ]}
            />
          </section>

          <section id="troubleshooting">
            <h2>FAQs and troubleshooting</h2>
            <p className="doc-lede">Short answers to the questions users most often have while joining, setting up, and running a workspace.</p>
            <Faq
              items={[
                {
                  question: "Why do I see Log in instead of Open workspace?",
                  answer: <p><strong>Open workspace</strong> appears on the public site only while you are signed in. Choose <strong>Log in</strong> with the account you used before. After authentication, Happy Morse opens your existing workspace or asks you to activate it.</p>,
                },
                {
                  question: "My invite code does not work.",
                  answer: <p>Check that the code begins with <code>HM-</code> and contains the complete set of letters and numbers. Invite codes can have a usage limit. If the code is valid but has no uses left, ask the person who sent it for another code. If you do not have one, choose <strong>Request an invite</strong>.</p>,
                },
                {
                  question: "Can I skip onboarding?",
                  answer: <p>No. A new user completes the four short onboarding steps before entering the workspace. The answers give Happy Morse enough context to guide setup. Optional fields are clearly marked and can be left blank.</p>,
                },
                {
                  question: "Why is the setup checklist still visible?",
                  answer: <p>The checklist remains on Home until the workspace has both product context and customer feedback. Add product context first through Linear, Jira, manual entry, or CSV; then import at least one feedback item. It disappears automatically when both required steps are complete.</p>,
                },
                {
                  question: "Why did an analytics chart change when I changed the date range?",
                  answer: <p>The date filter limits customer evidence and decisions to the selected period. Product-work stages still show their current state. This lets you answer questions such as “What were customers reporting last month, and where does that work sit today?” Choose <strong>All time</strong> to remove the date limit.</p>,
                },
                {
                  question: "Can a walkthrough change my workspace?",
                  answer: <p>No. A walkthrough only opens a real section, highlights controls, and explains them. You can exit and replay it at any time. Your data changes only if you deliberately use a product control after leaving the walkthrough.</p>,
                },
                {
                  question: "I added feedback but no problems appeared.",
                  answer: <>
                    <p>Two common reasons. First, grouping runs shortly after analysis finishes — the status line says <em>Organizing new feedback…</em> while it is working.</p>
                    <p>Second, small problems stay out of the Decision Inbox until they matter: it takes an impact score of roughly 30, a growing trend, or a critical report. Check <strong>Customer Problems</strong>, where every problem appears including the quiet ones, and open a report to see where it was filed — it may have been matched to something in your Product Backlog instead.</p>
                  </>,
                },
                {
                  question: "A report was filed under the wrong problem.",
                  answer: <p>Open the report and use <strong>Change where this report is filed</strong>, or use <strong>Manage report</strong> next to its quote on the problem page. You can move it to another problem, track it as its own problem, or take it out so Happy Morse re-files it.</p>,
                },
                {
                  question: "Two problems are really the same thing.",
                  answer: <p>Happy Morse usually spots this and offers <strong>Combine problems</strong> in your Decision Inbox. If it hasn’t, open either problem and use <strong>Merge with another problem</strong>. Reports, linked work, and documents move across; past decisions stay in Decision History.</p>,
                },
                {
                  question: "My CSV import was rejected.",
                  answer: <>
                    <p>Check that Feedback text, Customer name, Company, Source, and Date are all mapped, and that the first row of the file contains column names.</p>
                    <p>If you mapped <strong>External source ID</strong>, every row needs a different value in that column — set it to <em>Do not import</em> if your file does not have one. The error message names the repeated values and the rows at fault.</p>
                  </>,
                },
                {
                  question: "“N items couldn’t be processed.”",
                  answer: <p>Happy Morse retries on its own, and <strong>Retry now</strong> pushes it immediately. If the message mentions setup or a model, your workspace admin needs to finish configuring the AI service; everything queued resumes once they have.</p>,
                },
                {
                  question: "I hid a card by mistake.",
                  answer: <p>An <strong>Undo</strong> link appears in the message at the top of the Decision Inbox for a few seconds. After that, the problem is still in <strong>Customer Problems</strong> and the card returns on its own when the evidence changes.</p>,
                },
                {
                  question: "I deleted feedback I needed.",
                  answer: <p>Use <strong>Undo</strong> in the message that appears after deleting. Deleting only removes a report from active evidence — decisions and documents keep what they recorded at the time.</p>,
                },
                {
                  question: "Sending to Linear or Jira failed.",
                  answer: <p>The dialog shows the tool’s own explanation of what went wrong (for example a team that no longer exists). Fix that, then send again — tickets already created are never duplicated, and only the failed ones are retried.</p>,
                },
                {
                  question: "Slack messages aren’t showing up.",
                  answer: <p>Messages become <strong>Customer Feedback</strong>, not backlog items. Check that the channel is ticked in the Slack card, that Happy Morse has been invited to it in Slack, and remember that messages unrelated to your product are ignored on purpose.</p>,
                },
                {
                  question: "Nothing is in my Decision Inbox.",
                  answer: <p>That is the normal, healthy state. Nothing is hidden: new problems, growing problems, duplicates, and anything Happy Morse is unsure about all appear here as they arrive. Browse <strong>Customer Problems</strong> if you want to look ahead.</p>,
                },
                {
                  question: "What can Happy Morse send to another tool?",
                  answer: <p>Happy Morse can create delivery tickets in Linear or Jira, publish approved documents to Notion, post customer-demand evidence to Linear, and post a Slack digest when you configure one. It shows the destination and asks for confirmation before an external write. Importing, analysing, reviewing, or making an internal product decision does not send anything outside Happy Morse.</p>,
                },
                {
                  question: "Where can I get help?",
                  answer: <p>Email <a href="mailto:radio@happymorse.com">radio@happymorse.com</a>. Include the workspace name, the section you were using, what you expected to happen, and the exact message shown on screen. Do not send passwords or private access tokens.</p>,
                },
              ]}
            />
          </section>
        </main>

        <aside className="doc-help-rail" aria-label="Documentation help">
          <section>
            <p>NEW TO HAPPY MORSE?</p>
            <h2>Start with product context</h2>
            <span>Add known product work before feedback so Happy Morse can separate new demand from things your team already tracks.</span>
            <a href="#getting-started">Read the quick start <i aria-hidden="true">→</i></a>
          </section>
          <section>
            <p>SAFE BY DEFAULT</p>
            <h2>Review does not change data</h2>
            <span>You see the evidence and consequence first. A clearly named action makes the change.</span>
            <a href="#decision-inbox">Understand decisions <i aria-hidden="true">→</i></a>
          </section>
          <section>
            <p>NEED HELP?</p>
            <h2>Talk to a person</h2>
            <span>Tell us your workspace, the screen you were on, and what you expected to happen.</span>
            <a href="mailto:radio@happymorse.com">radio@happymorse.com <i aria-hidden="true">↗</i></a>
          </section>
        </aside>
      </div>

      <footer className="doc-footer">
        <div className="doc-footer-inner">
          <Link href="/" className="brand" aria-label="Happy Morse home"><ProductBrandMark />Happy Morse</Link>
          <span>Need help? <a href="mailto:radio@happymorse.com">radio@happymorse.com</a></span>
        </div>
      </footer>
    </div>
  );
}
