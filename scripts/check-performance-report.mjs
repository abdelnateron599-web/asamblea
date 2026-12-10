import { chromium } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const reportPath = resolve(process.argv[2] || 'PERFORMANCE_REPORT.html');
const browser = await chromium.launch({ headless: true });

try {
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(pathToFileURL(reportPath).href);
  await page.locator('#runs tr').first().waitFor();

  const initialRows = await page.locator('#runs tr').count();
  const chartWidth = await page.locator('#chart').evaluate((canvas) => canvas.width);
  await page.locator('#filter').fill('report-check-no-match');
  const filteredRows = await page.locator('#runs tr').count();
  await page.locator('#metric').selectOption('rps');

  if (initialRows < 1 || filteredRows !== 1 || chartWidth < 1 || pageErrors.length > 0) {
    throw new Error(JSON.stringify({ initialRows, filteredRows, chartWidth, pageErrors }));
  }

  console.log(JSON.stringify({
    report: reportPath,
    displayedRuns: initialRows,
    filterWorks: filteredRows === 1,
    chartWidth,
    pageErrors,
  }));
} finally {
  await browser.close();
}
