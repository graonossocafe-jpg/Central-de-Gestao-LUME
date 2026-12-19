import app from "./app";
import { logger } from "./lib/logger";
import { provisionConfiguredInitialAdmin } from "./lib/initial-admin";
import { luaVoiceSocketGateway } from "./lib/lume-voice-socket";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const server = app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
  void provisionConfiguredInitialAdmin()
    .then(status => logger.info({ status }, "Initial administrator provisioning checked"))
    .catch(() => logger.error("Initial administrator provisioning failed; inspect identity provider availability and configuration"));
});
luaVoiceSocketGateway.attach(server);
