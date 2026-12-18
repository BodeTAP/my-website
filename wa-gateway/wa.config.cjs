// open-wa Easy API config. Secrets come from env (see .env.example).
const required = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`[wa-gateway] Missing env ${name}`);
  return value;
};

// Event names differ between open-wa's legacy and v5 naming; list both.
const EVENTS = [
  "message", "onMessage", "message.received",
  "stateChanged", "onStateChanged", "session.state.changed",
  "logout", "onLogout", "session.logout",
];

module.exports = {
  sessionId: "mfweb",
  sessionDataPath: process.env.SESSION_DIR || "/data",
  host: "0.0.0.0", // container-internal; docker-compose publishes it on 127.0.0.1 only
  port: 8080,
  apiKey: required("WA_API_KEY"),
  executablePath: process.env.CHROME_PATH || "/usr/bin/chromium",
  headless: true,
  qrTimeout: 0, // wait for the QR scan forever instead of exiting
  dashboard: false,
  skipUpdateCheck: true,
  plugins: ["@open-wa/integration-webhook"],
  pluginConfig: {
    webhook: {
      url: required("WA_WEBHOOK_URL"),
      events: EVENTS,
      headers: { "x-webhook-secret": required("WA_WEBHOOK_SECRET") },
      retries: 3,
      timeout: 15000,
    },
  },
};
