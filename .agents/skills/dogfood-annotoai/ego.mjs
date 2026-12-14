// target.py prefixes this script with the JSON configuration for the run.
const assert = (await import("node:assert/strict")).default;
const profile = (await profiles()).find(p => p.id === config.profileId);
assert.equal(profile?.name, config.profileName, "Ego daily profile identity changed");
const task = await taskSpace("AnnoToAI dogfood " + config.runId, { profileId: profile.id });

try {
  const manager = task.page("p1");
  await manager.goto("chrome://extensions/?id=" + config.extensionId);
  async function installed() {
    const rows = await manager.evaluate(async () => {
      const extensions = await chrome.developerPrivate.getExtensionsInfo({
        includeDisabled: true,
        includeTerminated: true,
      });
      return extensions.filter(e => e.name === "AnnoToAI").map(e => ({
        id: e.id, version: e.version, state: e.state, path: e.path, location: e.location,
      }));
    });
    assert.equal(rows.length, 1, "Expected one AnnoToAI install in the daily profile");
    const entry = rows[0];
    assert.equal(entry.id, config.extensionId);
    assert.equal(entry.path, config.path);
    assert.equal(entry.location, "UNPACKED");
    assert.equal(entry.state, "ENABLED");
    return entry;
  }

  const before = await installed();
  if (config.reload) {
    const reloadLabel = await manager.evaluate(() => {
      const detail = document.querySelector("extensions-manager")?.shadowRoot
        ?.querySelector("extensions-detail-view");
      const button = detail?.shadowRoot?.querySelector("#dev-reload-button");
      if (!button?.getClientRects().length) throw Error("AnnoToAI reload button is unavailable");
      return button.getAttribute("aria-label");
    });
    await manager.click('loc=role:button[name=' + JSON.stringify(reloadLabel) + ']', {
      label: "Reload the AnnoToAI extension",
    });
  }

  const about = await task.newPage();
  const aboutUrl = "chrome-extension://" + config.extensionId + "/about.html";
  let manifest;
  // Extension origins are briefly unavailable while the browser reloads an unpacked extension.
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      await about.goto(aboutUrl);
      manifest = await about.evaluate(() => chrome.runtime.getManifest());
      if (!config.reload || (manifest.version_name ?? "") === config.expectedLabel) break;
    } catch (error) {
      if (!config.reload || attempt === 7) throw error;
    }
    await new Promise(resolve => setTimeout(resolve, 300));
  }

  const entry = config.reload ? await installed() : before;
  assert.equal(manifest.version_name || manifest.version, entry.version);
  if (config.reload) {
    assert.equal(manifest.version_name ?? "", config.expectedLabel, "Runtime has a different build");
  }
  const runtime = await about.evaluate(async () => {
    const hashes = {};
    const { version, version_name } = chrome.runtime.getManifest();
    const resources = ["background.js", "content.js"];
    if (/\(git [0-9a-f]{7}\)$/.test(version_name)) resources.push("build.json");
    for (const name of resources) {
      const response = await fetch(chrome.runtime.getURL(name), { cache: "no-store" });
      if (!response.ok) throw Error("Cannot read loaded extension resource " + name);
      const bytes = await crypto.subtle.digest("SHA-256", await response.arrayBuffer());
      hashes[name] = Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, "0")).join("");
    }
    return { id: chrome.runtime.id, version, label: version_name ?? "", hashes };
  });
  assert.equal(runtime.id, entry.id);
  assert.equal(runtime.label || runtime.version, entry.version);

  if (config.fixture) {
    const page = await task.newPage();
    await page.goto(config.fixture);
    await page.waitForSelector("#fixture");
    await about.evaluate(async url => {
      const [tab] = await chrome.tabs.query({ url });
      if (!tab?.id) throw Error("Cannot find the new loopback tab");
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
      await chrome.tabs.sendMessage(tab.id, { type: "activate" }, { frameId: 0 });
    }, config.fixture);
    await page.waitForFunction(() => {
      const toolbar = document.querySelector("#annotoai")?.shadowRoot?.querySelector('[role="toolbar"]');
      return Boolean(toolbar?.getClientRects().length);
    });
    const exitLabel = await about.evaluate(() => chrome.i18n.getMessage("exit") || "退出标注");
    await page.click('loc=role:button[name=' + JSON.stringify(exitLabel) + ']', {
      label: "Exit the AnnoToAI overlay",
    });
    await page.waitForSelector("#annotoai", { state: "detached" });
  }
  console.log("ANNOTOAI_RESULT " + JSON.stringify({ entry, runtime, smoke: Boolean(config.fixture) }));
} finally {
  await task.finish({ keep: [] });
}
