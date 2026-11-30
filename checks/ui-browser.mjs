import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');
const bcrypt = require('bcrypt');
const root = path.resolve(import.meta.dirname, '..');
const evidenceDir = path.join(root, 'docs/ui-evidence');
const findings = [];
let browser;
let server;
let temporaryDirectory;
let baseUrl;

function check(name, passed, detail = '') {
  const status = passed ? 'PASS' : 'FAIL';
  console.log(`${status} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!passed) findings.push(name);
}

function runNode(script, env) {
  const result = spawnSync(process.execPath, [script], {
    cwd: root,
    env,
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(`${script} failed:\n${result.stdout}\n${result.stderr}`);
  }
}

async function reservePort() {
  const net = await import('node:net');
  const listener = net.createServer();
  await new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', resolve);
  });
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((error) => (
    error ? reject(error) : resolve()
  )));
  return port;
}

async function waitForServer() {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`App exited with ${server.exitCode}`);
    try {
      const response = await fetch(`${baseUrl}/health`);
      if (response.ok) return;
    } catch (error) {
      await delay(100);
    }
  }
  throw new Error('Local test app did not become ready within 15 seconds');
}

async function screenshot(page, name) {
  await page.screenshot({
    path: path.join(evidenceDir, name),
    fullPage: true,
    animations: 'disabled',
  });
}

async function tabUntil(page, selector, maxTabs = 40) {
  for (let index = 0; index < maxTabs; index += 1) {
    await page.keyboard.press('Tab');
    const focused = await page.evaluate((target) => (
      Boolean(document.activeElement?.matches(target))
    ), selector);
    if (focused) return;
  }
  throw new Error(`Keyboard Tab did not reach ${selector}`);
}

async function ensureGuestForm(page, route) {
  await page.goto(`${baseUrl}${route}`, { waitUntil: 'domcontentloaded' });
  await page.locator('#auth-panel:not([hidden])').waitFor();
}

function jsonResponse(status, body) {
  return {
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  };
}

async function loginWithForm(page, email, password) {
  await ensureGuestForm(page, '/login.html');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
}

async function visiblePageMetrics(page) {
  return page.evaluate(() => {
    const visible = (element) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== 'none'
        && style.visibility !== 'hidden'
        && rect.width > 0
        && rect.height > 0;
    };
    const elements = [...document.querySelectorAll('body *')].filter(visible);
    const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth;
    const clipped = elements
      .filter((element) => element.scrollWidth > element.clientWidth + 1)
      .map((element) => ({
        node: `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ''}`,
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
      }))
      .slice(0, 5);
    const targets = elements
      .filter((element) => element.matches('a[href],button,input,textarea,select,[role="button"]'))
      .map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          name: element.getAttribute('aria-label')
            || element.innerText
            || element.labels?.[0]?.innerText
            || element.getAttribute('name')
            || element.tagName.toLowerCase(),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        };
      });
    const fields = [...document.querySelectorAll('input,textarea,select')]
      .filter(visible)
      .map((field) => ({
        name: field.labels?.[0]?.innerText?.trim()
          || field.getAttribute('aria-label')
          || field.getAttribute('aria-labelledby')
          || '',
        type: field.tagName.toLowerCase(),
      }));
    return {
      title: document.title,
      lang: document.documentElement.lang,
      langMatches: document.documentElement.matches(':lang(en)'),
      overflow,
      clipped,
      targets,
      fields,
    };
  });
}

async function accessibilityTree(page) {
  const session = await page.context().newCDPSession(page);
  try {
    const { nodes } = await session.send('Accessibility.getFullAXTree');
    return nodes;
  } finally {
    await session.detach();
  }
}

async function checkFocusVisibility(page, route) {
  await page.goto(`${baseUrl}${route}`, { waitUntil: 'domcontentloaded' });
  if (route === '/login.html' || route === '/register.html') {
    await page.locator('#auth-panel:not([hidden])').waitFor();
  } else {
    await page.waitForTimeout(100);
  }
  const focusableCount = await page.locator(
    'a[href]:visible,button:not([disabled]):visible,input:not([disabled]):visible,'
      + 'textarea:not([disabled]):visible,select:not([disabled]):visible,[tabindex]:not([tabindex="-1"]):visible'
  ).count();
  const visibleFocuses = [];
  const failures = [];
  const visited = new Set();
  for (let index = 0; index < focusableCount + 2; index += 1) {
    await page.keyboard.press('Tab');
    const state = await page.evaluate(() => {
      const element = document.activeElement;
      if (!element || element === document.body) return null;
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      const hasIndicator = (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0)
        || style.boxShadow !== 'none';
      return {
        name: element.getAttribute('aria-label')
          || element.innerText
          || element.labels?.[0]?.innerText
          || element.id
          || element.tagName,
        key: `${element.tagName}:${element.id}:${element.innerText}`,
        hasIndicator,
        inViewport: rect.left >= 0
          && rect.top >= 0
          && rect.right <= innerWidth
          && rect.bottom <= innerHeight,
      };
    });
    if (!state || visited.has(state.key)) break;
    visited.add(state.key);
    visibleFocuses.push(state.name);
    if (!state.hasIndicator || !state.inViewport) failures.push(state.name);
  }
  return { count: focusableCount, seen: visibleFocuses.length, failures };
}

async function contrastFindings(page) {
  return page.evaluate(() => {
    function rgb(value) {
      const parts = value.match(/[\d.]+/g)?.map(Number);
      if (!parts || parts.length < 3) return null;
      return [parts[0], parts[1], parts[2], parts.length > 3 ? parts[3] : 1];
    }
    function luminance(color) {
      const channels = color.slice(0, 3).map((value) => {
        const s = value / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    }
    function blend(foreground, background) {
      const alpha = foreground[3];
      return foreground.slice(0, 3).map((channel, index) => (
        channel * alpha + background[index] * (1 - alpha)
      )).concat(1);
    }

    const white = [255, 255, 255, 1];
    const results = [];
    for (const element of document.querySelectorAll('body *')) {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      if (
        !element.textContent.trim()
        || style.display === 'none'
        || style.visibility === 'hidden'
        || rect.width === 0
        || rect.height === 0
      ) continue;

      let background = white;
      for (let parent = element; parent; parent = parent.parentElement) {
        const color = rgb(getComputedStyle(parent).backgroundColor);
        if (color && color[3] > 0) {
          background = blend(color, background);
          if (color[3] === 1) break;
        }
      }
      const foreground = rgb(style.color);
      if (!foreground) continue;
      const effectiveForeground = blend(foreground, background);
      const values = [luminance(effectiveForeground), luminance(background)].sort((a, b) => b - a);
      const ratio = (values[0] + 0.05) / (values[1] + 0.05);
      const fontSize = parseFloat(style.fontSize);
      const large = fontSize >= 24 || (fontSize >= 18.66 && Number(style.fontWeight) >= 700);
      if (ratio < (large ? 3 : 4.5)) {
        results.push({
          text: element.textContent.trim().replace(/\s+/g, ' ').slice(0, 55),
          ratio: Number(ratio.toFixed(2)),
        });
      }
    }
    return results;
  });
}

async function loadingCardMetrics(page, selector) {
  return page.locator(selector).evaluateAll((cards) => cards.map((card) => {
    const rect = card.getBoundingClientRect();
    return {
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      hiddenFromAssistiveTechnology: card.getAttribute('aria-hidden') === 'true',
      markedAsPlaceholder: card.hasAttribute('data-loading-placeholder'),
      hasFocusableChildren: Boolean(card.querySelector(
        'a[href],button,input,textarea,select,[tabindex]:not([tabindex="-1"])'
      )),
      hasVisualBars: card.querySelectorAll('.loading-card__bar').length >= 4,
    };
  }));
}

function checkLoadingCards(name, cards, expectedCount) {
  const valid = cards.length === expectedCount && cards.every((card) => (
    card.width > 0
    && card.height >= 200
    && card.hiddenFromAssistiveTechnology
    && card.markedAsPlaceholder
    && !card.hasFocusableChildren
    && card.hasVisualBars
  ));
  check(name, valid, `${cards.length} cards: ${JSON.stringify(cards)}`);
}

try {
  await fs.mkdir(evidenceDir, { recursive: true });
  temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'club-events-browser-audit-'));
  const dbPath = path.join(temporaryDirectory, 'audit.db');
  const sessionSecret = require('node:crypto').randomBytes(32).toString('hex');
  const studentEmail = `student-${require('node:crypto').randomBytes(8).toString('hex')}@example.test`;
  const organizerEmail = `organizer-${require('node:crypto').randomBytes(8).toString('hex')}@example.test`;
  const password = require('node:crypto').randomBytes(24).toString('base64url');
  const env = {
    ...process.env,
    DB_PATH: dbPath,
    SESSION_SECRET: sessionSecret,
    NODE_ENV: 'test',
  };

  runNode('database/init.js', env);
  const db = new Database(dbPath);
  const insertUser = db.prepare(
    'INSERT INTO users (email, password, role) VALUES (?, ?, ?)'
  );
  insertUser.run(studentEmail, bcrypt.hashSync(password, 10), 'student');
  insertUser.run(organizerEmail, bcrypt.hashSync(password, 10), 'organizer');
  db.close();

  const port = await reservePort();
  baseUrl = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['src/server.js'], {
    cwd: root,
    env: { ...env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverOutput = '';
  server.stdout.setEncoding('utf8').on('data', (data) => { serverOutput += data; });
  server.stderr.setEncoding('utf8').on('data', (data) => { serverOutput += data; });
  await waitForServer();
  console.log(`Local isolated app ready at ${baseUrl}`);

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const auditPage = await context.newPage();
  const routes = ['/', '/login.html', '/register.html', '/my-events.html', '/organizer.html'];
  const layoutResults = [];

  for (const width of [380, 768, 1280]) {
    await auditPage.setViewportSize({ width, height: 900 });
    for (const route of routes) {
      await auditPage.goto(`${baseUrl}${route}`, { waitUntil: 'domcontentloaded' });
      await auditPage.waitForTimeout(80);
      const metrics = await visiblePageMetrics(auditPage);
      layoutResults.push({ width, route, ...metrics });
      check(`no horizontal overflow at ${width}px ${route}`, !metrics.overflow,
        metrics.overflow ? `${metrics.clipped.map(({ node, scrollWidth, clientWidth }) => (
          `${node} ${scrollWidth}/${clientWidth}px`
        )).join(', ')}` : '');
      if (width === 1280) {
        check(`document title and lang ${route}`,
          metrics.title.length > 3 && metrics.lang === 'en' && metrics.langMatches,
          `${metrics.title}; lang=${metrics.lang || '(missing)'}; :lang(en)=${metrics.langMatches}`);
        const nodes = await accessibilityTree(auditPage);
        const root = nodes.find((node) => node.role?.value === 'RootWebArea');
        const rootLanguage = root?.properties?.find((property) => property.name === 'language')?.value?.value;
        check(`accessibility tree exposes the page title ${route}`,
          root?.name?.value === metrics.title,
          `name=${root?.name?.value ?? '(missing)'}`);
        if (!rootLanguage && width === 1280 && route === '/') {
          console.log('INFO Chromium AX tree omits document language; verified html[lang] and :lang(en) matching. This does not verify screen-reader speech.');
        }
        const fieldsInTree = new Set(nodes.map((node) => node.name?.value).filter(Boolean));
        const inaccessibleFields = metrics.fields
          .filter((field) => !fieldsInTree.has(field.name))
          .map((field) => `${field.name} (${route})`);
        check(`form labels appear in Chromium accessibility tree ${route}`,
          inaccessibleFields.length === 0,
          inaccessibleFields.join(', ') || 'all visible field names appear');
      }
      if (route === '/' && [380, 768, 1280].includes(width)) {
        await screenshot(auditPage, `browser-viewport-${width}.png`);
      }
      if (route === '/organizer.html' && width === 768) {
        await screenshot(auditPage, 'browser-organizer-768.png');
      }
    }
  }

  const missingNames = layoutResults
    .filter((item) => item.route === '/login.html'
      || item.route === '/register.html'
      || item.route === '/organizer.html')
    .flatMap((item) => item.fields.filter((field) => !field.name)
      .map((field) => `${item.route}:${field.type}`));
  check('all visible form fields expose accessible names', missingNames.length === 0,
    missingNames.join(', ') || 'all form inputs have associated labels');

  const shortTargets = layoutResults
    .filter((item) => item.width === 380)
    .flatMap((item) => item.targets
      .filter((target) => target.width < 44 || target.height < 44)
      .map((target) => `${item.route}:${target.name} ${target.width}x${target.height}`));
  check('interactive targets are at least 44x44px at phone width', shortTargets.length === 0,
    shortTargets.slice(0, 8).join('; ') || 'all visible targets meet the minimum');

  const focusResults = [];
  for (const route of routes) {
    const result = await checkFocusVisibility(auditPage, route);
    focusResults.push({ route, ...result });
  }
  const focusFailures = focusResults.flatMap((result) => result.failures.map((name) => (
    `${result.route}:${name}`
  )));
  check('keyboard focus indicator is visible on each page', focusFailures.length === 0,
    focusFailures.slice(0, 8).join('; ') || focusResults.map(({ route, seen }) => `${route} ${seen} controls`).join(', '));

  await auditPage.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
  const designMetrics = await auditPage.evaluate(() => {
    const offScale = [];
    function inspectRules(rules) {
      for (const rule of rules) {
        if (rule.cssRules) inspectRules(rule.cssRules);
        if (!rule.style) continue;
        for (const property of [
          'margin', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
          'padding', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
          'gap', 'row-gap', 'column-gap',
        ]) {
          const value = rule.style.getPropertyValue(property);
          if (value && /(?:^|\s)(?!0(?:px|rem|em)?(?:\s|$))-?(?:\d*\.?\d+)(?:px|rem|em)(?=\s|$)/.test(value)) {
            offScale.push(`${property}: ${value.trim()}`);
          }
        }
        const fontSize = rule.style.getPropertyValue('font-size');
        if (
          fontSize
          && !fontSize.includes('var(')
          && !/^(?:inherit|initial|unset|revert|revert-layer)$/i.test(fontSize.trim())
          && !/^0(?:px|rem|em)?$/.test(fontSize.trim())
        ) {
          offScale.push(`font-size: ${fontSize.trim()}`);
        }
      }
    }
    for (const sheet of document.styleSheets) {
      try {
        inspectRules(sheet.cssRules);
      } catch (error) {
        offScale.push('unreadable stylesheet');
      }
    }
    return {
      offScale,
    };
  });
  check('spacing and type use one token scale',
    designMetrics.offScale.length === 0,
    designMetrics.offScale.join('; ') || 'all values reference design tokens');

  await auditPage.setViewportSize({ width: 1280, height: 900 });
  const contrastFailures = await contrastFindings(auditPage);
  check('normal text contrast meets WCAG AA on events page', contrastFailures.length === 0,
    contrastFailures.slice(0, 5).map((item) => `${item.ratio}:1 "${item.text}"`).join('; ')
      || 'all measured text passes');

  await ensureGuestForm(auditPage, '/login.html');
  await tabUntil(auditPage, '#auth-email');
  await auditPage.keyboard.type(studentEmail);
  await auditPage.keyboard.press('Tab');
  check('keyboard reaches password after email',
    await auditPage.evaluate(() => document.activeElement?.id === 'auth-password'));
  await auditPage.keyboard.type(password);
  await auditPage.keyboard.press('Tab');
  check('keyboard reaches login submit after password',
    await auditPage.evaluate(() => document.activeElement?.id === 'auth-submit'));
  await auditPage.keyboard.press('Enter');
  await auditPage.waitForURL(`${baseUrl}/`);
  await tabUntil(auditPage, 'button.register-button');
  await auditPage.keyboard.press('Enter');
  await auditPage.locator('#events-status').filter({ hasText: 'Event registered successfully.' }).waitFor();
  await screenshot(auditPage, 'events-success.png');
  await auditPage.keyboard.press('Shift+Tab');
  check('keyboard returns to logout after the core action',
    await auditPage.evaluate(() => document.activeElement?.id === 'auth-nav-logout'));
  const logoutNavigation = auditPage.waitForNavigation({ waitUntil: 'domcontentloaded' });
  await auditPage.keyboard.press('Enter');
  await logoutNavigation;
  await auditPage.locator('[data-auth-guest]:visible').first().waitFor();
  await auditPage.waitForFunction(() => document.querySelector('#auth-nav-logout')?.hidden === true);
  const signedOutState = await auditPage.evaluate(() => ({
    logoutHidden: document.querySelector('#auth-nav-logout')?.hidden,
    visibleGuestLinks: [...document.querySelectorAll('[data-auth-guest]')]
      .filter((link) => !link.hidden).length,
  }));
  check('keyboard-only sign-in, event registration, and sign-out completes',
    signedOutState.logoutHidden && signedOutState.visibleGuestLinks > 0,
    `logout hidden=${signedOutState.logoutHidden}; guest links=${signedOutState.visibleGuestLinks}`);

  const eventsStates = await context.newPage();
  let releaseEvents;
  let eventsPending = new Promise((resolve) => { releaseEvents = resolve; });
  await eventsStates.route('**/api/events', async (route) => {
    await eventsPending;
    await route.fulfill(jsonResponse(200, []));
  });
  for (const width of [380, 768, 1280]) {
    await eventsStates.setViewportSize({ width, height: 900 });
    let domContentLoadedAt;
    eventsStates.once('domcontentloaded', () => { domContentLoadedAt = Date.now(); });
    await eventsStates.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
    await eventsStates.locator('#events-status').getByText('Loading upcoming events...').waitFor();
    if (width === 768) {
      const loadingMs = Date.now() - domContentLoadedAt;
      check('events loading state appears within 100ms', loadingMs <= 100, `${loadingMs}ms`);
    }
    checkLoadingCards(
      `Events loading reserves accessible card space at ${width}px`,
      await loadingCardMetrics(eventsStates, '#events-list [data-loading-placeholder]'),
      3
    );
    if (width === 768) await screenshot(eventsStates, 'events-loading.png');
    releaseEvents();
    await eventsStates.locator('#events-status').getByText('No upcoming events. Check back soon.').waitFor();
    check(`Events loading placeholders clear after response at ${width}px`,
      await eventsStates.locator('#events-list [data-loading-placeholder]').count() === 0);
    check('events empty state suggests when to return',
      (await eventsStates.locator('#events-status').innerText()).includes('Check back soon'));
    if (width === 768) await screenshot(eventsStates, 'events-empty.png');
    if (width < 1280) {
      eventsPending = new Promise((resolve) => { releaseEvents = resolve; });
    }
  }

  const eventsError = await context.newPage();
  await eventsError.setViewportSize({ width: 768, height: 900 });
  await eventsError.route('**/api/events', (route) => route.fulfill(jsonResponse(503, {
    error: 'internal test response must not be shown',
  })));
  await eventsError.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
  await eventsError.locator('#events-status').getByText('Could not load events. Please try again.').waitFor();
  check('events API failure is presented as readable UI, not raw JSON',
    await eventsError.locator('#events-status').innerText().then((text) => (
      text.includes('Could not load') && !text.includes('internal test response')
    )));
  check('events loading placeholders clear after API failure',
    await eventsError.locator('#events-list [data-loading-placeholder]').count() === 0);
  await screenshot(eventsError, 'events-error.png');

  const myEventsContext = await browser.newContext({ viewport: { width: 768, height: 900 } });
  const myEventsPage = await myEventsContext.newPage();
  await loginWithForm(myEventsPage, studentEmail, password);
  await myEventsPage.waitForURL(`${baseUrl}/`);
  let releaseRegistrations;
  let registrationsPending = new Promise((resolve) => { releaseRegistrations = resolve; });
  await myEventsPage.route('**/api/registrations', async (route) => {
    await registrationsPending;
    await route.fulfill(jsonResponse(200, []));
  });
  for (const width of [380, 768, 1280]) {
    await myEventsPage.setViewportSize({ width, height: 900 });
    let myEventsDomContentLoadedAt;
    myEventsPage.once('domcontentloaded', () => { myEventsDomContentLoadedAt = Date.now(); });
    await myEventsPage.goto(`${baseUrl}/my-events.html`, { waitUntil: 'domcontentloaded' });
    await myEventsPage.locator('#my-events-status').getByText('Loading your registrations...').waitFor();
    if (width === 768) {
      const myEventsLoadingMs = Date.now() - myEventsDomContentLoadedAt;
      check('My Events loading state appears within 100ms',
        myEventsLoadingMs <= 100, `${myEventsLoadingMs}ms`);
    }
    checkLoadingCards(
      `My Events loading reserves accessible card space at ${width}px`,
      await loadingCardMetrics(myEventsPage, '#my-events-list [data-loading-placeholder]'),
      1
    );
    if (width === 768) await screenshot(myEventsPage, 'my-events-loading.png');
    releaseRegistrations();
    await myEventsPage.locator('#my-events-status').getByText('No registrations yet.').waitFor();
    check(`My Events loading placeholders clear after response at ${width}px`,
      await myEventsPage.locator('#my-events-list [data-loading-placeholder]').count() === 0);
    check('My Events empty state gives a next step',
      (await myEventsPage.locator('#my-events-status').innerText()).includes('Browse upcoming events'));
    if (width < 1280) {
      registrationsPending = new Promise((resolve) => { releaseRegistrations = resolve; });
    }
  }
  await myEventsPage.unroute('**/api/registrations');
  await myEventsPage.reload();
  await myEventsPage.getByRole('button', { name: 'Cancel registration' }).waitFor();
  myEventsPage.once('dialog', (dialog) => dialog.accept());
  await myEventsPage.getByRole('button', { name: 'Cancel registration' }).click();
  await myEventsPage.locator('#my-events-status').getByText('Registration cancelled successfully.').waitFor();
  check('registration cancellation is visibly confirmed without a page reload',
    await myEventsPage.locator('#my-events-list').locator('li').count() === 0);
  await myEventsPage.route('**/api/registrations', (route) => route.fulfill(jsonResponse(500, {
    error: 'private test data',
  })));
  await myEventsPage.reload();
  await myEventsPage.locator('#my-events-status').getByText('Could not load your registrations. Please try again.').waitFor();
  check('registration API failure is readable and hides response details',
    !(await myEventsPage.locator('#my-events-status').innerText()).includes('private test data'));
  check('My Events loading placeholders clear after API failure',
    await myEventsPage.locator('#my-events-list [data-loading-placeholder]').count() === 0);

  const authErrorPage = await context.newPage();
  await authErrorPage.route('**/api/auth/login', (route) => route.fulfill(jsonResponse(401, {
    error: 'Invalid email or password',
  })));
  await ensureGuestForm(authErrorPage, '/login.html');
  await authErrorPage.getByLabel('Email', { exact: true }).fill(studentEmail);
  await authErrorPage.getByLabel('Password', { exact: true }).fill(password);
  await authErrorPage.getByRole('button', { name: 'Log in', exact: true }).click();
  await authErrorPage.locator('#auth-status').getByText('Invalid email or password').waitFor();
  check('authentication failure is shown as readable UI',
    await authErrorPage.locator('#auth-status').isVisible());

  const authLoadingPage = await context.newPage();
  await authLoadingPage.route('**/api/auth/login', async (route) => {
    await delay(200);
    await route.fulfill(jsonResponse(401, { error: 'Invalid email or password' }));
  });
  await ensureGuestForm(authLoadingPage, '/login.html');
  await authLoadingPage.getByLabel('Email', { exact: true }).fill(studentEmail);
  await authLoadingPage.getByLabel('Password', { exact: true }).fill(password);
  const loginStarted = Date.now();
  await authLoadingPage.getByRole('button', { name: 'Log in', exact: true }).click();
  await authLoadingPage.locator('#auth-status').getByText('Signing in...').waitFor();
  const loginLoadingMs = Date.now() - loginStarted;
  check('login loading feedback appears within 100ms and disables submit',
    loginLoadingMs <= 100 && await authLoadingPage.getByRole('button', { name: 'Logging in...' }).isDisabled(),
    `${loginLoadingMs}ms`);

  const registerLoadingPage = await context.newPage();
  let releaseRegistration;
  const registrationPending = new Promise((resolve) => { releaseRegistration = resolve; });
  await registerLoadingPage.route('**/api/auth/register', async (route) => {
    await registrationPending;
    await route.fulfill(jsonResponse(409, { error: 'An account with this email already exists.' }));
  });
  await ensureGuestForm(registerLoadingPage, '/register.html');
  await registerLoadingPage.getByLabel('Email', { exact: true }).fill(`pending-${studentEmail}`);
  await registerLoadingPage.getByLabel('Password', { exact: true }).fill(password);
  const registrationStarted = Date.now();
  await registerLoadingPage.getByRole('button', { name: 'Create account', exact: true }).click();
  await registerLoadingPage.locator('#auth-status').getByText('Creating your account...').waitFor();
  const registrationLoadingMs = Date.now() - registrationStarted;
  check('registration loading feedback appears within 100ms and disables submit',
    registrationLoadingMs <= 100
      && await registerLoadingPage.getByRole('button', { name: 'Creating account...' }).isDisabled(),
    `${registrationLoadingMs}ms`);
  releaseRegistration();
  await registerLoadingPage.locator('#auth-status')
    .getByText('An account with this email already exists.').waitFor();

  const organizerContext = await browser.newContext({ viewport: { width: 768, height: 900 } });
  const organizerPage = await organizerContext.newPage();
  await loginWithForm(organizerPage, organizerEmail, password);
  await organizerPage.waitForURL(`${baseUrl}/organizer.html`);
  let releaseDescription;
  const descriptionPending = new Promise((resolve) => { releaseDescription = resolve; });
  let descriptionCalls = 0;
  await organizerPage.route('**/api/organizer/event-description', async (route) => {
    descriptionCalls += 1;
    if (descriptionCalls === 1) {
      await descriptionPending;
      await route.fulfill(jsonResponse(200, {
        description: 'A generated suggestion for the test event.',
        fallback: false,
      }));
    } else {
      await route.fulfill(jsonResponse(503, { error: 'provider test failure' }));
    }
  });
  await organizerPage.getByLabel('Title', { exact: true }).fill('Browser audit event');
  await organizerPage.getByLabel('Keywords for AI description (comma-separated)', { exact: true })
    .fill('testing, accessibility');
  const generationStarted = Date.now();
  await organizerPage.getByRole('button', { name: 'Generate with AI' }).click();
  await organizerPage.getByRole('button', { name: 'Generating...' }).waitFor();
  await organizerPage.locator('#organizer-status').getByText('Generating an editable description...').waitFor();
  const generationLoadingMs = Date.now() - generationStarted;
  check('model loading feedback appears and disables its button within 100ms',
    generationLoadingMs <= 100 && await organizerPage.getByRole('button', { name: 'Generating...' }).isDisabled(),
    `${generationLoadingMs}ms`);
  await screenshot(organizerPage, 'model-thinking.png');
  releaseDescription();
  await organizerPage.locator('#organizer-status')
    .getByText('Review and edit it before creating the event.').waitFor();
  const suggestion = organizerPage.getByLabel('Description', { exact: true });
  check('model output is announced as a suggestion and remains editable',
    (await suggestion.inputValue()).includes('generated suggestion')
      && await suggestion.isEnabled());
  await suggestion.fill('Edited by the test before any save.');
  check('suggested description can be changed before saving',
    (await suggestion.inputValue()) === 'Edited by the test before any save.');

  await organizerPage.getByRole('button', { name: 'Generate with AI' }).click();
  await organizerPage.locator('#organizer-status')
    .getByText('Could not generate a description. Please try again.').waitFor();
  check('model provider failure is readable and manual entry remains available',
    await suggestion.isEnabled());
  await suggestion.fill('Manual description after model failure.');
  await screenshot(organizerPage, 'model-failure.png');

  const organizerErrorContext = await browser.newContext({ viewport: { width: 768, height: 900 } });
  const organizerError = await organizerErrorContext.newPage();
  await loginWithForm(organizerError, organizerEmail, password);
  await organizerError.waitForURL(`${baseUrl}/organizer.html`);
  let releaseOrganizerEvents;
  let organizerEventsPending = new Promise((resolve) => { releaseOrganizerEvents = resolve; });
  let organizerEventsRequestedAt;
  await organizerError.route('**/api/organizer/events', async (route) => {
    organizerEventsRequestedAt = Date.now();
    await organizerEventsPending;
    await route.fulfill(jsonResponse(200, []));
  });
  for (const width of [380, 768, 1280]) {
    await organizerError.setViewportSize({ width, height: 900 });
    await organizerError.reload();
    await organizerError.locator('#organizer-status').getByText('Loading organizer events...').waitFor();
    if (width === 768) {
      const organizerLoadingMs = Date.now() - organizerEventsRequestedAt;
      check('organizer events loading state appears within 100ms',
        organizerLoadingMs <= 100, `${organizerLoadingMs}ms`);
    }
    checkLoadingCards(
      `Organizer loading reserves accessible card space at ${width}px`,
      await loadingCardMetrics(organizerError, '#organizer-events [data-loading-placeholder]'),
      2
    );
    if (width === 768) await screenshot(organizerError, 'organizer-loading.png');
    releaseOrganizerEvents();
    await organizerError.locator('#organizer-status').getByText('No events to manage yet.').waitFor();
    check(`Organizer loading placeholders clear after response at ${width}px`,
      await organizerError.locator('#organizer-events [data-loading-placeholder]').count() === 0);
    check('organizer empty state points to the create-event form',
      (await organizerError.locator('#organizer-status').innerText())
        .includes('Create an event form'));
    if (width < 1280) {
      organizerEventsPending = new Promise((resolve) => { releaseOrganizerEvents = resolve; });
    }
  }
  await organizerError.unroute('**/api/organizer/events');
  await organizerError.route('**/api/organizer/events', (route) => route.fulfill(jsonResponse(500, {
    error: 'private organizer response',
  })));
  await organizerError.reload();
  await organizerError.locator('#organizer-status').getByText('Could not load events. Please try again.').waitFor();
  check('organizer events failure is readable and does not expose response details',
    !(await organizerError.locator('#organizer-status').innerText()).includes('private organizer response'));
  check('Organizer loading placeholders clear after API failure',
    await organizerError.locator('#organizer-events [data-loading-placeholder]').count() === 0);

  let documentNavigations = 0;
  organizerPage.on('framenavigated', (frame) => {
    if (frame === organizerPage.mainFrame()) documentNavigations += 1;
  });
  const navigationCountBeforeCreate = documentNavigations;
  await organizerPage.getByLabel('Description', { exact: true })
    .fill('A manual event description after testing AI failure.');
  const futureDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
    .toISOString().slice(0, 16);
  await organizerPage.getByLabel('Date and time', { exact: true }).fill(futureDate);
  await organizerPage.getByLabel('Location', { exact: true }).fill('Browser test room');
  await organizerPage.getByLabel('Capacity', { exact: true }).fill('12');
  await organizerPage.getByRole('button', { name: 'Create event', exact: true }).click();
  await organizerPage.locator('#organizer-status').getByText('Event created successfully.').waitFor();
  check('organizer event creation is visibly confirmed without a page reload',
    await organizerPage.getByText('Browser audit event', { exact: true }).count() === 1
      && documentNavigations === navigationCountBeforeCreate);

  const coldPageRoutes = ['/', '/login.html', '/register.html', '/my-events.html', '/organizer.html'];
  const studentState = await myEventsContext.storageState();
  const organizerState = await organizerContext.storageState();
  for (const width of [380, 768, 1280]) {
    for (const route of coldPageRoutes) {
      const storageState = route === '/my-events.html'
        ? studentState
        : route === '/organizer.html' ? organizerState : undefined;
      const coldContext = await browser.newContext({
        viewport: { width, height: 900 },
        ...(storageState ? { storageState } : {}),
      });
      const coldPage = await coldContext.newPage();
      await coldPage.addInitScript(() => {
        window.__layoutShifts = [];
        new PerformanceObserver((list) => {
          window.__layoutShifts.push(...list.getEntries().filter((entry) => !entry.hadRecentInput));
        }).observe({ type: 'layout-shift', buffered: true });
      });
      const network = await coldContext.newCDPSession(coldPage);
      await network.send('Network.enable');
      await network.send('Network.setCacheDisabled', { cacheDisabled: true });
      await network.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 150,
        downloadThroughput: 50 * 1024,
        uploadThroughput: 20 * 1024,
        connectionType: 'cellular3g',
      });
      await coldPage.goto(`${baseUrl}${route}`, { waitUntil: 'domcontentloaded' });
      const firstPositions = await coldPage.evaluate(() => {
        const selectors = ['.page-header', '.site-nav', '.status', '.organizer-layout', '.auth-panel'];
        return Object.fromEntries(selectors.map((selector) => {
          const element = document.querySelector(selector);
          if (!element || getComputedStyle(element).display === 'none') return [selector, null];
          const rect = element.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) return [selector, null];
          return [selector, { top: rect.top, left: rect.left, width: rect.width, height: rect.height }];
        }));
      });
      await coldPage.waitForLoadState('networkidle');
      await coldPage.waitForTimeout(150);
      const stability = await coldPage.evaluate((initialPositions) => {
        const entries = window.__layoutShifts;
        const finalPositions = Object.fromEntries(Object.keys(initialPositions).map((selector) => {
          const element = document.querySelector(selector);
          if (!element || getComputedStyle(element).display === 'none') return [selector, null];
          const rect = element.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) return [selector, null];
          return [selector, { top: rect.top, left: rect.left, width: rect.width, height: rect.height }];
        }));
        const moved = Object.entries(initialPositions).flatMap(([selector, initial]) => {
          const final = finalPositions[selector];
          if (!initial || !final) return [];
          const changed = Math.abs(initial.top - final.top) > 1
            || Math.abs(initial.left - final.left) > 1
            || Math.abs(initial.width - final.width) > 1;
          return changed ? [`${selector} (${JSON.stringify(initial)} -> ${JSON.stringify(final)})`] : [];
        });
        return {
          count: entries.length,
          score: entries.reduce((sum, entry) => sum + entry.value, 0),
          moved,
          sources: entries.flatMap((entry) => entry.sources || []).map((source) => ({
            node: source.node?.nodeName || '(unknown)',
            previous: source.previousRect,
            current: source.currentRect,
          })),
        };
      }, firstPositions);
      check(`cold throttled layout stable at ${width}px ${route}`,
        stability.count === 0 && stability.moved.length === 0,
        `CLS=${stability.score.toFixed(4)}; shifts=${stability.count}; moved=${stability.moved.join(',') || 'none'}; sources=${JSON.stringify(stability.sources)}; cache disabled, 150ms/50KB/s`);
      await network.detach();
      await coldContext.close();
    }
  }

  const visualRoutes = ['/', '/login.html', '/register.html', '/my-events.html', '/organizer.html'];
  const contrastByRoute = [];
  for (const route of visualRoutes) {
    const page = await context.newPage();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${baseUrl}${route}`, { waitUntil: 'domcontentloaded' });
    if (route === '/login.html' || route === '/register.html') {
      await page.locator('#auth-panel:not([hidden])').waitFor();
    } else {
      await page.waitForTimeout(100);
    }
    const issues = await contrastFindings(page);
    contrastByRoute.push({ route, issues });
    await page.close();
  }
  check('normal text contrast meets WCAG AA across all five pages',
    contrastByRoute.every(({ issues }) => issues.length === 0),
    contrastByRoute.filter(({ issues }) => issues.length)
      .map(({ route, issues }) => `${route}: ${issues.slice(0, 2).map((item) => `${item.ratio}:1`).join(', ')}`)
      .join('; ') || 'all measured text passes');

  console.log(`\nScreenshots saved to ${path.relative(root, evidenceDir)}`);
  console.log(`${findings.length === 0 ? 'All browser audit checks passed.' : `${findings.length} browser audit check(s) need attention.`}`);
} catch (error) {
  console.error(error.stack || error.message);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server && server.exitCode === null) {
    server.kill('SIGTERM');
    await new Promise((resolve) => server.once('exit', resolve));
  }
  if (temporaryDirectory) {
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  }
}

if (findings.length > 0) process.exitCode = 1;
