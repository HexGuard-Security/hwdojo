/**
 * Core Web Vitals budget (ADR 0005): Lighthouse's mobile profile (a mid-range phone
 * on a throttled connection) against public pages of a deployed environment. Fails
 * if any page's median goes over budget, which blocks promoting that Release.
 *   node ops/web-vitals.ts https://staging.hwdojo.com   (CF_ACCESS_CLIENT_ID/SECRET for staging)
 *
 * INP needs real interactions, so the lab stand-in is Total Blocking Time (Lighthouse's
 * own proxy for responsiveness); field INP comes from real users later.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import * as chromeLauncher from 'chrome-launcher';
import lighthouse from 'lighthouse';

export const BUDGET = { lcpMs: 2500, cls: 0.1, tbtMs: 200 };
const RUNS = 3;

const base = (process.argv[2] ?? '').replace(/\/$/, '');
if (!base.startsWith('http')) {
  console.error('usage: node ops/web-vitals.ts <base URL>');
  process.exit(2);
}
const headers: Record<string, string> =
  process.env.CF_ACCESS_CLIENT_ID && process.env.CF_ACCESS_CLIENT_SECRET
    ? { 'CF-Access-Client-Id': process.env.CF_ACCESS_CLIENT_ID, 'CF-Access-Client-Secret': process.env.CF_ACCESS_CLIENT_SECRET }
    : {};

/** The public page types: landing, lists, a Path, a Lesson, a Lab page, pricing. */
async function pages(): Promise<string[]> {
  const fixed = ['/', '/paths', '/labs', '/pricing'];
  const res = await fetch(`${base}/sitemap.xml`, { headers });
  const urls = res.ok ? [...(await res.text()).matchAll(/<loc>https:\/\/hwdojo\.com([^<]*)<\/loc>/g)].map((m) => m[1] ?? '') : [];
  const pick = (re: RegExp) => urls.find((u) => re.test(u));
  return [...fixed, pick(/^\/paths\/[^/]+$/), pick(/^\/paths\/[^/]+\/[^/]+$/), pick(/^\/labs\/[^/]+$/)].filter((u): u is string => !!u);
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? Number.NaN;

const chrome = await chromeLauncher.launch({ chromePath: chromium.executablePath(), chromeFlags: ['--headless=new', '--no-sandbox', '--disable-gpu'] });
const results: { page: string; lcpMs: number; cls: number; tbtMs: number; ok: boolean }[] = [];
try {
  for (const page of await pages()) {
    const runs: { lcp: number; cls: number; tbt: number }[] = [];
    for (let i = 0; i < RUNS; i++) {
      const result = await lighthouse(`${base}${page}`, {
        port: chrome.port,
        output: 'json',
        logLevel: 'error',
        onlyCategories: ['performance'],
        extraHeaders: headers,
      });
      const audits = result?.lhr.audits ?? {};
      runs.push({
        lcp: audits['largest-contentful-paint']?.numericValue ?? Number.NaN,
        cls: audits['cumulative-layout-shift']?.numericValue ?? Number.NaN,
        tbt: audits['total-blocking-time']?.numericValue ?? Number.NaN,
      });
    }
    const r = { page, lcpMs: Math.round(median(runs.map((x) => x.lcp))), cls: Number(median(runs.map((x) => x.cls)).toFixed(3)), tbtMs: Math.round(median(runs.map((x) => x.tbt))) };
    results.push({ ...r, ok: r.lcpMs < BUDGET.lcpMs && r.cls < BUDGET.cls && r.tbtMs < BUDGET.tbtMs });
  }
} finally {
  await chrome.kill();
}

mkdirSync('web-vitals', { recursive: true });
writeFileSync('web-vitals/results.json', JSON.stringify({ base, budget: BUDGET, runs: RUNS, results }, null, 2));
console.log(`Core Web Vitals (Lighthouse mobile, median of ${RUNS}); budget LCP < ${BUDGET.lcpMs} ms, CLS < ${BUDGET.cls}, TBT < ${BUDGET.tbtMs} ms`);
for (const r of results) console.log(`${r.ok ? 'ok  ' : 'OVER'} ${r.page.padEnd(48)} LCP ${String(r.lcpMs).padStart(5)} ms  CLS ${r.cls.toFixed(3)}  TBT ${String(r.tbtMs).padStart(4)} ms`);
if (results.length === 0 || results.some((r) => !r.ok)) process.exit(1);
