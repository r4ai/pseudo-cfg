import { runCli } from "./run";

// A closed pipe (e.g. `pseudo-cfg render | head`) means the reader has all it wants: exit quietly.
process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EPIPE") process.exit(process.exitCode ?? 0);
  throw error;
});

const exitCode = await runCli(process.argv.slice(2));
process.exitCode = exitCode;
