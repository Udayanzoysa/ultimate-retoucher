/** Ports `fetch` refuses to ask ("bad port", from the Fetch standard) and that Windows may give a server that takes any. */
const BLOCKED = new Set([1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);

/** Starts a test's server on a free port of 127.0.0.1 that `fetch` can ask. Returns its origin. */
export async function listen(server) {
  for (;;) {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    if (!BLOCKED.has(port)) return `http://127.0.0.1:${port}`;
    await new Promise((resolve) => server.close(resolve));
  }
}
