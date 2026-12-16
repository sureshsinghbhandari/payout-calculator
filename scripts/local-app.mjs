// The work behind launcher.hta: get new code, install, build, and stop the local server.
//
//   node scripts/local-app.mjs status          what is here: branch, commit, last build, whether a build or install is due (JSON)
//   node scripts/local-app.mjs check           the same after asking GitHub for new commits (git fetch: reads only)
//   node scripts/local-app.mjs update [--pull] with --pull, first takes new commits from GitHub when that is a plain
//                                              fast-forward; then installs packages if package-lock.json changed, and
//                                              builds if the code changed since the last build (stopping this folder's
//                                              running `next start` first, as a build replaces what it serves).
//                                              Writes .launcher/update-result.json.
//   node scripts/local-app.mjs stop            stops this folder's `next start` (never `next dev` or another program)
//
// It never pushes, never merges diverged history and never discards a change: anything unusual is reported and left.
// No setting from .env files is read or printed here.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const stateDir = path.join(root, ".launcher");
const builtFile = path.join(stateDir, "built.json");
const installedFile = path.join(stateDir, "installed.json");
const resultFile = path.join(stateDir, "update-result.json");
const nextBin = path.join(root, "node_modules", "next", "dist", "bin", "next");
const PORT = 3123;

const log = (message) => console.log(`[${new Date().toLocaleTimeString("en-GB")}] ${message}`);
const git = (args, timeout = 30_000) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8", windowsHide: true, timeout, stdio: ["ignore", "pipe", "pipe"] }).trim();
const tryGit = (args, timeout) => {
  try {
    return git(args, timeout);
  } catch {
    return null;
  }
};
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** A fingerprint of uncommitted changes (edits and new files); "" when there are none. */
function changesHash() {
  const status = tryGit(["status", "--porcelain=v1", "-uall"]) ?? "";
  if (!status) return "";
  const hash = createHash("sha1").update(status).update(tryGit(["diff", "HEAD", "--binary"]) ?? "");
  for (const line of status.split("\n")) {
    if (!line.startsWith("??")) continue;
    try {
      hash.update(fs.readFileSync(path.join(root, line.slice(3).replace(/^"|"$/g, ""))));
    } catch {
      // a folder or a file that went away
    }
  }
  return hash.digest("hex");
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function mtime(file) {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return null;
  }
}

function lockHash() {
  try {
    return createHash("sha1").update(fs.readFileSync(path.join(root, "package-lock.json"))).digest("hex");
  } catch {
    return null;
  }
}

/** Every package package-lock.json lists (optional ones aside) is installed at its version. */
function installedMatchesLock() {
  const lock = readJson(path.join(root, "package-lock.json"));
  if (!lock?.packages) return false;
  for (const [where, entry] of Object.entries(lock.packages)) {
    if (!where || entry.optional || entry.devOptional || entry.link) continue;
    if (readJson(path.join(root, where, "package.json"))?.version !== entry.version) return false;
  }
  return true;
}

/**
 * Packages need installing when package-lock.json changed since they were
 * last installed (its fingerprint is remembered; the first time, the
 * installed versions are compared with it instead). File dates are not used:
 * git rewrites files without changing them.
 */
function needsInstall() {
  if (!fs.existsSync(nextBin)) return true;
  const hash = lockHash();
  if (hash && readJson(installedFile)?.lockHash === hash) return false;
  if (!installedMatchesLock()) return true;
  rememberInstall();
  return false;
}

function rememberInstall() {
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(installedFile, JSON.stringify({ lockHash: lockHash(), at: new Date().toISOString() }, null, 2));
}

function status() {
  const head = tryGit(["rev-parse", "--short=7", "HEAD"]);
  const built = readJson(builtFile);
  const hasBuild = fs.existsSync(path.join(root, ".next", "BUILD_ID"));
  const changes = changesHash();
  const counts = tryGit(["rev-list", "--left-right", "--count", "HEAD...@{u}"]);
  const [ahead, behind] = counts ? counts.split(/\s+/).map(Number) : [null, null];
  return {
    branch: tryGit(["rev-parse", "--abbrev-ref", "HEAD"]),
    head,
    subject: tryGit(["log", "-1", "--format=%s"]),
    uncommitted: changes !== "",
    upstream: tryGit(["rev-parse", "--abbrev-ref", "@{u}"]),
    ahead,
    behind,
    lastFetch: mtime(path.join(root, ".git", "FETCH_HEAD")),
    built: hasBuild && built ? { commit: built.commit, uncommitted: Boolean(built.changes), at: built.at } : null,
    needsBuild: !hasBuild || !built || built.commit !== head || built.changes !== changes,
    needsInstall: needsInstall(),
    port: PORT,
  };
}

function fetchFromGitHub() {
  try {
    git(["fetch", "--quiet", "origin"], 90_000);
    return true;
  } catch {
    return false;
  }
}

/** Takes new commits from GitHub only when that is a plain fast-forward of a clean copy. */
function pull() {
  log("Checking GitHub for new code...");
  if (!fetchFromGitHub()) {
    log("GitHub could not be reached, so the code here is used as it is.");
    return 0;
  }
  const upstream = tryGit(["rev-parse", "--abbrev-ref", "@{u}"]);
  if (!upstream) {
    log("This branch does not follow a GitHub branch, so there is nothing to get.");
    return 0;
  }
  const [ahead, behind] = git(["rev-list", "--left-right", "--count", "HEAD...@{u}"]).split(/\s+/).map(Number);
  if (behind === 0) {
    log(`Up to date with ${upstream}${ahead ? ` (${plural(ahead, "commit")} here not on GitHub yet)` : ""}.`);
    return 0;
  }
  if (ahead > 0) {
    log(`GitHub has ${plural(behind, "new commit")}, but this copy has ${plural(ahead, "commit")} of its own, so nothing was merged. Merge or push them yourself; the code here is used as it is.`);
    return 0;
  }
  if (tryGit(["status", "--porcelain", "-uno"])) {
    log(`GitHub has ${plural(behind, "new commit")}, but files here have uncommitted changes, so nothing was taken. Commit them first; the code here is used as it is.`);
    return 0;
  }
  git(["merge", "--ff-only", "--quiet", "@{u}"], 60_000);
  log(`Took ${plural(behind, "new commit")} from GitHub. Now at ${git(["log", "-1", "--format=%h %s"])}.`);
  return behind;
}

/** node.exe processes running this folder's `next start` (directly or through npm), never `next dev`. */
function serverPids() {
  const script = "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | ForEach-Object { \"$($_.ProcessId)`t$($_.CommandLine)\" }";
  let out = "";
  try {
    out = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", windowsHide: true, timeout: 30_000 });
  } catch {
    return [];
  }
  const folder = root.toLowerCase();
  return out
    .split(/\r?\n/)
    .map((line) => line.split("\t"))
    .filter(([, cmd = ""]) => {
      const c = cmd.toLowerCase();
      return c.includes(folder) && c.includes("next\\dist\\bin\\next") && /\sstart(\s|$)/.test(c);
    })
    .map(([pid]) => Number(pid))
    .filter((pid) => pid > 0 && pid !== process.pid);
}

function portFree() {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port: PORT });
    const done = (free) => {
      socket.destroy();
      resolve(free);
    };
    socket.setTimeout(1000, () => done(true));
    socket.once("connect", () => done(false));
    socket.once("error", () => done(true));
  });
}

async function stop() {
  const pids = serverPids();
  for (const pid of pids) {
    try {
      process.kill(pid);
    } catch {
      // already gone
    }
  }
  if (pids.length > 0) {
    for (let i = 0; i < 20 && !(await portFree()); i++) await new Promise((r) => setTimeout(r, 500));
    log(`Stopped the running app (${plural(pids.length, "process")}).`);
  }
  return pids.length;
}

function run(label, command, args, options = {}) {
  log(label);
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit", windowsHide: true, ...options });
  if (result.status !== 0) throw new Error(`${label.replace(/\.\.\.$/, "")} failed (exit code ${result.status ?? result.signal ?? "unknown"}).`);
}

async function update(withPull) {
  fs.mkdirSync(stateDir, { recursive: true });
  const result = { ok: false, pulled: 0, installed: false, built: false, error: null, at: new Date().toISOString() };
  try {
    if (withPull) result.pulled = pull();
    if (needsInstall()) {
      await stop();
      run("Installing packages (package-lock.json changed)...", "npm", ["install", "--no-audit", "--no-fund"], { shell: true });
      rememberInstall();
      result.installed = true;
    }
    const before = status();
    if (before.needsBuild) {
      await stop();
      log(`Building ${before.head}${before.uncommitted ? " with uncommitted changes" : ""}: ${before.subject}`);
      // The same settings `npm run dev` has: next start would otherwise miss the local admin password and session secret.
      run("Running next build (a minute or two)...", process.execPath, ["--env-file-if-exists=.env.development.local", nextBin, "build"]);
      fs.writeFileSync(builtFile, JSON.stringify({ commit: before.head, changes: changesHash(), at: new Date().toISOString() }, null, 2));
      result.built = true;
      log("Build finished.");
    } else {
      log(`Nothing new to build: the last build is ${before.head}${before.uncommitted ? " with the same uncommitted changes" : ""}.`);
    }
    result.ok = true;
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
    log(result.error);
  }
  fs.writeFileSync(resultFile, JSON.stringify(result, null, 2));
  process.exitCode = result.ok ? 0 : 1;
}

const [action, ...flags] = process.argv.slice(2);
if (action === "status") console.log(JSON.stringify(status()));
else if (action === "check") {
  const fetched = fetchFromGitHub();
  console.log(JSON.stringify({ ...status(), fetched }));
}
else if (action === "update") await update(flags.includes("--pull"));
else if (action === "stop") await stop();
else {
  console.error("Usage: node scripts/local-app.mjs status | check | update [--pull] | stop");
  process.exitCode = 2;
}
