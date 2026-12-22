import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const PLACES = [process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'];

export async function launch() {
  const executablePath = PLACES.find((p) => p && fs.existsSync(p));
  if (!executablePath) throw new Error('Chrome not found. Set CHROME to its full path.');
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'undercover-chrome-'));
  const browser = await puppeteer.launch({ executablePath, userDataDir, headless: true, args: ['--mute-audio', '--disable-notifications', '--no-first-run', '--disable-gpu'] });
  const close = async () => { await browser.close(); fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); };
  return { browser, close };
}
