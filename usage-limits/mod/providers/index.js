import { claudeAccount } from "./claude.js";

// The two Claude Code profiles on this machine: personal `claude` and work `claude-<work>`. Order
// here is the order in the status bar, the panel and the settings.
export const PROVIDERS = [
  claudeAccount({ id: "claude", name: "Personal", configDir: ".claude" }),
  claudeAccount({ id: "claude-<work>", name: "Work", configDir: ".claude-<work>" }),
];
