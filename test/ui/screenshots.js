'use strict';
// Saves pictures of every scene and the main states into screenshots/.
const fs = require('fs');
const path = require('path');
const { launch, openApp, root } = require('./harness.js');

const out = path.join(root, 'screenshots');
const settle = (page) => page.waitForTimeout(1800); // real time, for CSS transitions

async function main() {
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch();
  const shot = async (page, name) => {
    await settle(page);
    await page.screenshot({ path: path.join(out, name + '.png') });
  };
  // dryRun: false only hides the badge; the page talks to a fake, nothing real runs.
  const open = (settings, extra = {}) => openApp(browser, { ...extra, config: { settings, dryRun: false, ...(extra.config || {}) } });

  for (const scene of ['moon', 'cat', 'aurora', 'rain']) {
    const app = await open({ scene });
    await shot(app.page, scene + '-idle');
    await app.page.click('#startBtn');
    await app.page.clock.runFor(12 * 60000);
    await shot(app.page, scene + '-running');
    await app.context.close();
  }

  // A goodnight ending halfway through (the last 12 seconds of a timer).
  for (const scene of ['moon', 'cat']) {
    const app = await open({ sel: 15, scene });
    await app.page.click('#startBtn');
    await app.page.clock.runFor(15 * 60000 - 6000);
    await shot(app.page, scene + '-ending');
    await app.context.close();
  }

  const settingsApp = await open({ scene: 'cat' });
  await settingsApp.page.click('#settingsBtn');
  await shot(settingsApp.page, 'settings');
  // The bottom of Settings, with the version and Check for updates.
  await settingsApp.page.evaluate(() => document.getElementById('about').scrollIntoView({ block: 'end' }));
  await shot(settingsApp.page, 'settings-about');
  await settingsApp.context.close();

  let app = await open({ mode: 'at', atH: 23, atM: 30 });
  await shot(app.page, 'mode-at');
  await app.page.getByRole('button', { name: 'Countdown' }).click();
  await app.page.getByRole('button', { name: 'Custom' }).click();
  await shot(app.page, 'mode-custom');
  await app.page.getByRole('button', { name: 'When done' }).click();
  await shot(app.page, 'mode-done');
  await app.page.click('#moreJobs');
  await shot(app.page, 'mode-done-picker');
  await app.context.close();

  app = await open({ sel: 15 });
  await app.page.click('#startBtn');
  await app.page.clock.runFor(14 * 60000 + 18000);
  await shot(app.page, 'warning');
  await app.page.clock.runFor(43000);
  await settle(app.page);
  await shot(app.page, 'goodnight');
  await app.context.close();

  app = await open({ sel: 15, scene: 'cat' }, { config: { unsaved: { unsaved: true, failed: false, titles: [] } } });
  await app.page.click('#startBtn');
  await app.page.clock.runFor(14 * 60000 + 18000);
  await shot(app.page, 'warning-unsaved');
  await app.context.close();

  app = await openApp(browser, { file: 'goodnight.html', config: { dryRun: false } });
  await app.page.evaluate(() => window.__fake.controller.start({ mode: 'time', minutes: 15, ending: 'shutdown' }));
  await app.page.clock.runFor(15 * 60000 + 500);
  await app.page.waitForTimeout(1500);
  await shot(app.page, 'goodnight-fullscreen');
  await app.context.close();

  // The wake-up screen: hibernated at 23:41, back at 07:13.
  app = await openApp(browser, { time: new Date(2026, 10, 28, 23, 26, 0), config: { dryRun: false, settings: { sel: 15, scene: 'moon', ending: 'hibernate' } } });
  await app.page.click('#startBtn');
  await app.page.clock.runFor(15 * 60000 + 6000);
  await app.page.clock.fastForward((7 * 60 + 32) * 60000);
  await app.page.evaluate(() => window.__fake.controller.resume());
  await app.page.clock.runFor(500);
  await shot(app.page, 'wake-morning');
  await app.context.close();

  const panel = await openApp(browser, { file: 'panel.html', config: { dryRun: false } });
  await shot(panel.page, 'tray-card-idle');
  await panel.page.click('#start');
  await panel.page.clock.runFor(6 * 60000);
  await shot(panel.page, 'tray-card-running');
  await panel.context.close();
  const cat = await openApp(browser, { file: 'panel.html', config: { dryRun: false, settings: { scene: 'cat' } } });
  await shot(cat.page, 'tray-card-cat');
  await cat.context.close();

  await browser.close();
  console.log('Screenshots saved in ' + out);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
