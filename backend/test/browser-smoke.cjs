'use strict';

// Chạy riêng: NODE_PATH trỏ tới thư mục có playwright, hoặc cài playwright ngoài bộ test mặc định.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');
const { createFixture } = require('./fixture');

async function smoke() {
  const fixture = await createFixture();
  let browser;
  try {
    const register = await fetch(fixture.base + '/api/v1/auth/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'browserstudent', password: 'browser-test-123', name: 'Kiểm thử trình duyệt' })
    });
    assert.equal(register.status, 201);
    for (let index = 0; index < 18; index += 1) {
      await fixture.garden.ingestSensors({ temperature: 26 + index / 10, humidity: 60 + index % 8, light: index % 2 }, new Date(Date.now() - (17 - index) * 2000));
    }
    await fixture.garden.ingestSensors({ temperature: 11, humidity: 11, light: 1 }, new Date());
    fixture.hardware.on('message', function acknowledge(topic, payload) {
      if (topic === fixture.config.controlTopic) {
        fixture.hardware.publish(fixture.config.responseTopic, payload.toString() + '_ok');
      }
    });
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on('pageerror', function collect(error) { errors.push(error.message); });
    page.on('console', function collect(message) {
      if (message.type() === 'error') {
        errors.push(message.text());
      }
    });
    await page.goto(fixture.base);
    await page.locator('#lu').fill('browserstudent');
    await page.locator('#lp').fill('browser-test-123');
    await page.locator('#lb').click();
    await page.waitForSelector('#app:not(.hide)');
    await page.waitForSelector('#c-body-co2 svg');
    assert.match(await page.locator('#metrics').innerText(), /DO/);
    assert.equal(await page.locator('.dashboard-charts svg').count(), 4);
    assert.equal(await page.locator('#metrics .metric').count(), 4);
    assert.equal(await page.locator('#device-list .switch').count(), 4);
    assert.equal(await page.locator('#c-body-co2 [data-series=co2]').count(), 1);
    for (const type of ['temperature', 'humidity', 'light']) {
      assert.equal(await page.locator('#c-body-' + type + ' [data-series]').count(), 1);
    }
    assert.match(await page.locator('#metrics').innerText(), /CO₂/);
    assert.match(await page.locator('.simulation-note').innerText(), /mô phỏng/);
    await page.locator('.switch[data-d="pump"]').click();
    await page.waitForFunction(function deviceOn() { return SG.state.dev.pump.on && !SG.state.busy; });
    assert.equal(fixture.repository.commands[0].result, 'success');
    for (const device of ['dt1', 'dt2']) {
      await page.locator('.switch[data-d="' + device + '"]').click();
      await page.waitForFunction(key => SG.state.dev[key].on && !SG.state.busy, device);
      await page.locator('.switch[data-d="' + device + '"]').click();
      await page.waitForFunction(key => !SG.state.dev[key].on && !SG.state.busy, device);
    }
    await page.locator('[data-p="data"]').click();
    await page.waitForFunction(() => document.querySelector('#data-count').textContent.startsWith('76 bản ghi'));
    const emptySearch = page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === '/api/v1/sensors' && url.searchParams.get('by') === 'temperature' && url.searchParams.get('q') === '';
    });
    await page.locator('#d-by').selectOption('temperature');
    assert.equal((await (await emptySearch).json()).data.pagination.total, 76);
    await page.locator('#d-q').fill('11');
    await page.waitForFunction(() => document.querySelector('#data-count').textContent.startsWith('1 bản ghi'));
    assert.deepEqual(await page.locator('#d-body [data-sensor]').evaluateAll(rows => rows.map(row => row.dataset.sensor)), ['temperature']);

    await page.locator('#d-by').selectOption('humidity');
    await page.waitForSelector('#d-body [data-sensor="humidity"]');
    assert.deepEqual(await page.locator('#d-body [data-sensor]').evaluateAll(rows => rows.map(row => row.dataset.sensor)), ['humidity']);

    await page.locator('#d-q').fill('   ');
    await page.waitForFunction(() => document.querySelector('#data-count').textContent.startsWith('76 bản ghi'));
    assert.equal(await page.locator('#d-by').inputValue(), 'humidity');
    assert(await page.locator('#d-body [data-sensor="temperature"]').count() > 0);
    assert(await page.locator('#d-body [data-sensor="humidity"]').count() > 0);
    assert(await page.locator('#d-body [data-sensor="co2"]').count() > 0);
    await page.locator('#d-cl').click();
    assert.equal(await page.locator('#d-by').inputValue(), 'time');
    await page.locator('[data-p="history"]').click();
    await page.locator('#h-dev').selectOption('dt2');
    await page.waitForFunction(() => document.querySelectorAll('#h-body [data-id]').length === 2);
    assert.match(await page.locator('#h-body').innerText(), /ĐT2/);
    await page.waitForSelector('#h-body [data-id]');
    await page.locator('#h-body [data-id]').first().click();
    await page.waitForSelector('#dlg[open]');
    await page.locator('#dlg [data-close]').first().click();
    await page.locator('[data-p="profile"]').click();
    await page.locator('#edit-profile').click();
    await page.locator('#profile-form [name="name"]').fill('Hồ sơ lưu qua API');
    await page.locator('#profile-form [type="submit"]').click();
    await page.waitForFunction(function saved() { return document.querySelector('#prof h2').textContent === 'Hồ sơ lưu qua API'; });
    await page.reload();
    await page.waitForSelector('#app:not(.hide)');
    assert.equal(await page.locator('#side-name').innerText(), 'Hồ sơ lưu qua API');
    const output = path.resolve(__dirname, '../../test-results');
    await fs.mkdir(output, { recursive: true });
    await page.screenshot({ path: path.join(output, 'backend-home.png'), fullPage: true });
    for (const viewport of [{ width: 1920, height: 1080 }, { width: 1366, height: 768 }, { width: 1280, height: 720 }, { width: 1024, height: 768 }]) {
      await page.setViewportSize(viewport);
      await page.waitForFunction(() => {
        const box = document.querySelector('#c-body-co2 .chart-box');
        const svg = box.querySelector('svg');
        return Math.abs(svg.viewBox.baseVal.width - box.clientWidth) < 2;
      });
      const layout = await page.evaluate(() => {
        const main = document.querySelector('#main-content');
        const charts = [...document.querySelectorAll('.dashboard-charts .chart')];
        const devices = [...document.querySelectorAll('#device-list .dev')];
        return {
          overflow: main.scrollHeight - main.clientHeight,
          horizontal: document.documentElement.scrollWidth - innerWidth,
          bottom: Math.max(...devices.map(item => item.getBoundingClientRect().bottom)),
          smallestPlot: Math.min(...charts.map(item => item.querySelector('.chart-box').getBoundingClientRect().height))
        };
      });
      assert(layout.overflow <= 1, JSON.stringify({ viewport, layout }));
      assert(layout.horizontal <= 1, JSON.stringify({ viewport, layout }));
      assert(layout.bottom <= viewport.height, JSON.stringify({ viewport, layout }));
      assert(layout.smallestPlot >= 80, JSON.stringify({ viewport, layout }));
      await page.screenshot({ path: path.join(output, `dashboard-${viewport.width}x${viewport.height}.png`) });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(function sidebarHidden() {
      return document.querySelector('#side').getBoundingClientRect().right <= 1;
    });
    await page.waitForFunction(function chartResized() {
      const svg = document.querySelector('#c-body-co2 svg');
      return svg && svg.getBoundingClientRect().width < 390;
    });
    await page.screenshot({ path: path.join(output, 'backend-mobile.png'), fullPage: true });
    const overflow = await page.evaluate(function overflowWidth() {
      return document.documentElement.scrollWidth > window.innerWidth;
    });
    assert.equal(overflow, false);
    await page.locator('#menu').click();
    await page.locator('#logout').click();
    await page.waitForSelector('#auth:not(.hide)');
    assert.deepEqual(errors, []);
    console.log('Browser smoke PASS: login, chart, MQTT control, data filter, history, profile persistence, session restore, mobile, logout.');
  } finally {
    if (browser) {
      await browser.close();
    }
    await fixture.close();
  }
}

smoke().catch(function failed(error) {
  console.error(error);
  process.exitCode = 1;
});
