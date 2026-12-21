// Keeps the bot up 24/7 on GitHub Actions, where one job dies after 6 hours.
//
// Timeline of one run (defaults: RUN_MINUTES=345, rooms live up to 60 min):
//
//   0 min ............ start, take commands
//   ~270 min ......... trigger the next run (workflow_dispatch, handoff=true)
//   ~280 min ......... once the next run is confirmed up: stop taking NEW
//                      commands (the next run answers them), keep serving
//                      the rooms already open - they need at most 60 min
//   all rooms done ... exit cleanly (at the latest at 345 min)
//
// So the two runs overlap for about an hour and no room is ever cut off by
// the handoff. While both are connected, Discord delivers each command to
// both; only one can acknowledge it (the other gets "already acknowledged"
// and drops it), so nothing is handled twice.
// If the next run never shows up, this one keeps taking commands (with room
// lifetimes shortened to fit) and keeps re-triggering it.

const GH_API = "https://api.github.com";
const ACTIVE = new Set(["queued", "in_progress", "waiting", "pending", "requested"]);

export class Lifecycle {
  constructor({ roomTimeoutMs, log }) {
    const env = process.env;
    this.log = log;
    this.jobStart = Number(env.JOB_START_S) * 1000 || Date.now();
    const runMin = Number(env.RUN_MINUTES || 0);
    this.hardStop = runMin > 0 ? this.jobStart + runMin * 60_000 : Infinity;
    this.handoffAt = this.hardStop - roomTimeoutMs - 15 * 60_000;
    this.drainAt = this.hardStop - roomTimeoutMs - 5 * 60_000;
    this.gh = {
      token: env.GH_TOKEN || env.GITHUB_TOKEN || "",
      repo: env.GITHUB_REPOSITORY || "",
      ref: env.GITHUB_REF_NAME || "main",
      runId: Number(env.GITHUB_RUN_ID || 0),
      workflow: env.WORKFLOW_FILE || "bot.yml",
    };
    this.onGitHub = !!(this.gh.token && this.gh.repo && this.gh.runId && Number.isFinite(this.hardStop));
    this.triggeredAt = 0;
    this.successorUp = false;
    this.draining = false;
  }

  // Should this process answer a new command right now?
  acceptingNew() {
    if (this.draining) return false;
    return this.hardStop - Date.now() > 3 * 60_000;
  }

  // Latest moment a room opened now may stay open.
  roomDeadline(timeoutMs) {
    return Math.min(Date.now() + timeoutMs, this.hardStop - 60_000);
  }

  // Called every ~30s by the bot. Returns "exit" when it's time to quit.
  async tick(openRooms) {
    const now = Date.now();
    if (now >= this.hardStop) return "exit";
    if (this.draining && openRooms === 0) return "exit";
    if (!this.onGitHub || now < this.handoffAt) return "run";

    try {
      const runs = await this._otherActiveRuns();
      const newer = runs.filter((r) => r.id > this.gh.runId);
      if (newer.length === 0 && now - this.triggeredAt > 5 * 60_000) {
        await this._triggerNext();
        this.triggeredAt = now;
        this.log("handoff: next run triggered");
      }
      // "Up" = its job has been running for 2+ minutes (setup takes < 1 min).
      this.successorUp = newer.some(
        (r) => r.status === "in_progress" && now - Date.parse(r.run_started_at || r.created_at) > 2 * 60_000,
      );
    } catch (e) {
      this.log(`handoff check failed: ${e.message}`);
    }
    if (!this.draining && this.successorUp && now >= this.drainAt) {
      this.draining = true;
      this.log(`handoff: next run is up, draining (${openRooms} room(s) still open)`);
      if (openRooms === 0) return "exit";
    }
    return "run";
  }

  async _api(path, opts = {}) {
    const res = await fetch(GH_API + path, {
      ...opts,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${this.gh.token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "halgal-discord-bot",
        ...(opts.body ? { "Content-Type": "application/json" } : {}),
      },
    });
    if (!res.ok) throw new Error(`GitHub API ${res.status} on ${path}`);
    return res.status === 204 ? null : res.json();
  }

  async _otherActiveRuns() {
    const { repo, workflow, runId } = this.gh;
    const data = await this._api(`/repos/${repo}/actions/workflows/${workflow}/runs?per_page=20`);
    return (data.workflow_runs || []).filter((r) => r.id !== runId && ACTIVE.has(r.status));
  }

  _triggerNext() {
    const { repo, workflow, ref } = this.gh;
    return this._api(`/repos/${repo}/actions/workflows/${workflow}/dispatches`, {
      method: "POST",
      body: JSON.stringify({ ref, inputs: { handoff: "true" } }),
    });
  }
}
