import { AuditLog } from "./audit-log.js";
import { CodexAppServerClient } from "./codex-app-server-client.js";
import { defaultConfig, telegramToken } from "./config.js";
import { CodexClawDaemon } from "./daemon.js";
import { LaunchAgentManager } from "./launch-agent-manager.js";
import { PermissionDoctor } from "./permission-doctor.js";
import { SessionStore } from "./session-store.js";
import { TelegramAdapter } from "./telegram-adapter.js";
import { ensureDir } from "./util.js";

async function main(): Promise<void> {
  const config = defaultConfig();

  const command = process.argv[2];
  const launchAgent = new LaunchAgentManager(config);

  if (command === "doctor") {
    console.log(new PermissionDoctor(config).report());
    return;
  }
  if (command === "install-agent") {
    console.log(`Installed LaunchAgent: ${launchAgent.install()}`);
    return;
  }
  if (command === "uninstall-agent") {
    launchAgent.uninstall();
    console.log("Uninstalled LaunchAgent.");
    return;
  }
  if (command === "agent") {
    const subcommand = process.argv[3];
    if (subcommand === "start") launchAgent.start();
    else if (subcommand === "stop") launchAgent.stop();
    else if (subcommand === "restart") launchAgent.restart();
    else if (subcommand === "status") console.log(launchAgent.status());
    else throw new Error("Usage: agent start|stop|restart|status");
    return;
  }

  ensureDir(config.stateDir);
  ensureDir(config.attachmentDir);
  ensureDir(config.recordingDir);

  const audit = new AuditLog(config.auditDbPath);
  const sessions = new SessionStore(config.stateDir);
  const codex = new CodexAppServerClient(config);
  let daemon: CodexClawDaemon;
  const telegram = new TelegramAdapter(telegramToken(config), config, {
    onMessage: (message) => daemon.handleTelegramMessage(message),
    onApprovalAction: (action, userId, chatId) => daemon.handleApprovalAction(action, userId, chatId)
  });
  daemon = new CodexClawDaemon(config, codex, telegram, sessions, audit);
  await daemon.start();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
