import { createOwnerPasswordHash } from "@happymorse/die/auth";

function readHidden(prompt: string) {
  return new Promise<string>((resolve, reject) => {
    if (!process.stdin.isTTY) {
      let value = "";
      process.stdin.setEncoding("utf8");
      process.stdin.on("data", (chunk) => { value += chunk; });
      process.stdin.on("end", () => resolve(value.trimEnd()));
      return;
    }
    process.stdout.write(prompt);
    let value = "";
    process.stdin.setRawMode?.(true);
    process.stdin.resume();
    process.stdin.setEncoding("utf8");
    const onData = (chunk: string) => {
      for (const character of chunk) {
        if (character === "\u0003") {
          process.stdin.setRawMode?.(false);
          process.stdin.pause();
          reject(new Error("Password generation cancelled"));
          return;
        }
        if (character === "\r" || character === "\n") {
          process.stdin.off("data", onData);
          process.stdin.setRawMode?.(false);
          process.stdin.pause();
          process.stdout.write("\n");
          resolve(value);
          return;
        }
        if (character === "\u007f") value = value.slice(0, -1);
        else value += character;
      }
    };
    process.stdin.on("data", onData);
  });
}

const password = await readHidden("Owner password: ");
if (password.length < 12) throw new Error("Use an owner password with at least 12 characters");
const confirmation = await readHidden("Confirm password: ");
if (password !== confirmation) throw new Error("Passwords do not match");
console.log(createOwnerPasswordHash(password));
