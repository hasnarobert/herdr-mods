import { claudeAccount } from "./claude.js";
import { codexProvider } from "./codex.js";

// The two Claude Code profiles on this machine: personal `claude` and work `claude-<work>`, then
// Codex. Order here is the order in the status bar, the panel and the settings.
export const PROVIDERS = [
  claudeAccount({ id: "claude", name: "Personal", configDir: ".claude" }),
  claudeAccount({ id: "claude-<work>", name: "Work", configDir: ".claude-<work>" }),
  codexProvider(),
];
