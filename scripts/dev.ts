const processes = [
  Bun.spawn(["bun", "run", "turbo", "dev"], {
    cwd: process.cwd(),
    env: process.env,
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  }),
  Bun.spawn(["npx", "--yes", "--ignore-scripts=false", "inngest-cli@latest", "dev", "-u", "http://localhost:3000/api/inngest"], {
    cwd: process.cwd(),
    env: process.env,
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  }),
];

let stopping = false;
function stop(signal: NodeJS.Signals = "SIGTERM") {
  if (stopping) return;
  stopping = true;
  for (const child of processes) child.kill(signal);
}

process.once("SIGINT", () => stop("SIGINT"));
process.once("SIGTERM", () => stop("SIGTERM"));

const completed = await Promise.race(processes.map(async (child) => ({ child, code: await child.exited })));
stop();
process.exit(completed.code);
