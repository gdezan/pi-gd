import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));

test(
  "RPC mode leaves suggestions to the host and makes no utility-model request",
  { timeout: 30_000 },
  async (t) => {
    const base = mkdtempSync(join(tmpdir(), "pi-next-prompt-rpc-"));
    const agent = join(base, "agent");
    mkdirSync(agent);
    const settings = join(agent, "settings.json");
    const log = join(base, "utility.log");
    writeFileSync(
      settings,
      JSON.stringify({ utilityModel: { model: "utility-test/utility", thinkingLevel: "low" } }),
    );
    const child = spawn(
      process.execPath,
      [
        join(root, "node_modules/@earendil-works/pi-coding-agent/dist/cli.js"),
        "--mode",
        "rpc",
        "--no-extensions",
        "--no-skills",
        "--no-context-files",
        "--no-prompt-templates",
        "--offline",
        "--no-approve",
        "--no-session",
        "--provider",
        "utility-test",
        "--model",
        "conversation",
        "-e",
        join(root, "extensions/tests/fixtures/utility-model-provider.ts"),
        "-e",
        join(root, "extensions/pi-next-prompt/index.ts"),
      ],
      {
        cwd: base,
        env: {
          ...process.env,
          HOME: base,
          PI_CODING_AGENT_DIR: agent,
          PI_OFFLINE: "1",
          PI_UTILITY_TEST_LOG: log,
          PI_TELEMETRY: "0",
        },
      },
    );
    const lines = createInterface({ input: child.stdout });
    const events = lines[Symbol.asyncIterator]();
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    t.after(() => {
      lines.close();
      child.kill();
      rmSync(base, { recursive: true, force: true });
    });
    let nextId = 0;
    async function send(command, done) {
      const id = String(++nextId);
      child.stdin.write(`${JSON.stringify({ id, ...command })}\n`);
      const records = [];
      while (true) {
        const line = await events.next();
        assert.ok(!line.done, stderr);
        const event = JSON.parse(line.value);
        records.push(event);
        if (event.type === "response" && event.id === id)
          assert.equal(event.success, true, JSON.stringify(event));
        if (done(event, id)) return records;
      }
    }
    const records = await send(
      { type: "prompt", message: "Please fix the settings bug" },
      (e) => e.type === "agent_settled",
    );
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    const utilityKinds = existsSync(log)
      ? readFileSync(log, "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line).kind)
      : [];
    assert.ok(utilityKinds.includes("conversation"), "fixture conversation ran");
    assert.ok(!utilityKinds.includes("suggestion"), "no suggestion request in RPC mode");
    assert.deepEqual(
      records.filter((e) => e.type === "extension_ui_request" && e.method === "notify"),
      [],
    );
  },
);
