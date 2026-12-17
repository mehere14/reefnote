import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';

const browser = await chromium.launch({channel:'chrome'});
try {
 const page = await browser.newPage({colorScheme:'dark'});
 await page.goto(new URL('/settings', process.env.BASE_URL || 'http://127.0.0.1:4317').href);
 const root = page.locator('html');
 const pick = name => page.getByRole('button',{name,exact:true}).click();
 await expect(root).toHaveAttribute('data-theme','dark');
 await expect(page.locator('.choice')).toHaveCount(5);
 const backgrounds = new Set();
 for (const mode of ['light','dark']) {
  await pick(mode);
  await expect(root).toHaveAttribute('data-theme',mode);
  for (const choice of await page.locator('.choice').all()) {
   const preview = choice.locator('.palette-preview');
   const color = await preview.evaluate(el => getComputedStyle(el).backgroundColor);
   await choice.click();
   await expect(choice).toHaveAttribute('aria-pressed','true');
   await expect(page.locator('body')).toHaveCSS('background-color',color);
   backgrounds.add(color);
  }
 }
 assert.equal(backgrounds.size,10);
 await page.reload();
 await expect(root).toHaveAttribute('data-palette','Gilt');
 await page.setViewportSize({width:360,height:780});
 await pick('system');
 await page.emulateMedia({colorScheme:'light'});
 await expect(root).toHaveAttribute('data-palette','Bordeaux');
 await pick('Hibiscus');
 await page.emulateMedia({colorScheme:'dark'});
 await expect(root).toHaveAttribute('data-palette','Gilt');
 await page.reload();
 await page.emulateMedia({colorScheme:'light'});
 await expect(root).toHaveAttribute('data-palette','Hibiscus');
 assert(await page.locator('.options').evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=innerWidth));
 console.log('All ten palettes, persistence, system changes and mobile layout passed.');
} finally {
 await browser.close();
}
